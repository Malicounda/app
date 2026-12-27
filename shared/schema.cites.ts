// Tables Drizzle du module e-CITES (19 tables alignees sur scodi_prod).
// Fichier genere depuis l'introspection lecture seule de scodi_prod (zero modification SQL).
// Re-exporte automatiquement par shared/schema.ts pour eviter tout cycle ESM.
import { sql } from "drizzle-orm";
import { boolean, date, integer, jsonb, numeric, pgTable, serial, text, timestamp, unique } from "drizzle-orm/pg-core";

export const citesBorderPosts = pgTable("cites_border_posts", {
  id: serial("id").primaryKey().notNull(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  postType: text("post_type").default('AEROPORT').notNull(),
  region: text("region"),
  address: text("address"),
  isDefault: boolean("is_default").default(false).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("cites_border_posts_code_key").on(table.code),
]);

export const citesAgentRoles = pgTable("cites_agent_roles", {
  id: serial("id").primaryKey().notNull(),
  userId: integer("user_id").notNull(), // FK -> users.id (ON DELETE CASCADE)
  citesRole: text("cites_role").notNull(),
  borderPostId: integer("border_post_id").references(() => citesBorderPosts.id, { onDelete: "set null" }),
  isActive: boolean("is_active").default(true).notNull(),
  notes: text("notes"),
  updatedByUserId: integer("updated_by_user_id"), // FK -> users.id (ON DELETE SET NULL)
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
  gradeOverride: text("grade_override"),
  signatureImageData: text("signature_image_data"),
  stampImageData: text("stamp_image_data"),
}, (table) => [
  unique("cites_agent_roles_user_id_key").on(table.userId),
]);

export const citesAlertCategories = pgTable("cites_alert_categories", {
  id: serial("id").primaryKey().notNull(),
  code: text("code").notNull(),
  label: text("label").notNull(),
  severity: text("severity").default('HIGH').notNull(),
  description: text("description"),
  sortOrder: integer("sort_order").default(10).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("cites_alert_categories_code_key").on(table.code),
]);

export const citesSignatories = pgTable("cites_signatories", {
  id: serial("id").primaryKey().notNull(),
  userId: integer("user_id"), // FK -> users.id (ON DELETE SET NULL)
  fullName: text("full_name").notNull(),
  title: text("title").notNull(),
  authorityName: text("authority_name").default('Direction des Eaux, Forêts, Chasses et de la Conservation des Sols (DEFCCS)').notNull(),
  signatureImageData: text("signature_image_data"),
  stampImageData: text("stamp_image_data"),
  citesNotificationRef: text("cites_notification_ref"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
});

export const citesPermits = pgTable("cites_permits", {
  id: serial("id").primaryKey().notNull(),
  requestNumber: text("request_number").notNull(),
  permitNumber: text("permit_number"),
  verificationToken: text("verification_token").notNull(),
  status: text("status").default('DRAFT').notNull(),
  submissionChannel: text("submission_channel").default('PORTAL').notNull(),
  applicantUserId: integer("applicant_user_id"), // FK -> users.id (ON DELETE SET NULL)
  assignedInstructorId: integer("assigned_instructor_id"), // FK -> users.id (ON DELETE SET NULL)
  linkedHunterId: integer("linked_hunter_id"), // FK -> hunters.id (ON DELETE SET NULL)
  permitType: text("permit_type").notNull(),
  otherPermitType: text("other_permit_type"),
  validUntil: date("valid_until"),
  importerName: text("importer_name").notNull(),
  importerAddress: text("importer_address").notNull(),
  importerCountry: text("importer_country").notNull(),
  importerEmail: text("importer_email"),
  importerPhone: text("importer_phone"),
  exporterName: text("exporter_name").notNull(),
  exporterAddress: text("exporter_address").notNull(),
  exporterCountry: text("exporter_country").default('Sénégal').notNull(),
  exporterEmail: text("exporter_email"),
  exporterPhone: text("exporter_phone"),
  specialConditions: text("special_conditions"),
  purposeCode: text("purpose_code").default('T').notNull(),
  securityStampNumber: text("security_stamp_number"),
  managementAuthorityName: text("management_authority_name").default('République du Sénégal - DEFCCS (Organe de gestion CITES)').notNull(),
  managementAuthorityAddress: text("management_authority_address").default('Parc Forestier et Zoologique de Hann, BP 1831, Dakar, Sénégal - Tél: +221 33 831 01 01').notNull(),
  scientificOpinion: text("scientific_opinion").default('NOT_REQUIRED').notNull(),
  scientificNotes: text("scientific_notes"),
  scientificReviewedBy: text("scientific_reviewed_by"),
  scientificReviewedAt: timestamp("scientific_reviewed_at", { mode: "string" }),
  issuePlace: text("issue_place").default('Dakar'),
  issuedAt: timestamp("issued_at", { mode: "string" }),
  signatoryId: integer("signatory_id").references(() => citesSignatories.id, { onDelete: "set null" }),
  signatoryNameSnapshot: text("signatory_name_snapshot"),
  signatoryTitleSnapshot: text("signatory_title_snapshot"),
  signatureImageSnapshot: text("signature_image_snapshot"),
  stampImageSnapshot: text("stamp_image_snapshot"),
  documentHash: text("document_hash"),
  signatureHmac: text("signature_hmac"),
  complementRequestNote: text("complement_request_note"),
  rejectionReason: text("rejection_reason"),
  cancelledReason: text("cancelled_reason"),
  cancelledAt: timestamp("cancelled_at", { mode: "string" }),
  cancelledByName: text("cancelled_by_name"),
  endorsedAt: timestamp("endorsed_at", { mode: "string" }),
  endorsedByUserId: integer("endorsed_by_user_id"), // FK -> users.id (ON DELETE SET NULL)
  endorsedByName: text("endorsed_by_name"),
  borderPostId: integer("border_post_id").references(() => citesBorderPosts.id, { onDelete: "set null" }),
  borderPostNameSnapshot: text("border_post_name_snapshot"),
  endorsementNotes: text("endorsement_notes"),
  billOfLadingNumber: text("bill_of_lading_number"),
  postEndorsementHash: text("post_endorsement_hash"),
  postEndorsementHmac: text("post_endorsement_hmac"),
  createdByUserId: integer("created_by_user_id"), // FK -> users.id (ON DELETE SET NULL)
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
  endorsementSignatureSnapshot: text("endorsement_signature_snapshot"),
  endorsementStampSnapshot: text("endorsement_stamp_snapshot"),
  fluxCategory: text("flux_category").default('CITES').notNull(),
  externalPermitNumber: text("external_permit_number"),
  isExternalImport: boolean("is_external_import").default(false).notNull(),
}, (table) => [
  unique("cites_permits_permit_number_key").on(table.permitNumber),
  unique("cites_permits_request_number_key").on(table.requestNumber),
  unique("cites_permits_verification_token_key").on(table.verificationToken),
]);

export const citesAlerts = pgTable("cites_alerts", {
  id: serial("id").primaryKey().notNull(),
  categoryCode: text("category_code").notNull(),
  severity: text("severity").default('HIGH').notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  permitId: integer("permit_id").references(() => citesPermits.id, { onDelete: "set null" }),
  permitReference: text("permit_reference"),
  borderPostId: integer("border_post_id").references(() => citesBorderPosts.id, { onDelete: "set null" }),
  borderPostName: text("border_post_name"),
  status: text("status").default('OPEN').notNull(),
  createdByUserId: integer("created_by_user_id"), // FK -> users.id (ON DELETE SET NULL)
  createdByName: text("created_by_name"),
  resolutionNote: text("resolution_note"),
  resolvedByName: text("resolved_by_name"),
  resolvedAt: timestamp("resolved_at", { mode: "string" }),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
});

export const citesApplicantTypes = pgTable("cites_applicant_types", {
  id: serial("id").primaryKey().notNull(),
  code: text("code").notNull(),
  label: text("label").notNull(),
  requiresOrganization: boolean("requires_organization").default(false).notNull(),
  organizationFieldMode: text("organization_field_mode").default('DISABLED').notNull(),
  organizationLabel: text("organization_label"),
  extraFieldMode: text("extra_field_mode").default('NONE').notNull(),
  extraFieldLabel: text("extra_field_label"),
  sortOrder: integer("sort_order").default(10).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("cites_applicant_types_code_key").on(table.code),
]);

export const citesApplicants = pgTable("cites_applicants", {
  id: serial("id").primaryKey().notNull(),
  userId: integer("user_id").notNull(), // FK -> users.id (ON DELETE CASCADE)
  applicantType: text("applicant_type").default('PARTICULIER').notNull(),
  organizationName: text("organization_name"),
  nineaOrRc: text("ninea_or_rc"),
  idDocumentType: text("id_document_type"),
  idDocumentNumber: text("id_document_number"),
  address: text("address"),
  city: text("city"),
  country: text("country").default('Sénégal').notNull(),
  phone: text("phone"),
  email: text("email"),
  linkedHunterId: integer("linked_hunter_id"), // FK -> hunters.id (ON DELETE SET NULL)
  isVerified: boolean("is_verified").default(false).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
  idDocumentExpiryDate: date("id_document_expiry_date"),
  idDocumentFrontData: text("id_document_front_data"),
  idDocumentBackData: text("id_document_back_data"),
}, (table) => [
  unique("cites_applicants_user_id_key").on(table.userId),
]);

export const citesAttachments = pgTable("cites_attachments", {
  id: serial("id").primaryKey().notNull(),
  permitId: integer("permit_id").notNull().references(() => citesPermits.id, { onDelete: "cascade" }),
  docType: text("doc_type").default('JUSTIFICATIF').notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").default(0).notNull(),
  fileData: text("file_data").notNull(),
  uploadedByUserId: integer("uploaded_by_user_id"), // FK -> users.id (ON DELETE SET NULL)
  uploadedByName: text("uploaded_by_name"),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
});

export const citesEmailOtps = pgTable("cites_email_otps", {
  id: serial("id").primaryKey().notNull(),
  challengeToken: text("challenge_token").notNull(),
  purpose: text("purpose").notNull(),
  email: text("email").notNull(),
  userId: integer("user_id"), // FK -> users.id (ON DELETE CASCADE)
  codeHash: text("code_hash").notNull(),
  payload: jsonb("payload").default(sql`'{}'::jsonb`).notNull(),
  attempts: integer("attempts").default(0).notNull(),
  verifiedAt: timestamp("verified_at", { mode: "string" }),
  consumedAt: timestamp("consumed_at", { mode: "string" }),
  lastSentAt: timestamp("last_sent_at", { mode: "string" }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  ipAddress: text("ip_address"),
}, (table) => [
  unique("cites_email_otps_challenge_token_key").on(table.challengeToken),
]);

export const citesEvents = pgTable("cites_events", {
  id: serial("id").primaryKey().notNull(),
  permitId: integer("permit_id").references(() => citesPermits.id, { onDelete: "cascade" }),
  eventType: text("event_type").notNull(),
  actorUserId: integer("actor_user_id"), // FK -> users.id (ON DELETE SET NULL)
  actorName: text("actor_name"),
  actorRole: text("actor_role"),
  borderPostName: text("border_post_name"),
  details: jsonb("details").default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
});

export const citesSpecies = pgTable("cites_species", {
  id: serial("id").primaryKey().notNull(),
  scientificName: text("scientific_name").notNull(),
  commonNameFr: text("common_name_fr").notNull(),
  commonNameEn: text("common_name_en"),
  kingdom: text("kingdom").default('FAUNA').notNull(),
  taxonomicGroup: text("taxonomic_group"),
  appendix: text("appendix").notNull(),
  senegalQuotaAnnual: integer("senegal_quota_annual"),
  speciesPlusId: text("species_plus_id"),
  notes: text("notes"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("cites_species_scientific_name_key").on(table.scientificName),
]);

export const citesPermitItems = pgTable("cites_permit_items", {
  id: serial("id").primaryKey().notNull(),
  permitId: integer("permit_id").notNull().references(() => citesPermits.id, { onDelete: "cascade" }),
  blockLabel: text("block_label").default('A').notNull(),
  citesSpeciesId: integer("cites_species_id").references(() => citesSpecies.id, { onDelete: "set null" }),
  declaredLabel: text("declared_label"),
  declaredOrigin: text("declared_origin"),
  scientificName: text("scientific_name"),
  commonName: text("common_name"),
  description: text("description").notNull(),
  appendix: text("appendix"),
  sourceCode: text("source_code"),
  quantityAuthorized: numeric("quantity_authorized", { precision: 12, scale: 3 }).notNull(),
  unit: text("unit").default('spécimens').notNull(),
  annualExportedTotal: numeric("annual_exported_total", { precision: 12, scale: 3 }),
  annualQuota: numeric("annual_quota", { precision: 12, scale: 3 }),
  originCountry: text("origin_country"),
  originPermitNumber: text("origin_permit_number"),
  originPermitDate: date("origin_permit_date"),
  lastReexportCountry: text("last_reexport_country"),
  lastReexportCertNumber: text("last_reexport_cert_number"),
  lastReexportCertDate: date("last_reexport_cert_date"),
  quantityEndorsed: numeric("quantity_endorsed", { precision: 12, scale: 3 }),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
});

export const citesPermitTypes = pgTable("cites_permit_types", {
  id: serial("id").primaryKey().notNull(),
  code: text("code").notNull(),
  label: text("label").notNull(),
  enLabel: text("en_label"),
  prefix: text("prefix").default('CRT').notNull(),
  maxMonths: integer("max_months").default(6).notNull(),
  sortOrder: integer("sort_order").default(10).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("cites_permit_types_code_key").on(table.code),
]);

export const citesProducts = pgTable("cites_products", {
  id: serial("id").primaryKey().notNull(),
  fluxCategory: text("flux_category").notNull(),
  code: text("code").notNull(),
  label: text("label").notNull(),
  scientificName: text("scientific_name"),
  defaultUnit: text("default_unit").default('kg').notNull(),
  categoryGroup: text("category_group"),
  notes: text("notes"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("cites_products_code_key").on(table.code),
]);

export const citesPurposeCodes = pgTable("cites_purpose_codes", {
  id: serial("id").primaryKey().notNull(),
  code: text("code").notNull(),
  label: text("label").notNull(),
  enLabel: text("en_label"),
  sortOrder: integer("sort_order").default(10).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("cites_purpose_codes_code_key").on(table.code),
]);

export const citesReferenceItems = pgTable("cites_reference_items", {
  id: serial("id").primaryKey().notNull(),
  category: text("category").notNull(),
  code: text("code").notNull(),
  label: text("label").notNull(),
  meta: jsonb("meta").default(sql`'{}'::jsonb`).notNull(),
  sortOrder: integer("sort_order").default(10).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
}, (table) => [
  unique("cites_reference_items_category_code_key").on(table.category, table.code),
]);

export const citesSettings = pgTable("cites_settings", {
  id: integer("id").default(1).primaryKey().notNull(),
  republicName: text("republic_name").default('RÉPUBLIQUE DU SÉNÉGAL').notNull(),
  ministryName: text("ministry_name").default(sql`'Ministère de l''Environnement et de la Transition Écologique'::text`).notNull(),
  authorityName: text("authority_name").default('Direction des Eaux, Forêts, Chasses et de la Conservation des Sols (DEFCCS)').notNull(),
  shortAuthorityName: text("short_authority_name").default('DEFCCS - Organe de Gestion CITES Sénégal').notNull(),
  address: text("address").default('Parc Forestier et Zoologique de Hann, BP 1831, Dakar, Sénégal').notNull(),
  phone: text("phone").default('+221 33 831 01 01').notNull(),
  website: text("website").default('https://syscodi.org').notNull(),
  countryCode: text("country_code").default('SN').notNull(),
  defaultIssuePlace: text("default_issue_place").default('Dakar').notNull(),
  speciesPlusApiToken: text("species_plus_api_token"),
  updatedByUserId: integer("updated_by_user_id"), // FK -> users.id (ON DELETE SET NULL)
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
  qrVerifyBaseUrl: text("qr_verify_base_url"),
  applicantNotesMaxWords: integer("applicant_notes_max_words").default(100).notNull(),
  portalLogoData: text("portal_logo_data"),
  portalLogoSize: integer("portal_logo_size").default(56).notNull(),
  otpAnimationStyle: text("otp_animation_style").default('petals').notNull(),
  pdfTemplateConfig: jsonb("pdf_template_config"),
  citesNumberPattern: text("cites_number_pattern").default('{CC}-{YYYY}-{TYPE}-{SEQ:5}').notNull(),
  nonCitesNumberPattern: text("non_cites_number_pattern").default('{CC}-{CAT}-{YYYY}-{SEQ:5}').notNull(),
});

export const citesUserProfiles = pgTable("cites_user_profiles", {
  userId: integer("user_id").primaryKey().notNull(), // FK -> users.id (ON DELETE CASCADE)
  photoData: text("photo_data"),
  pendingPhotoData: text("pending_photo_data"),
  photoStatus: text("photo_status").default('NONE').notNull(),
  updatedAt: timestamp("updated_at", { mode: "string" }).defaultNow().notNull(),
});
