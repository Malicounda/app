// Tables Drizzle de la passerelle API Partenaires et methodes de paiement (9 tables alignees sur scodi_prod).
// Fichier genere depuis l'introspection lecture seule de scodi_prod (zero modification SQL).
// Re-exporte automatiquement par shared/schema.ts pour eviter tout cycle ESM.
import { sql } from "drizzle-orm";
import { bigint, bigserial, boolean, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, unique, varchar } from "drizzle-orm/pg-core";

export const apiPartnerAccessLogs = pgTable("api_partner_access_logs", {
  id: bigserial("id", { mode: "number" }).primaryKey().notNull(),
  appId: integer("app_id"),
  appName: text("app_name"),
  keyId: integer("key_id"),
  keyPrefix: text("key_prefix"),
  userId: integer("user_id"),
  userRole: text("user_role"),
  domain: text("domain"),
  moduleKey: text("module_key"),
  operation: text("operation"),
  method: text("method").notNull(),
  path: text("path").notNull(),
  statusCode: integer("status_code").notNull(),
  allowed: boolean("allowed").default(false).notNull(),
  denialReason: text("denial_reason"),
  exposedFields: jsonb("exposed_fields").default(sql`'[]'::jsonb`).notNull(),
  blockedFields: jsonb("blocked_fields").default(sql`'[]'::jsonb`).notNull(),
  ipAddress: text("ip_address"),
  durationMs: integer("duration_ms").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  partnerPhone: text("partner_phone"),
});

export const apiPartnerApps = pgTable("api_partner_apps", {
  id: serial("id").primaryKey().notNull(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  clientType: text("client_type").default('partner').notNull(),
  organization: text("organization"),
  description: text("description"),
  status: text("status").default('active').notNull(),
  requireUserContext: boolean("require_user_context").default(false).notNull(),
  rateLimitPerMin: integer("rate_limit_per_min").default(120).notNull(),
  allowedDomains: jsonb("allowed_domains").default(sql`'[]'::jsonb`).notNull(),
  permissions: jsonb("permissions").default(sql`'{}'::jsonb`).notNull(),
  superadminRestrictions: jsonb("superadmin_restrictions").default(sql`'{"readOnly": true, "blockedFields": ["idNumber", "phone", "email", "address", "password"]}'::jsonb`).notNull(),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("api_partner_apps_slug_key").on(table.slug),
]);

export const apiPartnerKeys = pgTable("api_partner_keys", {
  id: serial("id").primaryKey().notNull(),
  appId: integer("app_id").notNull().references(() => apiPartnerApps.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  keyPrefix: text("key_prefix").notNull(),
  keyHash: text("key_hash").notNull(),
  status: text("status").default('active').notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "string" }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: "string" }),
  lastUsedIp: text("last_used_ip"),
  revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "string" }),
  revokedReason: text("revoked_reason"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  keyEncrypted: text("key_encrypted"),
  pinEncrypted: text("pin_encrypted"),
  pinEnabled: boolean("pin_enabled").default(false).notNull(),
  billingMode: text("billing_mode").default('exempt').notNull(),
  subscriptionStatus: text("subscription_status").default('active').notNull(),
  currentPlanCode: text("current_plan_code"),
  lastPaidAt: timestamp("last_paid_at", { withTimezone: true, mode: "string" }),
  allowedPhones: jsonb("allowed_phones").default(sql`'[]'::jsonb`).notNull(),
  requireDeviceApproval: boolean("require_device_approval").default(false).notNull(),
  allowedContacts: jsonb("allowed_contacts").default(sql`'[]'::jsonb`).notNull(),
}, (table) => [
  unique("api_partner_keys_key_hash_key").on(table.keyHash),
]);

export const apiPartnerDevices = pgTable("api_partner_devices", {
  id: serial("id").primaryKey().notNull(),
  keyId: integer("key_id").notNull().references(() => apiPartnerKeys.id, { onDelete: "cascade" }),
  phoneNormalized: text("phone_normalized").notNull(),
  deviceId: text("device_id").notNull(),
  deviceLabel: text("device_label").default('Appareil inconnu').notNull(),
  ipAddress: text("ip_address"),
  status: text("status").default('pending').notNull(),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true, mode: "string" }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("api_partner_devices_key_id_phone_normalized_device_id_key").on(table.keyId, table.phoneNormalized, table.deviceId),
]);

