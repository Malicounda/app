import { Router, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { storage } from '../storage.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { requireSuperAdmin } from './superadmin-api-center.routes.js';
import { recordCriticalDbAction } from '../lib/securityMonitor.js';
import { isS3Pointer, resolveStoredBinary } from '../lib/objectStorage.js';

const router = Router();

router.use(isAuthenticated);
router.use(requireSuperAdmin);

// Tables strictement verrouillées contre tout vidage (Super Admin + catalogues techniques PostGIS/Drizzle)
// Toutes les autres tables (y compris `users`, avec préservation automatique des comptes `super_admins`)
// peuvent être vidées par le Super Admin avec confirmation stricte du nom exact de la table.
const PROTECTED_TRUNCATE_TABLES = new Set([
  'super_admins',
  'spatial_ref_sys',
  'geometry_columns',
  'geography_columns',
  '__drizzle_migrations',
  'drizzle_migrations',
]);

function extractRows(result: unknown): Record<string, any>[] {
  if (Array.isArray(result)) return result as Record<string, any>[];
  if (result && typeof result === 'object' && Array.isArray((result as any).rows)) {
    return (result as any).rows as Record<string, any>[];
  }
  return [];
}

function quoteIdent(ident: string): string {
  return `"${String(ident).replace(/"/g, '""')}"`;
}

function quoteSqlString(raw: string): string {
  const cleaned = raw.replace(/\0/g, '');
  if (!/[\\\r\n]/.test(cleaned)) {
    return `'${cleaned.replace(/'/g, "''")}'`;
  }
  const escaped = cleaned
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "''")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
  return `E'${escaped}'`;
}

function formatSqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (val instanceof Date) {
    return quoteSqlString(val.toISOString());
  }
  if (Buffer.isBuffer(val)) {
    return `'\\x${val.toString('hex')}'::bytea`;
  }
  if (typeof val === 'object') {
    return quoteSqlString(JSON.stringify(val));
  }
  return quoteSqlString(String(val));
}

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  let str: string;
  if (val instanceof Date) str = val.toISOString();
  else if (Buffer.isBuffer(val)) str = `\\x${val.toString('hex')}`;
  else if (typeof val === 'object') str = JSON.stringify(val);
  else str = String(val);
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function sanitizeCellForPreview(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString();
  if (Buffer.isBuffer(val)) return `<binary ${val.length} bytes>`;
  if (typeof val === 'string' && val.length > 500) {
    return `${val.slice(0, 500)}... (${val.length} car.)`;
  }
  return val;
}

function sanitizeRowForJson(row: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) out[k] = v.toISOString();
    else if (Buffer.isBuffer(v)) out[k] = `\\x${v.toString('hex')}`;
    else out[k] = v;
  }
  return out;
}

function formatDateStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

/**
 * Vérifie que (schema, table) correspond exactement à une vraie table utilisateur PostgreSQL.
 * Empêche toute injection SQL via les paramètres de route.
 */
async function resolveValidatedTable(
  schemaName: string,
  tableName: string
): Promise<{ schema: string; table: string } | null> {
  const s = String(schemaName || '').trim();
  const t = String(tableName || '').trim();
  if (!s || !t || s.length > 128 || t.length > 128) return null;
  const res = await db.execute(sql`
    SELECT table_schema, table_name
    FROM information_schema.tables
    WHERE table_type = 'BASE TABLE'
      AND table_schema = ${s}
      AND table_name = ${t}
      AND table_schema NOT IN ('pg_catalog', 'information_schema')
      AND table_schema NOT LIKE 'pg_toast%'
      AND table_schema NOT LIKE 'pg_temp%'
    LIMIT 1
  `);
  const row = extractRows(res)[0];
  if (!row) return null;
  return { schema: String(row.table_schema), table: String(row.table_name) };
}

async function listAllUserTables(): Promise<Array<{ schema: string; table: string }>> {
  const res = await db.execute(sql`
    SELECT table_schema, table_name
    FROM information_schema.tables
    WHERE table_type = 'BASE TABLE'
      AND table_schema NOT IN ('pg_catalog', 'information_schema')
      AND table_schema NOT LIKE 'pg_toast%'
      AND table_schema NOT LIKE 'pg_temp%'
    ORDER BY table_schema ASC, table_name ASC
  `);
  return extractRows(res).map((r) => ({
    schema: String(r.table_schema),
    table: String(r.table_name),
  }));
}

async function getTableColumns(schema: string, table: string) {
  const res = await db.execute(sql`
    SELECT
      c.column_name,
      c.data_type,
      c.udt_name,
      c.is_nullable,
      c.column_default,
      c.ordinal_position,
      EXISTS (
        SELECT 1
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name
         AND tc.table_schema = kcu.table_schema
        WHERE tc.constraint_type = 'PRIMARY KEY'
          AND tc.table_schema = c.table_schema
          AND tc.table_name = c.table_name
          AND kcu.column_name = c.column_name
      ) AS is_primary_key
    FROM information_schema.columns c
    WHERE c.table_schema = ${schema}
      AND c.table_name = ${table}
    ORDER BY c.ordinal_position ASC
  `);
  return extractRows(res).map((r) => ({
    name: String(r.column_name),
    dataType: String(r.data_type),
    udtName: String(r.udt_name),
    isNullable: String(r.is_nullable) === 'YES',
    defaultValue: r.column_default !== null && r.column_default !== undefined ? String(r.column_default) : null,
    isPrimaryKey: Boolean(r.is_primary_key),
  }));
}

async function buildTableSqlDump(schema: string, table: string): Promise<{ sqlText: string; rowCount: number }> {
  const cols = await getTableColumns(schema, table);
  const colNames = cols.map((c) => c.name);
  const fqtn = `${quoteIdent(schema)}.${quoteIdent(table)}`;
  const rowsRes = await db.execute(sql.raw(`SELECT * FROM ${fqtn}`));
  const rows = extractRows(rowsRes);

  const lines: string[] = [
    `-- ------------------------------------------------------------`,
    `-- Table: ${schema}.${table} (${rows.length} ligne(s))`,
    `-- ------------------------------------------------------------`,
  ];

  if (rows.length > 0 && colNames.length > 0) {
    const colList = colNames.map(quoteIdent).join(', ');
    for (const row of rows) {
      const vals = colNames.map((c) => formatSqlLiteral(row[c])).join(', ');
      lines.push(`INSERT INTO ${fqtn} (${colList}) VALUES (${vals});`);
    }
  } else {
    lines.push(`-- (Table vide)`);
  }
  lines.push('');
  return { sqlText: lines.join('\n'), rowCount: rows.length };
}

