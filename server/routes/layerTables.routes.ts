import { Router, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { isAuthenticated, isSuperAdmin } from './middlewares/auth.middleware.js';

const router = Router();

router.use(isAuthenticated, isSuperAdmin);

const ALLOWED_TABLES = {
  regions: { label: 'Régions', pkFallback: 'id' },
  departements: { label: 'Départements', pkFallback: 'id' },
  communes: { label: 'Communes', pkFallback: 'id' },
  arrondissements: { label: 'Arrondissements', pkFallback: 'id' },
  localites: { label: 'Localités de Référence', pkFallback: 'id' },
  eco_geographie_zones: { label: 'Zones Éco-Géographiques', pkFallback: 'ogc_fid' },
  protected_zones: { label: 'Zones Protégées', pkFallback: 'id' },
  zones: { label: "Zones d'Exploitation (Chasse)", pkFallback: 'id' },
} as const;

type AllowedTableName = keyof typeof ALLOWED_TABLES;

interface LayerColumnMeta {
  name: string;
  dataType: string;
  udtName: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  isGeometry: boolean;
  isSystemTimestamp: boolean;
  isJson: boolean;
  editable: boolean;
  maxLength: number | null;
}

const SYSTEM_TIMESTAMP_COLS = new Set([
  'created_at',
  'updated_at',
  'date_creation',
  'date_maj',
]);

const GEOMETRY_UDT_NAMES = new Set(['geometry', 'geography']);

function extractRows<T = Record<string, any>>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === 'object' && Array.isArray((result as any).rows)) {
    return (result as any).rows as T[];
  }
  return [];
}

function isAllowedTable(table: string): table is AllowedTableName {
  return Object.prototype.hasOwnProperty.call(ALLOWED_TABLES, table);
}

async function inspectTableSchema(table: AllowedTableName): Promise<{
  primaryKey: string;
  columns: LayerColumnMeta[];
}> {
  const colRows = extractRows<{
    column_name: string;
    data_type: string;
    udt_name: string;
    is_nullable: string;
    character_maximum_length: number | null;
  }>(
    await db.execute(sql`
      SELECT column_name, data_type, udt_name, is_nullable, character_maximum_length
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ${table}
      ORDER BY ordinal_position ASC
    `)
  );

  const pkRows = extractRows<{ column_name: string }>(
    await db.execute(sql`
      SELECT kcu.column_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
      WHERE tc.table_schema = 'public'
        AND tc.table_name = ${table}
        AND tc.constraint_type = 'PRIMARY KEY'
      ORDER BY kcu.ordinal_position ASC
      LIMIT 1
    `)
  );

  const detectedPk = pkRows[0]?.column_name;
  const fallbackPk = ALLOWED_TABLES[table].pkFallback;
  const primaryKey =
    detectedPk && colRows.some((c) => c.column_name === detectedPk)
      ? detectedPk
      : colRows.some((c) => c.column_name === fallbackPk)
        ? fallbackPk
        : colRows[0]?.column_name || 'id';

  const columns: LayerColumnMeta[] = colRows.map((col) => {
    const udt = String(col.udt_name || '').toLowerCase();
    const dt = String(col.data_type || '').toLowerCase();
    const isGeometry = GEOMETRY_UDT_NAMES.has(udt) || (dt === 'user-defined' && (col.column_name.includes('geom') || col.column_name.includes('centre') || col.column_name.includes('bbox')));
    const isPrimaryKey = col.column_name === primaryKey;
    const isSystemTimestamp = SYSTEM_TIMESTAMP_COLS.has(col.column_name);
    const isJson = udt === 'jsonb' || udt === 'json';
    const editable = !isPrimaryKey && !isGeometry && !isSystemTimestamp;
    return {
      name: col.column_name,
      dataType: col.data_type,
      udtName: col.udt_name,
      nullable: String(col.is_nullable).toUpperCase() === 'YES',
      isPrimaryKey,
      isGeometry,
      isSystemTimestamp,
      isJson,
      editable,
      maxLength: col.character_maximum_length ?? null,
    };
  });

  return { primaryKey, columns };
}