export const apiPartnerMessages = pgTable("api_partner_messages", {
  id: serial("id").primaryKey().notNull(),
  appId: integer("app_id").notNull(),
  keyId: integer("key_id").notNull().references(() => apiPartnerKeys.id, { onDelete: "cascade" }),
  partnerIdentifier: text("partner_identifier").notNull(),
  partnerName: text("partner_name"),
  senderType: varchar("sender_type", { length: 20 }).notNull(),
  messageText: text("message_text").notNull(),
  telegramMessageId: bigint("telegram_message_id", { mode: "number" }),
  readByPartner: boolean("read_by_partner").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

export const apiPartnerPayments = pgTable("api_partner_payments", {
  id: serial("id").primaryKey().notNull(),
  keyId: integer("key_id").notNull().references(() => apiPartnerKeys.id, { onDelete: "cascade" }),
  appId: integer("app_id").notNull().references(() => apiPartnerApps.id, { onDelete: "cascade" }),
  planCode: text("plan_code").notNull(),
  planName: text("plan_name").notNull(),
  durationMonths: integer("duration_months").notNull(),
  provider: text("provider").notNull(),
  verificationMode: text("verification_mode").default('manual_proof').notNull(),
  expectedAmountXof: integer("expected_amount_xof").notNull(),
  paidAmountXof: integer("paid_amount_xof"),
  currency: text("currency").default('XOF').notNull(),
  transactionRef: text("transaction_ref"),
  senderAccount: text("sender_account"),
  proofImageData: text("proof_image_data"),
  proofImageMime: text("proof_image_mime"),
  partnerNote: text("partner_note"),
  status: text("status").default('pending_review').notNull(),
  rawProviderPayload: jsonb("raw_provider_payload"),
  reviewedBy: integer("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: "string" }),
  rejectionReason: text("rejection_reason"),
  appliedExpiresFrom: timestamp("applied_expires_from", { withTimezone: true, mode: "string" }),
  appliedExpiresTo: timestamp("applied_expires_to", { withTimezone: true, mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

export const apiPartnerPlans = pgTable("api_partner_plans", {
  id: serial("id").primaryKey().notNull(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  durationMonths: integer("duration_months").notNull(),
  amountXof: integer("amount_xof").notNull(),
  currency: text("currency").default('XOF').notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("api_partner_plans_code_key").on(table.code),
]);

export const apiPartnerSessions = pgTable("api_partner_sessions", {
  keyId: integer("key_id").notNull().references(() => apiPartnerKeys.id, { onDelete: "cascade" }),
  phoneNormalized: text("phone_normalized").notNull(),
  sessionToken: text("session_token").notNull(),
  deviceId: text("device_id"),
  deviceLabel: text("device_label"),
  ipAddress: text("ip_address"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.keyId, table.phoneNormalized] }),
]);

export const apiPaymentMethods = pgTable("api_payment_methods", {
  id: serial("id").primaryKey().notNull(),
  provider: text("provider").notNull(),
  displayName: text("display_name").notNull(),
  isEnabled: boolean("is_enabled").default(true).notNull(),
  defaultPaymentUrl: text("default_payment_url"),
  planPaymentUrls: jsonb("plan_payment_urls").default(sql`'{}'::jsonb`).notNull(),
  paymentAlias: text("payment_alias"),
  aliasLabel: text("alias_label"),
  instructions: text("instructions"),
  qrImageData: text("qr_image_data"),
  qrImageMime: text("qr_image_mime"),
  qrUpdatedAt: timestamp("qr_updated_at", { withTimezone: true, mode: "string" }),
  apiMode: text("api_mode").default('manual').notNull(),
  updatedBy: integer("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("api_payment_methods_provider_key").on(table.provider),
]);
