// Tables Drizzle infrastructure, SIG, securite terminaux, sessions et VPS (9 tables alignees sur scodi_prod).
// Fichier genere depuis l'introspection lecture seule de scodi_prod (zero modification SQL).
// Re-exporte automatiquement par shared/schema.ts pour eviter tout cycle ESM.
import { sql } from "drizzle-orm";
import { bigserial, boolean, customType, date, integer, json, jsonb, numeric, pgTable, serial, text, timestamp, unique, varchar } from "drizzle-orm/pg-core";

const geometry4326 = customType<{ data: string; driverData: string }>({
  dataType() {
    return "geometry(Geometry,4326)";
  },
});

export const allowedClientBuilds = pgTable("allowed_client_builds", {
  id: serial("id").primaryKey().notNull(),
  clientType: varchar("client_type", { length: 24 }).notNull(),
  appChannel: varchar("app_channel", { length: 48 }).default('all').notNull(),
  versionLabel: varchar("version_label", { length: 80 }).notNull(),
  signatureHash: varchar("signature_hash", { length: 128 }).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  deprecatedAt: timestamp("deprecated_at", { mode: "string" }),
  notes: text("notes"),
  registeredByUserId: integer("registered_by_user_id"), // FK -> users.id (ON DELETE SET NULL)
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("uq_allowed_client_builds_type_hash").on(table.clientType, table.signatureHash),
]);

export const deviceSecurityAuditLogs = pgTable("device_security_audit_logs", {
  id: bigserial("id", { mode: "number" }).primaryKey().notNull(),
  userId: integer("user_id"), // FK -> users.id (ON DELETE SET NULL)
  username: varchar("username", { length: 120 }),
  action: varchar("action", { length: 80 }).notNull(),
  severity: varchar("severity", { length: 16 }).default('info').notNull(),
  clientType: varchar("client_type", { length: 24 }),
  deviceType: varchar("device_type", { length: 32 }),
  deviceUuid: varchar("device_uuid", { length: 255 }),
  uuidSource: varchar("uuid_source", { length: 32 }),
  ipAddress: varchar("ip_address", { length: 80 }),
  details: jsonb("details"),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
});