// 1. Arborescence PostgreSQL (Base -> Schémas -> Tables + statistiques de taille/lignes)
router.get('/tree', async (_req: Request, res: Response) => {
  try {
    const metaRes = await db.execute(sql`
      SELECT
        current_database() AS db_name,
        version() AS pg_version,
        pg_database_size(current_database())::bigint AS db_size_bytes,
        pg_size_pretty(pg_database_size(current_database())) AS db_size_pretty
    `);
    const meta = extractRows(metaRes)[0] || {};

    const tablesRes = await db.execute(sql`
      SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        GREATEST(COALESCE(s.n_live_tup, c.reltuples, 0), 0)::bigint AS approx_rows,
        pg_total_relation_size(c.oid)::bigint AS total_bytes,
        pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size_pretty,
        (
          SELECT COUNT(*)::int
          FROM information_schema.columns cols
          WHERE cols.table_schema = n.nspname
            AND cols.table_name = c.relname
        ) AS column_count
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
      WHERE c.relkind = 'r'
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND n.nspname NOT LIKE 'pg_toast%'
        AND n.nspname NOT LIKE 'pg_temp%'
      ORDER BY n.nspname ASC, c.relname ASC
    `);

    const schemaMap = new Map<string, any[]>();
    let totalTables = 0;
    let totalApproxRows = 0;

    for (const r of extractRows(tablesRes)) {
      const schemaName = String(r.schema_name);
      const tableName = String(r.table_name);
      const approxRows = Number(r.approx_rows || 0);
      totalTables++;
      totalApproxRows += approxRows;
      if (!schemaMap.has(schemaName)) schemaMap.set(schemaName, []);
      schemaMap.get(schemaName)!.push({
        schema: schemaName,
        name: tableName,
        approxRows,
        totalBytes: Number(r.total_bytes || 0),
        totalSizePretty: String(r.total_size_pretty || '0 bytes'),
        columnCount: Number(r.column_count || 0),
        protectedFromTruncate: PROTECTED_TRUNCATE_TABLES.has(tableName),
        preservesSuperAdmins: schemaName === 'public' && tableName === 'users',
      });
    }

    const schemas = Array.from(schemaMap.entries()).map(([name, tables]) => ({
      name,
      tableCount: tables.length,
      tables,
    }));

    return res.json({
      databaseName: String(meta.db_name || 'postgresql'),
      postgresVersion: String(meta.pg_version || '').split(' on ')[0] || 'PostgreSQL',
      totalSizeBytes: Number(meta.db_size_bytes || 0),
      totalSizePretty: String(meta.db_size_pretty || '0 bytes'),
      totalTables,
      totalApproxRows,
      schemas,
    });
  } catch (error) {
    console.error('[SuperAdmin DB Explorer] Erreur /tree:', error);
    return res.status(500).json({ message: "Impossible de charger l'arborescence de la base de données." });
  }
});

// 2. Consultation paginée d'une table + structure (colonnes, index, clés étrangères)
router.get('/tables/:schema/:table', async (req: Request, res: Response) => {
  try {
    const validated = await resolveValidatedTable(req.params.schema, req.params.table);
    if (!validated) {
      return res.status(404).json({ message: 'Table introuvable dans le catalogue PostgreSQL.' });
    }
    const { schema, table } = validated;
    const fqtn = `${quoteIdent(schema)}.${quoteIdent(table)}`;

    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(200, Math.max(10, parseInt(String(req.query.pageSize || '50'), 10) || 50));
    const search = String(req.query.search || '').trim();
    const sortByRaw = String(req.query.sortBy || '').trim();
    const sortDir = String(req.query.sortDir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';

    const columns = await getTableColumns(schema, table);
    const validColNames = new Set(columns.map((c) => c.name));

    // Taille disque + index + clés étrangères
    const [sizeRes, indexesRes, fkRes, totalCountRes] = await Promise.all([
      db.execute(sql`
        SELECT
          pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size,
          pg_size_pretty(pg_relation_size(c.oid)) AS table_size,
          pg_size_pretty(pg_indexes_size(c.oid)) AS index_size
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = ${schema} AND c.relname = ${table}
        LIMIT 1
      `),
      db.execute(sql`
        SELECT
          i.relname AS index_name,
          ix.indisunique AS is_unique,
          ix.indisprimary AS is_primary,
          pg_get_indexdef(ix.indexrelid) AS definition
        FROM pg_class t
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN pg_index ix ON t.oid = ix.indrelid
        JOIN pg_class i ON i.oid = ix.indexrelid
        WHERE n.nspname = ${schema} AND t.relname = ${table}
        ORDER BY ix.indisprimary DESC, i.relname ASC
      `),
      db.execute(sql`
        SELECT
          kcu.column_name,
          ccu.table_schema AS foreign_schema,
          ccu.table_name AS foreign_table,
          ccu.column_name AS foreign_column
        FROM information_schema.table_constraints AS tc
        JOIN information_schema.key_column_usage AS kcu
          ON tc.constraint_name = kcu.constraint_name
         AND tc.table_schema = kcu.table_schema
        JOIN information_schema.constraint_column_usage AS ccu
          ON ccu.constraint_name = tc.constraint_name
         AND ccu.table_schema = tc.table_schema
        WHERE tc.constraint_type = 'FOREIGN KEY'
          AND tc.table_schema = ${schema}
          AND tc.table_name = ${table}
        ORDER BY kcu.column_name ASC
      `),
      db.execute(sql.raw(`SELECT COUNT(*)::bigint AS cnt FROM ${fqtn}`)),
    ]);

    const totalRows = Number(extractRows(totalCountRes)[0]?.cnt || 0);
    const sizeInfo = extractRows(sizeRes)[0] || {};

    // Construction du filtre recherche sur colonnes (cast TEXT sécurisé, paramétré)
    let whereSql = sql``;
    if (search && columns.length > 0) {
      const pattern = `%${search}%`;
      const searchableCols = columns.slice(0, 25);
      const predicates = searchableCols.map(
        (c) => sql`CAST(${sql.raw(quoteIdent(c.name))} AS TEXT) ILIKE ${pattern}`
      );
      whereSql = sql`WHERE (${sql.join(predicates, sql` OR `)})`;
    }

    let filteredRows = totalRows;
    if (search && columns.length > 0) {
      const fRes = await db.execute(sql`SELECT COUNT(*)::bigint AS cnt FROM ${sql.raw(fqtn)} ${whereSql}`);
      filteredRows = Number(extractRows(fRes)[0]?.cnt || 0);
    }

    let orderClause = '';
    if (sortByRaw && validColNames.has(sortByRaw)) {
      orderClause = `ORDER BY ${quoteIdent(sortByRaw)} ${sortDir} NULLS LAST`;
    } else {
      const pkCol = columns.find((c) => c.isPrimaryKey)?.name;
      if (pkCol) {
        orderClause = `ORDER BY ${quoteIdent(pkCol)} DESC NULLS LAST`;
      }
    }

    const offset = (page - 1) * pageSize;
    const dataRes = await db.execute(
      sql`SELECT * FROM ${sql.raw(fqtn)} ${whereSql} ${sql.raw(orderClause)} LIMIT ${pageSize} OFFSET ${offset}`
    );

    const rows = extractRows(dataRes).map((row) => {
      const sanitized: Record<string, unknown> = {};
      for (const col of columns) {
        sanitized[col.name] = sanitizeCellForPreview(row[col.name]);
      }
      return sanitized;
    });

    let protectedPrimaryKeyValues: Array<string | number> = [];
    if (schema === 'public' && table === 'users') {
      const saRes = await db.execute(sql`SELECT user_id FROM public.super_admins`);
      protectedPrimaryKeyValues = extractRows(saRes)
        .map((r) => Number(r.user_id))
        .filter((n) => Number.isFinite(n));
    }

    return res.json({
      schema,
      table,
      protectedFromTruncate: PROTECTED_TRUNCATE_TABLES.has(table),
      preservesSuperAdmins: schema === 'public' && table === 'users',
      protectedPrimaryKeyValues,
      totalRows,
      filteredRows,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(filteredRows / pageSize)),
      sizePretty: String(sizeInfo.total_size || '0 bytes'),
      tableSizePretty: String(sizeInfo.table_size || '0 bytes'),
      indexSizePretty: String(sizeInfo.index_size || '0 bytes'),
      columns,
      indexes: extractRows(indexesRes).map((r) => ({
        name: String(r.index_name),
        isUnique: Boolean(r.is_unique),
        isPrimary: Boolean(r.is_primary),
        definition: String(r.definition || ''),
      })),
      foreignKeys: extractRows(fkRes).map((r) => ({
        columnName: String(r.column_name),
        foreignSchema: String(r.foreign_schema),
        foreignTable: String(r.foreign_table),
        foreignColumn: String(r.foreign_column),
      })),
      rows,
    });
  } catch (error) {
    console.error('[SuperAdmin DB Explorer] Erreur GET table:', error);
    return res.status(500).json({ message: 'Impossible de charger les données de cette table.' });
  }
});

