import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../shared/schema.js";
import { getDatabaseUrl, getConfigFilePath } from './config.js';
import { resolveDbPoolConfig } from './lib/dbPoolConfig.js';

console.log("🔌 Initialisation de la connexion PostgreSQL...");

// Obtenir l'URL depuis le fichier de configuration
let connectionString: string;
try {
  connectionString = getDatabaseUrl();
  console.log(`📁 Fichier de configuration : ${getConfigFilePath()}`);
} catch (error) {
  console.error("❌ Erreur lors du chargement de la configuration:", error);
  throw new Error(
    "Impossible de charger la configuration de la base de données. " +
    "Vérifiez le fichier db-config.json"
  );
}

// Résolution bornée de la taille du pool (défaut conservateur 10, surcharge contrôlée via DB_POOL_MAX [5..50])
const poolCfg = resolveDbPoolConfig();

// Créer la connexion avec gestion d'erreur améliorée (pool partagé unique pour toute l'application)
const client = postgres(connectionString, { 
  max: poolCfg.poolMax,
  idle_timeout: poolCfg.idleTimeoutSec,
  connect_timeout: poolCfg.connectTimeoutSec,
  onnotice: () => {}, // Ignorer les notices PostgreSQL
  prepare: false, // Compatible PgBouncer mode transaction et encodages legacy
  connection: poolCfg.startupTimeoutsEnabled
    ? {
        application_name: 'scodi-api',
        statement_timeout: poolCfg.statementTimeoutMs,
        idle_in_transaction_session_timeout: poolCfg.idleInTransactionTimeoutMs,
      }
    : {
        application_name: 'scodi-api',
      },
  transform: {
    undefined: null, // Convertir undefined en null
  },
});

// Export du client postgres.js partagé (évite la création de pools secondaires max:1 dans les routeurs)
export const sqlClient = client;

// Tester la connexion au démarrage
(async () => {
  try {
    await client`SELECT 1 as test`;
    console.log("✅ Connexion PostgreSQL établie avec succès");
  } catch (error: any) {
    console.error("❌ Erreur de connexion PostgreSQL:", error.message);
    console.error("\n⚠️  Vérifiez que :");
    console.error("   1. PostgreSQL est démarré");
    console.error("   2. Les paramètres dans db-config.json sont corrects");
    console.error(`   3. La base de données existe : ${connectionString.split('/').pop()?.split('?')[0]}`);
    console.error(`\n📁 Fichier de configuration : ${getConfigFilePath()}`);
  }
})();

// Drizzle ORM instance (utilisé ailleurs dans le projet)
export const db = drizzle(client, { schema });

// Interface de compatibilité de type "pg.Pool" pour les contrôleurs existants qui appellent db.query(sql, params)
export const pg = {
  query: async (text: string, params?: any[]) => {
    // La lib 'postgres' accepte un SQL + tableau de paramètres via .unsafe
    // Normalise les instances Date en chaîne ISO (postgres.js unsafe rejette les objets Date bruts)
    const normalizedParams = Array.isArray(params)
      ? params.map((p) => (p instanceof Date ? p.toISOString() : p))
      : params;
    const rows = await client.unsafe(text, normalizedParams as any);
    return { rows } as { rows: any[] };
  },
};