function buildSelectExprs(columns: LayerColumnMeta[]) {
  return columns.map((col) => {
    const ident = sql.identifier(col.name);
    if (col.isGeometry) {
      return sql`CASE WHEN ${ident} IS NULL THEN NULL ELSE CONCAT(REPLACE(ST_GeometryType(${ident}), 'ST_', ''), ' (SRID ', ST_SRID(${ident}), ', ', ST_NPoints(${ident}), ' pts)') END AS ${ident}`;
    }
    return sql`${ident}`;
  });
}

function coerceColumnValue(col: LayerColumnMeta, rawValue: unknown): { ok: boolean; value?: any; error?: string } {
  if (rawValue === undefined) {
    return { ok: false, error: `Valeur manquante pour la colonne "${col.name}"` };
  }

  if (rawValue === null || (typeof rawValue === 'string' && rawValue.trim() === '')) {
    if (!col.nullable) {
      return { ok: false, error: `La colonne "${col.name}" est obligatoire (NOT NULL)` };
    }
    return { ok: true, value: null };
  }

  const udt = col.udtName.toLowerCase();
  const dt = col.dataType.toLowerCase();

  if (udt === 'bool' || dt === 'boolean') {
    if (typeof rawValue === 'boolean') return { ok: true, value: rawValue };
    const normalized = String(rawValue).trim().toLowerCase();
    if (['true', '1', 'oui', 'yes'].includes(normalized)) return { ok: true, value: true };
    if (['false', '0', 'non', 'no'].includes(normalized)) return { ok: true, value: false };
    return { ok: false, error: `Valeur booléenne invalide pour "${col.name}"` };
  }

  if (['int2', 'int4', 'int8'].includes(udt) || ['smallint', 'integer', 'bigint'].includes(dt)) {
    const parsed = Number(String(rawValue).trim().replace(/\s+/g, ''));
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
      return { ok: false, error: `Nombre entier invalide pour "${col.name}"` };
    }
    return { ok: true, value: parsed };
  }

  if (['float4', 'float8', 'numeric', 'decimal'].includes(udt) || ['real', 'double precision', 'numeric'].includes(dt)) {
    const normalized = String(rawValue).trim().replace(',', '.').replace(/\s+/g, '');
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) {
      return { ok: false, error: `Nombre décimal invalide pour "${col.name}"` };
    }
    return { ok: true, value: udt === 'numeric' || dt === 'numeric' ? String(parsed) : parsed };
  }

  if (col.isJson) {
    if (typeof rawValue === 'string') {
      try {
        const parsed = JSON.parse(rawValue);
        return { ok: true, value: JSON.stringify(parsed) };
      } catch {
        return { ok: false, error: `JSON invalide pour "${col.name}"` };
      }
    }
    return { ok: true, value: JSON.stringify(rawValue) };
  }

  const textVal = String(rawValue);
  if (col.maxLength && textVal.length > col.maxLength) {
    return {
      ok: false,
      error: `La valeur de "${col.name}" dépasse la longueur maximale (${col.maxLength} caractères)`,
    };
  }
  return { ok: true, value: textVal };
}

async function detachForeignReferencesIfNeeded(
  tx: any,
  table: AllowedTableName,
  targetIds?: (number | string)[]
): Promise<void> {
  if (table !== 'regions') return;

  const deptCols = extractRows<{ column_name: string }>(
    await tx.execute(sql`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'departements' AND column_name = 'region_id'
    `)
  );

  if (deptCols.length === 0) return;

  if (targetIds && targetIds.length > 0) {
    const idExpr = sql.join(targetIds.map((id) => sql`${id}`), sql`, `);
    await tx.execute(sql`UPDATE departements SET region_id = NULL WHERE region_id IN (${idExpr})`);
  } else {
    await tx.execute(sql`UPDATE departements SET region_id = NULL WHERE region_id IS NOT NULL`);
  }
}