// 3. Export d'une table spécifique (CSV / JSON / SQL)
router.get('/tables/:schema/:table/export', async (req: Request, res: Response) => {
  try {
    const validated = await resolveValidatedTable(req.params.schema, req.params.table);
    if (!validated) {
      return res.status(404).json({ message: 'Table introuvable.' });
    }
    const { schema, table } = validated;
    const format = String(req.query.format || 'csv').toLowerCase();
    const stamp = formatDateStamp();
    const baseName = `${schema}_${table}_${stamp}`;

    if (format === 'sql') {
      const { sqlText, rowCount } = await buildTableSqlDump(schema, table);
      const header = [
        `-- SYSCoDi PostgreSQL Table Export`,
        `-- Table: ${schema}.${table}`,
        `-- Date UTC: ${new Date().toISOString()}`,
        `-- Lignes: ${rowCount}`,
        `SET client_encoding = 'UTF8';`,
        `SET standard_conforming_strings = on;`,
        `BEGIN;`,
        ``,
      ].join('\n');
      const fullSql = `${header}${sqlText}\nCOMMIT;\n`;
      res.setHeader('Content-Type', 'application/sql; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.sql"`);
      return res.send(fullSql);
    }

    const columns = await getTableColumns(schema, table);
    const colNames = columns.map((c) => c.name);
    const fqtn = `${quoteIdent(schema)}.${quoteIdent(table)}`;
    const rowsRes = await db.execute(sql.raw(`SELECT * FROM ${fqtn}`));
    const rows = extractRows(rowsRes);

    if (format === 'json') {
      const payload = {
        schema,
        table,
        exportedAt: new Date().toISOString(),
        rowCount: rows.length,
        columns: colNames,
        rows: rows.map(sanitizeRowForJson),
      };
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.json"`);
      return res.send(JSON.stringify(payload, null, 2));
    }

    // Par défaut : CSV UTF-8 BOM (compatible Excel & pgAdmin)
    const csvLines: string[] = [];
    csvLines.push(colNames.map(escapeCsvCell).join(';'));
    for (const row of rows) {
      csvLines.push(colNames.map((c) => escapeCsvCell(row[c])).join(';'));
    }
    const csvContent = `\uFEFF${csvLines.join('\r\n')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.csv"`);
    return res.send(csvContent);
  } catch (error) {
    console.error('[SuperAdmin DB Explorer] Erreur export table:', error);
    return res.status(500).json({ message: "Échec de l'export de la table." });
  }
});

// 4. Export complet de toute la base ou d'une sélection spécifique de tables (façon pgAdmin Backup)
router.get('/export-all', async (req: Request, res: Response) => {
  try {
    const format = String(req.query.format || 'sql').toLowerCase();
    const tablesParam = String(req.query.tables || '').trim();
    const allTables = await listAllUserTables();

    let targetTables = allTables;
    if (tablesParam) {
      const requested = new Set(
        tablesParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      );
      targetTables = allTables.filter(
        (t) => requested.has(`${t.schema}.${t.table}`) || requested.has(t.table)
      );
      if (targetTables.length === 0) {
        return res.status(400).json({ message: 'Aucune table valide sélectionnée pour le téléchargement.' });
      }
    }

    const dbNameRes = await db.execute(sql`SELECT current_database() AS db_name`);
    const dbName = String(extractRows(dbNameRes)[0]?.db_name || 'scodi');
    const stamp = formatDateStamp();
    const scopeTag = tablesParam ? `selection_${targetTables.length}tables` : 'full';
    const baseName = `${dbName}_${scopeTag}_${stamp}`;

    if (format === 'json') {
      const tablesData: Record<string, any[]> = {};
      let totalRows = 0;
      for (const t of targetTables) {
        const fqtn = `${quoteIdent(t.schema)}.${quoteIdent(t.table)}`;
        const rowsRes = await db.execute(sql.raw(`SELECT * FROM ${fqtn}`));
        const rows = extractRows(rowsRes).map(sanitizeRowForJson);
        tablesData[`${t.schema}.${t.table}`] = rows;
        totalRows += rows.length;
      }

      const payload = {
        database: dbName,
        exportedAt: new Date().toISOString(),
        tableCount: targetTables.length,
        totalRows,
        tables: tablesData,
      };
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.json"`);
      return res.send(JSON.stringify(payload, null, 2));
    }

    // Par défaut : Dump SQL complet PostgreSQL (compatible pgAdmin / psql)
    const parts: string[] = [
      `-- ============================================================`,
      `-- SYSCoDi PostgreSQL Export (${tablesParam ? 'Sélection de tables' : 'Base complète'})`,
      `-- Base: ${dbName}`,
      `-- Date UTC: ${new Date().toISOString()}`,
      `-- Tables incluses (${targetTables.length}): ${targetTables.map((t) => `${t.schema}.${t.table}`).join(', ')}`,
      `-- ============================================================`,
      `SET client_encoding = 'UTF8';`,
      `SET standard_conforming_strings = on;`,
      `BEGIN;`,
      ``,
    ];

    let totalRows = 0;
    for (const t of targetTables) {
      const { sqlText, rowCount } = await buildTableSqlDump(t.schema, t.table);
      parts.push(sqlText);
      totalRows += rowCount;
    }

    parts.push(`-- Fin de l'export (${targetTables.length} table(s), ${totalRows} ligne(s))`);
    parts.push(`COMMIT;`);
    parts.push('');

    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.sql"`);
    return res.send(parts.join('\n'));
  } catch (error) {
    console.error('[SuperAdmin DB Explorer] Erreur export-all:', error);
    return res.status(500).json({ message: "Échec de l'export global de la base de données." });
  }
});