export const deviceSecuritySettings = pgTable("device_security_settings", {
  id: integer("id").primaryKey().notNull(),
  enforceDevicePolicy: boolean("enforce_device_policy").default(false).notNull(),
  emulatorDetectionMode: varchar("emulator_detection_mode", { length: 24 }).default('CALIBRATION').notNull(),
  emulatorScoreThreshold: integer("emulator_score_threshold").default(60).notNull(),
  calibrationStartedAt: timestamp("calibration_started_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
  updatedByUserId: integer("updated_by_user_id"), // FK -> users.id (ON DELETE SET NULL)
});

export const navMenuRules = pgTable("nav_menu_rules", {
  id: serial("id").primaryKey().notNull(),
  targetType: text("target_type").default('ROLE').notNull(),
  targetRole: text("target_role"),
  targetUserId: integer("target_user_id"), // FK -> users.id (ON DELETE CASCADE)
  pageKey: text("page_key").notNull(),
  isEnabled: boolean("is_enabled").default(true).notNull(),
  updatedByUserId: integer("updated_by_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: serial("id").primaryKey().notNull(),
  userId: integer("user_id").notNull(), // FK -> users.id (ON DELETE CASCADE)
  email: text("email").notNull(),
  domain: text("domain").default('CHASSE').notNull(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").default(0).notNull(),
  maxAttempts: integer("max_attempts").default(5).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "string" }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true, mode: "string" }),
  ipAddress: text("ip_address"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

export const session = pgTable("session", {
  sid: varchar("sid").primaryKey().notNull(),
  sess: json("sess").notNull(),
  expire: timestamp("expire", { precision: 6, mode: "string" }).notNull(),
});

export const sigWorkLayers = pgTable("sig_work_layers", {
  id: serial("id").primaryKey().notNull(),
  ownerUserId: integer("owner_user_id"), // FK -> users.id (ON DELETE CASCADE)
  name: text("name").notNull(),
  sourceFormat: text("source_format").default('GEOJSON').notNull(),
  operationType: text("operation_type"),
  referenceLayerKey: text("reference_layer_key"),
  color: text("color").default('#dc2626').notNull(),
  fillOpacity: numeric("fill_opacity", { precision: 4, scale: 2 }).default('0.32').notNull(),
  labelField: text("label_field"),
  showLabels: boolean("show_labels").default(false).notNull(),
  isVisible: boolean("is_visible").default(true).notNull(),
  surfaceHa: numeric("surface_ha", { precision: 14, scale: 4 }).default('0').notNull(),
  perimeterKm: numeric("perimeter_km", { precision: 14, scale: 4 }).default('0').notNull(),
  featureCount: integer("feature_count").default(0).notNull(),
  geojson: jsonb("geojson").notNull(),
  geom: geometry4326("geom"),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
});

export const vpsInfraConfig = pgTable("vps_infra_config", {
  id: integer("id").default(1).primaryKey().notNull(),
  provider: varchar("provider", { length: 100 }).default('OVHcloud').notNull(),
  vpsName: varchar("vps_name", { length: 160 }).default('VPS SYSCoDi Production').notNull(),
  vpsPlan: varchar("vps_plan", { length: 160 }).default('OVHcloud VPS').notNull(),
  vpsIp: varchar("vps_ip", { length: 64 }).default('51.161.161.181').notNull(),
  sshPort: integer("ssh_port").default(22).notNull(),
  sshUser: varchar("ssh_user", { length: 64 }).default('ubuntu').notNull(),
  sshPasswordEnc: text("ssh_password_enc"),
  sshKeyLabel: varchar("ssh_key_label", { length: 160 }).default('id_ed25519_scodi_vps').notNull(),
  panelUrl: varchar("panel_url", { length: 255 }).default('https://www.ovh.com/manager/').notNull(),
  panelUsername: varchar("panel_username", { length: 160 }),
  panelPasswordEnc: text("panel_password_enc"),
  allocatedDiskGb: numeric("allocated_disk_gb", { precision: 10, scale: 2 }),
  allocatedRamGb: numeric("allocated_ram_gb", { precision: 10, scale: 2 }),
  domainName: varchar("domain_name", { length: 160 }).default('syscodi.org').notNull(),
  domainRegistrar: varchar("domain_registrar", { length: 100 }).default('OVHcloud').notNull(),
  domainExpiresAt: date("domain_expires_at"),
  domainAutoRenew: boolean("domain_auto_renew").default(true).notNull(),
  subscriptions: jsonb("subscriptions").default(sql`'[]'::jsonb`).notNull(),
  notes: text("notes"),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  updatedBy: integer("updated_by"),
});

export const vpsUsageSnapshots = pgTable("vps_usage_snapshots", {
  id: bigserial("id", { mode: "number" }).primaryKey().notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  diskTotalGb: numeric("disk_total_gb", { precision: 10, scale: 2 }).default('0').notNull(),
  diskUsedGb: numeric("disk_used_gb", { precision: 10, scale: 2 }).default('0').notNull(),
  diskFreeGb: numeric("disk_free_gb", { precision: 10, scale: 2 }).default('0').notNull(),
  dbSizeGb: numeric("db_size_gb", { precision: 10, scale: 4 }).default('0').notNull(),
  ramTotalMb: integer("ram_total_mb").default(0).notNull(),
  ramUsedMb: integer("ram_used_mb").default(0).notNull(),
  cpuLoad1m: numeric("cpu_load_1m", { precision: 6, scale: 2 }).default('0').notNull(),
  uploadsSizeGb: numeric("uploads_size_gb", { precision: 10, scale: 4 }).default('0').notNull(),
});