function handlePgError(res: Response, error: any, fallbackMessage: string) {
  const code = error?.code || error?.cause?.code;
  if (code === '23503') {
    return res.status(409).json({
      ok: false,
      code: 'FOREIGN_KEY_VIOLATION',
      error:
        'Suppression impossible car une autre table référence ces enregistrements (ex: départements liés à une région). Activez le détachement des dépendances ou supprimez d’abord les données liées.',
      detail: error?.detail || error?.message,
    });
  }
  if (code === '23505') {
    return res.status(409).json({
      ok: false,
      code: 'UNIQUE_VIOLATION',
      error: 'Conflit d’unicité : cette valeur existe déjà dans une autre ligne.',
      detail: error?.detail || error?.message,
    });
  }
  return res.status(500).json({
    ok: false,
    error: error?.message || fallbackMessage,
  });
}

// GET /api/settings/layer-tables/:table - Charger le schéma et les données complètes de la table
router.get('/:table', async (req: Request, res: Response) => {
  try {
    const { table } = req.params;
    if (!isAllowedTable(table)) {
      return res.status(400).json({ ok: false, error: `Table non supportée: ${table}` });
    }

    const { primaryKey, columns } = await inspectTableSchema(table);
    if (columns.length === 0) {
      return res.status(404).json({ ok: false, error: `Aucune colonne trouvée pour la table "${table}"` });
    }

    const tableIdent = sql.identifier(table);
    const pkIdent = sql.identifier(primaryKey);
    const selectExprs = buildSelectExprs(columns);

    const countRows = extractRows<{ cnt: number }>(
      await db.execute(sql`SELECT COUNT(*)::int AS cnt FROM ${tableIdent}`)
    );
    const totalCount = Number(countRows[0]?.cnt ?? 0);

    const limit = Math.min(Math.max(Number(req.query.limit) || 5000, 1), 20000);
    const rows = extractRows(
      await db.execute(sql`
        SELECT ${sql.join(selectExprs, sql`, `)}
        FROM ${tableIdent}
        ORDER BY ${pkIdent} ASC
        LIMIT ${limit}
      `)
    );

    return res.json({
      ok: true,
      table,
      label: ALLOWED_TABLES[table].label,
      primaryKey,
      totalCount,
      truncatedPreview: totalCount > limit,
      columns,
      rows,
    });
  } catch (error: any) {
    console.error('[GET /layer-tables/:table]', error);
    return res.status(500).json({ ok: false, error: error?.message || 'Erreur lors du chargement de la table' });
  }
});

// PATCH /api/settings/layer-tables/:table/rows/:id - Modifier les valeurs d'une ligne
router.patch('/:table/rows/:id', async (req: Request, res: Response) => {
  try {
    const { table, id } = req.params;
    if (!isAllowedTable(table)) {
      return res.status(400).json({ ok: false, error: `Table non supportée: ${table}` });
    }

    const updates = req.body?.updates;
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
      return res.status(400).json({ ok: false, error: 'Objet "updates" requis' });
    }

    const { primaryKey, columns } = await inspectTableSchema(table);
    const colMap = new Map(columns.map((c) => [c.name, c]));

    const assignments: ReturnType<typeof sql>[] = [];
    for (const [colName, rawValue] of Object.entries(updates)) {
      const col = colMap.get(colName);
      if (!col) {
        return res.status(400).json({ ok: false, error: `Colonne inconnue: "${colName}"` });
      }
      if (!col.editable) {
        continue;
      }
      const coerced = coerceColumnValue(col, rawValue);
      if (!coerced.ok) {
        return res.status(400).json({ ok: false, error: coerced.error });
      }
      assignments.push(sql`${sql.identifier(col.name)} = ${coerced.value}`);
    }

    if (assignments.length === 0) {
      return res.status(400).json({ ok: false, error: 'Aucune colonne modifiable fournie' });
    }

    if (colMap.has('updated_at')) {
      assignments.push(sql`${sql.identifier('updated_at')} = CURRENT_TIMESTAMP`);
    } else if (colMap.has('date_maj')) {
      assignments.push(sql`${sql.identifier('date_maj')} = CURRENT_TIMESTAMP`);
    }

    const pkCol = colMap.get(primaryKey);
    const pkCoerced = pkCol ? coerceColumnValue(pkCol, id) : { ok: true as const, value: id };
    if (!pkCoerced.ok) {
      return res.status(400).json({ ok: false, error: 'Identifiant de ligne invalide' });
    }

    const tableIdent = sql.identifier(table);
    const pkIdent = sql.identifier(primaryKey);
    const selectExprs = buildSelectExprs(columns);

    const updated = extractRows(
      await db.execute(sql`
        UPDATE ${tableIdent}
        SET ${sql.join(assignments, sql`, `)}
        WHERE ${pkIdent} = ${pkCoerced.value}
        RETURNING ${sql.join(selectExprs, sql`, `)}
      `)
    );

    if (updated.length === 0) {
      return res.status(404).json({ ok: false, error: 'Ligne introuvable' });
    }

    return res.json({ ok: true, row: updated[0] });
  } catch (error: any) {
    console.error('[PATCH /layer-tables/:table/rows/:id]', error);
    return handlePgError(res, error, 'Erreur lors de la modification de la ligne');
  }
});