// 5. Vider le contenu d'une table (confirmation stricte par saisie exacte du nom de la table)
// - `super_admins` est verrouillée au niveau applicatif ET PostgreSQL (trigger BEFORE TRUNCATE / DELETE).
// - `users` peut être vidée par le Super Admin, mais tous les comptes présents dans `super_admins`
//   sont automatiquement préservés (double garantie applicative + trigger PostgreSQL).
router.post('/tables/:schema/:table/truncate', async (req: Request, res: Response) => {
  try {
    const validated = await resolveValidatedTable(req.params.schema, req.params.table);
    if (!validated) {
      return res.status(404).json({ message: 'Table introuvable dans la base de données.' });
    }
    const { schema, table } = validated;

    if (PROTECTED_TRUNCATE_TABLES.has(table)) {
      return res.status(403).json({
        message: `La table critique "${table}" est protégée au niveau de la base de données et ne peut pas être vidée.`,
      });
    }

    const confirmTableName = String(req.body?.confirmTableName || '').trim();
    if (confirmTableName !== table) {
      return res.status(400).json({
        message: `Confirmation invalide : veuillez saisir exactement "${table}" pour vider cette table.`,
      });
    }

    const restartIdentity = req.body?.restartIdentity !== false;
    const cascade = Boolean(req.body?.cascade);
    const fqtn = `${quoteIdent(schema)}.${quoteIdent(table)}`;

    // Cas spécifique de la table `public.users` : supprimer tous les comptes SAUF les Super Admins
    if (schema === 'public' && table === 'users') {
      const result = await db.transaction(async (tx) => {
        const superRes = await tx.execute(sql`SELECT COUNT(*)::bigint AS cnt FROM public.super_admins`);
        const preservedSuperAdmins = Number(extractRows(superRes)[0]?.cnt || 0);

        const targetRes = await tx.execute(sql`
          SELECT COUNT(*)::bigint AS cnt
          FROM public.users
          WHERE id NOT IN (SELECT user_id FROM public.super_admins)
        `);
        const toDeleteCount = Number(extractRows(targetRes)[0]?.cnt || 0);

        if (cascade && toDeleteCount > 0) {
          // Détacher ou nettoyer les références directes aux utilisateurs non-SuperAdmin
          // sans jamais toucher aux lignes appartenant à un Super Admin ni à `super_admins`.
          const fkRefsRes = await tx.execute(sql`
            SELECT
              tc.table_schema AS child_schema,
              tc.table_name AS child_table,
              kcu.column_name AS child_col,
              c.is_nullable AS col_nullable,
              rc.delete_rule AS delete_rule
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            JOIN information_schema.referential_constraints rc
              ON tc.constraint_name = rc.constraint_name
             AND tc.constraint_schema = rc.constraint_schema
            JOIN information_schema.constraint_column_usage ccu
              ON ccu.constraint_name = tc.constraint_name
             AND ccu.table_schema = tc.table_schema
            JOIN information_schema.columns c
              ON c.table_schema = tc.table_schema
             AND c.table_name = tc.table_name
             AND c.column_name = kcu.column_name
            WHERE tc.constraint_type = 'FOREIGN KEY'
              AND ccu.table_schema = 'public'
              AND ccu.table_name = 'users'
              AND tc.table_name <> 'super_admins'
          `);

          const fkRefs = extractRows(fkRefsRes);
          // Nettoyer d'abord les sous-dépendances connues des agents/guides si cascade demandé
          await tx.execute(sql`
            DELETE FROM public.affectations
            WHERE agent_id IN (
              SELECT id_agent FROM public.agents
              WHERE user_id NOT IN (SELECT user_id FROM public.super_admins)
            )
          `).catch(() => {});

          for (const ref of fkRefs) {
            const cSchema = String(ref.child_schema);
            const cTable = String(ref.child_table);
            const cCol = String(ref.child_col);
            const delRule = String(ref.delete_rule || '').toUpperCase();
            if (delRule === 'CASCADE' || delRule === 'SET NULL') continue;

            const childFqtn = `${quoteIdent(cSchema)}.${quoteIdent(cTable)}`;
            const qCol = quoteIdent(cCol);
            if (String(ref.col_nullable) === 'YES') {
              await tx.execute(sql.raw(`
                UPDATE ${childFqtn}
                SET ${qCol} = NULL
                WHERE ${qCol} IS NOT NULL
                  AND ${qCol} NOT IN (SELECT user_id FROM public.super_admins)
              `));
            } else {
              await tx.execute(sql.raw(`
                DELETE FROM ${childFqtn}
                WHERE ${qCol} NOT IN (SELECT user_id FROM public.super_admins)
              `));
            }
          }
        }

        await tx.execute(sql`
          DELETE FROM public.users
          WHERE id NOT IN (SELECT user_id FROM public.super_admins)
        `);

        return { deletedRows: toDeleteCount, preservedSuperAdmins };
      });

      try {
        const actor = (req as any).user;
        await storage.createHistory({
          operation: 'delete',
          entityType: 'database_table',
          entityId: 0,
          userId: Number(actor?.id || 0) || null,
          details: `Table public.users vidée par Super Admin (${result.deletedRows} utilisateur(s) supprimé(s), ${result.preservedSuperAdmins} Super Admin(s) préservé(s), cascade=${cascade})`,
        } as any);
      } catch (auditErr) {
        console.warn('[SuperAdmin DB Explorer] Audit history warning:', auditErr);
      }

      return res.json({
        ok: true,
        schema,
        table,
        previousRows: result.deletedRows,
        preservedSuperAdmins: result.preservedSuperAdmins,
        restartIdentity: false,
        cascade,
        message: `Table "public.users" vidée avec succès (${result.deletedRows} utilisateur(s) supprimé(s) ; ${result.preservedSuperAdmins} compte(s) Super Admin conservé(s) intact(s)).`,
      });
    }

    const beforeRes = await db.execute(sql.raw(`SELECT COUNT(*)::bigint AS cnt FROM ${fqtn}`));
    const previousRows = Number(extractRows(beforeRes)[0]?.cnt || 0);

    const truncateSql = `TRUNCATE TABLE ${fqtn}${restartIdentity ? ' RESTART IDENTITY' : ''}${cascade ? ' CASCADE' : ''}`;
    await db.execute(sql.raw(truncateSql));

    // Journaliser dans l'historique d'audit
    recordCriticalDbAction({
      req,
      eventType: 'CRITICAL_DB_MUTATION',
      severity: 'high',
      riskScore: 72,
      summary: `Vidage complet de la table ${schema}.${table} (${previousRows} ligne(s) supprimée(s))`,
      evidence: { schema, table, previousRows, restartIdentity, cascade },
    });
    try {
      const actor = (req as any).user;
      await storage.createHistory({
        operation: 'delete',
        entityType: 'database_table',
        entityId: 0,
        userId: Number(actor?.id || 0) || null,
        details: `Table ${schema}.${table} vidée par Super Admin (${previousRows} ligne(s) supprimée(s), restartIdentity=${restartIdentity}, cascade=${cascade})`,
      } as any);
    } catch (auditErr) {
      console.warn('[SuperAdmin DB Explorer] Audit history warning:', auditErr);
    }

    return res.json({
      ok: true,
      schema,
      table,
      previousRows,
      restartIdentity,
      cascade,
      message: `Table "${schema}.${table}" vidée avec succès (${previousRows} ligne(s) supprimée(s)).`,
    });
  } catch (error: any) {
    console.error('[SuperAdmin DB Explorer] Erreur truncate table:', error);
    const pgCode = error?.code || error?.cause?.code;
    if (pgCode === '42501') {
      recordCriticalDbAction({
        req,
        eventType: 'PROTECTED_TABLE_BLOCKED',
        severity: 'critical',
        riskScore: 95,
        summary: `Tentative bloquée par trigger PostgreSQL : protection de la table super_admins (${req.params.schema}.${req.params.table})`,
        evidence: { pgCode, pgMessage: error?.message || null },
      });
      return res.status(403).json({
        code: 'PROTECTED_BY_DB_TRIGGER',
        message:
          error?.message ||
          "Opération bloquée par la protection PostgreSQL : cette action affecterait la table super_admins.",
      });
    }
    if (pgCode === '0A000' || pgCode === '23503') {
      return res.status(409).json({
        code: 'FK_CASCADE_REQUIRED',
        message:
          "Cette table est référencée par d'autres tables (clés étrangères). Activez l'option CASCADE pour nettoyer également les enregistrements liés.",
      });
    }
    return res.status(500).json({
      message: error?.message || 'Erreur lors du vidage de la table.',
    });
  }
});

