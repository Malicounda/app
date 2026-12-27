// Tables Drizzle complementaires Chasse, Amodiataires et Archives (7 tables alignees sur scodi_prod).
// Fichier genere depuis l'introspection lecture seule de scodi_prod (zero modification SQL).
// Re-exporte automatiquement par shared/schema.ts pour eviter tout cycle ESM.
import { sql } from "drizzle-orm";
import { bigint, boolean, date, integer, jsonb, numeric, pgTable, primaryKey, serial, text, timestamp, unique, varchar } from "drizzle-orm/pg-core";

export const amodiataireGroupMessages = pgTable("amodiataire_group_messages", {
  id: serial("id").primaryKey().notNull(),
  roomKey: text("room_key").notNull(),
  roomType: varchar("room_type", { length: 24 }).notNull(),
  roomLabel: text("room_label").notNull(),
  senderId: integer("sender_id").notNull(),
  senderName: text("sender_name").notNull(),
  senderRole: text("sender_role").notNull(),
  content: text("content").notNull(),
  attachments: jsonb("attachments").default(sql`'[]'::jsonb`).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
});

export const amodiataireGroupReads = pgTable("amodiataire_group_reads", {
  roomKey: text("room_key").notNull(),
  userId: integer("user_id").notNull(),
  lastReadAt: timestamp("last_read_at", { mode: "string" }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.roomKey, table.userId] }),
]);

export const campaignHealthSnapshots = pgTable("campaign_health_snapshots", {
  id: serial("id").primaryKey().notNull(),
  label: text("label").notNull(),
  phase: varchar("phase", { length: 24 }).default('manual').notNull(),
  source: varchar("source", { length: 16 }).default('manual').notNull(),
  campaignId: integer("campaign_id"),
  campaignYear: text("campaign_year"),
  campaignStartDate: date("campaign_start_date"),
  campaignEndDate: date("campaign_end_date"),
  createdByUserId: integer("created_by_user_id"),
  activeSessionsTotal: integer("active_sessions_total").default(0).notNull(),
  activeSessionsActive: integer("active_sessions_active").default(0).notNull(),
  activeSessionsInactive: integer("active_sessions_inactive").default(0).notNull(),
  activeSessionsPurgable30d: integer("active_sessions_purgable_30d").default(0).notNull(),
  httpSessionsTotal: integer("http_sessions_total").default(0).notNull(),
  httpSessionsActive: integer("http_sessions_active").default(0).notNull(),
  httpSessionsExpired: integer("http_sessions_expired").default(0).notNull(),
  pgMaxConnections: integer("pg_max_connections").default(0).notNull(),
  pgTotalConnections: integer("pg_total_connections").default(0).notNull(),
  pgActiveConnections: integer("pg_active_connections").default(0).notNull(),
  pgIdleConnections: integer("pg_idle_connections").default(0).notNull(),
  pgIdleInTx: integer("pg_idle_in_tx").default(0).notNull(),
  pgUsagePercent: numeric("pg_usage_percent", { precision: 5, scale: 2 }).default('0').notNull(),
  metricsJson: jsonb("metrics_json"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

export const chasseArchivesHistoriques = pgTable("chasse_archives_historiques", {
  year: integer("year").primaryKey().notNull(),
  campaignLabel: text("campaign_label").notNull(),
  huntersTouristes: integer("hunters_touristes"),
  huntersResidentsCoutumiers: integer("hunters_residents_coutumiers"),
  huntersTotal: integer("hunters_total"),
  permitsTouristes: integer("permits_touristes"),
  permitsResidents: integer("permits_residents"),
  permitsCoutumiers: integer("permits_coutumiers"),
  permitsTotal: integer("permits_total"),
  prelevCanards: integer("prelev_canards"),
  prelevColumbides: integer("prelev_columbides"),
  prelevFrancolins: integer("prelev_francolins"),
  prelevGangas: integer("prelev_gangas"),
  prelevPhacocheres: integer("prelev_phacocheres"),
  prelevPintades: integer("prelev_pintades"),
  prelevTotal: integer("prelev_total"),
  falemeQuota: integer("faleme_quota"),
  falemeExecute: integer("faleme_execute"),
  falemeTauxPct: numeric("faleme_taux_pct", { precision: 6, scale: 2 }),
  recettesFcfa: bigint("recettes_fcfa", { mode: "number" }),
  source: text("source").default('DEFCCS'),
  notes: text("notes"),
  updatedBy: integer("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  recettesPermisFcfa: bigint("recettes_permis_fcfa", { mode: "number" }),
  recettesPermisPetiteChasseFcfa: bigint("recettes_permis_petite_chasse_fcfa", { mode: "number" }),
  recettesPermisGibierEauFcfa: bigint("recettes_permis_gibier_eau_fcfa", { mode: "number" }),
  recettesPermisGrandeChasseFcfa: bigint("recettes_permis_grande_chasse_fcfa", { mode: "number" }),
  recettesTaxesAbattageFcfa: bigint("recettes_taxes_abattage_fcfa", { mode: "number" }),
  recettesAmodiationFcfa: bigint("recettes_amodiation_fcfa", { mode: "number" }),
  recettesLicenceAmodiationFcfa: bigint("recettes_licence_amodiation_fcfa", { mode: "number" }),
  recettesTaxeAmodiationFcfa: bigint("recettes_taxe_amodiation_fcfa", { mode: "number" }),
  recettesAutresRedevancesFcfa: bigint("recettes_autres_redevances_fcfa", { mode: "number" }),
  recettesContentieuxFcfa: bigint("recettes_contentieux_fcfa", { mode: "number" }),
  recettesLignesJson: jsonb("recettes_lignes_json").default(sql`'[]'::jsonb`).notNull(),
});

export const chasseArchivesPressionRegionale = pgTable("chasse_archives_pression_regionale", {
  id: serial("id").primaryKey().notNull(),
  year: integer("year").notNull(),
  campaignLabel: text("campaign_label").notNull(),
  region: text("region").notNull(),
  speciesName: text("species_name").notNull(),
  category: text("category").default('petite_chasse').notNull(),
  quantity: integer("quantity").default(0).notNull(),
  source: text("source").default('DEFCCS'),
  updatedBy: integer("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("chasse_archives_pression_regionale_year_region_species_name_key").on(table.year, table.region, table.speciesName),
]);

export const hunterAutovalidationRules = pgTable("hunter_autovalidation_rules", {
  id: serial("id").primaryKey().notNull(),
  scopeType: varchar("scope_type", { length: 24 }).notNull(),
  mode: varchar("mode", { length: 24 }),
  enabled: boolean("enabled").default(true).notNull(),
  region: varchar("region", { length: 120 }),
  departement: varchar("departement", { length: 120 }),
  commune: varchar("commune", { length: 120 }),
  userId: integer("user_id"),
  createdBy: integer("created_by"),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
});

export const hunterDossierVerifications = pgTable("hunter_dossier_verifications", {
  hunterId: integer("hunter_id").primaryKey().notNull(),
  status: varchar("status", { length: 32 }).default('pending').notNull(),
  invalidatedDocs: jsonb("invalidated_docs").default(sql`'[]'::jsonb`).notNull(),
  reason: text("reason"),
  reviewedBy: integer("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { mode: "string" }),
  campaignYear: varchar("campaign_year", { length: 32 }),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
});