// POST /api/settings/layer-tables/:table/bulk-update - Modifier ou vider une colonne en masse
router.post('/:table/bulk-update', async (req: Request, res: Response) => {
  try {
    const { table } = req.params;
    if (!isAllowedTable(table)) {
      return res.status(400).json({ ok: false, error: `Table non supportée: ${table}` });
    }

    const { column: colName, value, clearToNull, ids, confirmAllRows } = req.body || {};
    if (!colName || typeof colName !== 'string') {
      return res.status(400).json({ ok: false, error: 'Nom de colonne requis' });
    }
    const hasIds = Array.isArray(ids) && ids.length > 0;
    if (!hasIds && confirmAllRows !== true) {
      return res.status(400).json({
        ok: false,
        error: 'Sélectionnez une ou plusieurs lignes cibles, ou confirmez explicitement la modification globale de toute la table.',
      });
    }

    const { primaryKey, columns } = await inspectTableSchema(table);
    const colMap = new Map(columns.map((c) => [c.name, c]));
    const col = colMap.get(colName);

    if (!col) {
      return res.status(400).json({ ok: false, error: `Colonne inconnue: "${colName}"` });
    }
    if (!col.editable) {
      return res.status(400).json({ ok: false, error: `La colonne "${colName}" n'est pas modifiable` });
    }

    const coerced = coerceColumnValue(col, clearToNull ? null : value);
    if (!coerced.ok) {
      return res.status(400).json({ ok: false, error: coerced.error });
    }

    const assignments: ReturnType<typeof sql>[] = [
      sql`${sql.identifier(col.name)} = ${coerced.value}`,
    ];
    if (colMap.has('updated_at')) {
      assignments.push(sql`${sql.identifier('updated_at')} = CURRENT_TIMESTAMP`);
    } else if (colMap.has('date_maj')) {
      assignments.push(sql`${sql.identifier('date_maj')} = CURRENT_TIMESTAMP`);
    }

    const tableIdent = sql.identifier(table);
    const pkIdent = sql.identifier(primaryKey);

    let resultRows: Record<string, any>[];
    if (Array.isArray(ids) && ids.length > 0) {
      const idList = sql.join(ids.map((v: any) => sql`${v}`), sql`, `);
      resultRows = extractRows(
        await db.execute(sql`
          UPDATE ${tableIdent}
          SET ${sql.join(assignments, sql`, `)}
          WHERE ${pkIdent} IN (${idList})
          RETURNING ${pkIdent}
        `)
      );
    } else {
      resultRows = extractRows(
        await db.execute(sql`
          UPDATE ${tableIdent}
          SET ${sql.join(assignments, sql`, `)}
          RETURNING ${pkIdent}
        `)
      );
    }

    return res.json({ ok: true, updatedCount: resultRows.length });
  } catch (error: any) {
    console.error('[POST /layer-tables/:table/bulk-update]', error);
    return handlePgError(res, error, 'Erreur lors de la mise à jour en masse');
  }
});