/**
 * Nettoie récursivement les enregistrements dépendants (NO ACTION / RESTRICT) pointant
 * vers les valeurs ciblées d'une table parente, sans jamais toucher à `public.super_admins`
 * ni aux lignes protégées des Super Admins dans `public.users`.
 */
async function cascadeCleanupIncomingReferences(
  tx: any,
  parentSchema: string,
  parentTable: string,
  parentCol: string,
  parentValues: Array<string | number>,
  depth: number,
  visited: Set<string>,
  stats: { detachedRows: number; deletedChildRows: number; touchedTables: Set<string> }
): Promise<void> {
  if (depth > 4 || parentValues.length === 0) return;

  const fkRefsRes = await tx.execute(sql`
    SELECT
      tc.table_schema AS child_schema,
      tc.table_name AS child_table,
      kcu.column_name AS child_col,
      c.is_nullable AS col_nullable,
      rc.delete_rule AS delete_rule
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
     AND tc.table_schema = kcu.table_schema
    JOIN information_schema.referential_constraints rc
      ON tc.constraint_name = rc.constraint_name
     AND tc.constraint_schema = rc.constraint_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name
     AND ccu.table_schema = tc.table_schema
    JOIN information_schema.columns c
      ON c.table_schema = tc.table_schema
     AND c.table_name = tc.table_name
     AND c.column_name = kcu.column_name
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND ccu.table_schema = ${parentSchema}
      AND ccu.table_name = ${parentTable}
      AND ccu.column_name = ${parentCol}
  `);

  const inListSql = sql.join(
    parentValues.map((v) => sql`${v}`),
    sql`, `
  );

  for (const ref of extractRows(fkRefsRes)) {
    const cSchema = String(ref.child_schema);
    const cTable = String(ref.child_table);
    const cCol = String(ref.child_col);
    const delRule = String(ref.delete_rule || '').toUpperCase();

    // Ne jamais toucher à super_admins ; si CASCADE ou SET NULL natif PostgreSQL, laisser le moteur gérer
    if (cTable === 'super_admins' || delRule === 'CASCADE' || delRule === 'SET NULL') continue;

    const visitKey = `${cSchema}.${cTable}.${cCol}`;
    if (visited.has(visitKey)) continue;
    visited.add(visitKey);

    const childFqtn = `${quoteIdent(cSchema)}.${quoteIdent(cTable)}`;
    const qChildCol = quoteIdent(cCol);

    if (String(ref.col_nullable) === 'YES') {
      const updRes = await tx.execute(sql`
        UPDATE ${sql.raw(childFqtn)}
        SET ${sql.raw(qChildCol)} = NULL
        WHERE ${sql.raw(qChildCol)} IN (${inListSql})
        RETURNING 1
      `);
      const updCount = extractRows(updRes).length;
      if (updCount > 0) {
        stats.detachedRows += updCount;
        stats.touchedTables.add(`${cSchema}.${cTable}`);
      }
      continue;
    }

    // Colonne NOT NULL : vérifier si la table enfant a elle-même des dépendants via sa clé primaire
    const childCols = await getTableColumns(cSchema, cTable);
    const childPk = childCols.find((col) => col.isPrimaryKey)?.name;
    const guardSuperAdminSql =
      cSchema === 'public' && cTable === 'users'
        ? sql` AND id NOT IN (SELECT user_id FROM public.super_admins)`
        : sql``;

    if (childPk) {
      const childPkRes = await tx.execute(sql`
        SELECT ${sql.raw(quoteIdent(childPk))} AS pk_val
        FROM ${sql.raw(childFqtn)}
        WHERE ${sql.raw(qChildCol)} IN (${inListSql})${guardSuperAdminSql}
      `);
      const childPkVals = extractRows(childPkRes)
        .map((r) => r.pk_val)
        .filter((v) => v !== null && v !== undefined);

      if (childPkVals.length > 0) {
        await cascadeCleanupIncomingReferences(
          tx,
          cSchema,
          cTable,
          childPk,
          childPkVals,
          depth + 1,
          visited,
          stats
        );
      }
    }

    const delRes = await tx.execute(sql`
      DELETE FROM ${sql.raw(childFqtn)}
      WHERE ${sql.raw(qChildCol)} IN (${inListSql})${guardSuperAdminSql}
      RETURNING 1
    `);
    const delCount = extractRows(delRes).length;
    if (delCount > 0) {
      stats.deletedChildRows += delCount;
      stats.touchedTables.add(`${cSchema}.${cTable}`);
    }
  }
}

