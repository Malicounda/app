#!/usr/bin/env node
/**
 * Controle de parite en lecture seule entre les declarations Drizzle (shared/schema*.ts)
 * et les tables reelles PostgreSQL (si DATABASE_URL est fourni ou via --pg-json <fichier>).
 *
 * Usage :
 *   node scripts/check-schema-parity.mjs
 *   node scripts/check-schema-parity.mjs --pg-json path/to/pg_tables.json
 *   DATABASE_URL=postgres://... node scripts/check-schema-parity.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const sharedDir = path.join(rootDir, "shared");

const SCHEMA_FILES = [
  "schema.ts",
  "schema.cites.ts",
  "schema.partner.ts",
  "schema.infra.ts",
  "schema.chasse-extra.ts",
];

// Entrees connues declarees en pgTable dans shared/schema.ts mais correspondant a des vues SQL/PostGIS
const KNOWN_SQL_VIEWS_OR_ALIASES = new Set([
  "agents_regionaux",
  "agents_secteurs",
  "users_agents_labels",
  "geometry_columns",
  "geography_columns",
  "all_agents_view",
  "regional_agents_view",
  "sector_agents_view",
]);

function collectDrizzleTables() {
  const byTable = new Map();
  const re = /export\s+const\s+(\w+)\s*=\s*pgTable\(\s*['"]([^'"]+)['"]/g;
  for (const file of SCHEMA_FILES) {
    const full = path.join(sharedDir, file);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, "utf8");
    let m;
    while ((m = re.exec(text)) !== null) {
      const [, varName, tableName] = m;
      if (byTable.has(tableName)) {
        const prev = byTable.get(tableName);
        throw new Error(`Doublon Drizzle pour la table "${tableName}" : ${prev.file} (${prev.varName}) et ${file} (${varName})`);
      }
      byTable.set(tableName, { file, varName });
    }
  }
  return byTable;
}

async function loadPgTables() {
  const argIdx = process.argv.indexOf("--pg-json");
  if (argIdx !== -1 && process.argv[argIdx + 1]) {
    const raw = JSON.parse(fs.readFileSync(process.argv[argIdx + 1], "utf8"));
    const list = Array.isArray(raw) ? raw : (raw.tables || []);
    return new Set(list.map((t) => (typeof t === "string" ? t : t.name)));
  }

  if (process.env.DATABASE_URL) {
    const postgresMod = await import("postgres");
    const postgres = postgresMod.default;
    const sql = postgres(process.env.DATABASE_URL, { max: 1, idle_timeout: 5 });
    try {
      const rows = await sql`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        ORDER BY table_name
      `;
      return new Set(rows.map((r) => r.table_name));
    } finally {
      await sql.end({ timeout: 5 });
    }
  }

  return null;
}

async function main() {
  const drizzleMap = collectDrizzleTables();
  const baseTablesDeclared = [...drizzleMap.keys()].filter((t) => !KNOWN_SQL_VIEWS_OR_ALIASES.has(t));
  console.log(`[schema-parity] Fichiers scannes : ${SCHEMA_FILES.length}`);
  console.log(`[schema-parity] Total pgTable declares : ${drizzleMap.size} (${baseTablesDeclared.length} tables de base + ${drizzleMap.size - baseTablesDeclared.length} vues/alias connus)`);

  const pgTables = await loadPgTables();
  if (!pgTables) {
    console.log("[schema-parity] Aucune base PostgreSQL fournie (DATABASE_URL ou --pg-json). Controle interne OK.");
    process.exit(0);
  }

  const missingInDrizzle = [...pgTables].filter((t) => !drizzleMap.has(t)).sort();
  const extraInDrizzle = baseTablesDeclared.filter((t) => !pgTables.has(t)).sort();

  console.log(`[schema-parity] Tables PostgreSQL (BASE TABLE) : ${pgTables.size}`);
  if (missingInDrizzle.length === 0 && extraInDrizzle.length === 0) {
    console.log(`[schema-parity] OK - Parite exacte ${pgTables.size}/${pgTables.size} tables de base.`);
    process.exit(0);
  }

  if (missingInDrizzle.length > 0) {
    console.error(`[schema-parity] Absentes de Drizzle (${missingInDrizzle.length}) :`, missingInDrizzle.join(", "));
  }
  if (extraInDrizzle.length > 0) {
    console.error(`[schema-parity] Absentes de PostgreSQL (${extraInDrizzle.length}) :`, extraInDrizzle.join(", "));
  }
  process.exit(1);
}

main().catch((err) => {
  console.error("[schema-parity] Erreur :", err.message);
  process.exit(1);
});