// DELETE /api/settings/layer-tables/:table/rows/:id - Supprimer une ligne
router.delete('/:table/rows/:id', async (req: Request, res: Response) => {
  try {
    const { table, id } = req.params;
    if (!isAllowedTable(table)) {
      return res.status(400).json({ ok: false, error: `Table non supportée: ${table}` });
    }

    const detachReferences = String(req.query.detachReferences ?? 'false') === 'true';
    const { primaryKey, columns } = await inspectTableSchema(table);
    const pkCol = columns.find((c) => c.name === primaryKey);
    const pkCoerced = pkCol ? coerceColumnValue(pkCol, id) : { ok: true as const, value: id };
    if (!pkCoerced.ok) {
      return res.status(400).json({ ok: false, error: 'Identifiant invalide' });
    }

    const tableIdent = sql.identifier(table);
    const pkIdent = sql.identifier(primaryKey);

    const deleted = await db.transaction(async (tx) => {
      if (detachReferences) {
        await detachForeignReferencesIfNeeded(tx, table, [pkCoerced.value]);
      }
      return extractRows(
        await tx.execute(sql`
          DELETE FROM ${tableIdent}
          WHERE ${pkIdent} = ${pkCoerced.value}
          RETURNING ${pkIdent}
        `)
      );
    });

    if (deleted.length === 0) {
      return res.status(404).json({ ok: false, error: 'Ligne introuvable' });
    }

    return res.json({ ok: true, deletedCount: deleted.length });
  } catch (error: any) {
    console.error('[DELETE /layer-tables/:table/rows/:id]', error);
    return handlePgError(res, error, 'Erreur lors de la suppression de la ligne');
  }
});

// POST /api/settings/layer-tables/:table/bulk-delete - Supprimer plusieurs lignes
router.post('/:table/bulk-delete', async (req: Request, res: Response) => {
  try {
    const { table } = req.params;
    if (!isAllowedTable(table)) {
      return res.status(400).json({ ok: false, error: `Table non supportée: ${table}` });
    }

    const { ids, detachReferences = false } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ ok: false, error: 'Liste "ids" requise' });
    }

    const { primaryKey } = await inspectTableSchema(table);
    const tableIdent = sql.identifier(table);
    const pkIdent = sql.identifier(primaryKey);
    const idList = sql.join(ids.map((v: any) => sql`${v}`), sql`, `);

    const deleted = await db.transaction(async (tx) => {
      if (detachReferences) {
        await detachForeignReferencesIfNeeded(tx, table, ids);
      }
      return extractRows(
        await tx.execute(sql`
          DELETE FROM ${tableIdent}
          WHERE ${pkIdent} IN (${idList})
          RETURNING ${pkIdent}
        `)
      );
    });

    return res.json({ ok: true, deletedCount: deleted.length });
  } catch (error: any) {
    console.error('[POST /layer-tables/:table/bulk-delete]', error);
    return handlePgError(res, error, 'Erreur lors de la suppression multiple');
  }
});

// POST /api/settings/layer-tables/:table/truncate - Vider complètement la table
router.post('/:table/truncate', async (req: Request, res: Response) => {
  try {
    const { table } = req.params;
    if (!isAllowedTable(table)) {
      return res.status(400).json({ ok: false, error: `Table non supportée: ${table}` });
    }

    const { restartIdentity = false, detachReferences = false } = req.body || {};
    const tableIdent = sql.identifier(table);

    const deletedCount = await db.transaction(async (tx) => {
      if (detachReferences) {
        await detachForeignReferencesIfNeeded(tx, table);
      }
      const beforeRows = extractRows<{ cnt: number }>(
        await tx.execute(sql`SELECT COUNT(*)::int AS cnt FROM ${tableIdent}`)
      );
      const countBefore = Number(beforeRows[0]?.cnt ?? 0);

      if (restartIdentity) {
        await tx.execute(sql`TRUNCATE TABLE ${tableIdent} RESTART IDENTITY`);
      } else {
        await tx.execute(sql`DELETE FROM ${tableIdent}`);
      }
      return countBefore;
    });

    return res.json({
      ok: true,
      table,
      deletedCount,
      restartIdentity: Boolean(restartIdentity),
    });
  } catch (error: any) {
    console.error('[POST /layer-tables/:table/truncate]', error);
    return handlePgError(res, error, 'Erreur lors du vidage de la table');
  }
});

export default router;