// 6. Suppression ciblée d'une ou plusieurs lignes d'une table (avec effet cascade sécurisé)
router.post('/tables/:schema/:table/delete-rows', async (req: Request, res: Response) => {
  try {
    const validated = await resolveValidatedTable(req.params.schema, req.params.table);
    if (!validated) {
      return res.status(404).json({ message: 'Table introuvable dans la base de données.' });
    }
    const { schema, table } = validated;

    if (PROTECTED_TRUNCATE_TABLES.has(table)) {
      return res.status(403).json({
        message: `La table critique "${table}" est protégée au niveau PostgreSQL et ses lignes ne peuvent pas être supprimées depuis cette interface.`,
      });
    }

    const primaryKeyColumn = String(req.body?.primaryKeyColumn || '').trim();
    const rawValues = Array.isArray(req.body?.values) ? req.body.values : [];
    const cascade = req.body?.cascade !== false;

    if (!primaryKeyColumn || rawValues.length === 0) {
      return res.status(400).json({ message: 'Colonne clé et valeurs à supprimer requises.' });
    }
    if (rawValues.length > 200) {
      return res.status(400).json({ message: 'Maximum 200 lignes par suppression ciblée.' });
    }

    const columns = await getTableColumns(schema, table);
    const validCol = columns.find((c) => c.name === primaryKeyColumn);
    if (!validCol) {
      return res.status(400).json({ message: `Colonne "${primaryKeyColumn}" introuvable dans ${schema}.${table}.` });
    }

    const values: Array<string | number> = rawValues
      .filter((v: unknown) => v !== null && v !== undefined && String(v).trim() !== '')
      .map((v: unknown) => (typeof v === 'number' ? v : String(v)));
    if (values.length === 0) {
      return res.status(400).json({ message: 'Aucune valeur valide à supprimer.' });
    }

    // Bloquer explicitement toute tentative de suppression d'un compte Super Admin dans `users`
    if (schema === 'public' && table === 'users' && primaryKeyColumn === 'id') {
      const saRes = await db.execute(sql`SELECT user_id FROM public.super_admins`);
      const saIds = new Set(extractRows(saRes).map((r) => String(r.user_id)));
      const hitSuperAdmin = values.find((v) => saIds.has(String(v)));
      if (hitSuperAdmin !== undefined) {
        return res.status(403).json({
          message: `Impossible de supprimer l'utilisateur id=${hitSuperAdmin} : ce compte est protégé par public.super_admins.`,
        });
      }
    }

    const fqtn = `${quoteIdent(schema)}.${quoteIdent(table)}`;
    const qPk = quoteIdent(primaryKeyColumn);
    const inListSql = sql.join(
      values.map((v) => sql`${v}`),
      sql`, `
    );

    const outcome = await db.transaction(async (tx) => {
      const stats = { detachedRows: 0, deletedChildRows: 0, touchedTables: new Set<string>() };
      if (cascade) {
        await cascadeCleanupIncomingReferences(
          tx,
          schema,
          table,
          primaryKeyColumn,
          values,
          0,
          new Set<string>(),
          stats
        );
      }
      const delRes = await tx.execute(sql`
        DELETE FROM ${sql.raw(fqtn)}
        WHERE ${sql.raw(qPk)} IN (${inListSql})
        RETURNING 1
      `);
      return {
        deletedCount: extractRows(delRes).length,
        detachedRows: stats.detachedRows,
        deletedChildRows: stats.deletedChildRows,
        touchedTables: Array.from(stats.touchedTables),
      };
    });

    recordCriticalDbAction({
      req,
      eventType: 'CRITICAL_DB_MUTATION',
      severity: 'warning',
      riskScore: 55,
      summary: `Suppression ciblée dans ${schema}.${table} (${outcome.deletedCount} ligne(s), ${outcome.deletedChildRows} dépendance(s))`,
      evidence: {
        schema,
        table,
        primaryKeyColumn,
        deletedCount: outcome.deletedCount,
        deletedChildRows: outcome.deletedChildRows,
        detachedRows: outcome.detachedRows,
        touchedTables: outcome.touchedTables,
      },
    });
    try {
      const actor = (req as any).user;
      await storage.createHistory({
        operation: 'delete',
        entityType: 'database_row',
        entityId: 0,
        userId: Number(actor?.id || 0) || null,
        details: `Suppression ciblée dans ${schema}.${table} (${outcome.deletedCount} ligne(s), ${primaryKeyColumn} IN [${values.slice(0, 10).join(', ')}], cascade=${cascade}, enfants supprimés=${outcome.deletedChildRows}, références détachées=${outcome.detachedRows})`,
      } as any);
    } catch (auditErr) {
      console.warn('[SuperAdmin DB Explorer] Audit history warning:', auditErr);
    }

    const extraParts: string[] = [];
    if (outcome.deletedChildRows > 0) extraParts.push(`${outcome.deletedChildRows} dépendance(s) supprimée(s)`);
    if (outcome.detachedRows > 0) extraParts.push(`${outcome.detachedRows} référence(s) détachée(s)`);

    return res.json({
      ok: true,
      ...outcome,
      message: `${outcome.deletedCount} ligne(s) supprimée(s) dans ${schema}.${table}${extraParts.length > 0 ? ` (${extraParts.join(', ')})` : ''}.`,
    });
  } catch (error: any) {
    console.error('[SuperAdmin DB Explorer] Erreur delete-rows:', error);
    const pgCode = error?.code || error?.cause?.code;
    if (pgCode === '42501') {
      recordCriticalDbAction({
        req,
        eventType: 'PROTECTED_TABLE_BLOCKED',
        severity: 'critical',
        riskScore: 95,
        summary: `Tentative bloquée par trigger PostgreSQL : protection de la table super_admins (${req.params.schema}.${req.params.table})`,
        evidence: { pgCode, pgMessage: error?.message || null },
      });
      return res.status(403).json({
        message: error?.message || 'Suppression refusée par la protection PostgreSQL (super_admins).',
      });
    }
    if (pgCode === '23503') {
      return res.status(409).json({
        message:
          "Cette ligne est référencée par une autre table (clé étrangère). Activez l'option Effet cascade pour nettoyer automatiquement les enregistrements liés.",
      });
    }
    return res.status(500).json({
      message: error?.message || 'Erreur lors de la suppression des lignes sélectionnées.',
    });
  }
});

function detectMimeFromBuffer(buf: Buffer): string {
  if (buf.length >= 4) {
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
    if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'application/pdf';
    if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      return 'image/webp';
    }
    if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
      return 'application/zip';
    }
  }
  return 'application/octet-stream';
}

function guessMimeFromName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.docx') || lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'application/vnd.ms-excel';
  return 'application/octet-stream';
}

// 7. Mode View d'une ligne (photos, pièces jointes, PDF, géométries PostGIS & champs complets non tronqués)
router.get('/tables/:schema/:table/row-view', async (req: Request, res: Response) => {
  try {
    const validated = await resolveValidatedTable(req.params.schema, req.params.table);
    if (!validated) {
      return res.status(404).json({ message: 'Table introuvable.' });
    }
    const { schema, table } = validated;
    const pkCol = String(req.query.pkCol || '').trim();
    const pkVal = String(req.query.pkVal || '').trim();
    if (!pkCol || pkVal === '') {
      return res.status(400).json({ message: 'Paramètres pkCol et pkVal requis.' });
    }

    const columns = await getTableColumns(schema, table);
    const validPk = columns.find((c) => c.name === pkCol);
    if (!validPk) {
      return res.status(400).json({ message: `Colonne "${pkCol}" invalide.` });
    }

    const fqtn = `${quoteIdent(schema)}.${quoteIdent(table)}`;
    const selectParts: string[] = [];
    const geoColNames = new Set<string>();

    for (const col of columns) {
      const q = quoteIdent(col.name);
      if (col.udtName === 'geometry' || col.udtName === 'geography') {
        geoColNames.add(col.name);
        selectParts.push(`ST_AsGeoJSON(ST_Transform(ST_Force2D(${q}::geometry), 4326)) AS ${quoteIdent(`__geo_${col.name}`)}`);
        selectParts.push(`ST_GeometryType(${q}::geometry) AS ${quoteIdent(`__geotype_${col.name}`)}`);
        selectParts.push(`ST_NPoints(${q}::geometry) AS ${quoteIdent(`__geopts_${col.name}`)}`);
      } else {
        selectParts.push(q);
      }
    }

    const numVal = /^\d+$/.test(pkVal) ? Number(pkVal) : pkVal;
    const rowRes = await db.execute(
      sql`SELECT ${sql.raw(selectParts.join(', '))} FROM ${sql.raw(fqtn)} WHERE ${sql.raw(quoteIdent(pkCol))} = ${numVal} LIMIT 1`
    );
    const rawRow = extractRows(rowRes)[0];
    if (!rawRow) {
      return res.status(404).json({ message: 'Ligne introuvable.' });
    }

    const rowMimeHint = String(
      rawRow.mime_type || rawRow.mime || rawRow.content_type || rawRow.file_type || ''
    ).toLowerCase();
    const rowFilenameHint = String(
      rawRow.file_name || rawRow.filename || rawRow.original_name || rawRow.attachment_name || rawRow.name || rawRow.nom || ''
    );

    const items: Array<Record<string, unknown>> = [];
    const fields: Array<{ column: string; udtName: string; value: unknown }> = [];

    for (const col of columns) {
      // 1. Géométries PostGIS
      if (geoColNames.has(col.name)) {
        const rawGeo = rawRow[`__geo_${col.name}`];
        if (rawGeo) {
          try {
            const geojson = typeof rawGeo === 'string' ? JSON.parse(rawGeo) : rawGeo;
            items.push({
              kind: 'geometry',
              column: col.name,
              label: col.name,
              geometryType: String(rawRow[`__geotype_${col.name}`] || geojson?.type || 'Geometry'),
              pointsCount: Number(rawRow[`__geopts_${col.name}`] || 0),
              geojson,
            });
            fields.push({
              column: col.name,
              udtName: col.udtName,
              value: `${rawRow[`__geotype_${col.name}`] || 'Geometry'} (${rawRow[`__geopts_${col.name}`] || 0} pts)`,
            });
          } catch {
            fields.push({ column: col.name, udtName: col.udtName, value: String(rawGeo).slice(0, 200) });
          }
        } else {
          fields.push({ column: col.name, udtName: col.udtName, value: null });
        }
        continue;
      }

      const val = rawRow[col.name];
      if (val === null || val === undefined) {
        fields.push({ column: col.name, udtName: col.udtName, value: null });
        continue;
      }

      // 2. Buffer (bytea) -> Image / PDF / Fichier téléchargeable
      if (Buffer.isBuffer(val)) {
        const detectedMime = detectMimeFromBuffer(val);
        const mime =
          detectedMime !== 'application/octet-stream'
            ? detectedMime
            : rowMimeHint || guessMimeFromName(rowFilenameHint);
        const isImage = mime.startsWith('image/');
        const isPdf = mime === 'application/pdf';
        const dataUrl =
          val.length <= 8 * 1024 * 1024 ? `data:${mime};base64,${val.toString('base64')}` : null;
        items.push({
          kind: isImage ? 'image' : isPdf ? 'pdf' : 'file',
          column: col.name,
          label: rowFilenameHint || col.name,
          mime,
          sizeBytes: val.length,
          dataUrl,
        });
        fields.push({
          column: col.name,
          udtName: col.udtName,
          value: `<${mime} · ${(val.length / 1024).toFixed(1)} Ko>`,
        });
        continue;
      }

      // 3. Chaînes (data URL, s3://, /uploads/..., base64 photo, GeoJSON string)
      if (typeof val === 'string') {
        const trimmed = val.trim();

        // Pointeur S3 (résolu en mémoire pour affichage direct)
        if (isS3Pointer(trimmed as unknown)) {
          try {
            const buf = await resolveStoredBinary(trimmed);
            if (buf) {
              const detected = detectMimeFromBuffer(buf);
              const mime =
                detected !== 'application/octet-stream' ? detected : guessMimeFromName(trimmed);
              const isImage = mime.startsWith('image/');
              const isPdf = mime === 'application/pdf';
              items.push({
                kind: isImage ? 'image' : isPdf ? 'pdf' : 'file',
                column: col.name,
                label: trimmed.split('/').pop() || col.name,
                mime,
                sizeBytes: buf.length,
                dataUrl: buf.length <= 8 * 1024 * 1024 ? `data:${mime};base64,${buf.toString('base64')}` : null,
                sourceRef: trimmed,
              });
            }
          } catch {
            // ignore S3 fetch error
          }
          fields.push({ column: col.name, udtName: col.udtName, value: trimmed });
          continue;
        }

        // Data URL (image / PDF / document)
        if (/^data:([^;,]+);base64,/i.test(trimmed)) {
          const mimeMatch = trimmed.match(/^data:([^;,]+);base64,/i);
          const mime = (mimeMatch?.[1] || 'application/octet-stream').toLowerCase();
          const isImage = mime.startsWith('image/');
          const isPdf = mime === 'application/pdf';
          items.push({
            kind: isImage ? 'image' : isPdf ? 'pdf' : 'file',
            column: col.name,
            label: col.name,
            mime,
            sizeBytes: Math.round((trimmed.length * 3) / 4),
            dataUrl: trimmed.length <= 10 * 1024 * 1024 ? trimmed : null,
          });
          fields.push({
            column: col.name,
            udtName: col.udtName,
            value: `<data-url ${mime} · ${(trimmed.length / 1024).toFixed(1)} Ko>`,
          });
          continue;
        }

        // Chemin /uploads/... ou URL image/document
        if (
          (/^\/uploads\//i.test(trimmed) || /^https?:\/\/.+\.(png|jpe?g|webp|gif|svg|pdf|docx?|xlsx?)(\?.*)?$/i.test(trimmed)) &&
          trimmed.length < 1000
        ) {
          const mime = guessMimeFromName(trimmed.split('?')[0]);
          const isImage = mime.startsWith('image/');
          const isPdf = mime === 'application/pdf';
          items.push({
            kind: isImage ? 'image' : isPdf ? 'pdf' : 'file',
            column: col.name,
            label: trimmed.split('/').pop() || col.name,
            mime,
            url: trimmed,
          });
          fields.push({ column: col.name, udtName: col.udtName, value: trimmed });
          continue;
        }

        // Base64 brut dans une colonne photo / document / data
        const isMediaColName = /photo|image|avatar|signature|doc|file|piece|pdf|blob|data|carte|permis|justif|cni|passeport|attestation|quittance/i.test(
          col.name
        );
        if (isMediaColName && trimmed.length > 200 && /^[A-Za-z0-9+/=\r\n]+$/.test(trimmed.slice(0, 400))) {
          try {
            const sampleBuf = Buffer.from(trimmed.slice(0, 128), 'base64');
            const detected = detectMimeFromBuffer(sampleBuf);
            const mime = detected !== 'application/octet-stream' ? detected : rowMimeHint || 'image/jpeg';
            const isImage = mime.startsWith('image/');
            const isPdf = mime === 'application/pdf';
            items.push({
              kind: isImage ? 'image' : isPdf ? 'pdf' : 'file',
              column: col.name,
              label: rowFilenameHint || col.name,
              mime,
              sizeBytes: Math.round((trimmed.length * 3) / 4),
              dataUrl: trimmed.length <= 10 * 1024 * 1024 ? `data:${mime};base64,${trimmed}` : null,
            });
            fields.push({
              column: col.name,
              udtName: col.udtName,
              value: `<base64 ${mime} · ${(trimmed.length / 1024).toFixed(1)} Ko>`,
            });
            continue;
          } catch {
            // fallback texte
          }
        }

        // GeoJSON texte
        if ((trimmed.startsWith('{') && /"type"\s*:\s*"(Point|Polygon|MultiPolygon|LineString|Feature|FeatureCollection)"/.test(trimmed))) {
          try {
            const parsed = JSON.parse(trimmed);
            items.push({
              kind: 'geometry',
              column: col.name,
              label: col.name,
              geometryType: parsed?.type || 'GeoJSON',
              pointsCount: 0,
              geojson: parsed,
            });
          } catch {
            // ignore
          }
        }

        fields.push({
          column: col.name,
          udtName: col.udtName,
          value: trimmed.length > 2000 ? `${trimmed.slice(0, 2000)}... (${trimmed.length} car.)` : trimmed,
        });
        continue;
      }

      // 4. JSONB / Objets (ex: attachments[], coordinates, geojson)
      if (typeof val === 'object') {
        if (Array.isArray(val)) {
          for (let i = 0; i < Math.min(val.length, 15); i++) {
            const entry = val[i];
            if (entry && typeof entry === 'object') {
              const rawUrl = entry.url || entry.path || entry.dataUrl || entry.data || entry.base64;
              if (typeof rawUrl === 'string' && rawUrl.trim()) {
                const u = rawUrl.trim();
                const entryName = String(entry.name || entry.filename || `${col.name}[${i + 1}]`);
                const mime = String(entry.mime || entry.mimeType || entry.type || guessMimeFromName(entryName || u)).toLowerCase();
                if (u.startsWith('data:')) {
                  items.push({
                    kind: mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'pdf' : 'file',
                    column: col.name,
                    label: entryName,
                    mime,
                    dataUrl: u,
                  });
                } else if (u.startsWith('/uploads/') || u.startsWith('http')) {
                  items.push({
                    kind: mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'pdf' : 'file',
                    column: col.name,
                    label: entryName,
                    mime,
                    url: u,
                  });
                }
              }
            }
          }
        } else if ((val as any).type && ['Point', 'Polygon', 'MultiPolygon', 'LineString', 'Feature', 'FeatureCollection'].includes((val as any).type)) {
          items.push({
            kind: 'geometry',
            column: col.name,
            label: col.name,
            geometryType: String((val as any).type),
            pointsCount: 0,
            geojson: val,
          });
        }
        items.push({
          kind: 'json',
          column: col.name,
          label: col.name,
          json: val,
        });
        fields.push({ column: col.name, udtName: col.udtName, value: val });
        continue;
      }

      fields.push({
        column: col.name,
        udtName: col.udtName,
        value: val instanceof Date ? val.toISOString() : val,
      });
    }

    // Détection bonus : latitude + longitude numériques sans colonne geom explicite
    const latNum = Number(rawRow.latitude ?? rawRow.lat);
    const lonNum = Number(rawRow.longitude ?? rawRow.lon ?? rawRow.lng);
    if (
      !items.some((i) => i.kind === 'geometry') &&
      Number.isFinite(latNum) &&
      Number.isFinite(lonNum) &&
      latNum !== 0 &&
      lonNum !== 0 &&
      Math.abs(latNum) <= 90 &&
      Math.abs(lonNum) <= 180
    ) {
      items.push({
        kind: 'geometry',
        column: 'latitude / longitude',
        label: 'Position GPS',
        geometryType: 'Point',
        pointsCount: 1,
        geojson: { type: 'Point', coordinates: [lonNum, latNum] },
      });
    }

    return res.json({
      schema,
      table,
      pkCol,
      pkVal,
      items,
      fields,
    });
  } catch (err: any) {
    console.error('[SuperAdmin DB Explorer] Erreur /row-view:', err);
    return res.status(500).json({ message: err?.message || 'Impossible de charger la prévisualisation de la ligne.' });
  }
});

export default router;
