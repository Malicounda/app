import { hashPassword } from '../lib/passwordHash.js';
import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { db } from '../db.js';
import {
  buildCitesEpixXml,
  clampValidUntil,
  computeCitesSeal,
  ensureCitesTables,
  extractSqlRows,
  generateNextPermitNumber,
  generateNextRequestNumber,
  generateVerificationToken,
  verifyCitesSeal,
} from '../lib/citesBootstrap.js';
import { generateCitesOfficialPdfBuffer, type ServerCitesPdfVersion } from '../lib/citesOfficialPdfServer.js';
import { extractClientIp } from '../lib/clientIp.js';
import { checkDistributedRateLimit } from '../lib/redisClient.js';
import { getJwtSecret } from '../lib/securitySecrets.js';
import { revokeUserActiveSession } from '../lib/singleSession.js';
import { disconnectReplacedUserSockets } from '../lib/socketAuth.js';
import {
  isPasswordResetSmtpConfigured,
  resolvePasswordResetSmtpConfig,
  resolveSmtpConfig,
  sendPasswordChangedConfirmEmail,
} from '../utils/mailer.js';
import { isDomainPasswordResetAllowed, isDomainSelfRegistrationAllowed } from './domaines.controller.js';
import { detectClientChannel } from '../lib/clientChannel.js';
import { ensureNavMenuAndPasswordAuditSchema } from './navMenuRules.controller.js';
import {
  CITES_AGENT_ROLES,
  CITES_AUTHORITY_SENEGAL,
  CITES_CORE_STATUS_CODES,
  CITES_OTP_ANIMATION_IDS,
  CITES_REFERENCE_CATEGORIES,
  DEFAULT_CITES_NUMBER_PATTERN,
  DEFAULT_NON_CITES_NUMBER_PATTERN,
  countCitesWords,
  evaluateApplicantIdentityCompleteness,
  getLocalIsoDate,
  isCitesValidUntilAfterRequestDate,
  normalizeCitesPdfTemplateConfig,
  validateCitesComplianceRules,
  type CitesAgentRole,
  type CitesFluxCategory,
  type CitesPermitStatus,
  type CitesPermitType,
} from '../../shared/cites.js';

const CITES_FIELD_LABELS: Record<string, string> = {
  permitType: 'Case 1 - Type de permis',
  otherPermitType: 'Case 1 - Type de certificat',
  purposeCode: 'Case 5a - But de la transaction',
  validUntil: 'Case 2 - Échéance souhaitée',
  importerName: "Case 3 - Nom de l'importateur",
  importerAddress: "Case 3 - Adresse de l'importateur",
  importerCountry: "Case 3a - Pays d'importation",
  importerEmail: "Case 3 - Email de l'importateur",
  importerPhone: "Case 3 - Téléphone de l'importateur",
  exporterName: "Case 4 - Nom de l'exportateur",
  exporterAddress: "Case 4 - Adresse de l'exportateur",
  exporterCountry: "Case 4 - Pays d'exportation",
  exporterEmail: "Case 4 - Email de l'exportateur",
  exporterPhone: "Case 4 - Téléphone de l'exportateur",
  specialConditions: 'Case 5 - Conditions particulières',
  items: 'Spécimens (Cases 9 et 11)',
  declaredLabel: 'Appellation libre',
  declaredOrigin: 'Provenance estimée',
  scientificName: 'Cases 7/8 - Nom scientifique',
  commonName: 'Cases 7/8 - Nom commun',
  description: 'Case 9 - Description du spécimen',
  appendix: 'Case 10 - Annexe CITES',
  sourceCode: 'Case 10 - Code source',
  quantityAuthorized: 'Case 11 - Quantité',
  unit: 'Case 11 - Unité',
  originCountry: "Case 12 - Pays d'origine",
  originPermitNumber: "Case 12 - N° permis d'origine",
  lastReexportCountry: 'Case 12a - Pays de provenance',
  lastReexportCertNumber: 'Case 12a - N° certificat réexport',
};

function formatCitesZodError(error: z.ZodError): { message: string; missingFields: string[] } {
  const missingFields: string[] = [];
  const messages = error.issues.map((iss) => {
    const path = iss.path || [];
    const blockIdx = path[0] === 'items' && typeof path[1] === 'number' ? path[1] : null;
    const rawKey = String(blockIdx !== null ? path[2] || 'items' : path[0] || '');
    const fieldLabel = CITES_FIELD_LABELS[rawKey] || rawKey || 'Champ';
    const prefix = blockIdx !== null ? `Bloc ${BLOCK_LABELS[blockIdx] || blockIdx + 1} - ${fieldLabel}` : fieldLabel;
    if (!missingFields.includes(prefix)) missingFields.push(prefix);

    const rawMsg = iss.message || '';
    const isDefaultEnglish =
      rawMsg === 'Required' ||
      rawMsg.startsWith('Expected ') ||
      rawMsg.startsWith('Invalid ') ||
      rawMsg.startsWith('String must contain');
    if (!isDefaultEnglish && rawMsg) {
      return `${prefix} : ${rawMsg}`;
    }
    if (iss.code === 'invalid_type') {
      return `${prefix} : champ obligatoire manquant ou invalide.`;
    }
    if (iss.code === 'too_small') {
      return `${prefix} : valeur trop courte ou insuffisante.`;
    }
    return `${prefix} : valeur invalide.`;
  });
  const unique = Array.from(new Set(messages));
  const message =
    unique.length === 1
      ? unique[0]
      : `Veuillez corriger les champs suivants : ${unique.slice(0, 4).join(' • ')}${unique.length > 4 ? ` (+${unique.length - 4})` : ''}`;
  return { message, missingFields };
}

const BLOCK_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 Mo

const permitItemSchema = z.object({
  blockLabel: z.string().trim().max(4).optional(),
  citesSpeciesId: z.number().int().positive().nullable().optional(),
  declaredLabel: z.string().trim().max(200).nullable().optional(),
  declaredOrigin: z.string().trim().max(60).nullable().optional(),
  scientificName: z.string().trim().max(200).nullable().optional(),
  commonName: z.string().trim().max(200).nullable().optional(),
  description: z.string().trim().min(2, 'Description physique des spécimens requise (Case 9)').max(500),
  appendix: z.enum(['I', 'II', 'III']).nullable().optional(),
  sourceCode: z.enum(['W', 'R', 'D', 'A', 'C', 'F', 'U', 'I', 'O']).nullable().optional(),
  quantityAuthorized: z.coerce.number().positive('La quantité doit être supérieure à 0'),
  unit: z.string().trim().min(1).max(40).default('spécimens'),
  annualExportedTotal: z.coerce.number().min(0).nullable().optional(),
  annualQuota: z.coerce.number().min(0).nullable().optional(),
  originCountry: z.string().trim().max(120).nullable().optional(),
  originPermitNumber: z.string().trim().max(120).nullable().optional(),
  originPermitDate: z.string().trim().max(20).nullable().optional(),
  lastReexportCountry: z.string().trim().max(120).nullable().optional(),
  lastReexportCertNumber: z.string().trim().max(120).nullable().optional(),
  lastReexportCertDate: z.string().trim().max(20).nullable().optional(),
});

const draftPermitItemSchema = z.object({
  blockLabel: z.string().trim().min(1).max(8).optional(),
  citesSpeciesId: z.number().int().positive().nullable().optional(),
  declaredLabel: z.string().trim().max(200).nullable().optional(),
  declaredOrigin: z.string().trim().max(60).nullable().optional(),
  scientificName: z.string().trim().max(200).nullable().optional(),
  commonName: z.string().trim().max(200).nullable().optional(),
  description: z.string().trim().max(500).default(''),
  appendix: z.enum(['I', 'II', 'III']).nullable().optional(),
  sourceCode: z.enum(['W', 'R', 'D', 'A', 'C', 'F', 'U', 'I', 'O']).nullable().optional(),
  quantityAuthorized: z.coerce.number().positive().catch(1).default(1),
  unit: z.string().trim().min(1).max(40).catch('spécimens').default('spécimens'),
  annualExportedTotal: z.coerce.number().min(0).nullable().optional(),
  annualQuota: z.coerce.number().min(0).nullable().optional(),
  originCountry: z.string().trim().max(120).nullable().optional(),
  originPermitNumber: z.string().trim().max(120).nullable().optional(),
  originPermitDate: z.string().trim().max(20).nullable().optional(),
  lastReexportCountry: z.string().trim().max(120).nullable().optional(),
  lastReexportCertNumber: z.string().trim().max(120).nullable().optional(),
  lastReexportCertDate: z.string().trim().max(20).nullable().optional(),
});

const draftPermitSchema = z.object({
  permitType: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .transform((v) => v.toUpperCase())
    .default('EXPORT'),
  otherPermitType: z.string().trim().max(120).nullable().optional(),
  validUntil: z.string().trim().max(20).nullable().optional(),
  submissionChannel: z.enum(['PORTAL', 'COUNTER']).optional(),
  linkedHunterId: z.number().int().positive().nullable().optional(),
  importerName: z.string().trim().max(200).default(''),
  importerAddress: z.string().trim().max(400).default(''),
  importerCountry: z.string().trim().max(120).default(''),
  importerEmail: z.string().trim().max(200).nullable().optional(),
  importerPhone: z.string().trim().max(40).nullable().optional(),
  exporterName: z.string().trim().max(200).default(''),
  exporterAddress: z.string().trim().max(400).default(''),
  exporterCountry: z.string().trim().max(120).default('Sénégal'),
  exporterEmail: z.string().trim().max(200).nullable().optional(),
  exporterPhone: z.string().trim().max(40).nullable().optional(),
  specialConditions: z.string().trim().max(6000).nullable().optional(),
  purposeCode: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .transform((v) => v.toUpperCase())
    .default('T'),
  issuePlace: z.string().trim().max(120).optional(),
  submitImmediately: z.boolean().optional(),
  isAutoSave: z.boolean().optional(),
  items: z.array(draftPermitItemSchema).min(1).max(8).default([
    { description: '', quantityAuthorized: 1, unit: 'spécimens' },
  ]),
});

const createOrUpdatePermitSchema = z.object({
  permitType: z
    .string()
    .trim()
    .min(2, 'Type de permis requis (Case 1)')
    .max(40)
    .transform((v) => v.toUpperCase()),
  otherPermitType: z.string().trim().max(120).nullable().optional(),
  validUntil: z.string().trim().max(20).nullable().optional(),
  submissionChannel: z.enum(['PORTAL', 'COUNTER']).optional(),
  linkedHunterId: z.number().int().positive().nullable().optional(),
  importerName: z.string().trim().min(2, "Nom de l'importateur requis (Case 3)").max(200),
  importerAddress: z.string().trim().min(2, "Adresse de l'importateur requise (Case 3)").max(400),
  importerCountry: z.string().trim().min(2, "Pays d'importation requis (Case 3a)").max(120),
  importerEmail: z.string().trim().email('Email importateur invalide').or(z.literal('')).nullable().optional(),
  importerPhone: z.string().trim().max(40).nullable().optional(),
  exporterName: z.string().trim().min(2, "Nom de l'exportateur requis (Case 4)").max(200),
  exporterAddress: z.string().trim().min(2, "Adresse de l'exportateur requise (Case 4)").max(400),
  exporterCountry: z.string().trim().min(2, "Pays d'exportation requis (Case 4)").max(120).default('Sénégal'),
  exporterEmail: z.string().trim().email('Email exportateur invalide').or(z.literal('')).nullable().optional(),
  exporterPhone: z.string().trim().max(40).nullable().optional(),
  specialConditions: z.string().trim().max(6000).nullable().optional(),
  purposeCode: z
    .string()
    .trim()
    .min(1, 'But de la transaction requis (Case 5a)')
    .max(16)
    .transform((v) => v.toUpperCase())
    .default('T'),
  issuePlace: z.string().trim().max(120).optional(),
  submitImmediately: z.boolean().optional(),
  items: z.array(permitItemSchema).min(1, 'Au moins un spécimen / espèce est requis').max(8),
});

const speciesSchema = z.object({
  scientificName: z.string().trim().min(2).max(200),
  commonNameFr: z.string().trim().min(2).max(200),
  commonNameEn: z.string().trim().max(200).nullable().optional(),
  kingdom: z.enum(['FAUNA', 'FLORA']).default('FAUNA'),
  taxonomicGroup: z.string().trim().max(120).nullable().optional(),
  appendix: z.enum(['I', 'II', 'III']),
  senegalQuotaAnnual: z.coerce.number().int().min(0).nullable().optional(),
  speciesPlusId: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(600).nullable().optional(),
  isActive: z.boolean().optional(),
});

const borderPostSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(3).max(200),
  postType: z.enum(['AEROPORT', 'PORT', 'TERRESTRE']).default('AEROPORT'),
  region: z.string().trim().max(120).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

const signatorySchema = z.object({
  userId: z.coerce.number().int().positive().nullable().optional(),
  fullName: z.string().trim().min(3).max(200),
  title: z.string().trim().min(3).max(240),
  authorityName: z.string().trim().max(240).optional(),
  signatureImageData: z.string().max(1_500_000).nullable().optional(),
  stampImageData: z.string().max(1_500_000).nullable().optional(),
  citesNotificationRef: z.string().trim().max(120).nullable().optional(),
  isActive: z.boolean().optional(),
});

const endorseSchema = z.object({
  borderPostId: z.coerce.number().int().positive(),
  billOfLadingNumber: z.string().trim().max(120).nullable().optional(),
  endorsementNotes: z.string().trim().max(1000).nullable().optional(),
  items: z
    .array(
      z.object({
        itemId: z.coerce.number().int().positive(),
        quantityEndorsed: z.coerce.number().min(0),
      })
    )
    .min(1),
});

const attachmentSchema = z.object({
  docType: z.string().trim().min(2).max(60).default('JUSTIFICATIF'),
  fileName: z.string().trim().min(1).max(220),
  mimeType: z.string().trim().min(3).max(120),
  fileSize: z.coerce.number().int().min(0).max(MAX_ATTACHMENT_BYTES),
  fileData: z.string().min(10).max(8_000_000),
});

const registerApplicantSchema = z.object({
  firstName: z.string().trim().min(2, 'Prénom requis').max(100),
  lastName: z.string().trim().min(2, 'Nom requis').max(100),
  username: z.string().trim().min(3, 'Identifiant trop court (min. 3 caractères)').max(60),
  email: z.string().trim().email('Adresse email invalide'),
  phone: z.string().trim().min(6, 'Téléphone requis').max(30),
  applicantType: z.string().trim().min(2).max(80).default('PARTICULIER'),
  organization: z.string().trim().max(180).optional(),
  extraFieldValue: z.string().trim().max(180).optional(),
  password: z.string().min(6, 'Mot de passe de 6 caractères minimum').max(100),
});

export interface CitesCapabilities {
  userId: number;
  actorName: string;
  actorRole: string;
  citesRole: CitesAgentRole | 'APPLICANT';
  assignedBorderPostId: number | null;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isInstructor: boolean;
  canReviewScientific: boolean;
  isBorderOfficer: boolean;
  isApplicantOnly: boolean;
  canSign: boolean;
  canCancel: boolean;
  signatoryId: number | null;
}

function getCurrentUser(req: Request): any {
  return (req as any).user || (req.session as any)?.user || null;
}

async function resolveCitesCapabilities(user: any): Promise<CitesCapabilities> {
  const userId = Number(user?.id || 0);
  const roleLower = String(user?.role || '').toLowerCase();
  const isSuperAdmin = Boolean(
    user?.isSuperAdmin === true ||
      user?.is_super_admin === true ||
      roleLower === 'superadmin' ||
      roleLower === 'super_admin'
  );

  let signatoryId: number | null = null;
  let explicitRole: CitesAgentRole | null = null;
  let assignedBorderPostId: number | null = null;

  if (userId > 0) {
    const [sigRes, roleRes] = await Promise.all([
      db.execute(sql`
        SELECT id FROM cites_signatories
        WHERE user_id = ${userId} AND is_active = true
        LIMIT 1
      `),
      db.execute(sql`
        SELECT cites_role, border_post_id FROM cites_agent_roles
        WHERE user_id = ${userId} AND is_active = true
        LIMIT 1
      `),
    ]);
    const sigRows = extractSqlRows(sigRes);
    if (sigRows[0]?.id) signatoryId = Number(sigRows[0].id);
    const rRow = extractSqlRows(roleRes)[0];
    if (rRow?.cites_role) {
      explicitRole = rRow.cites_role as CitesAgentRole;
      assignedBorderPostId = rRow.border_post_id ? Number(rRow.border_post_id) : null;
    }
  }

  let citesRole: CitesAgentRole | 'APPLICANT';
  if (isSuperAdmin || roleLower === 'admin' || explicitRole === 'ADMIN_CITES') {
    citesRole = 'ADMIN_CITES';
  } else if (explicitRole) {
    citesRole = explicitRole;
  } else if (signatoryId !== null) {
    citesRole = 'SIGNATORY';
  } else if (roleLower === 'agent') {
    citesRole = 'INSTRUCTOR';
  } else if (roleLower === 'sub-agent') {
    citesRole = 'BORDER_OFFICER';
  } else {
    citesRole = 'APPLICANT';
  }

  const isAdmin = isSuperAdmin || citesRole === 'ADMIN_CITES';
  const isInstructor = isAdmin || citesRole === 'INSTRUCTOR' || citesRole === 'SIGNATORY';
  const canReviewScientific = isAdmin || citesRole === 'SCIENTIFIC_AUTHORITY' || citesRole === 'INSTRUCTOR';
  const isBorderOfficer = isAdmin || citesRole === 'BORDER_OFFICER' || (roleLower === 'agent' && !explicitRole);
  const isApplicantOnly = citesRole === 'APPLICANT';
  const canSign = isAdmin || citesRole === 'SIGNATORY' || signatoryId !== null;
  const canCancel = isAdmin || canSign;

  const actorName =
    [user?.firstName || user?.first_name, user?.lastName || user?.last_name]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    String(user?.username || 'Utilisateur');

  return {
    userId,
    actorName,
    actorRole: isSuperAdmin ? 'superadmin' : roleLower || 'applicant',
    citesRole,
    assignedBorderPostId,
    isSuperAdmin,
    isAdmin,
    isInstructor,
    canReviewScientific,
    isBorderOfficer,
    isApplicantOnly,
    canSign,
    canCancel,
    signatoryId,
  };
}

function formatPermitRow(row: Record<string, any>) {
  return {
    id: Number(row.id),
    requestNumber: row.request_number,
    permitNumber: row.permit_number || null,
    externalPermitNumber: row.external_permit_number || null,
    fluxCategory: (row.flux_category || 'CITES') as CitesFluxCategory,
    isExternalImport: Boolean(row.is_external_import),
    verificationToken: row.verification_token,
    status: row.status as CitesPermitStatus,
    submissionChannel: row.submission_channel,
    applicantUserId: row.applicant_user_id ? Number(row.applicant_user_id) : null,
    assignedInstructorId: row.assigned_instructor_id ? Number(row.assigned_instructor_id) : null,
    linkedHunterId: row.linked_hunter_id ? Number(row.linked_hunter_id) : null,
    permitType: row.permit_type as CitesPermitType,
    otherPermitType: row.other_permit_type || null,
    validUntil: row.valid_until ? String(row.valid_until).slice(0, 10) : null,
    importerName: row.importer_name,
    importerAddress: row.importer_address,
    importerCountry: row.importer_country,
    importerEmail: row.importer_email || null,
    importerPhone: row.importer_phone || null,
    exporterName: row.exporter_name,
    exporterAddress: row.exporter_address,
    exporterCountry: row.exporter_country,
    exporterEmail: row.exporter_email || null,
    exporterPhone: row.exporter_phone || null,
    specialConditions: row.special_conditions || null,
    purposeCode: row.purpose_code,
    securityStampNumber: row.security_stamp_number || null,
    managementAuthorityName: row.management_authority_name,
    managementAuthorityAddress: row.management_authority_address,
    scientificOpinion: row.scientific_opinion,
    scientificNotes: row.scientific_notes || null,
    scientificReviewedBy: row.scientific_reviewed_by || null,
    scientificReviewedAt: row.scientific_reviewed_at || null,
    issuePlace: row.issue_place || 'Dakar',
    issuedAt: row.issued_at || null,
    signatoryId: row.signatory_id ? Number(row.signatory_id) : null,
    signatoryName: row.signatory_name_snapshot || null,
    signatoryTitle: row.signatory_title_snapshot || null,
    signatureImage: row.signature_image_snapshot || null,
    stampImage: row.stamp_image_snapshot || null,
    documentHash: row.document_hash || null,
    complementRequestNote: row.complement_request_note || null,
    rejectionReason: row.rejection_reason || null,
    cancelledReason: row.cancelled_reason || null,
    cancelledAt: row.cancelled_at || null,
    cancelledByName: row.cancelled_by_name || null,
    endorsedAt: row.endorsed_at || null,
    endorsedByUserId: row.endorsed_by_user_id ? Number(row.endorsed_by_user_id) : null,
    endorsedByName: row.endorsed_by_name || null,
    endorsementSignatureImage: row.endorsement_signature_snapshot || null,
    endorsementStampImage: row.endorsement_stamp_snapshot || null,
    borderPostId: row.border_post_id ? Number(row.border_post_id) : null,
    borderPostName: row.border_post_name_snapshot || null,
    endorsementNotes: row.endorsement_notes || null,
    billOfLadingNumber: row.bill_of_lading_number || null,
    postEndorsementHash: row.post_endorsement_hash || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatItemRow(row: Record<string, any>) {
  return {
    id: Number(row.id),
    permitId: Number(row.permit_id),
    blockLabel: row.block_label,
    citesSpeciesId: row.cites_species_id ? Number(row.cites_species_id) : null,
    declaredLabel: row.declared_label || null,
    declaredOrigin: row.declared_origin || null,
    scientificName: row.scientific_name || null,
    commonName: row.common_name || null,
    description: row.description,
    appendix: row.appendix || null,
    sourceCode: row.source_code || null,
    quantityAuthorized: Number(row.quantity_authorized),
    unit: row.unit,
    annualExportedTotal: row.annual_exported_total !== null && row.annual_exported_total !== undefined ? Number(row.annual_exported_total) : null,
    annualQuota: row.annual_quota !== null && row.annual_quota !== undefined ? Number(row.annual_quota) : null,
    originCountry: row.origin_country || null,
    originPermitNumber: row.origin_permit_number || null,
    originPermitDate: row.origin_permit_date ? String(row.origin_permit_date).slice(0, 10) : null,
    lastReexportCountry: row.last_reexport_country || null,
    lastReexportCertNumber: row.last_reexport_cert_number || null,
    lastReexportCertDate: row.last_reexport_cert_date ? String(row.last_reexport_cert_date).slice(0, 10) : null,
    quantityEndorsed: row.quantity_endorsed !== null && row.quantity_endorsed !== undefined ? Number(row.quantity_endorsed) : null,
  };
}

// Événements exposés au demandeur : étapes de son dossier uniquement (l'instruction interne,
// l'identité des agents et les métadonnées techniques restent réservées à l'Organe de gestion).
const APPLICANT_VISIBLE_EVENTS = [
  'APPLICANT_ACCOUNT_CREATED',
  'REQUEST_CREATED',
  'REQUEST_CREATED_AND_SUBMITTED',
  'REQUEST_SUBMITTED',
  'REQUEST_UPDATED',
  'ATTACHMENT_ADDED',
  'REVIEW_STARTED',
  'COMPLEMENT_REQUESTED',
  'REQUEST_REJECTED',
  'PERMIT_ISSUED_AND_SIGNED',
  'BORDER_ENDORSED_CASE_14',
  'PERMIT_CANCELLED',
  'PROFILE_PHOTO_SUBMITTED',
  'PROFILE_PHOTO_APPROVED',
  'PROFILE_PHOTO_REJECTED',
] as const;
const APPLICANT_VISIBLE_EVENT_SET = new Set<string>(APPLICANT_VISIBLE_EVENTS);

function toApplicantEvents<T extends { eventType: string; actorUserId: number | null }>(
  events: T[],
  applicantUserId: number
): T[] {
  return events
    .filter((e) => APPLICANT_VISIBLE_EVENT_SET.has(String(e.eventType)))
    .map((e) => ({
      ...e,
      actorName: e.actorUserId === applicantUserId ? (e as any).actorName : 'DEFCCS',
      actorRole: null,
      details: {},
    }));
}

async function logCitesEvent(params: {
  permitId?: number | null;
  eventType: string;
  actorUserId?: number | null;
  actorName?: string | null;
  actorRole?: string | null;
  borderPostName?: string | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.execute(sql`
      INSERT INTO cites_events (permit_id, event_type, actor_user_id, actor_name, actor_role, border_post_name, details)
      VALUES (
        ${params.permitId ?? null},
        ${params.eventType},
        ${params.actorUserId ?? null},
        ${params.actorName ?? null},
        ${params.actorRole ?? null},
        ${params.borderPostName ?? null},
        ${JSON.stringify(params.details || {})}::jsonb
      )
    `);
  } catch (err) {
    console.warn('[CITES] logCitesEvent non-blocking error:', err);
  }
}

async function sendCitesEmailNonBlocking(to: string | null | undefined, subject: string, html: string): Promise<boolean> {
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim())) return false;
  const smtp = resolvePasswordResetSmtpConfig() || resolveSmtpConfig();
  if (!smtp) return false;
  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: { user: smtp.user, pass: smtp.pass },
    });
    await transporter.sendMail({
      from: `"${smtp.fromName} - e-CITES Sénégal" <${smtp.fromAddress}>`,
      to: to.trim(),
      subject,
      html,
    });
    return true;
  } catch (err) {
    console.warn('[CITES] Notification email non bloquante échouée:', err);
    return false;
  }
}

function resolveNotificationRecipient(permit: Record<string, any>): string | null {
  if (permit.permit_type === 'IMPORT') {
    return permit.importer_email || permit.exporter_email || null;
  }
  return permit.exporter_email || permit.importer_email || null;
}

async function loadPermitWithChildren(permitId: number) {
  const pRes = await db.execute(sql`SELECT * FROM cites_permits WHERE id = ${permitId} LIMIT 1`);
  const pRows = extractSqlRows(pRes);
  if (!pRows[0]) return null;
  const rawPermit = pRows[0];

  const [itemsRes, attRes, evtRes] = await Promise.all([
    db.execute(sql`SELECT * FROM cites_permit_items WHERE permit_id = ${permitId} ORDER BY block_label ASC, id ASC`),
    db.execute(sql`
      SELECT id, permit_id, doc_type, file_name, mime_type, file_size, uploaded_by_user_id, uploaded_by_name, created_at
      FROM cites_attachments
      WHERE permit_id = ${permitId}
      ORDER BY created_at DESC
    `),
    db.execute(sql`
      SELECT * FROM cites_events
      WHERE permit_id = ${permitId}
      ORDER BY created_at DESC
      LIMIT 60
    `),
  ]);

  const rawItems = extractSqlRows(itemsRes);
  const integrity = rawPermit.issued_at
    ? verifyCitesSeal(rawPermit, rawItems)
    : { issuedIntegrityValid: false, endorsedIntegrityValid: null };

  return {
    rawPermit,
    rawItems,
    permit: {
      ...formatPermitRow(rawPermit),
      integrity,
      items: rawItems.map(formatItemRow),
      attachments: extractSqlRows(attRes).map((a) => ({
        id: Number(a.id),
        permitId: Number(a.permit_id),
        docType: a.doc_type,
        fileName: a.file_name,
        mimeType: a.mime_type,
        fileSize: Number(a.file_size || 0),
        uploadedByName: a.uploaded_by_name || null,
        createdAt: a.created_at,
      })),
      events: extractSqlRows(evtRes).map((e) => ({
        id: Number(e.id),
        eventType: e.event_type,
        actorUserId: e.actor_user_id ? Number(e.actor_user_id) : null,
        actorName: e.actor_name || null,
        actorRole: e.actor_role || null,
        borderPostName: e.border_post_name || null,
        details: e.details || {},
        createdAt: e.created_at,
      })),
    },
  };
}

// ============================================================================
// 1. CAPABILITIES & STATS
// ============================================================================

function maskApiToken(token: string | null): string | null {
  if (!token) return null;
  const t = token.trim();
  if (t.length <= 8) return '••••••••';
  return `${t.slice(0, 4)}••••••${t.slice(-4)}`;
}

async function loadCitesAuthoritySettings() {
  const res = await db.execute(sql`SELECT * FROM cites_settings WHERE id = 1 LIMIT 1`);
  const r = extractSqlRows(res)[0];
  if (!r) {
    const envToken = String(process.env.SPECIES_PLUS_API_TOKEN || '').trim() || null;
    return {
      republicName: CITES_AUTHORITY_SENEGAL.republic,
      ministryName: CITES_AUTHORITY_SENEGAL.ministry,
      authorityName: CITES_AUTHORITY_SENEGAL.authorityName,
      shortAuthorityName: CITES_AUTHORITY_SENEGAL.shortAuthorityName,
      address: CITES_AUTHORITY_SENEGAL.address,
      phone: CITES_AUTHORITY_SENEGAL.phone,
      website: CITES_AUTHORITY_SENEGAL.website,
      qrVerifyBaseUrl: 'https://syscodi.org/verify/cites',
      applicantNotesMaxWords: 100,
      portalLogoData: null as string | null,
      portalLogoSize: 56,
      otpAnimationStyle: 'petals' as (typeof CITES_OTP_ANIMATION_IDS)[number],
      pdfTemplateConfig: normalizeCitesPdfTemplateConfig(null),
      hasCustomPdfTemplate: false,
      countryCode: CITES_AUTHORITY_SENEGAL.countryCode,
      defaultIssuePlace: 'Dakar',
      citesNumberPattern: DEFAULT_CITES_NUMBER_PATTERN,
      nonCitesNumberPattern: DEFAULT_NON_CITES_NUMBER_PATTERN,
      hasSpeciesPlusToken: Boolean(envToken),
      speciesPlusTokenMasked: maskApiToken(envToken),
      updatedAt: null as string | null,
      _rawToken: envToken,
    };
  }
  const token = String(r.species_plus_api_token || process.env.SPECIES_PLUS_API_TOKEN || '').trim() || null;
  return {
    republicName: String(r.republic_name || CITES_AUTHORITY_SENEGAL.republic),
    ministryName: String(r.ministry_name || CITES_AUTHORITY_SENEGAL.ministry),
    authorityName: String(r.authority_name || CITES_AUTHORITY_SENEGAL.authorityName),
    shortAuthorityName: String(r.short_authority_name || CITES_AUTHORITY_SENEGAL.shortAuthorityName),
    address: String(r.address || CITES_AUTHORITY_SENEGAL.address),
    phone: String(r.phone || CITES_AUTHORITY_SENEGAL.phone),
    website: String(r.website || CITES_AUTHORITY_SENEGAL.website),
    qrVerifyBaseUrl: String(r.qr_verify_base_url || 'https://syscodi.org/verify/cites'),
    applicantNotesMaxWords: Math.max(10, Math.min(2000, Number(r.applicant_notes_max_words || 100))),
    portalLogoData: r.portal_logo_data ? String(r.portal_logo_data) : null,
    portalLogoSize: Math.max(36, Math.min(120, Number(r.portal_logo_size || 56))),
    otpAnimationStyle: (CITES_OTP_ANIMATION_IDS as readonly string[]).includes(String(r.otp_animation_style || ''))
      ? (String(r.otp_animation_style) as (typeof CITES_OTP_ANIMATION_IDS)[number])
      : ('petals' as (typeof CITES_OTP_ANIMATION_IDS)[number]),
    pdfTemplateConfig: normalizeCitesPdfTemplateConfig(r.pdf_template_config),
    hasCustomPdfTemplate: Boolean(r.pdf_template_config),
    countryCode: String(r.country_code || CITES_AUTHORITY_SENEGAL.countryCode),
    defaultIssuePlace: String(r.default_issue_place || 'Dakar'),
    citesNumberPattern: String(r.cites_number_pattern || DEFAULT_CITES_NUMBER_PATTERN),
    nonCitesNumberPattern: String(r.non_cites_number_pattern || DEFAULT_NON_CITES_NUMBER_PATTERN),
    hasSpeciesPlusToken: Boolean(token),
    speciesPlusTokenMasked: maskApiToken(token),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
    _rawToken: token,
  };
}

async function loadPermitTypeRule(code: string): Promise<{
  code: string;
  label: string;
  enLabel: string | null;
  prefix: string;
  maxMonths: number;
} | null> {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return null;
  const res = await db.execute(sql`
    SELECT code, label, en_label, prefix, max_months
    FROM cites_permit_types
    WHERE UPPER(code) = ${normalized}
    LIMIT 1
  `);
  const r = extractSqlRows(res)[0];
  if (!r) return null;
  return {
    code: String(r.code),
    label: String(r.label),
    enLabel: r.en_label ? String(r.en_label) : null,
    prefix: String(r.prefix || 'CRT'),
    maxMonths: Number(r.max_months || 6),
  };
}

async function resolveCitesDomaineId(): Promise<number | null> {
  const res = await db.execute(sql`
    SELECT id FROM domaines
    WHERE UPPER(code_slug) = 'CITES' OR UPPER(nom_domaine) = 'CITES'
    ORDER BY id ASC
    LIMIT 1
  `);
  const r = extractSqlRows(res)[0];
  return r?.id ? Number(r.id) : null;
}

export async function getCitesCapabilities(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const user = getCurrentUser(req);
    const [caps, authorityCfg, postsRes, sigRes, permitTypesRes, purposeCodesRes, alertCatsRes, refItemsRes, myProfileRes] = await Promise.all([
      resolveCitesCapabilities(user),
      loadCitesAuthoritySettings(),
      db.execute(sql`
        SELECT * FROM cites_border_posts WHERE is_active = true ORDER BY is_default DESC, name ASC
      `),
      db.execute(sql`
        SELECT id, user_id, full_name, title, authority_name, cites_notification_ref, is_active,
               (signature_image_data IS NOT NULL AND LENGTH(signature_image_data) > 0) AS has_signature,
               (stamp_image_data IS NOT NULL AND LENGTH(stamp_image_data) > 0) AS has_stamp
        FROM cites_signatories
        WHERE is_active = true
        ORDER BY full_name ASC
      `),
      db.execute(sql`
        SELECT id, code, label, en_label, prefix, max_months, sort_order, is_active
        FROM cites_permit_types
        WHERE is_active = true
        ORDER BY sort_order ASC, label ASC
      `),
      db.execute(sql`
        SELECT id, code, label, en_label, sort_order, is_active
        FROM cites_purpose_codes
        WHERE is_active = true
        ORDER BY sort_order ASC, code ASC
      `),
      db.execute(sql`
        SELECT id, code, label, severity, description, sort_order, is_active
        FROM cites_alert_categories
        WHERE is_active = true
        ORDER BY sort_order ASC, label ASC
      `),
      db.execute(sql`
        SELECT id, category, code, label, meta, sort_order, is_active
        FROM cites_reference_items
        WHERE is_active = true
        ORDER BY category ASC, sort_order ASC, label ASC
      `),
      db.execute(sql`
        SELECT photo_data, pending_photo_data, photo_status
        FROM cites_user_profiles
        WHERE user_id = ${Number(user?.id || 0)}
        LIMIT 1
      `),
    ]);
    const myProfRow = extractSqlRows(myProfileRes)[0];
    const { _rawToken: _hidden, ...publicAuthority } = authorityCfg;
    return res.json({
      capabilities: caps,
      authority: publicAuthority,
      myProfile: {
        photoData: myProfRow?.photo_data ? String(myProfRow.photo_data) : null,
        pendingPhotoData: myProfRow?.pending_photo_data ? String(myProfRow.pending_photo_data) : null,
        photoStatus: String(myProfRow?.photo_status || 'NONE'),
      },
      purposeCodes: extractSqlRows(purposeCodesRes).map((pc) => ({
        id: Number(pc.id),
        code: String(pc.code),
        label: String(pc.label),
        enLabel: pc.en_label ? String(pc.en_label) : null,
        sortOrder: Number(pc.sort_order || 0),
        isActive: Boolean(pc.is_active),
      })),
      permitTypes: extractSqlRows(permitTypesRes).map((pt) => ({
        id: Number(pt.id),
        code: String(pt.code),
        label: String(pt.label),
        enLabel: pt.en_label ? String(pt.en_label) : null,
        prefix: String(pt.prefix || 'CRT'),
        maxMonths: Number(pt.max_months || 6),
        sortOrder: Number(pt.sort_order || 0),
        isActive: Boolean(pt.is_active),
      })),
      alertCategories: extractSqlRows(alertCatsRes).map((ac) => ({
        id: Number(ac.id),
        code: String(ac.code),
        label: String(ac.label),
        severity: String(ac.severity || 'HIGH'),
        description: ac.description ? String(ac.description) : null,
        sortOrder: Number(ac.sort_order || 0),
        isActive: Boolean(ac.is_active),
      })),
      referenceItems: extractSqlRows(refItemsRes).map((ri) => ({
        id: Number(ri.id),
        category: String(ri.category),
        code: String(ri.code),
        label: String(ri.label),
        meta: ri.meta && typeof ri.meta === 'object' ? ri.meta : {},
        sortOrder: Number(ri.sort_order || 0),
        isActive: Boolean(ri.is_active),
      })),
      borderPosts: extractSqlRows(postsRes).map((p) => ({
        id: Number(p.id),
        code: p.code,
        name: p.name,
        postType: p.post_type,
        region: p.region,
        address: p.address,
        isDefault: Boolean(p.is_default),
        isActive: Boolean(p.is_active),
      })),
      activeSignatories: extractSqlRows(sigRes).map((s) => ({
        id: Number(s.id),
        userId: s.user_id ? Number(s.user_id) : null,
        fullName: s.full_name,
        title: s.title,
        authorityName: s.authority_name,
        citesNotificationRef: s.cites_notification_ref || null,
        hasSignature: Boolean(s.has_signature),
        hasStamp: Boolean(s.has_stamp),
      })),
    });
  } catch (err) {
    console.error('[CITES] getCitesCapabilities failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des droits CITES.' });
  }
}

export async function getCitesStats(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const year = Number(req.query.year) || new Date().getFullYear();

    const scopeWhere = caps.isApplicantOnly
      ? sql`WHERE applicant_user_id = ${caps.userId} AND EXTRACT(YEAR FROM created_at) = ${year}`
      : sql`WHERE EXTRACT(YEAR FROM created_at) = ${year}`;

    const [byStatusRes, byTypeRes, byAppendixRes, byPostRes, openAlertsRes] = await Promise.all([
      db.execute(sql`SELECT status, COUNT(*)::int AS total FROM cites_permits ${scopeWhere} GROUP BY status`),
      db.execute(sql`SELECT permit_type, COUNT(*)::int AS total FROM cites_permits ${scopeWhere} GROUP BY permit_type`),
      caps.isApplicantOnly
        ? db.execute(sql`
            SELECT i.appendix, COUNT(*)::int AS total_lines, COALESCE(SUM(i.quantity_authorized), 0)::numeric AS qty_authorized, COALESCE(SUM(i.quantity_endorsed), 0)::numeric AS qty_endorsed
            FROM cites_permit_items i
            JOIN cites_permits p ON p.id = i.permit_id
            WHERE p.applicant_user_id = ${caps.userId}
              AND p.status IN ('ISSUED', 'ENDORSED', 'EXPIRED')
              AND EXTRACT(YEAR FROM COALESCE(p.issued_at, p.created_at)) = ${year}
              AND i.appendix IS NOT NULL
            GROUP BY i.appendix
          `)
        : db.execute(sql`
            SELECT i.appendix, COUNT(*)::int AS total_lines, COALESCE(SUM(i.quantity_authorized), 0)::numeric AS qty_authorized, COALESCE(SUM(i.quantity_endorsed), 0)::numeric AS qty_endorsed
            FROM cites_permit_items i
            JOIN cites_permits p ON p.id = i.permit_id
            WHERE p.status IN ('ISSUED', 'ENDORSED', 'EXPIRED')
              AND EXTRACT(YEAR FROM COALESCE(p.issued_at, p.created_at)) = ${year}
              AND i.appendix IS NOT NULL
            GROUP BY i.appendix
          `),
      db.execute(sql`
        SELECT COALESCE(border_post_name_snapshot, 'Non imputé') AS post_name, COUNT(*)::int AS total
        FROM cites_permits
        ${scopeWhere} AND status = 'ENDORSED'
        GROUP BY post_name
        ORDER BY total DESC
      `),
      caps.isApplicantOnly
        ? Promise.resolve([])
        : db.execute(sql`
            SELECT COUNT(*)::int AS cnt FROM cites_alerts
            WHERE status IN ('OPEN', 'INVESTIGATING')
          `),
    ]);

    const byStatus: Record<string, number> = {};
    let totalPermits = 0;
    for (const r of extractSqlRows(byStatusRes)) {
      byStatus[String(r.status)] = Number(r.total || 0);
      totalPermits += Number(r.total || 0);
    }

    const byType: Record<string, number> = {};
    for (const r of extractSqlRows(byTypeRes)) {
      byType[String(r.permit_type)] = Number(r.total || 0);
    }

    const openAlertsCount = Number(extractSqlRows(openAlertsRes)[0]?.cnt || 0);

    return res.json({
      year,
      total: totalPermits,
      openAlertsCount,
      byStatus,
      byType,
      byAppendix: extractSqlRows(byAppendixRes).map((r) => ({
        appendix: r.appendix,
        lines: Number(r.total_lines || 0),
        quantityAuthorized: Number(r.qty_authorized || 0),
        quantityEndorsed: Number(r.qty_endorsed || 0),
      })),
      byBorderPost: extractSqlRows(byPostRes).map((r) => ({
        postName: r.post_name,
        total: Number(r.total || 0),
      })),
    });
  } catch (err) {
    console.error('[CITES] getCitesStats failed:', err);
    return res.status(500).json({ message: 'Erreur lors du calcul des statistiques CITES.' });
  }
}

// ============================================================================
// 2. PERMITS CRUD & WORKFLOW
// ============================================================================

export async function listCitesPermits(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
    const permitType = typeof req.query.permitType === 'string' ? req.query.permitType.trim().toUpperCase() : '';
    const fluxCategory = typeof req.query.fluxCategory === 'string' ? req.query.fluxCategory.trim().toUpperCase() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const conditions = [sql`1 = 1`];
    if (caps.isApplicantOnly) {
      conditions.push(sql`p.applicant_user_id = ${caps.userId}`);
    }
    if (status && status !== 'ALL') {
      if (status === 'UNDER_REVIEW') {
        conditions.push(sql`p.status IN ('UNDER_REVIEW', 'READY_FOR_SIGNATURE')`);
      } else if (status === 'COMPLEMENT_REQUIRED') {
        conditions.push(sql`p.status IN ('COMPLEMENT_REQUIRED', 'SCIENTIFIC_REVIEW')`);
      } else {
        conditions.push(sql`p.status = ${status}`);
      }
    }
    if (permitType && permitType !== 'ALL') {
      conditions.push(sql`p.permit_type = ${permitType}`);
    }
    if (fluxCategory && fluxCategory !== 'ALL' && ['CITES', 'HORS_CITES', 'ARTS_DIVERS'].includes(fluxCategory)) {
      conditions.push(sql`COALESCE(p.flux_category, 'CITES') = ${fluxCategory}`);
    }
    if (search) {
      const like = `%${search}%`;
      conditions.push(sql`(
        p.request_number ILIKE ${like}
        OR COALESCE(p.permit_number, '') ILIKE ${like}
        OR COALESCE(p.external_permit_number, '') ILIKE ${like}
        OR p.importer_name ILIKE ${like}
        OR p.exporter_name ILIKE ${like}
        OR p.importer_country ILIKE ${like}
        OR EXISTS (
          SELECT 1 FROM cites_permit_items i
          WHERE i.permit_id = p.id
            AND (
              COALESCE(i.scientific_name, '') ILIKE ${like}
              OR COALESCE(i.common_name, '') ILIKE ${like}
              OR COALESCE(i.declared_label, '') ILIKE ${like}
              OR COALESCE(i.description, '') ILIKE ${like}
            )
        )
      )`);
    }

    const whereClause = sql.join(conditions, sql` AND `);
    const resRows = await db.execute(sql`
      SELECT p.*,
        (
          SELECT COALESCE(json_agg(json_build_object(
            'id', i.id,
            'blockLabel', i.block_label,
            'declaredLabel', i.declared_label,
            'declaredOrigin', i.declared_origin,
            'scientificName', i.scientific_name,
            'commonName', i.common_name,
            'description', i.description,
            'appendix', i.appendix,
            'sourceCode', i.source_code,
            'quantityAuthorized', i.quantity_authorized,
            'quantityEndorsed', i.quantity_endorsed,
            'unit', i.unit
          ) ORDER BY i.block_label ASC), '[]'::json)
          FROM cites_permit_items i
          WHERE i.permit_id = p.id
        ) AS items_summary,
        (SELECT COUNT(*)::int FROM cites_attachments a WHERE a.permit_id = p.id) AS attachments_count,
        (SELECT COUNT(*)::int FROM cites_attachments a WHERE a.permit_id = p.id AND a.doc_type = 'PHOTO_SPECIMEN') AS photos_count
      FROM cites_permits p
      WHERE ${whereClause}
      ORDER BY p.created_at DESC
      LIMIT 250
    `);

    const permits = extractSqlRows(resRows).map((r) => ({
      ...formatPermitRow(r),
      itemsSummary: Array.isArray(r.items_summary) ? r.items_summary : [],
      attachmentsCount: Number(r.attachments_count || 0),
      photosCount: Number(r.photos_count || 0),
    }));

    return res.json({ permits });
  } catch (err) {
    console.error('[CITES] listCitesPermits failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des permis CITES.' });
  }
}

export async function getCitesPermitById(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ message: 'Identifiant de permis invalide.' });
    }
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Permis CITES introuvable.' });

    if (caps.isApplicantOnly && loaded.permit.applicantUserId !== caps.userId) {
      return res.status(403).json({ message: 'Accès non autorisé à ce dossier CITES.' });
    }
    if (caps.isApplicantOnly) {
      return res.json({
        permit: { ...loaded.permit, events: toApplicantEvents(loaded.permit.events, caps.userId) },
      });
    }
    let applicantIdentity: Record<string, any> | null = null;
    if (loaded.permit.applicantUserId) {
      const idRes = await db.execute(sql`
        SELECT id_document_type, id_document_number, id_document_expiry_date, id_document_front_data, id_document_back_data
        FROM cites_applicants
        WHERE user_id = ${loaded.permit.applicantUserId}
        LIMIT 1
      `);
      const idRow = extractSqlRows(idRes)[0];
      if (idRow && (idRow.id_document_type || idRow.id_document_number || idRow.id_document_front_data)) {
        applicantIdentity = {
          idDocumentType: idRow.id_document_type || null,
          idDocumentNumber: idRow.id_document_number || null,
          idDocumentExpiryDate: idRow.id_document_expiry_date
            ? String(idRow.id_document_expiry_date).slice(0, 10)
            : null,
          idDocumentFrontData: idRow.id_document_front_data || null,
          idDocumentBackData: idRow.id_document_back_data || null,
        };
      }
    }
    return res.json({ permit: { ...loaded.permit, applicantIdentity } });
  } catch (err) {
    console.error('[CITES] getCitesPermitById failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la lecture du permis CITES.' });
  }
}

export async function lookupCitesPermitForBorder(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isBorderOfficer) {
      return res.status(403).json({ message: 'Réservé aux agents habilités DEFCCS / Poste frontalier.' });
    }
    const rawCode = String(req.params.code || '').trim();
    if (!rawCode) return res.status(400).json({ message: 'Code QR ou numéro de permis requis.' });

    // Si l'agent scanne l'URL complète https://syscodi.org/verify/cites/<token>, extraire le token
    const tokenCandidate = rawCode.includes('/verify/cites/')
      ? rawCode.split('/verify/cites/')[1].split(/[?#]/)[0].trim()
      : rawCode;

    const found = await db.execute(sql`
      SELECT id FROM cites_permits
      WHERE verification_token = ${tokenCandidate}
         OR UPPER(COALESCE(permit_number, '')) = UPPER(${tokenCandidate})
         OR UPPER(request_number) = UPPER(${tokenCandidate})
      LIMIT 1
    `);
    const rows = extractSqlRows(found);
    if (!rows[0]?.id) {
      return res.status(404).json({ message: 'Aucun permis CITES trouvé pour ce code ou numéro.' });
    }
    const loaded = await loadPermitWithChildren(Number(rows[0].id));
    if (!loaded) return res.status(404).json({ message: 'Permis introuvable.' });
    return res.json({ permit: loaded.permit });
  } catch (err) {
    console.error('[CITES] lookupCitesPermitForBorder failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la recherche du permis CITES.' });
  }
}

export async function createCitesPermit(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));

    // Garde-fou KYC demandeur : pièce d'identité complète et non expirée requise avant tout dépôt (ne bloque jamais les agents DEFCCS)
    if (caps.isApplicantOnly && caps.userId) {
      const [profRes, idTypesRes] = await Promise.all([
        db.execute(sql`
          SELECT id_document_type, id_document_number, id_document_expiry_date, id_document_front_data, id_document_back_data
          FROM cites_applicants
          WHERE user_id = ${caps.userId}
          LIMIT 1
        `),
        db.execute(sql`
          SELECT code, label, meta
          FROM cites_reference_items
          WHERE category = 'IDENTITY_DOC_TYPE' AND is_active = true
        `),
      ]);
      const pRow = extractSqlRows(profRes)[0];
      const idCheck = evaluateApplicantIdentityCompleteness(
        pRow
          ? {
              idDocumentType: pRow.id_document_type,
              idDocumentNumber: pRow.id_document_number,
              idDocumentExpiryDate: pRow.id_document_expiry_date
                ? String(pRow.id_document_expiry_date).slice(0, 10)
                : null,
              idDocumentFrontData: pRow.id_document_front_data,
              idDocumentBackData: pRow.id_document_back_data,
            }
          : null,
        extractSqlRows(idTypesRes).map((r) => ({
          code: String(r.code),
          label: String(r.label),
          meta: r.meta && typeof r.meta === 'object' ? r.meta : {},
        }))
      );
      if (!idCheck.complete) {
        return res.status(403).json({
          code: 'PROFILE_INCOMPLETE',
          message: idCheck.expired
            ? "Votre pièce d'identité est expirée. Veuillez mettre à jour votre profil avant de déposer une demande."
            : "Veuillez compléter votre profil (pièce d'identité valide) avant de déposer une demande CITES.",
          missingReasons: idCheck.missingReasons,
        });
      }
    }

    const isDraftSave = !Boolean(req.body?.submitImmediately);
    const parsed = isDraftSave
      ? draftPermitSchema.safeParse(req.body || {})
      : createOrUpdatePermitSchema.safeParse(req.body || {});
    if (!parsed.success) {
      const formatted = formatCitesZodError(parsed.error);
      return res.status(400).json({
        message: formatted.message,
        missingFields: formatted.missingFields,
        issues: parsed.error.issues,
      });
    }

    const data = parsed.data;
    const isPortalSubmit = caps.isApplicantOnly && Boolean(data.submitImmediately);
    if (isPortalSubmit) {
      return res.status(400).json({
        message: 'Enregistrez d’abord le brouillon, joignez au moins une photo claire du spécimen, puis soumettez la demande.',
      });
    }
    const todayIso = getLocalIsoDate();
    if (data.validUntil && !isCitesValidUntilAfterRequestDate(data.validUntil, todayIso)) {
      return res.status(400).json({
        message:
          'Case 2 : la date d’échéance souhaitée doit être strictement postérieure à la date du dépôt (au plus tôt demain).',
      });
    }
    if (caps.isApplicantOnly && data.specialConditions) {
      const cfg = await loadCitesAuthoritySettings();
      if (countCitesWords(data.specialConditions) > cfg.applicantNotesMaxWords) {
        return res.status(400).json({
          message: `Informations complémentaires limitées à ${cfg.applicantNotesMaxWords} mots maximum.`,
        });
      }
    }
    if (!isDraftSave) {
      const complianceErrors = validateCitesComplianceRules({
        ...data,
        requireTaxonomy: Boolean(!caps.isApplicantOnly && data.submitImmediately),
      });
      if (complianceErrors.length > 0) {
        return res.status(400).json({ message: complianceErrors[0], errors: complianceErrors });
      }
    }
    const channel = data.submissionChannel || (caps.isInstructor ? 'COUNTER' : 'PORTAL');
    const requestNumber = await generateNextRequestNumber();
    const verificationToken = generateVerificationToken();
    const status: CitesPermitStatus = data.submitImmediately ? 'SUBMITTED' : 'DRAFT';
    const permitTypeRule = await loadPermitTypeRule(data.permitType);
    const validUntil = data.validUntil
      ? clampValidUntil(data.permitType, data.validUntil, undefined, permitTypeRule?.maxMonths)
      : null;

    const insertRes = await db.execute(sql`
      INSERT INTO cites_permits (
        request_number, verification_token, status, submission_channel,
        applicant_user_id, linked_hunter_id,
        permit_type, other_permit_type, valid_until,
        importer_name, importer_address, importer_country, importer_email, importer_phone,
        exporter_name, exporter_address, exporter_country, exporter_email, exporter_phone,
        special_conditions, purpose_code, issue_place,
        created_by_user_id
      ) VALUES (
        ${requestNumber},
        ${verificationToken},
        ${status},
        ${channel},
        ${caps.isApplicantOnly ? caps.userId : null},
        ${data.linkedHunterId ?? null},
        ${data.permitType},
        ${data.otherPermitType || null},
        ${validUntil},
        ${data.importerName},
        ${data.importerAddress},
        ${data.importerCountry},
        ${data.importerEmail || null},
        ${data.importerPhone || null},
        ${data.exporterName},
        ${data.exporterAddress},
        ${data.exporterCountry},
        ${data.exporterEmail || null},
        ${data.exporterPhone || null},
        ${data.specialConditions || null},
        ${data.purposeCode},
        ${data.issuePlace || 'Dakar'},
        ${caps.userId || null}
      )
      RETURNING id
    `);

    const createdId = Number(extractSqlRows(insertRes)[0]?.id);
    for (let idx = 0; idx < data.items.length; idx++) {
      const it = data.items[idx];
      const blockLabel = it.blockLabel || BLOCK_LABELS[idx] || String(idx + 1);
      await db.execute(sql`
        INSERT INTO cites_permit_items (
          permit_id, block_label, cites_species_id, declared_label, declared_origin,
          scientific_name, common_name,
          description, appendix, source_code, quantity_authorized, unit,
          annual_exported_total, annual_quota,
          origin_country, origin_permit_number, origin_permit_date,
          last_reexport_country, last_reexport_cert_number, last_reexport_cert_date
        ) VALUES (
          ${createdId}, ${blockLabel},
          ${caps.isApplicantOnly ? null : it.citesSpeciesId ?? null},
          ${it.declaredLabel || null},
          ${it.declaredOrigin || null},
          ${caps.isApplicantOnly ? null : it.scientificName || null},
          ${caps.isApplicantOnly ? null : it.commonName || null},
          ${it.description},
          ${caps.isApplicantOnly ? null : it.appendix || null},
          ${caps.isApplicantOnly ? null : it.sourceCode || null},
          ${it.quantityAuthorized}, ${it.unit},
          ${caps.isApplicantOnly ? null : it.annualExportedTotal ?? null},
          ${caps.isApplicantOnly ? null : it.annualQuota ?? null},
          ${it.originCountry || null}, ${it.originPermitNumber || null}, ${it.originPermitDate || null},
          ${it.lastReexportCountry || null}, ${it.lastReexportCertNumber || null}, ${it.lastReexportCertDate || null}
        )
      `);
    }

    await logCitesEvent({
      permitId: createdId,
      eventType: data.submitImmediately ? 'REQUEST_CREATED_AND_SUBMITTED' : 'REQUEST_CREATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { requestNumber, channel, permitType: data.permitType, itemsCount: data.items.length },
    });

    const loaded = await loadPermitWithChildren(createdId);
    if (data.submitImmediately && loaded) {
      const recipient = resolveNotificationRecipient(loaded.rawPermit);
      void sendCitesEmailNonBlocking(
        recipient,
        `[e-CITES Sénégal] Demande enregistrée : ${requestNumber}`,
        `<p>Bonjour,</p><p>Votre demande de permis CITES <strong>${requestNumber}</strong> a bien été soumise à la DEFCCS (Organe de gestion CITES Sénégal).</p>`
      );
    }

    return res.status(201).json({ permit: loaded?.permit });
  } catch (err) {
    console.error('[CITES] createCitesPermit failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la création de la demande CITES.' });
  }
}

export async function updateCitesPermit(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const existing = await loadPermitWithChildren(id);
    if (!existing) return res.status(404).json({ message: 'Dossier CITES introuvable.' });

    const currentStatus = existing.permit.status;
    if (['ISSUED', 'ENDORSED', 'CANCELLED', 'EXPIRED'].includes(currentStatus)) {
      return res.status(409).json({
        message: 'Un permis déjà délivré, imputé ou clôturé est immuable et ne peut plus être modifié.',
      });
    }
    if (caps.isApplicantOnly) {
      if (existing.permit.applicantUserId !== caps.userId) {
        return res.status(403).json({ message: 'Accès refusé.' });
      }
      if (!['DRAFT', 'COMPLEMENT_REQUIRED'].includes(currentStatus)) {
        return res.status(409).json({
          message: 'Vous ne pouvez modifier votre demande que lorsqu’elle est en brouillon ou en attente de complément.',
        });
      }
    }

    const isDraftSave = currentStatus === 'DRAFT' && !Boolean(req.body?.submitImmediately);
    const parsed = isDraftSave
      ? draftPermitSchema.safeParse(req.body || {})
      : createOrUpdatePermitSchema.safeParse(req.body || {});
    if (!parsed.success) {
      const formatted = formatCitesZodError(parsed.error);
      return res.status(400).json({
        message: formatted.message,
        missingFields: formatted.missingFields,
        issues: parsed.error.issues,
      });
    }

    const data = parsed.data;
    const isPortalSubmit = caps.isApplicantOnly && Boolean(data.submitImmediately);
    if (isPortalSubmit) {
      return res.status(400).json({
        message: 'Enregistrez d’abord le brouillon, joignez au moins une photo claire du spécimen, puis soumettez la demande.',
      });
    }
    const createdDayIso = existing.permit.createdAt
      ? getLocalIsoDate(new Date(existing.permit.createdAt))
      : getLocalIsoDate();
    const minRefIso = currentStatus === 'DRAFT' ? getLocalIsoDate() : createdDayIso;
    if (data.validUntil && !isCitesValidUntilAfterRequestDate(data.validUntil, minRefIso)) {
      return res.status(400).json({
        message:
          'Case 2 : la date d’échéance souhaitée doit être strictement postérieure à la date du dépôt (au plus tôt demain).',
      });
    }
    if (caps.isApplicantOnly && data.specialConditions) {
      const cfg = await loadCitesAuthoritySettings();
      if (countCitesWords(data.specialConditions) > cfg.applicantNotesMaxWords) {
        return res.status(400).json({
          message: `Informations complémentaires limitées à ${cfg.applicantNotesMaxWords} mots maximum.`,
        });
      }
    }
    if (!isDraftSave) {
      const complianceErrors = validateCitesComplianceRules({
        ...data,
        requireTaxonomy: Boolean(!caps.isApplicantOnly && data.submitImmediately),
      });
      if (complianceErrors.length > 0) {
        return res.status(400).json({ message: complianceErrors[0], errors: complianceErrors });
      }
    }
    const permitTypeRule = await loadPermitTypeRule(data.permitType);
    const validUntil = data.validUntil
      ? clampValidUntil(data.permitType, data.validUntil, undefined, permitTypeRule?.maxMonths)
      : null;

    await db.execute(sql`
      UPDATE cites_permits
      SET permit_type = ${data.permitType},
          other_permit_type = ${data.otherPermitType || null},
          valid_until = ${validUntil},
          linked_hunter_id = ${data.linkedHunterId ?? existing.permit.linkedHunterId ?? null},
          importer_name = ${data.importerName},
          importer_address = ${data.importerAddress},
          importer_country = ${data.importerCountry},
          importer_email = ${data.importerEmail || null},
          importer_phone = ${data.importerPhone || null},
          exporter_name = ${data.exporterName},
          exporter_address = ${data.exporterAddress},
          exporter_country = ${data.exporterCountry},
          exporter_email = ${data.exporterEmail || null},
          exporter_phone = ${data.exporterPhone || null},
          special_conditions = ${data.specialConditions || null},
          purpose_code = ${data.purposeCode},
          issue_place = ${data.issuePlace || existing.permit.issuePlace || 'Dakar'},
          updated_at = NOW()
      WHERE id = ${id}
    `);

    const prevItemsByBlock = new Map<string, Record<string, any>>();
    for (const prev of existing.rawItems || []) {
      prevItemsByBlock.set(String(prev.block_label || ''), prev);
    }
    await db.execute(sql`DELETE FROM cites_permit_items WHERE permit_id = ${id}`);
    for (let idx = 0; idx < data.items.length; idx++) {
      const it = data.items[idx];
      const blockLabel = it.blockLabel || BLOCK_LABELS[idx] || String(idx + 1);
      const prev = prevItemsByBlock.get(blockLabel);
      const sciName = caps.isApplicantOnly ? (prev?.scientific_name || null) : (it.scientificName || null);
      const comName = caps.isApplicantOnly ? (prev?.common_name || null) : (it.commonName || null);
      const spId = caps.isApplicantOnly ? (prev?.cites_species_id ?? null) : (it.citesSpeciesId ?? null);
      const app = caps.isApplicantOnly ? (prev?.appendix || null) : (it.appendix || null);
      const src = caps.isApplicantOnly ? (prev?.source_code || null) : (it.sourceCode || null);
      const expTot = caps.isApplicantOnly ? (prev?.annual_exported_total ?? null) : (it.annualExportedTotal ?? null);
      const quota = caps.isApplicantOnly ? (prev?.annual_quota ?? null) : (it.annualQuota ?? null);
      await db.execute(sql`
        INSERT INTO cites_permit_items (
          permit_id, block_label, cites_species_id, declared_label, declared_origin,
          scientific_name, common_name,
          description, appendix, source_code, quantity_authorized, unit,
          annual_exported_total, annual_quota,
          origin_country, origin_permit_number, origin_permit_date,
          last_reexport_country, last_reexport_cert_number, last_reexport_cert_date
        ) VALUES (
          ${id}, ${blockLabel}, ${spId}, ${it.declaredLabel || null}, ${it.declaredOrigin || null},
          ${sciName}, ${comName},
          ${it.description}, ${app}, ${src}, ${it.quantityAuthorized}, ${it.unit},
          ${expTot}, ${quota},
          ${it.originCountry || null}, ${it.originPermitNumber || null}, ${it.originPermitDate || null},
          ${it.lastReexportCountry || null}, ${it.lastReexportCertNumber || null}, ${it.lastReexportCertDate || null}
        )
      `);
    }

    await logCitesEvent({
      permitId: id,
      eventType: 'REQUEST_UPDATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { itemsCount: data.items.length },
    });

    const reloaded = await loadPermitWithChildren(id);
    return res.json({ permit: reloaded?.permit });
  } catch (err) {
    console.error('[CITES] updateCitesPermit failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour du dossier CITES.' });
  }
}

export async function submitCitesPermit(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Dossier introuvable.' });

    if (caps.isApplicantOnly && loaded.permit.applicantUserId !== caps.userId) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    if (!['DRAFT', 'COMPLEMENT_REQUIRED'].includes(loaded.permit.status)) {
      return res.status(409).json({ message: 'Ce dossier ne peut pas être soumis depuis son statut actuel.' });
    }

    // Garde-fou : vérifier que le brouillon est complet avant soumission officielle
    const submitValidation = createOrUpdatePermitSchema.safeParse({
      permitType: loaded.permit.permitType,
      otherPermitType: loaded.permit.otherPermitType,
      validUntil: loaded.permit.validUntil,
      importerName: loaded.permit.importerName,
      importerAddress: loaded.permit.importerAddress,
      importerCountry: loaded.permit.importerCountry,
      importerEmail: loaded.permit.importerEmail || '',
      importerPhone: loaded.permit.importerPhone || '',
      exporterName: loaded.permit.exporterName,
      exporterAddress: loaded.permit.exporterAddress,
      exporterCountry: loaded.permit.exporterCountry,
      exporterEmail: loaded.permit.exporterEmail || '',
      exporterPhone: loaded.permit.exporterPhone || '',
      specialConditions: loaded.permit.specialConditions,
      purposeCode: loaded.permit.purposeCode,
      items: (loaded.permit.items || []).map((it: any) => ({
        blockLabel: it.blockLabel,
        description: it.description,
        quantityAuthorized: it.quantityAuthorized,
        unit: it.unit,
        originCountry: it.originCountry,
        sourceCode: it.sourceCode,
        appendix: it.appendix,
      })),
    });
    if (!submitValidation.success) {
      const formatted = formatCitesZodError(submitValidation.error);
      return res.status(400).json({
        message: formatted.message,
        missingFields: formatted.missingFields,
      });
    }
    if (loaded.permit.validUntil && !isCitesValidUntilAfterRequestDate(loaded.permit.validUntil, getLocalIsoDate())) {
      return res.status(400).json({
        message:
          'Case 2 : la date d’échéance souhaitée doit être strictement postérieure à la date du dépôt (au plus tôt demain).',
      });
    }
    const submitComplianceErrors = validateCitesComplianceRules({
      permitType: loaded.permit.permitType,
      otherPermitType: loaded.permit.otherPermitType,
      specialConditions: loaded.permit.specialConditions,
      requireTaxonomy: false,
      items: loaded.permit.items,
    });
    if (submitComplianceErrors.length > 0) {
      return res.status(400).json({ message: submitComplianceErrors[0], errors: submitComplianceErrors });
    }

    // Garde-fou : au moins une photo claire du spécimen est obligatoire pour soumettre depuis le portail demandeur
    if (caps.isApplicantOnly || loaded.permit.submissionChannel === 'PORTAL') {
      const hasSpecimenPhoto = (loaded.permit.attachments || []).some(
        (a: any) => String(a.docType).toUpperCase() === 'PHOTO_SPECIMEN'
      );
      if (!hasSpecimenPhoto) {
        return res.status(400).json({
          message: 'Veuillez joindre au moins une photo claire du spécimen (et de ses marquages éventuels) avant de soumettre votre demande.',
        });
      }
    }

    await db.execute(sql`
      UPDATE cites_permits
      SET status = 'SUBMITTED', complement_request_note = NULL, updated_at = NOW()
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: id,
      eventType: 'REQUEST_SUBMITTED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
    });

    const updated = await loadPermitWithChildren(id);
    return res.json({ permit: updated?.permit });
  } catch (err) {
    console.error('[CITES] submitCitesPermit failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la soumission de la demande.' });
  }
}

export async function deleteCitesDraftPermit(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'Identifiant de dossier invalide.' });
    }
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Brouillon introuvable.' });

    if (loaded.permit.status !== 'DRAFT') {
      return res.status(409).json({
        message: 'Seuls les dossiers en brouillon peuvent être supprimés définitivement.',
      });
    }
    if (caps.isApplicantOnly && loaded.permit.applicantUserId !== caps.userId) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    if (!caps.isApplicantOnly && !caps.isInstructor && !caps.isAdmin) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }

    await logCitesEvent({
      permitId: null,
      eventType: 'DRAFT_DELETED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { deletedPermitId: id, requestNumber: loaded.permit.requestNumber },
    });

    await db.execute(sql`DELETE FROM cites_permits WHERE id = ${id} AND status = 'DRAFT'`);
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesDraftPermit failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression du brouillon.' });
  }
}

export async function startCitesReview(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isInstructor) return res.status(403).json({ message: 'Réservé aux instructeurs DEFCCS.' });

    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Dossier introuvable.' });
    if (!['SUBMITTED', 'COMPLEMENT_REQUIRED', 'DRAFT'].includes(loaded.permit.status)) {
      return res.status(409).json({ message: 'Transition vers instruction impossible pour ce statut.' });
    }

    await db.execute(sql`
      UPDATE cites_permits
      SET status = 'UNDER_REVIEW', assigned_instructor_id = ${caps.userId}, updated_at = NOW()
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: id,
      eventType: 'REVIEW_STARTED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
    });

    const updated = await loadPermitWithChildren(id);
    return res.json({ permit: updated?.permit });
  } catch (err) {
    console.error('[CITES] startCitesReview failed:', err);
    return res.status(500).json({ message: "Erreur lors de la prise en charge du dossier." });
  }
}

export async function requestCitesComplement(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isInstructor) return res.status(403).json({ message: 'Réservé aux instructeurs DEFCCS.' });

    const note = String(req.body?.note || '').trim();
    if (note.length < 4) {
      return res.status(400).json({ message: 'Veuillez préciser les compléments demandés.' });
    }

    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Dossier introuvable.' });
    if (!['SUBMITTED', 'UNDER_REVIEW', 'SCIENTIFIC_REVIEW'].includes(loaded.permit.status)) {
      return res.status(409).json({ message: 'Impossible de demander un complément sur ce statut.' });
    }

    await db.execute(sql`
      UPDATE cites_permits
      SET status = 'COMPLEMENT_REQUIRED', complement_request_note = ${note}, updated_at = NOW()
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: id,
      eventType: 'COMPLEMENT_REQUESTED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { note },
    });

    const recipient = resolveNotificationRecipient(loaded.rawPermit);
    void sendCitesEmailNonBlocking(
      recipient,
      `[e-CITES Sénégal] Complément de dossier requis : ${loaded.permit.requestNumber}`,
      `<p>Bonjour,</p><p>Un complément est requis pour votre demande CITES <strong>${loaded.permit.requestNumber}</strong> :</p><blockquote>${note}</blockquote>`
    );

    const updated = await loadPermitWithChildren(id);
    return res.json({ permit: updated?.permit });
  } catch (err) {
    console.error('[CITES] requestCitesComplement failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la demande de complément.' });
  }
}

export async function recordScientificOpinion(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.canReviewScientific) {
      return res.status(403).json({ message: "Réservé à l'Autorité Scientifique / Instructeurs DEFCCS." });
    }

    const opinion = z
      .enum(['PENDING', 'FAVORABLE', 'FAVORABLE_WITH_CONDITIONS', 'UNFAVORABLE'])
      .safeParse(req.body?.opinion);
    if (!opinion.success) return res.status(400).json({ message: 'Avis scientifique invalide.' });
    const notes = String(req.body?.notes || '').trim() || null;

    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Dossier introuvable.' });
    if (!['SUBMITTED', 'UNDER_REVIEW', 'SCIENTIFIC_REVIEW'].includes(loaded.permit.status)) {
      return res.status(409).json({ message: 'Avis scientifique non applicable sur ce statut.' });
    }

    const nextStatus: CitesPermitStatus = 'UNDER_REVIEW';

    await db.execute(sql`
      UPDATE cites_permits
      SET status = ${nextStatus},
          scientific_opinion = ${opinion.data},
          scientific_notes = ${notes},
          scientific_reviewed_by = ${opinion.data === 'PENDING' ? null : caps.actorName},
          scientific_reviewed_at = ${opinion.data === 'PENDING' ? null : new Date().toISOString()}::timestamp,
          updated_at = NOW()
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: id,
      eventType: 'SCIENTIFIC_OPINION_RECORDED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { opinion: opinion.data, notes },
    });

    const updated = await loadPermitWithChildren(id);
    return res.json({ permit: updated?.permit });
  } catch (err) {
    console.error('[CITES] recordScientificOpinion failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'enregistrement de l'avis scientifique." });
  }
}

export async function markReadyForSignature(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isInstructor) return res.status(403).json({ message: 'Réservé aux instructeurs DEFCCS.' });

    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Dossier introuvable.' });
    if (!['SUBMITTED', 'UNDER_REVIEW', 'SCIENTIFIC_REVIEW'].includes(loaded.permit.status)) {
      return res.status(409).json({ message: 'Ce dossier ne peut pas être soumis à la signature depuis son statut actuel.' });
    }

    const taxonomyErrors = validateCitesComplianceRules({
      permitType: loaded.permit.permitType,
      otherPermitType: loaded.permit.otherPermitType,
      specialConditions: loaded.permit.specialConditions,
      requireTaxonomy: true,
      items: loaded.permit.items,
    });
    if (taxonomyErrors.length > 0) {
      return res.status(400).json({ message: taxonomyErrors[0], errors: taxonomyErrors });
    }

    await db.execute(sql`
      UPDATE cites_permits
      SET status = 'READY_FOR_SIGNATURE',
          assigned_instructor_id = COALESCE(assigned_instructor_id, ${caps.userId}),
          updated_at = NOW()
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: id,
      eventType: 'READY_FOR_SIGNATURE',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
    });

    const updated = await loadPermitWithChildren(id);
    return res.json({ permit: updated?.permit });
  } catch (err) {
    console.error('[CITES] markReadyForSignature failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise en attente de signature.' });
  }
}

export async function issueAndSignCitesPermit(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.canSign) {
      return res.status(403).json({
        message: 'Seuls les signataires officiellement habilités DEFCCS (ou administrateurs) peuvent délivrer et signer un permis CITES.',
      });
    }

    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Dossier introuvable.' });
    if (['ISSUED', 'ENDORSED', 'REJECTED', 'CANCELLED'].includes(loaded.permit.status)) {
      return res.status(409).json({ message: 'Ce permis est déjà délivré ou clôturé.' });
    }

    // Garde-fou réglementaire CITES : bloquer si avis scientifique défavorable
    if (loaded.permit.scientificOpinion === 'UNFAVORABLE') {
      return res.status(409).json({
        message: "Délivrance bloquée : l'Autorité Scientifique CITES a émis un avis DÉFAVORABLE sur ce dossier.",
      });
    }

    // Garde-fou taxonomique : impossible de signer sans espèce officielle, Annexe et code source (Cases 7, 8, 10)
    const signTaxonomyErrors = validateCitesComplianceRules({
      permitType: loaded.permit.permitType,
      otherPermitType: loaded.permit.otherPermitType,
      specialConditions: loaded.permit.specialConditions,
      requireTaxonomy: true,
      items: loaded.permit.items,
    });
    if (signTaxonomyErrors.length > 0) {
      return res.status(400).json({ message: signTaxonomyErrors[0], errors: signTaxonomyErrors });
    }

    // Contrôle automatique des quotas annuels Sénégal (Case 11a) pour les exportations
    const issueYear = new Date().getFullYear();
    const updatedRawItems: Record<string, any>[] = [];
    for (const rawIt of loaded.rawItems) {
      let annualQuota = rawIt.annual_quota != null ? Number(rawIt.annual_quota) : null;
      if (annualQuota == null && rawIt.cites_species_id) {
        const spRes = await db.execute(sql`
          SELECT senegal_quota_annual FROM cites_species WHERE id = ${Number(rawIt.cites_species_id)} LIMIT 1
        `);
        const spRow = extractSqlRows(spRes)[0];
        if (spRow?.senegal_quota_annual != null) {
          annualQuota = Number(spRow.senegal_quota_annual);
        }
      }

      if (loaded.permit.permitType === 'EXPORT' && annualQuota != null && annualQuota >= 0) {
        const cumRes = await db.execute(sql`
          SELECT COALESCE(SUM(COALESCE(i.quantity_endorsed, i.quantity_authorized)), 0)::numeric AS used_qty
          FROM cites_permit_items i
          JOIN cites_permits p ON p.id = i.permit_id
          WHERE p.id <> ${id}
            AND p.permit_type = 'EXPORT'
            AND p.status IN ('ISSUED', 'ENDORSED')
            AND EXTRACT(YEAR FROM p.issued_at) = ${issueYear}
            AND LOWER(i.scientific_name) = LOWER(${rawIt.scientific_name})
        `);
        const alreadyUsed = Number(extractSqlRows(cumRes)[0]?.used_qty || 0);
        const requestedQty = Number(rawIt.quantity_authorized || 0);
        const newTotal = alreadyUsed + requestedQty;
        if (newTotal > annualQuota) {
          return res.status(409).json({
            message: `Quota annuel Sénégal dépassé pour ${rawIt.scientific_name} (Case 11a) : cumul déjà délivré ${alreadyUsed} + demande ${requestedQty} > quota annuel ${annualQuota}.`,
          });
        }
        await db.execute(sql`
          UPDATE cites_permit_items
          SET annual_exported_total = ${newTotal}, annual_quota = ${annualQuota}
          WHERE id = ${Number(rawIt.id)}
        `);
        updatedRawItems.push({ ...rawIt, annual_exported_total: newTotal, annual_quota: annualQuota });
      } else {
        updatedRawItems.push(rawIt);
      }
    }

    // Résoudre le signataire habilité
    const requestedSignatoryId = Number(req.body?.signatoryId || caps.signatoryId || 0);
    let signatoryRow: Record<string, any> | null = null;
    if (requestedSignatoryId > 0) {
      const sRes = await db.execute(sql`
        SELECT * FROM cites_signatories WHERE id = ${requestedSignatoryId} AND is_active = true LIMIT 1
      `);
      signatoryRow = extractSqlRows(sRes)[0] || null;
    } else if (caps.isAdmin) {
      const sRes = await db.execute(sql`
        SELECT * FROM cites_signatories WHERE is_active = true ORDER BY id ASC LIMIT 1
      `);
      signatoryRow = extractSqlRows(sRes)[0] || null;
    }

    const signatoryName = signatoryRow?.full_name || caps.actorName;
    const signatoryTitle =
      signatoryRow?.title ||
      'Directeur des Eaux, Forêts, Chasses et de la Conservation des Sols (DEFCCS)';
    const signatureImage = signatoryRow?.signature_image_data || null;
    const stampImage = signatoryRow?.stamp_image_data || null;

    const issuePlace = String(req.body?.issuePlace || loaded.permit.issuePlace || 'Dakar').trim();
    const issuedAt = new Date();
    const issuedAtIso = issuedAt.toISOString();
    const [permitTypeRule, authSettings] = await Promise.all([
      loadPermitTypeRule(loaded.permit.permitType),
      loadCitesAuthoritySettings(),
    ]);
    const validUntil = clampValidUntil(
      loaded.permit.permitType,
      req.body?.validUntil || loaded.permit.validUntil,
      issuedAt,
      permitTypeRule?.maxMonths
    );
    const { permitNumber, securityStampNumber } = await generateNextPermitNumber(
      loaded.permit.permitType,
      permitTypeRule?.prefix,
      {
        fluxCategory: loaded.permit.fluxCategory || 'CITES',
        countryCode: authSettings.countryCode,
        citesNumberPattern: authSettings.citesNumberPattern,
        nonCitesNumberPattern: authSettings.nonCitesNumberPattern,
      }
    );

    // Construire l'objet pour calcul du sceau cryptographique SHA-256 + HMAC
    const permitForSeal = {
      ...loaded.rawPermit,
      permit_number: permitNumber,
      security_stamp_number: securityStampNumber,
      valid_until: validUntil,
      signatory_name_snapshot: signatoryName,
      signatory_title_snapshot: signatoryTitle,
      issued_at: issuedAtIso,
    };
    const { hash, hmac } = computeCitesSeal(permitForSeal, updatedRawItems, false);

    await db.execute(sql`
      UPDATE cites_permits
      SET status = 'ISSUED',
          permit_number = ${permitNumber},
          security_stamp_number = ${securityStampNumber},
          valid_until = ${validUntil},
          issue_place = ${issuePlace},
          issued_at = ${issuedAtIso}::timestamp,
          signatory_id = ${signatoryRow ? Number(signatoryRow.id) : null},
          signatory_name_snapshot = ${signatoryName},
          signatory_title_snapshot = ${signatoryTitle},
          signature_image_snapshot = ${signatureImage},
          stamp_image_snapshot = ${stampImage},
          document_hash = ${hash},
          signature_hmac = ${hmac},
          updated_at = NOW()
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: id,
      eventType: 'PERMIT_ISSUED_AND_SIGNED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: {
        permitNumber,
        securityStampNumber,
        validUntil,
        signatoryName,
        documentHash: hash.slice(0, 16),
      },
    });

    const recipient = resolveNotificationRecipient(loaded.rawPermit);
    void sendCitesEmailNonBlocking(
      recipient,
      `[e-CITES Sénégal] Permis CITES délivré : ${permitNumber}`,
      `<p>Bonjour,</p><p>Votre permis CITES <strong>${permitNumber}</strong> (valable jusqu'au <strong>${validUntil}</strong>) a été signé et délivré par la DEFCCS.</p><p>Vous pouvez le télécharger depuis votre espace e-CITES et le présenter au poste frontalier DEFCCS (ex: AIBD) pour imputation (Case 14).</p>`
    );

    const updated = await loadPermitWithChildren(id);
    return res.json({ permit: updated?.permit });
  } catch (err) {
    console.error('[CITES] issueAndSignCitesPermit failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la signature et délivrance du permis CITES.' });
  }
}

export async function rejectCitesPermit(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isInstructor) return res.status(403).json({ message: 'Réservé aux instructeurs DEFCCS.' });

    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 4) {
      return res.status(400).json({ message: 'Un motif officiel de rejet est obligatoire.' });
    }

    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Dossier introuvable.' });
    if (['ISSUED', 'ENDORSED'].includes(loaded.permit.status)) {
      return res.status(409).json({ message: 'Impossible de rejeter un permis déjà délivré.' });
    }

    await db.execute(sql`
      UPDATE cites_permits
      SET status = 'REJECTED', rejection_reason = ${reason}, updated_at = NOW()
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: id,
      eventType: 'REQUEST_REJECTED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { reason },
    });

    const recipient = resolveNotificationRecipient(loaded.rawPermit);
    void sendCitesEmailNonBlocking(
      recipient,
      `[e-CITES Sénégal] Demande rejetée : ${loaded.permit.requestNumber}`,
      `<p>Bonjour,</p><p>Votre demande CITES <strong>${loaded.permit.requestNumber}</strong> a été rejetée pour le motif suivant :</p><blockquote>${reason}</blockquote>`
    );

    const updated = await loadPermitWithChildren(id);
    return res.json({ permit: updated?.permit });
  } catch (err) {
    console.error('[CITES] rejectCitesPermit failed:', err);
    return res.status(500).json({ message: 'Erreur lors du rejet du dossier.' });
  }
}

export async function endorseCitesPermitAtBorder(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isBorderOfficer) {
      return res.status(403).json({ message: 'Réservé aux agents DEFCCS habilités au contrôle frontalier (Case 14).' });
    }

    const parsed = endorseSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.issues[0]?.message || "Données d'imputation invalides.",
        issues: parsed.error.issues,
      });
    }

    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Permis CITES introuvable.' });
    if (loaded.permit.status !== 'ISSUED') {
      return res.status(409).json({
        message:
          loaded.permit.status === 'ENDORSED'
            ? 'Ce permis CITES a déjà été visé et imputé en Case 14 (usage unique conformément à la CITES).'
            : 'Seul un permis au statut « Délivré et Signé » peut être visé et imputé à la frontière.',
      });
    }

    // Vérifier la date de validité (Case 2)
    const todayIso = new Date().toISOString().slice(0, 10);
    if (loaded.permit.validUntil && loaded.permit.validUntil < todayIso) {
      await db.execute(sql`UPDATE cites_permits SET status = 'EXPIRED', updated_at = NOW() WHERE id = ${id}`);
      return res.status(409).json({
        message: `Ce permis CITES est expiré depuis le ${loaded.permit.validUntil} (Case 2). Imputation impossible.`,
      });
    }

    // Vérifier le poste frontalier
    const postRes = await db.execute(sql`
      SELECT * FROM cites_border_posts WHERE id = ${parsed.data.borderPostId} AND is_active = true LIMIT 1
    `);
    const postRow = extractSqlRows(postRes)[0];
    if (!postRow) return res.status(400).json({ message: 'Poste frontalier invalide ou inactif.' });

    // Vérifier que les quantités imputées ne dépassent jamais les quantités autorisées
    const itemById = new Map<number, Record<string, any>>();
    for (const rawIt of loaded.rawItems) {
      itemById.set(Number(rawIt.id), rawIt);
    }

    const updatedItemsForSeal: Record<string, any>[] = [];
    for (const rawIt of loaded.rawItems) {
      const input = parsed.data.items.find((x) => x.itemId === Number(rawIt.id));
      const qtyEndorsed = input ? Number(input.quantityEndorsed) : 0;
      const qtyAuth = Number(rawIt.quantity_authorized);
      if (qtyEndorsed < 0 || qtyEndorsed > qtyAuth) {
        return res.status(400).json({
          message: `Bloc ${rawIt.block_label} (${rawIt.scientific_name}) : la quantité imputée (${qtyEndorsed}) ne peut pas dépasser la quantité autorisée (${qtyAuth}).`,
        });
      }
      updatedItemsForSeal.push({ ...rawIt, quantity_endorsed: qtyEndorsed });
    }

    // Appliquer les quantités imputées sur chaque bloc
    for (const it of updatedItemsForSeal) {
      await db.execute(sql`
        UPDATE cites_permit_items
        SET quantity_endorsed = ${it.quantity_endorsed}
        WHERE id = ${Number(it.id)} AND permit_id = ${id}
      `);
    }

    const endorsedAt = new Date();
    const endorsedAtIso = endorsedAt.toISOString();
    // Récupérer le grade + signature/cachet de l'agent viseur Case 14 (s'ils existent)
    let endorsedByDisplayName = caps.actorName;
    let endorsementSigSnap: string | null = null;
    let endorsementStampSnap: string | null = null;
    if (caps.userId) {
      const officerRes = await db.execute(sql`
        SELECT
          COALESCE(NULLIF(r.grade_override, ''), a.grade) AS agent_grade,
          COALESCE(NULLIF(u.first_name, ''), a.prenom) AS first_name,
          COALESCE(NULLIF(u.last_name, ''), a.nom) AS last_name,
          r.signature_image_data,
          r.stamp_image_data
        FROM users u
        LEFT JOIN agents a ON a.user_id = u.id
        LEFT JOIN cites_agent_roles r ON r.user_id = u.id
        WHERE u.id = ${caps.userId}
        LIMIT 1
      `);
      const offRow = extractSqlRows(officerRes)[0];
      if (offRow) {
        const composed = [offRow.agent_grade, offRow.first_name, offRow.last_name]
          .map((x) => String(x || '').trim())
          .filter(Boolean)
          .join(' ');
        if (composed) endorsedByDisplayName = composed;
        endorsementSigSnap = offRow.signature_image_data ? String(offRow.signature_image_data) : null;
        endorsementStampSnap = offRow.stamp_image_data ? String(offRow.stamp_image_data) : null;
      }
    }

    const permitForPostSeal = {
      ...loaded.rawPermit,
      endorsed_at: endorsedAtIso,
      endorsed_by_name: endorsedByDisplayName,
      border_post_name_snapshot: postRow.name,
      bill_of_lading_number: parsed.data.billOfLadingNumber || null,
    };
    const { hash: postHash, hmac: postHmac } = computeCitesSeal(
      permitForPostSeal,
      updatedItemsForSeal,
      true
    );

    await db.execute(sql`
      UPDATE cites_permits
      SET status = 'ENDORSED',
          endorsed_at = ${endorsedAtIso}::timestamp,
          endorsed_by_user_id = ${caps.userId},
          endorsed_by_name = ${endorsedByDisplayName},
          endorsement_signature_snapshot = ${endorsementSigSnap},
          endorsement_stamp_snapshot = ${endorsementStampSnap},
          border_post_id = ${Number(postRow.id)},
          border_post_name_snapshot = ${postRow.name},
          endorsement_notes = ${parsed.data.endorsementNotes || null},
          bill_of_lading_number = ${parsed.data.billOfLadingNumber || null},
          post_endorsement_hash = ${postHash},
          post_endorsement_hmac = ${postHmac},
          updated_at = NOW()
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: id,
      eventType: 'BORDER_ENDORSED_CASE_14',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      borderPostName: postRow.name,
      details: {
        borderPostCode: postRow.code,
        billOfLadingNumber: parsed.data.billOfLadingNumber || null,
        items: updatedItemsForSeal.map((i) => ({
          block: i.block_label,
          scientificName: i.scientific_name,
          authorized: Number(i.quantity_authorized),
          endorsed: Number(i.quantity_endorsed),
        })),
      },
    });

    const recipient = resolveNotificationRecipient(loaded.rawPermit);
    void sendCitesEmailNonBlocking(
      recipient,
      `[e-CITES Sénégal] Permis imputé à la frontière : ${loaded.permit.permitNumber}`,
      `<p>Bonjour,</p><p>Votre permis CITES <strong>${loaded.permit.permitNumber}</strong> a été visé et imputé en Case 14 au poste <strong>${postRow.name}</strong> par ${caps.actorName}.</p><p>La version mise à jour est immédiatement consultable via le QR Code du permis.</p>`
    );

    const updated = await loadPermitWithChildren(id);
    return res.json({ permit: updated?.permit });
  } catch (err) {
    console.error('[CITES] endorseCitesPermitAtBorder failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'imputation frontalière (Case 14)." });
  }
}

// ============================================================================
// 3. ATTACHMENTS
// ============================================================================

export async function addCitesAttachment(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Dossier introuvable.' });

    if (caps.isApplicantOnly && loaded.permit.applicantUserId !== caps.userId) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    if (['ISSUED', 'ENDORSED', 'CANCELLED'].includes(loaded.permit.status)) {
      return res.status(409).json({ message: 'Impossible de modifier les pièces d’un permis déjà délivré.' });
    }

    const parsed = attachmentSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Fichier invalide.' });
    }
    if (
      parsed.data.docType.toUpperCase() === 'PHOTO_SPECIMEN' &&
      !String(parsed.data.mimeType || '').toLowerCase().startsWith('image/')
    ) {
      return res.status(400).json({
        message: 'Une photo de spécimen doit être un fichier image (JPG, PNG ou WEBP).',
      });
    }

    const ins = await db.execute(sql`
      INSERT INTO cites_attachments (permit_id, doc_type, file_name, mime_type, file_size, file_data, uploaded_by_user_id, uploaded_by_name)
      VALUES (${id}, ${parsed.data.docType}, ${parsed.data.fileName}, ${parsed.data.mimeType}, ${parsed.data.fileSize}, ${parsed.data.fileData}, ${caps.userId}, ${caps.actorName})
      RETURNING id, permit_id, doc_type, file_name, mime_type, file_size, uploaded_by_name, created_at
    `);
    const row = extractSqlRows(ins)[0];

    await logCitesEvent({
      permitId: id,
      eventType: 'ATTACHMENT_ADDED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { docType: parsed.data.docType, fileName: parsed.data.fileName },
    });

    return res.status(201).json({
      attachment: {
        id: Number(row.id),
        permitId: Number(row.permit_id),
        docType: row.doc_type,
        fileName: row.file_name,
        mimeType: row.mime_type,
        fileSize: Number(row.file_size),
        uploadedByName: row.uploaded_by_name,
        createdAt: row.created_at,
      },
    });
  } catch (err) {
    console.error('[CITES] addCitesAttachment failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'ajout de la pièce justificative." });
  }
}

export async function getCitesAttachmentData(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const permitId = Number(req.params.id);
    const attachmentId = Number(req.params.attachmentId);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));

    const pRes = await db.execute(sql`SELECT applicant_user_id FROM cites_permits WHERE id = ${permitId} LIMIT 1`);
    const pRow = extractSqlRows(pRes)[0];
    if (!pRow) return res.status(404).json({ message: 'Dossier introuvable.' });
    if (caps.isApplicantOnly && Number(pRow.applicant_user_id) !== caps.userId) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }

    const aRes = await db.execute(sql`
      SELECT * FROM cites_attachments WHERE id = ${attachmentId} AND permit_id = ${permitId} LIMIT 1
    `);
    const aRow = extractSqlRows(aRes)[0];
    if (!aRow) return res.status(404).json({ message: 'Pièce justificative introuvable.' });

    return res.json({
      id: Number(aRow.id),
      fileName: aRow.file_name,
      mimeType: aRow.mime_type,
      fileData: aRow.file_data,
    });
  } catch (err) {
    console.error('[CITES] getCitesAttachmentData failed:', err);
    return res.status(500).json({ message: 'Erreur lors du téléchargement de la pièce.' });
  }
}

export async function deleteCitesAttachment(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const permitId = Number(req.params.id);
    const attachmentId = Number(req.params.attachmentId);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const loaded = await loadPermitWithChildren(permitId);
    if (!loaded) return res.status(404).json({ message: 'Dossier introuvable.' });

    if (caps.isApplicantOnly && loaded.permit.applicantUserId !== caps.userId) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    if (['ISSUED', 'ENDORSED', 'CANCELLED'].includes(loaded.permit.status)) {
      return res.status(409).json({ message: 'Pièces verrouillées après délivrance.' });
    }

    await db.execute(sql`DELETE FROM cites_attachments WHERE id = ${attachmentId} AND permit_id = ${permitId}`);
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesAttachment failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression de la pièce.' });
  }
}

// ============================================================================
// 4. REFERENTIELS (ESPÈCES, POSTES FRONTALIERS, SIGNATAIRES)
// ============================================================================

export async function listCitesSpecies(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const q = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const kingdom = typeof req.query.kingdom === 'string' ? req.query.kingdom.trim().toUpperCase() : '';
    const appendix = typeof req.query.appendix === 'string' ? req.query.appendix.trim().toUpperCase() : '';
    const includeInactive = req.query.includeInactive === 'true';

    const conds = [sql`1 = 1`];
    if (!includeInactive) conds.push(sql`is_active = true`);
    if (kingdom === 'FAUNA' || kingdom === 'FLORA') conds.push(sql`kingdom = ${kingdom}`);
    if (['I', 'II', 'III'].includes(appendix)) conds.push(sql`appendix = ${appendix}`);
    if (q) {
      const like = `%${q}%`;
      conds.push(sql`(scientific_name ILIKE ${like} OR common_name_fr ILIKE ${like} OR COALESCE(common_name_en, '') ILIKE ${like})`);
    }

    const resRows = await db.execute(sql`
      SELECT * FROM cites_species WHERE ${sql.join(conds, sql` AND `)} ORDER BY appendix ASC, scientific_name ASC
    `);
    return res.json({
      species: extractSqlRows(resRows).map((r) => ({
        id: Number(r.id),
        scientificName: r.scientific_name,
        commonNameFr: r.common_name_fr,
        commonNameEn: r.common_name_en || null,
        kingdom: r.kingdom,
        taxonomicGroup: r.taxonomic_group || null,
        appendix: r.appendix,
        senegalQuotaAnnual: r.senegal_quota_annual !== null && r.senegal_quota_annual !== undefined ? Number(r.senegal_quota_annual) : null,
        speciesPlusId: r.species_plus_id || null,
        notes: r.notes || null,
        isActive: Boolean(r.is_active),
      })),
    });
  } catch (err) {
    console.error('[CITES] listCitesSpecies failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement du catalogue espèces CITES.' });
  }
}

export async function createCitesSpecies(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const parsed = speciesSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    const d = parsed.data;

    const ins = await db.execute(sql`
      INSERT INTO cites_species (scientific_name, common_name_fr, common_name_en, kingdom, taxonomic_group, appendix, senegal_quota_annual, species_plus_id, notes, is_active)
      VALUES (${d.scientificName}, ${d.commonNameFr}, ${d.commonNameEn || null}, ${d.kingdom}, ${d.taxonomicGroup || null}, ${d.appendix}, ${d.senegalQuotaAnnual ?? null}, ${d.speciesPlusId || null}, ${d.notes || null}, ${d.isActive ?? true})
      RETURNING *
    `);
    return res.status(201).json({ species: extractSqlRows(ins)[0] });
  } catch (err: any) {
    if (String(err?.code) === '23505') {
      return res.status(409).json({ message: 'Cette espèce scientifique existe déjà dans le catalogue CITES.' });
    }
    console.error('[CITES] createCitesSpecies failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'ajout de l'espèce." });
  }
}

export async function updateCitesSpecies(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const id = Number(req.params.id);
    const parsed = speciesSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    const d = parsed.data;

    await db.execute(sql`
      UPDATE cites_species
      SET scientific_name = ${d.scientificName},
          common_name_fr = ${d.commonNameFr},
          common_name_en = ${d.commonNameEn || null},
          kingdom = ${d.kingdom},
          taxonomic_group = ${d.taxonomicGroup || null},
          appendix = ${d.appendix},
          senegal_quota_annual = ${d.senegalQuotaAnnual ?? null},
          species_plus_id = ${d.speciesPlusId || null},
          notes = ${d.notes || null},
          is_active = ${d.isActive ?? true},
          updated_at = NOW()
      WHERE id = ${id}
    `);
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] updateCitesSpecies failed:', err);
    return res.status(500).json({ message: "Erreur lors de la mise à jour de l'espèce." });
  }
}

export async function deleteCitesSpecies(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    await db.execute(sql`DELETE FROM cites_species WHERE id = ${id}`);
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesSpecies failed:', err);
    return res.status(500).json({ message: "Erreur lors de la suppression de l'espèce." });
  }
}

export async function listCitesBorderPosts(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const resRows = await db.execute(sql`SELECT * FROM cites_border_posts ORDER BY is_default DESC, name ASC`);
    return res.json({
      borderPosts: extractSqlRows(resRows).map((p) => ({
        id: Number(p.id),
        code: p.code,
        name: p.name,
        postType: p.post_type,
        region: p.region || null,
        address: p.address || null,
        isDefault: Boolean(p.is_default),
        isActive: Boolean(p.is_active),
      })),
    });
  } catch (err) {
    console.error('[CITES] listCitesBorderPosts failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des postes frontaliers.' });
  }
}

export async function createCitesBorderPost(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const parsed = borderPostSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    const d = parsed.data;
    if (d.isDefault) {
      await db.execute(sql`UPDATE cites_border_posts SET is_default = false`);
    }
    const ins = await db.execute(sql`
      INSERT INTO cites_border_posts (code, name, post_type, region, address, is_default, is_active)
      VALUES (${d.code.toUpperCase()}, ${d.name}, ${d.postType}, ${d.region || null}, ${d.address || null}, ${d.isDefault ?? false}, ${d.isActive ?? true})
      RETURNING *
    `);
    return res.status(201).json({ borderPost: extractSqlRows(ins)[0] });
  } catch (err: any) {
    if (String(err?.code) === '23505') return res.status(409).json({ message: 'Ce code de poste frontalier existe déjà.' });
    console.error('[CITES] createCitesBorderPost failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la création du poste frontalier.' });
  }
}

export async function updateCitesBorderPost(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const id = Number(req.params.id);
    const parsed = borderPostSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    const d = parsed.data;
    if (d.isDefault) {
      await db.execute(sql`UPDATE cites_border_posts SET is_default = false`);
    }
    await db.execute(sql`
      UPDATE cites_border_posts
      SET code = ${d.code.toUpperCase()}, name = ${d.name}, post_type = ${d.postType},
          region = ${d.region || null}, address = ${d.address || null},
          is_default = ${d.isDefault ?? false}, is_active = ${d.isActive ?? true}, updated_at = NOW()
      WHERE id = ${id}
    `);
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] updateCitesBorderPost failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour du poste frontalier.' });
  }
}

export async function deleteCitesBorderPost(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    await db.execute(sql`DELETE FROM cites_border_posts WHERE id = ${id}`);
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesBorderPost failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression du poste frontalier.' });
  }
}

export async function listCitesSignatories(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const resRows = await db.execute(sql`
      SELECT s.*, u.username AS linked_username
      FROM cites_signatories s
      LEFT JOIN users u ON u.id = s.user_id
      ORDER BY s.is_active DESC, s.full_name ASC
    `);
    return res.json({
      signatories: extractSqlRows(resRows).map((s) => ({
        id: Number(s.id),
        userId: s.user_id ? Number(s.user_id) : null,
        linkedUsername: s.linked_username || null,
        fullName: s.full_name,
        title: s.title,
        authorityName: s.authority_name,
        signatureImageData: s.signature_image_data || null,
        stampImageData: s.stamp_image_data || null,
        citesNotificationRef: s.cites_notification_ref || null,
        isActive: Boolean(s.is_active),
      })),
    });
  } catch (err) {
    console.error('[CITES] listCitesSignatories failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des signataires habilités.' });
  }
}

export async function createCitesSignatory(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const parsed = signatorySchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    const d = parsed.data;
    const ins = await db.execute(sql`
      INSERT INTO cites_signatories (user_id, full_name, title, authority_name, signature_image_data, stamp_image_data, cites_notification_ref, is_active)
      VALUES (
        ${d.userId ?? null}, ${d.fullName}, ${d.title},
        ${d.authorityName || CITES_AUTHORITY_SENEGAL.authorityName},
        ${d.signatureImageData || null}, ${d.stampImageData || null},
        ${d.citesNotificationRef || null}, ${d.isActive ?? true}
      )
      RETURNING *
    `);
    return res.status(201).json({ signatory: extractSqlRows(ins)[0] });
  } catch (err) {
    console.error('[CITES] createCitesSignatory failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la création du signataire.' });
  }
}

export async function updateCitesSignatory(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    const parsed = signatorySchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    const d = parsed.data;

    await db.execute(sql`
      UPDATE cites_signatories
      SET user_id = ${d.userId ?? null},
          full_name = ${d.fullName},
          title = ${d.title},
          authority_name = ${d.authorityName || CITES_AUTHORITY_SENEGAL.authorityName},
          signature_image_data = COALESCE(${d.signatureImageData ?? null}, signature_image_data),
          stamp_image_data = COALESCE(${d.stampImageData ?? null}, stamp_image_data),
          cites_notification_ref = ${d.citesNotificationRef || null},
          is_active = ${d.isActive ?? true},
          updated_at = NOW()
      WHERE id = ${id}
    `);
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] updateCitesSignatory failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour du signataire.' });
  }
}

export async function deleteCitesSignatory(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    await db.execute(sql`DELETE FROM cites_signatories WHERE id = ${id}`);
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesSignatory failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression du signataire.' });
  }
}

// ============================================================================
// 5. RAPPORT ANNUEL CITES (FORMAT SECRÉTARIAT CITES)
// ============================================================================

export async function getCitesAnnualReport(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isInstructor) {
      return res.status(403).json({ message: 'Réservé aux agents et administrateurs DEFCCS.' });
    }
    const year = Number(req.query.year) || new Date().getFullYear();
    const format = String(req.query.format || 'json').toLowerCase();

    const [rowsRes, nonCitesRes, rejectedRes, alertsRes] = await Promise.all([
      db.execute(sql`
        SELECT
          EXTRACT(YEAR FROM COALESCE(p.issued_at, p.created_at))::int AS report_year,
          EXTRACT(MONTH FROM COALESCE(p.issued_at, p.created_at))::int AS report_month,
          p.permit_number,
          p.external_permit_number,
          p.is_external_import,
          p.permit_type,
          p.status,
          p.issued_at,
          p.valid_until,
          p.importer_country,
          p.exporter_country,
          p.purpose_code,
          p.border_post_name_snapshot,
          p.endorsed_at,
          p.bill_of_lading_number,
          i.block_label,
          i.appendix,
          i.scientific_name,
          i.declared_label,
          i.common_name,
          i.description,
          i.source_code,
          i.quantity_authorized,
          i.quantity_endorsed,
          i.unit,
          i.origin_country,
          i.origin_permit_number
        FROM cites_permit_items i
        JOIN cites_permits p ON p.id = i.permit_id
        WHERE p.status IN ('ISSUED', 'ENDORSED', 'EXPIRED')
          AND COALESCE(p.flux_category, 'CITES') = 'CITES'
          AND EXTRACT(YEAR FROM COALESCE(p.issued_at, p.created_at)) = ${year}
        ORDER BY p.issued_at DESC, p.permit_number ASC, i.block_label ASC
      `),
      format === 'csv'
        ? Promise.resolve([])
        : db.execute(sql`
            SELECT
              EXTRACT(YEAR FROM COALESCE(p.issued_at, p.created_at))::int AS report_year,
              EXTRACT(MONTH FROM COALESCE(p.issued_at, p.created_at))::int AS report_month,
              p.flux_category,
              p.permit_number,
              p.external_permit_number,
              p.is_external_import,
              p.permit_type,
              p.status,
              p.issued_at,
              p.importer_name,
              p.importer_country,
              p.exporter_name,
              p.exporter_country,
              p.border_post_name_snapshot,
              p.endorsed_at,
              p.bill_of_lading_number,
              i.declared_label,
              i.scientific_name,
              i.description,
              i.quantity_authorized,
              i.quantity_endorsed,
              i.unit
            FROM cites_permit_items i
            JOIN cites_permits p ON p.id = i.permit_id
            WHERE p.status IN ('ISSUED', 'ENDORSED', 'EXPIRED')
              AND COALESCE(p.flux_category, 'CITES') <> 'CITES'
              AND EXTRACT(YEAR FROM COALESCE(p.issued_at, p.created_at)) = ${year}
            ORDER BY p.issued_at DESC, p.permit_number ASC
          `),
      format === 'csv'
        ? Promise.resolve([])
        : db.execute(sql`
            SELECT
              p.id,
              p.request_number,
              p.permit_type,
              p.exporter_name,
              p.exporter_country,
              p.importer_name,
              p.importer_country,
              p.rejection_reason,
              p.updated_at,
              (
                SELECT COALESCE(json_agg(json_build_object(
                  'appendix', i.appendix,
                  'scientificName', i.scientific_name,
                  'commonName', i.common_name,
                  'declaredLabel', i.declared_label,
                  'quantityAuthorized', i.quantity_authorized,
                  'unit', i.unit
                ) ORDER BY i.block_label ASC), '[]'::json)
                FROM cites_permit_items i
                WHERE i.permit_id = p.id
              ) AS items_summary
            FROM cites_permits p
            WHERE p.status = 'REJECTED'
              AND EXTRACT(YEAR FROM COALESCE(p.updated_at, p.created_at)) = ${year}
            ORDER BY p.updated_at DESC
            LIMIT 250
          `),
      format === 'csv'
        ? Promise.resolve([])
        : db.execute(sql`
            SELECT
              id,
              category_code,
              severity,
              title,
              description,
              permit_id,
              permit_reference,
              border_post_name,
              status,
              resolution_note,
              created_at
            FROM cites_alerts
            WHERE EXTRACT(YEAR FROM created_at) = ${year}
            ORDER BY created_at DESC
            LIMIT 250
          `),
    ]);

    const rawCitesRows = extractSqlRows(rowsRes);
    const records = rawCitesRows.map((r) => ({
      year: Number(r.report_year || year),
      month: Math.max(1, Math.min(12, Number(r.report_month || 1))),
      permitNumber: r.permit_number,
      externalPermitNumber: r.external_permit_number || '',
      isExternalImport: Boolean(r.is_external_import),
      permitType: r.permit_type,
      status: r.status,
      appendix: r.appendix,
      taxon: r.scientific_name || r.declared_label || '',
      commonName: r.common_name || '',
      termDescription: r.description,
      quantityAuthorized: Number(r.quantity_authorized || 0),
      quantityEndorsed: r.quantity_endorsed !== null && r.quantity_endorsed !== undefined ? Number(r.quantity_endorsed) : null,
      unit: r.unit || 'spécimens',
      importerCountry: r.importer_country,
      exporterCountry: r.exporter_country,
      originCountry: r.origin_country || r.exporter_country,
      originPermitNumber: r.origin_permit_number || '',
      purposeCode: r.purpose_code,
      sourceCode: r.source_code,
      borderPost: r.border_post_name_snapshot || '',
      billOfLadingNumber: r.bill_of_lading_number || '',
      issuedAt: r.issued_at ? String(r.issued_at).slice(0, 10) : '',
      endorsedAt: r.endorsed_at ? String(r.endorsed_at).slice(0, 10) : '',
    }));

    const nonCitesRecords =
      format === 'csv'
        ? []
        : extractSqlRows(nonCitesRes).map((r) => ({
            year: Number(r.report_year || year),
            month: Math.max(1, Math.min(12, Number(r.report_month || 1))),
            fluxCategory: String(r.flux_category || 'HORS_CITES') as CitesFluxCategory,
            permitNumber: r.permit_number || '',
            externalPermitNumber: r.external_permit_number || '',
            isExternalImport: Boolean(r.is_external_import),
            permitType: r.permit_type,
            status: r.status,
            label: r.declared_label || r.scientific_name || r.description || '',
            description: r.description || '',
            quantityAuthorized: Number(r.quantity_authorized || 0),
            quantityEndorsed:
              r.quantity_endorsed !== null && r.quantity_endorsed !== undefined ? Number(r.quantity_endorsed) : null,
            unit: r.unit || 'kg',
            importerName: r.importer_name || '',
            importerCountry: r.importer_country || '',
            exporterName: r.exporter_name || '',
            exporterCountry: r.exporter_country || '',
            borderPost: r.border_post_name_snapshot || '',
            billOfLadingNumber: r.bill_of_lading_number || '',
            issuedAt: r.issued_at ? String(r.issued_at).slice(0, 10) : '',
            endorsedAt: r.endorsed_at ? String(r.endorsed_at).slice(0, 10) : '',
          }));

    if (format === 'csv') {
      const headers = [
        'Year',
        'Appendix',
        'Taxon',
        'CommonName',
        'Importer',
        'Exporter',
        'Origin',
        'QuantityAuthorized',
        'QuantityExportedEndorsed',
        'Unit',
        'TermDescription',
        'Purpose',
        'Source',
        'PermitNumber',
        'PermitType',
        'Status',
        'BorderPost',
        'BillOfLading',
        'IssuedDate',
        'EndorsedDate',
      ];
      const esc = (v: unknown) => {
        const s = String(v ?? '').replace(/"/g, '""');
        return `"${s}"`;
      };
      const csvLines = [
        headers.join(';'),
        ...records.map((r) =>
          [
            r.year,
            r.appendix,
            r.taxon,
            r.commonName,
            r.importerCountry,
            r.exporterCountry,
            r.originCountry,
            r.quantityAuthorized,
            r.quantityEndorsed ?? '',
            r.unit,
            r.termDescription,
            r.purposeCode,
            r.sourceCode,
            r.permitNumber,
            r.permitType,
            r.status,
            r.borderPost,
            r.billOfLadingNumber,
            r.issuedAt,
            r.endorsedAt,
          ]
            .map(esc)
            .join(';')
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="CITES_Senegal_Annual_Report_${year}.csv"`);
      return res.send('\uFEFF' + csvLines.join('\r\n'));
    }

    const byAppendixMap = new Map<string, { appendix: string; lines: number; quantityAuthorized: number; quantityEndorsed: number }>();
    const permitNums = new Set<string>();
    const endorsedPermitNums = new Set<string>();
    for (const r of records) {
      if (r.permitNumber) {
        permitNums.add(String(r.permitNumber));
        if (r.status === 'ENDORSED') endorsedPermitNums.add(String(r.permitNumber));
      }
      const appKey = String(r.appendix || 'N/A');
      const cur = byAppendixMap.get(appKey) || { appendix: appKey, lines: 0, quantityAuthorized: 0, quantityEndorsed: 0 };
      cur.lines += 1;
      cur.quantityAuthorized += Number(r.quantityAuthorized || 0);
      cur.quantityEndorsed += Number(r.quantityEndorsed || 0);
      byAppendixMap.set(appKey, cur);
    }
    const orderRank: Record<string, number> = { I: 1, II: 2, III: 3 };
    const byAppendix = Array.from(byAppendixMap.values()).sort(
      (a, b) => (orderRank[a.appendix] || 99) - (orderRank[b.appendix] || 99)
    );

    // Synthèse Direction : séparation stricte par (flux, unité) - zéro somme hétérogène
    const unitTotalsMap = new Map<
      string,
      { fluxCategory: CitesFluxCategory; unit: string; lines: number; quantityAuthorized: number; quantityEndorsed: number }
    >();
    const topSpeciesMap = new Map<
      string,
      { fluxCategory: CitesFluxCategory; label: string; unit: string; lines: number; quantityAuthorized: number; quantityEndorsed: number }
    >();
    const topCountriesMap = new Map<
      string,
      { country: string; permits: Set<string>; lines: number; fluxCategories: Set<string> }
    >();
    const monthLabels = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];
    const monthlyAcc = Array.from({ length: 12 }, (_, idx) => ({
      month: idx + 1,
      label: monthLabels[idx],
      citesPermitSet: new Set<string>(),
      horsCitesPermitSet: new Set<string>(),
      artsDiversPermitSet: new Set<string>(),
      citesLines: 0,
      nonCitesLines: 0,
    }));

    const horsCitesPermitsSet = new Set<string>();
    const artsDiversPermitsSet = new Set<string>();

    const pushAgg = (
      flux: CitesFluxCategory,
      permitNum: string,
      month: number,
      label: string,
      unit: string,
      qtyAuth: number,
      qtyEnd: number,
      country: string
    ) => {
      const cleanUnit = String(unit || 'spécimens').trim().toLowerCase();
      const uKey = `${flux}||${cleanUnit}`;
      const uCur = unitTotalsMap.get(uKey) || {
        fluxCategory: flux,
        unit: unit || 'spécimens',
        lines: 0,
        quantityAuthorized: 0,
        quantityEndorsed: 0,
      };
      uCur.lines += 1;
      uCur.quantityAuthorized += qtyAuth;
      uCur.quantityEndorsed += qtyEnd;
      unitTotalsMap.set(uKey, uCur);

      const cleanLabel = String(label || 'Non précisé').trim();
      const spKey = `${flux}||${cleanLabel.toUpperCase()}||${cleanUnit}`;
      const spCur = topSpeciesMap.get(spKey) || {
        fluxCategory: flux,
        label: cleanLabel,
        unit: unit || 'spécimens',
        lines: 0,
        quantityAuthorized: 0,
        quantityEndorsed: 0,
      };
      spCur.lines += 1;
      spCur.quantityAuthorized += qtyAuth;
      spCur.quantityEndorsed += qtyEnd;
      topSpeciesMap.set(spKey, spCur);

      const cleanCountry = String(country || 'Inconnu').trim();
      const cKey = cleanCountry.toUpperCase();
      const cCur = topCountriesMap.get(cKey) || {
        country: cleanCountry,
        permits: new Set<string>(),
        lines: 0,
        fluxCategories: new Set<string>(),
      };
      if (permitNum) cCur.permits.add(permitNum);
      cCur.lines += 1;
      cCur.fluxCategories.add(flux);
      topCountriesMap.set(cKey, cCur);

      const mEntry = monthlyAcc[Math.max(0, Math.min(11, month - 1))];
      if (flux === 'CITES') {
        if (permitNum) mEntry.citesPermitSet.add(permitNum);
        mEntry.citesLines += 1;
      } else if (flux === 'HORS_CITES') {
        if (permitNum) {
          mEntry.horsCitesPermitSet.add(permitNum);
          horsCitesPermitsSet.add(permitNum);
        }
        mEntry.nonCitesLines += 1;
      } else {
        if (permitNum) {
          mEntry.artsDiversPermitSet.add(permitNum);
          artsDiversPermitsSet.add(permitNum);
        }
        mEntry.nonCitesLines += 1;
      }
    };

    for (const r of records) {
      const partnerCountry = r.permitType === 'IMPORT' ? r.exporterCountry : r.importerCountry;
      pushAgg(
        'CITES',
        String(r.permitNumber || ''),
        r.month,
        r.taxon || r.commonName || r.termDescription,
        r.unit,
        Number(r.quantityAuthorized || 0),
        Number(r.quantityEndorsed ?? 0),
        partnerCountry
      );
    }
    for (const r of nonCitesRecords) {
      const partnerCountry = r.permitType === 'IMPORT' ? r.exporterCountry : r.importerCountry;
      pushAgg(
        r.fluxCategory,
        String(r.permitNumber || ''),
        r.month,
        r.label,
        r.unit,
        Number(r.quantityAuthorized || 0),
        Number(r.quantityEndorsed ?? 0),
        partnerCountry
      );
    }

    const totalsByUnit = Array.from(unitTotalsMap.values()).sort((a, b) =>
      a.fluxCategory === b.fluxCategory ? b.lines - a.lines : a.fluxCategory.localeCompare(b.fluxCategory)
    );
    const topSpecies = Array.from(topSpeciesMap.values())
      .sort((a, b) => (b.lines !== a.lines ? b.lines - a.lines : b.quantityAuthorized - a.quantityAuthorized))
      .slice(0, 12);
    const topCountries = Array.from(topCountriesMap.values())
      .map((c) => ({
        country: c.country,
        permitsCount: c.permits.size,
        linesCount: c.lines,
        fluxCategories: Array.from(c.fluxCategories),
      }))
      .sort((a, b) => (b.permitsCount !== a.permitsCount ? b.permitsCount - a.permitsCount : b.linesCount - a.linesCount))
      .slice(0, 12);

    const monthly = monthlyAcc.map((m) => ({
      month: m.month,
      label: m.label,
      citesPermits: m.citesPermitSet.size,
      horsCitesPermits: m.horsCitesPermitSet.size,
      artsDiversPermits: m.artsDiversPermitSet.size,
      citesLines: m.citesLines,
      nonCitesLines: m.nonCitesLines,
    }));
    const quarterly = [0, 1, 2, 3].map((qIdx) => {
      const slice = monthlyAcc.slice(qIdx * 3, qIdx * 3 + 3);
      const cSet = new Set<string>();
      const hSet = new Set<string>();
      const aSet = new Set<string>();
      let cLines = 0;
      let ncLines = 0;
      for (const m of slice) {
        m.citesPermitSet.forEach((v) => cSet.add(v));
        m.horsCitesPermitSet.forEach((v) => hSet.add(v));
        m.artsDiversPermitSet.forEach((v) => aSet.add(v));
        cLines += m.citesLines;
        ncLines += m.nonCitesLines;
      }
      return {
        quarter: qIdx + 1,
        label: `T${qIdx + 1}`,
        citesPermits: cSet.size,
        horsCitesPermits: hSet.size,
        artsDiversPermits: aSet.size,
        citesLines: cLines,
        nonCitesLines: ncLines,
      };
    });

    const rejectedPermits = extractSqlRows(rejectedRes).map((r) => ({
      id: Number(r.id),
      requestNumber: String(r.request_number || ''),
      permitType: String(r.permit_type || ''),
      exporterName: String(r.exporter_name || ''),
      exporterCountry: String(r.exporter_country || ''),
      importerName: String(r.importer_name || ''),
      importerCountry: String(r.importer_country || ''),
      rejectionReason: r.rejection_reason ? String(r.rejection_reason) : 'Motif non précisé',
      rejectedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
      itemsSummary: Array.isArray(r.items_summary) ? r.items_summary : [],
    }));

    const alerts = extractSqlRows(alertsRes).map((a) => ({
      id: Number(a.id),
      categoryCode: String(a.category_code || ''),
      severity: String(a.severity || 'HIGH'),
      title: String(a.title || ''),
      description: String(a.description || ''),
      permitId: a.permit_id ? Number(a.permit_id) : null,
      permitReference: a.permit_reference ? String(a.permit_reference) : null,
      borderPostName: a.border_post_name ? String(a.border_post_name) : null,
      status: String(a.status || 'OPEN'),
      resolutionNote: a.resolution_note ? String(a.resolution_note) : null,
      createdAt: a.created_at ? new Date(a.created_at).toISOString() : null,
    }));

    return res.json({
      year,
      totalLines: records.length,
      summary: {
        authorizedPermits: permitNums.size,
        endorsedPermits: endorsedPermitNums.size,
        authorizedLines: records.length,
        horsCitesPermits: horsCitesPermitsSet.size,
        artsDiversPermits: artsDiversPermitsSet.size,
        rejectedCount: rejectedPermits.length,
        alertsCount: alerts.length,
        openAlertsCount: alerts.filter((a) => a.status === 'OPEN' || a.status === 'INVESTIGATING').length,
      },
      byAppendix,
      totalsByUnit,
      topSpecies,
      topCountries,
      monthly,
      quarterly,
      records,
      nonCitesRecords,
      rejectedPermits,
      alerts,
    });
  } catch (err) {
    console.error('[CITES] getCitesAnnualReport failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la génération du rapport annuel CITES.' });
  }
}

// ============================================================================
// 6. ENDPOINTS PUBLICS (VÉRIFICATION QR INTERNATIONALE & AUTO-INSCRIPTION DEMANDEUR)
// ============================================================================

export async function publicVerifyCitesPermit(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const rawToken = String(req.params.token || '').trim();
    if (!rawToken || rawToken.length < 4) {
      return res.status(400).json({ valid: false, verdict: 'INVALID', message: 'Code de vérification invalide.' });
    }

    const found = await db.execute(sql`
      SELECT id FROM cites_permits
      WHERE verification_token = ${rawToken}
         OR UPPER(COALESCE(permit_number, '')) = UPPER(${rawToken})
      LIMIT 1
    `);
    const id = Number(extractSqlRows(found)[0]?.id || 0);
    if (!id) {
      return res.status(404).json({
        valid: false,
        verdict: 'NOT_FOUND',
        message: 'Aucun permis CITES officiel trouvé dans le registre DEFCCS Sénégal.',
      });
    }

    const loaded = await loadPermitWithChildren(id);
    if (!loaded) {
      return res.status(404).json({
        valid: false,
        verdict: 'NOT_FOUND',
        message: 'Aucun dossier CITES trouvé dans le registre DEFCCS Sénégal.',
      });
    }

    const p = loaded.permit;
    const { _rawToken: _hidden2, ...publicAuthority } = await loadCitesAuthoritySettings();

    // Dossier encore en instruction (non encore délivré) : retourner le suivi en direct (expéditeur, destinataire, espèces, statut)
    if (!p.permitNumber) {
      await logCitesEvent({
        permitId: id,
        eventType: 'PUBLIC_QR_VERIFIED',
        actorName: 'Autorité de contrôle / Public',
        actorRole: 'public',
        details: { verdict: 'IN_PROGRESS', status: p.status, ip: String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0] },
      });
      return res.json({
        valid: false,
        verdict: 'IN_PROGRESS',
        message: "Dossier en cours d'instruction - permis officiel pas encore délivré.",
        authority: publicAuthority,
        verifiedAt: new Date().toISOString(),
        permit: {
          permitNumber: null,
          requestNumber: p.requestNumber,
          verificationToken: p.verificationToken,
          status: p.status,
          permitType: p.permitType,
          otherPermitType: p.otherPermitType,
          validUntil: p.validUntil,
          importerName: p.importerName,
          importerCountry: p.importerCountry,
          exporterName: p.exporterName,
          exporterCountry: p.exporterCountry,
          purposeCode: p.purposeCode,
          items: (p.items || []).map((it: any) => ({
            id: it.id,
            blockLabel: it.blockLabel,
            declaredLabel: it.declaredLabel,
            scientificName: it.scientificName,
            commonName: it.commonName,
            description: it.description,
            appendix: it.appendix,
            sourceCode: it.sourceCode,
            quantityAuthorized: it.quantityAuthorized,
            unit: it.unit,
            quantityEndorsed: it.quantityEndorsed,
          })),
        },
      });
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const isExpired = Boolean(p.validUntil && p.validUntil < todayIso && p.status !== 'ENDORSED');
    const integrityOk =
      p.integrity.issuedIntegrityValid &&
      (p.status !== 'ENDORSED' || p.integrity.endorsedIntegrityValid === true);

    let verdict: 'VALID_ISSUED' | 'VALID_ENDORSED' | 'EXPIRED' | 'CANCELLED' | 'TAMPERED' = 'VALID_ISSUED';
    if (!integrityOk) verdict = 'TAMPERED';
    else if (p.status === 'CANCELLED') verdict = 'CANCELLED';
    else if (p.status === 'ENDORSED') verdict = 'VALID_ENDORSED';
    else if (isExpired || p.status === 'EXPIRED') verdict = 'EXPIRED';

    await logCitesEvent({
      permitId: id,
      eventType: 'PUBLIC_QR_VERIFIED',
      actorName: 'Autorité de contrôle / Public',
      actorRole: 'public',
      details: { verdict, ip: String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0] },
    });

    return res.json({
      valid: verdict === 'VALID_ISSUED' || verdict === 'VALID_ENDORSED',
      verdict,
      authority: publicAuthority,
      verifiedAt: new Date().toISOString(),
      permit: {
        permitNumber: p.permitNumber,
        requestNumber: p.requestNumber,
        verificationToken: p.verificationToken,
        status: isExpired ? 'EXPIRED' : p.status,
        permitType: p.permitType,
        otherPermitType: p.otherPermitType,
        validUntil: p.validUntil,
        importerName: p.importerName,
        importerAddress: p.importerAddress,
        importerCountry: p.importerCountry,
        exporterName: p.exporterName,
        exporterAddress: p.exporterAddress,
        exporterCountry: p.exporterCountry,
        specialConditions: p.specialConditions,
        purposeCode: p.purposeCode,
        securityStampNumber: p.securityStampNumber,
        managementAuthorityName: p.managementAuthorityName,
        managementAuthorityAddress: p.managementAuthorityAddress,
        issuePlace: p.issuePlace,
        issuedAt: p.issuedAt,
        signatoryName: p.signatoryName,
        signatoryTitle: p.signatoryTitle,
        signatureImage: p.signatureImage,
        stampImage: p.stampImage,
        documentHash: p.documentHash,
        endorsedAt: p.endorsedAt,
        endorsedByName: p.endorsedByName,
        endorsementSignatureImage: p.endorsementSignatureImage,
        endorsementStampImage: p.endorsementStampImage,
        borderPostName: p.borderPostName,
        endorsementNotes: p.endorsementNotes,
        billOfLadingNumber: p.billOfLadingNumber,
        postEndorsementHash: p.postEndorsementHash,
        integrity: p.integrity,
        items: p.items,
      },
    });
  } catch (err) {
    console.error('[CITES] publicVerifyCitesPermit failed:', err);
    return res.status(500).json({ valid: false, verdict: 'ERROR', message: 'Erreur lors de la vérification du permis.' });
  }
}

/**
 * GET /api/public/cites/verify/:token/pdf?version=latest|signed&download=1
 * Sert directement le PDF officiel du permis CITES signé (et imputé Case 14 si visé)
 * afin que tout scan de QR Code sur Android, iOS ou ordinateur affiche le PDF natif sans blocage.
 */
export async function publicDownloadCitesPermitPdf(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const rawToken = String(req.params.token || '').trim();
    if (!rawToken || rawToken.length < 4) {
      return res.status(400).json({ message: 'Code de vérification invalide.' });
    }

    const found = await db.execute(sql`
      SELECT id FROM cites_permits
      WHERE verification_token = ${rawToken}
         OR UPPER(COALESCE(permit_number, '')) = UPPER(${rawToken})
      LIMIT 1
    `);
    const id = Number(extractSqlRows(found)[0]?.id || 0);
    if (!id) {
      return res.status(404).json({ message: 'Permis CITES introuvable dans le registre officiel DEFCCS Sénégal.' });
    }

    const loaded = await loadPermitWithChildren(id);
    if (!loaded || !loaded.permit?.permitNumber) {
      return res.status(404).json({ message: 'Ce dossier ne dispose pas encore de permis officiel délivré.' });
    }

    const p = loaded.permit;
    const integrityOk =
      p.integrity.issuedIntegrityValid &&
      (p.status !== 'ENDORSED' || p.integrity.endorsedIntegrityValid === true);
    if (!integrityOk) {
      return res.status(409).json({ message: "Intégrité cryptographique invalide - génération du PDF bloquée." });
    }

    const { _rawToken: _hidden, ...publicAuthority } = await loadCitesAuthoritySettings();
    const rawVersion = String(req.query.version || 'latest').toLowerCase();
    const version: ServerCitesPdfVersion =
      rawVersion === 'signed' ? 'signed' : rawVersion === 'endorsed' ? 'endorsed' : 'latest';
    const forceDownload = String(req.query.download || '') === '1';

    const { buffer, fileName } = await generateCitesOfficialPdfBuffer(p, publicAuthority, version);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${forceDownload ? 'attachment' : 'inline'}; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buffer);
  } catch (err) {
    console.error('[CITES] publicDownloadCitesPermitPdf failed:', err);
    return res.status(500).json({ message: 'Impossible de générer le PDF officiel du permis CITES.' });
  }
}

function maskEmailAddress(email: string): string {
  const trimmed = String(email || '').trim();
  const at = trimmed.indexOf('@');
  if (at <= 1) return trimmed;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}${domain}`;
}

function escapeEmailHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hashCitesOtpCode(challengeToken: string, code: string): string {
  return crypto
    .createHmac('sha256', getJwtSecret())
    .update(`cites-otp:${challengeToken}:${code.trim()}`)
    .digest('hex');
}

function verifyCitesOtpCodeHash(challengeToken: string, candidateCode: string, expectedHash: string): boolean {
  if (!expectedHash) return false;
  const computed = hashCitesOtpCode(challengeToken, candidateCode);
  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(String(expectedHash).trim(), 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractRequestUserAgent(req: Request): string {
  return String(req.headers['user-agent'] || '').trim().slice(0, 180);
}

function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

async function sendCitesOtpEmail(email: string, code: string, purpose: 'REGISTER' | 'PASSWORD_RESET', fullName?: string): Promise<boolean> {
  const title =
    purpose === 'REGISTER'
      ? 'Code de vérification de votre inscription e-CITES'
      : 'Code de réinitialisation de votre mot de passe e-CITES';
  const intro =
    purpose === 'REGISTER'
      ? 'Pour finaliser la création de votre compte demandeur sur le portail officiel <strong>e-CITES Sénégal</strong>, saisissez le code à 6 chiffres ci-dessous :'
      : 'Vous avez demandé la réinitialisation de votre mot de passe sur le portail <strong>e-CITES Sénégal</strong>. Saisissez le code à 6 chiffres ci-dessous :';
  const safeName = fullName ? escapeEmailHtml(fullName) : '';
  return sendCitesEmailNonBlocking(
    email,
    `[e-CITES Sénégal] ${code} - ${title}`,
    `<!DOCTYPE html><html lang="fr"><body style="font-family:system-ui,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
      <div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
        <div style="background:#0f766e;color:#fff;padding:18px 24px;">
          <h2 style="margin:0;font-size:17px;">Portail e-CITES Sénégal - DEFCCS</h2>
        </div>
        <div style="padding:24px;font-size:14px;line-height:1.6;">
          <p>Bonjour${safeName ? ` <strong>${safeName}</strong>` : ''},</p>
          <p>${intro}</p>
          <div style="margin:20px 0;padding:16px;background:#f0fdfa;border:1px solid #99f6e4;border-radius:12px;text-align:center;">
            <span style="font-size:30px;font-weight:800;letter-spacing:8px;color:#115e59;font-family:monospace;">${escapeEmailHtml(code)}</span>
          </div>
          <p style="font-size:12px;color:#64748b;">Ce code est valable pendant 10 minutes et ne contient aucun lien cliquable. Si vous n'êtes pas à l'origine de cette demande, vous pouvez ignorer cet e-mail en toute sécurité.</p>
        </div>
      </div>
    </body></html>`
  );
}

export async function publicRequestCitesRegisterOtp(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const regPolicy = await isDomainSelfRegistrationAllowed('CITES', detectClientChannel(req).channel);
    if (!regPolicy.allowed) {
      return res.status(403).json({
        message: "L'inscription publique sur le portail e-CITES est actuellement désactivée sur cet appareil.",
      });
    }

    const parsed = registerApplicantSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    }
    const d = parsed.data;
    const clientIp = extractClientIp(req);
    const [ipLimit, emailLimit] = await Promise.all([
      checkDistributedRateLimit(`cites-reg-otp:ip:${clientIp}`, 10, 15 * 60),
      checkDistributedRateLimit(`cites-reg-otp:email:${d.email.toLowerCase()}`, 4, 15 * 60),
    ]);
    if (!ipLimit.allowed || !emailLimit.allowed) {
      return res.status(429).json({
        message: 'Trop de demandes de vérification. Veuillez patienter quelques minutes avant de réessayer.',
      });
    }

    const applicantTypeCode = String(d.applicantType || 'PARTICULIER').trim().toUpperCase();
    const typeRes = await db.execute(sql`
      SELECT code, label, requires_organization, organization_field_mode, organization_label, extra_field_mode, extra_field_label
      FROM cites_applicant_types
      WHERE UPPER(code) = ${applicantTypeCode} AND is_active = true
      LIMIT 1
    `);
    const typeRow = extractSqlRows(typeRes)[0];
    const orgMode = String(
      typeRow?.organization_field_mode || (typeRow?.requires_organization ? 'REQUIRED' : 'DISABLED')
    ).toUpperCase();
    const orgLabel = String(typeRow?.organization_label || "Nom de l'organisation / Société").trim();
    const extraMode = String(typeRow?.extra_field_mode || 'NONE').toUpperCase();
    const extraLabel = String(typeRow?.extra_field_label || 'Information complémentaire').trim();

    if (orgMode === 'REQUIRED' && (!d.organization || d.organization.trim().length < 2)) {
      return res.status(400).json({ message: `Le champ « ${orgLabel} » est obligatoire pour ce profil.` });
    }
    if (extraMode === 'REQUIRED' && (!d.extraFieldValue || d.extraFieldValue.trim().length < 2)) {
      return res.status(400).json({ message: `Le champ « ${extraLabel} » est obligatoire pour ce profil.` });
    }

    const existing = await db.execute(sql`
      SELECT id FROM users WHERE LOWER(username) = LOWER(${d.username}) OR LOWER(email) = LOWER(${d.email}) LIMIT 1
    `);
    if (extractSqlRows(existing).length > 0) {
      return res.status(409).json({ message: 'Un compte existe déjà avec cet identifiant ou cette adresse email.' });
    }

    const passwordHash = await hashPassword(d.password, 10);
    const challengeToken = crypto.randomBytes(24).toString('hex');
    const otpCode = generateSixDigitOtp();
    const codeHash = hashCitesOtpCode(challengeToken, otpCode);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const pendingPayload = {
      firstName: d.firstName,
      lastName: d.lastName,
      username: d.username,
      email: d.email,
      phone: d.phone,
      applicantType: typeRow?.code || applicantTypeCode,
      applicantTypeLabel: typeRow?.label || applicantTypeCode,
      organization: orgMode === 'DISABLED' ? null : d.organization?.trim() || null,
      extraFieldValue: extraMode === 'NONE' ? null : d.extraFieldValue?.trim() || null,
      passwordHash,
    };

    await db.execute(sql`
      UPDATE cites_email_otps
      SET consumed_at = NOW()
      WHERE LOWER(email) = LOWER(${d.email}) AND purpose = 'REGISTER' AND consumed_at IS NULL
    `);

    await db.execute(sql`
      INSERT INTO cites_email_otps (challenge_token, purpose, email, code_hash, payload, ip_address, expires_at)
      VALUES (${challengeToken}, 'REGISTER', ${d.email}, ${codeHash}, ${JSON.stringify(pendingPayload)}::jsonb, ${clientIp.slice(0, 128)}, ${expiresAt}::timestamp)
    `);

    const emailSent = await sendCitesOtpEmail(d.email, otpCode, 'REGISTER', `${d.firstName} ${d.lastName}`.trim());
    const isProd = process.env.NODE_ENV === 'production';
    if (isProd && !emailSent) {
      return res.status(503).json({
        message: "Impossible d'envoyer l'e-mail de vérification pour le moment. Veuillez réessayer.",
      });
    }

    return res.status(200).json({
      challengeToken,
      maskedEmail: maskEmailAddress(d.email),
      resendCooldownSeconds: 30,
      emailSent,
      ...(!isProd && !emailSent ? { devOtpCode: otpCode } : {}),
    });
  } catch (err) {
    console.error('[CITES] publicRequestCitesRegisterOtp failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'envoi du code de vérification." });
  }
}

export async function publicVerifyCitesRegisterOtp(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const regPolicy = await isDomainSelfRegistrationAllowed('CITES', detectClientChannel(req).channel);
    if (!regPolicy.allowed) {
      return res.status(403).json({
        message: "L'inscription publique sur le portail e-CITES est actuellement désactivée sur cet appareil.",
      });
    }
    const parsed = z
      .object({
        challengeToken: z.string().trim().min(10).max(120),
        code: z.string().trim().regex(/^\d{6}$/, 'Le code doit contenir exactement 6 chiffres.'),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_CODE', message: 'Code à 6 chiffres invalide.' });
    }

    const clientIp = extractClientIp(req);
    const [ipLimit, tokenLimit] = await Promise.all([
      checkDistributedRateLimit(`cites-reg-verify:ip:${clientIp}`, 15, 15 * 60),
      checkDistributedRateLimit(`cites-reg-verify:tok:${parsed.data.challengeToken}`, 10, 15 * 60),
    ]);
    if (!ipLimit.allowed || !tokenLimit.allowed) {
      return res.status(429).json({
        code: 'TOO_MANY_ATTEMPTS',
        message: 'Trop de tentatives. Veuillez patienter avant de réessayer.',
      });
    }

    const rowRes = await db.execute(sql`
      SELECT * FROM cites_email_otps
      WHERE challenge_token = ${parsed.data.challengeToken}
        AND purpose = 'REGISTER'
      LIMIT 1
    `);
    const otpRow = extractSqlRows(rowRes)[0];
    if (!otpRow || otpRow.consumed_at) {
      return res.status(400).json({ code: 'EXPIRED', message: 'Session de vérification expirée. Veuillez recommencer.' });
    }
    if (new Date(otpRow.expires_at).getTime() < Date.now()) {
      return res.status(400).json({ code: 'EXPIRED', message: 'Ce code a expiré. Demandez un nouveau code.' });
    }
    if (Number(otpRow.attempts || 0) >= 5) {
      return res.status(429).json({
        code: 'TOO_MANY_ATTEMPTS',
        message: 'Trop de tentatives incorrectes. Veuillez demander un nouveau code.',
      });
    }

    if (!verifyCitesOtpCodeHash(parsed.data.challengeToken, parsed.data.code, String(otpRow.code_hash))) {
      const nextAttempts = Number(otpRow.attempts || 0) + 1;
      if (nextAttempts >= 5) {
        await db.execute(sql`
          UPDATE cites_email_otps SET attempts = ${nextAttempts}, consumed_at = NOW() WHERE id = ${Number(otpRow.id)}
        `);
        return res.status(429).json({
          code: 'TOO_MANY_ATTEMPTS',
          message: 'Trop de tentatives incorrectes. Veuillez demander un nouveau code.',
          remainingAttempts: 0,
        });
      }
      await db.execute(sql`
        UPDATE cites_email_otps SET attempts = ${nextAttempts} WHERE id = ${Number(otpRow.id)}
      `);
      return res.status(400).json({
        code: 'INVALID_CODE',
        message: 'Ce code est incorrect.',
        remainingAttempts: Math.max(0, 5 - nextAttempts),
      });
    }

    const p = (otpRow.payload && typeof otpRow.payload === 'object' ? otpRow.payload : {}) as Record<string, any>;
    const existing = await db.execute(sql`
      SELECT id FROM users WHERE LOWER(username) = LOWER(${p.username}) OR LOWER(email) = LOWER(${p.email}) LIMIT 1
    `);
    if (extractSqlRows(existing).length > 0) {
      return res.status(409).json({ message: 'Un compte existe déjà avec cet identifiant ou cette adresse email.' });
    }

    const createdUserRes = await db.execute(sql`
      INSERT INTO users (username, password, email, first_name, last_name, phone, role, is_active, active, is_suspended)
      VALUES (${p.username}, ${p.passwordHash}, ${p.email}, ${p.firstName}, ${p.lastName}, ${p.phone}, 'cites-applicant', true, true, false)
      RETURNING id, username, email, first_name, last_name, role
    `);
    const createdUser = extractSqlRows(createdUserRes)[0];
    const newUserId = Number(createdUser.id);

    const domRes = await db.execute(sql`
      SELECT id FROM domaines WHERE UPPER(nom_domaine) = 'CITES' OR LOWER(code_slug) = 'cites' LIMIT 1
    `);
    const citesDomaineId = extractSqlRows(domRes)[0]?.id ? Number(extractSqlRows(domRes)[0].id) : null;

    await db.execute(sql`
      INSERT INTO user_domains (user_id, domain, domaine_id, active)
      VALUES (${newUserId}, 'CITES', ${citesDomaineId}, true)
      ON CONFLICT DO NOTHING
    `);

    await db.execute(sql`
      INSERT INTO cites_applicants (user_id, applicant_type, organization_name, ninea_or_rc, phone, email, country)
      VALUES (${newUserId}, ${p.applicantType || 'PARTICULIER'}, ${p.organization || null}, ${p.extraFieldValue || null}, ${p.phone || null}, ${p.email}, 'Sénégal')
      ON CONFLICT (user_id) DO NOTHING
    `);

    await db.execute(sql`
      UPDATE cites_email_otps
      SET verified_at = NOW(), consumed_at = NOW(), user_id = ${newUserId}
      WHERE id = ${Number(otpRow.id)}
    `);

    await logCitesEvent({
      permitId: null,
      eventType: 'APPLICANT_ACCOUNT_CREATED',
      actorUserId: newUserId,
      actorName: `${p.firstName || ''} ${p.lastName || ''}`.trim(),
      actorRole: 'cites-applicant',
      details: { username: p.username, applicantType: p.applicantType, organization: p.organization, emailVerified: true },
    });

    const authority = await loadCitesAuthoritySettings();
    const portalUrl = `${authority.website.replace(/\/+$/, '')}/cites-login`;
    void sendCitesEmailNonBlocking(
      p.email,
      '[e-CITES Sénégal] Bienvenue - Votre compte demandeur est confirmé',
      `<!DOCTYPE html><html lang="fr"><body style="font-family:system-ui,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
        <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <div style="background:#0f766e;color:#fff;padding:18px 24px;">
            <h2 style="margin:0;font-size:18px;">Portail e-CITES Sénégal - DEFCCS</h2>
          </div>
          <div style="padding:24px;font-size:14px;line-height:1.6;">
            <p>Bonjour <strong>${p.firstName} ${p.lastName}</strong>,</p>
            <p>Votre adresse e-mail est confirmée et votre compte demandeur sur <strong>e-CITES Sénégal</strong> est maintenant actif.</p>
            <p><strong>Identifiant :</strong> <code>${p.username}</code><br/><strong>Portail :</strong> <a href="${portalUrl}">${portalUrl}</a></p>
          </div>
        </div>
      </body></html>`
    );

    return res.status(201).json({
      verified: true,
      username: createdUser.username,
      message: 'Adresse e-mail confirmée et compte demandeur créé avec succès.',
    });
  } catch (err) {
    console.error('[CITES] publicVerifyCitesRegisterOtp failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la vérification du code.' });
  }
}

export async function publicRequestCitesPasswordResetOtp(req: Request, res: Response) {
  const startedAt = Date.now();
  try {
    await ensureCitesTables();
    const resetPolicy = await isDomainPasswordResetAllowed('CITES', detectClientChannel(req).channel);
    if (!resetPolicy.allowed) {
      return res.status(403).json({
        message: 'La réinitialisation de mot de passe est actuellement désactivée pour e-CITES sur cet appareil.',
      });
    }

    const identifier = String(req.body?.identifier || '').trim();
    if (identifier.length < 3 || identifier.length > 254) {
      return res.status(400).json({ message: 'Veuillez saisir votre identifiant ou votre adresse e-mail.' });
    }

    const clientIp = extractClientIp(req);
    const userAgent = extractRequestUserAgent(req);
    const normalizedIdentifier = identifier.toLowerCase();
    const [ipLimit, idLimit] = await Promise.all([
      checkDistributedRateLimit(`cites-pwd-reset-req:ip:${clientIp}`, 10, 15 * 60),
      checkDistributedRateLimit(`cites-pwd-reset-req:id:${normalizedIdentifier}`, 3, 15 * 60),
    ]);
    if (!ipLimit.allowed || !idLimit.allowed) {
      return res.status(429).json({
        message: 'Trop de demandes de réinitialisation. Veuillez patienter quelques minutes avant de réessayer.',
      });
    }

    const isProd = process.env.NODE_ENV === 'production';
    const hasSmtp = Boolean(resolvePasswordResetSmtpConfig() || resolveSmtpConfig());
    if (isProd && !hasSmtp) {
      return res.status(503).json({
        message: "Impossible d'envoyer le code de réinitialisation par e-mail pour le moment.",
      });
    }

    const userRes = await db.execute(sql`
      SELECT u.id, u.username, u.email, u.first_name, u.last_name
      FROM users u
      WHERE COALESCE(u.is_active, true) = true
        AND COALESCE(u.is_suspended, false) = false
        AND (LOWER(u.email) = LOWER(${identifier}) OR LOWER(u.username) = LOWER(${identifier}))
      LIMIT 1
    `);
    const uRow = extractSqlRows(userRes)[0];
    const hasValidEmail = Boolean(uRow && uRow.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(uRow.email)));

    const challengeToken = crypto.randomBytes(24).toString('hex');
    let devOtpCode: string | undefined;
    let emailSent = hasSmtp;

    if (hasValidEmail && uRow) {
      const otpCode = generateSixDigitOtp();
      const codeHash = hashCitesOtpCode(challengeToken, otpCode);
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const email = String(uRow.email).trim();

      // Invalider les anciens OTP de réinitialisation non consommés de cet utilisateur
      await db.execute(sql`
        UPDATE cites_email_otps
        SET consumed_at = NOW()
        WHERE user_id = ${Number(uRow.id)}
          AND purpose = 'PASSWORD_RESET'
          AND consumed_at IS NULL
      `);

      await db.execute(sql`
        INSERT INTO cites_email_otps (challenge_token, purpose, email, user_id, code_hash, ip_address, expires_at)
        VALUES (${challengeToken}, 'PASSWORD_RESET', ${email}, ${Number(uRow.id)}, ${codeHash}, ${clientIp.slice(0, 128)}, ${expiresAt}::timestamp)
      `);

      const fullName = [uRow.first_name, uRow.last_name].filter(Boolean).join(' ').trim();
      if (isProd) {
        // Envoi SMTP découplé en production (anti-énumération par temps de réponse OWASP)
        void sendCitesOtpEmail(email, otpCode, 'PASSWORD_RESET', fullName).catch((mailErr) => {
          console.error('[CITES] Échec envoi e-mail OTP mot de passe oublié:', mailErr);
        });
      } else {
        emailSent = await sendCitesOtpEmail(email, otpCode, 'PASSWORD_RESET', fullName);
        if (!emailSent) devOtpCode = otpCode;
      }

      await logCitesEvent({
        permitId: null,
        eventType: 'PASSWORD_RESET_REQUESTED',
        actorUserId: Number(uRow.id),
        actorName: fullName || String(uRow.username || email),
        actorRole: 'cites-applicant',
        details: {
          ip: clientIp,
          userAgent,
          channel: 'cites-otp',
        },
      });
    } else {
      console.warn(`[CITES-SECURITY] Demande reset mot de passe sur identifiant introuvable/inactif ip=${clientIp}`);
    }

    // Temps de réponse plancher uniforme (anti-énumération temporelle)
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs < 180) {
      await new Promise((resolve) => setTimeout(resolve, 180 - elapsedMs));
    }

    // Ne jamais divulguer si un compte existe ni l'e-mail réel d'un identifiant inconnu
    const safeMaskedEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)
      ? maskEmailAddress(identifier)
      : "l'adresse e-mail associée à votre compte";

    return res.status(200).json({
      challengeToken,
      maskedEmail: safeMaskedEmail,
      resendCooldownSeconds: 30,
      emailSent,
      ...(!isProd && devOtpCode ? { devOtpCode } : {}),
    });
  } catch (err) {
    console.error('[CITES] publicRequestCitesPasswordResetOtp failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la demande de réinitialisation.' });
  }
}

export async function publicVerifyCitesPasswordResetOtp(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const resetPolicy = await isDomainPasswordResetAllowed('CITES', detectClientChannel(req).channel);
    if (!resetPolicy.allowed) {
      return res.status(403).json({
        message: 'La réinitialisation de mot de passe est actuellement désactivée pour e-CITES sur cet appareil.',
      });
    }
    const parsed = z
      .object({
        challengeToken: z.string().trim().min(10).max(120),
        code: z.string().trim().regex(/^\d{6}$/, 'Le code doit contenir 6 chiffres.'),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_CODE', message: 'Code à 6 chiffres invalide.' });
    }

    const clientIp = extractClientIp(req);
    const userAgent = extractRequestUserAgent(req);
    const [ipLimit, tokenLimit] = await Promise.all([
      checkDistributedRateLimit(`cites-pwd-reset-verify:ip:${clientIp}`, 15, 15 * 60),
      checkDistributedRateLimit(`cites-pwd-reset-verify:tok:${parsed.data.challengeToken}`, 10, 15 * 60),
    ]);
    if (!ipLimit.allowed || !tokenLimit.allowed) {
      return res.status(429).json({
        code: 'TOO_MANY_ATTEMPTS',
        message: 'Trop de tentatives. Veuillez patienter avant de réessayer.',
      });
    }

    const rowRes = await db.execute(sql`
      SELECT * FROM cites_email_otps
      WHERE challenge_token = ${parsed.data.challengeToken}
        AND purpose = 'PASSWORD_RESET'
      LIMIT 1
    `);
    const otpRow = extractSqlRows(rowRes)[0];
    if (!otpRow || otpRow.consumed_at) {
      return res.status(400).json({
        code: 'INVALID_CODE',
        message: 'Code invalide ou expiré. Vérifiez le code reçu ou demandez-en un nouveau.',
      });
    }
    if (new Date(otpRow.expires_at).getTime() < Date.now()) {
      await db.execute(sql`
        UPDATE cites_email_otps SET consumed_at = NOW() WHERE id = ${Number(otpRow.id)}
      `);
      return res.status(400).json({ code: 'EXPIRED', message: 'Ce code a expiré. Demandez un nouveau code.' });
    }
    if (Number(otpRow.attempts || 0) >= 5) {
      await db.execute(sql`
        UPDATE cites_email_otps SET consumed_at = NOW() WHERE id = ${Number(otpRow.id)}
      `);
      return res.status(429).json({
        code: 'TOO_MANY_ATTEMPTS',
        message: 'Trop de tentatives incorrectes. Veuillez demander un nouveau code.',
      });
    }

    if (!verifyCitesOtpCodeHash(parsed.data.challengeToken, parsed.data.code, String(otpRow.code_hash))) {
      const nextAttempts = Number(otpRow.attempts || 0) + 1;
      const locked = nextAttempts >= 5;
      await db.execute(sql`
        UPDATE cites_email_otps
        SET attempts = ${nextAttempts},
            consumed_at = ${locked ? sql`NOW()` : sql`consumed_at`}
        WHERE id = ${Number(otpRow.id)}
      `);
      await logCitesEvent({
        permitId: null,
        eventType: locked ? 'PASSWORD_RESET_OTP_LOCKED' : 'PASSWORD_RESET_OTP_FAILED',
        actorUserId: otpRow.user_id ? Number(otpRow.user_id) : null,
        actorName: String(otpRow.email || 'Utilisateur'),
        actorRole: 'cites-applicant',
        details: {
          ip: clientIp,
          userAgent,
          attempts: nextAttempts,
          remainingAttempts: Math.max(0, 5 - nextAttempts),
        },
      });
      if (locked) {
        return res.status(429).json({
          code: 'TOO_MANY_ATTEMPTS',
          message: 'Trop de tentatives incorrectes. Veuillez demander un nouveau code.',
          remainingAttempts: 0,
        });
      }
      return res.status(400).json({
        code: 'INVALID_CODE',
        message: 'Ce code est incorrect.',
        remainingAttempts: Math.max(0, 5 - nextAttempts),
      });
    }

    await db.execute(sql`
      UPDATE cites_email_otps SET verified_at = NOW() WHERE id = ${Number(otpRow.id)}
    `);
    return res.json({ verified: true });
  } catch (err) {
    console.error('[CITES] publicVerifyCitesPasswordResetOtp failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la vérification du code.' });
  }
}

export async function publicConfirmCitesPasswordReset(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const resetPolicy = await isDomainPasswordResetAllowed('CITES', detectClientChannel(req).channel);
    if (!resetPolicy.allowed) {
      return res.status(403).json({
        message: 'La réinitialisation de mot de passe est actuellement désactivée pour e-CITES sur cet appareil.',
      });
    }
    const parsed = z
      .object({
        challengeToken: z.string().trim().min(10).max(120),
        newPassword: z.string().min(6, 'Le mot de passe doit contenir au moins 6 caractères.').max(128),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Mot de passe invalide.' });
    }

    const clientIp = extractClientIp(req);
    const userAgent = extractRequestUserAgent(req);
    const [ipLimit, tokenLimit] = await Promise.all([
      checkDistributedRateLimit(`cites-pwd-reset-confirm:ip:${clientIp}`, 15, 15 * 60),
      checkDistributedRateLimit(`cites-pwd-reset-confirm:tok:${parsed.data.challengeToken}`, 5, 15 * 60),
    ]);
    if (!ipLimit.allowed || !tokenLimit.allowed) {
      return res.status(429).json({ message: 'Trop de tentatives. Veuillez patienter avant de réessayer.' });
    }

    const rowRes = await db.execute(sql`
      SELECT * FROM cites_email_otps
      WHERE challenge_token = ${parsed.data.challengeToken}
        AND purpose = 'PASSWORD_RESET'
      LIMIT 1
    `);
    const otpRow = extractSqlRows(rowRes)[0];
    if (!otpRow || !otpRow.verified_at || otpRow.consumed_at || !otpRow.user_id) {
      return res.status(400).json({ message: 'Vérification expirée ou non confirmée. Veuillez recommencer.' });
    }
    if (new Date(otpRow.expires_at).getTime() < Date.now()) {
      await db.execute(sql`
        UPDATE cites_email_otps SET consumed_at = NOW() WHERE id = ${Number(otpRow.id)}
      `);
      return res.status(400).json({ message: 'Le délai de réinitialisation a expiré. Veuillez recommencer.' });
    }

    // Consommation atomique (empêche toute réutilisation concurrente du même jeton)
    const consumeRes = await db.execute(sql`
      UPDATE cites_email_otps
      SET consumed_at = NOW()
      WHERE id = ${Number(otpRow.id)}
        AND consumed_at IS NULL
        AND verified_at IS NOT NULL
      RETURNING id
    `);
    if (extractSqlRows(consumeRes).length === 0) {
      return res.status(400).json({ message: 'Cette session de réinitialisation a déjà été utilisée.' });
    }

    const resetUserId = Number(otpRow.user_id);
    const nextHash = await hashPassword(parsed.data.newPassword, 10);
    await ensureNavMenuAndPasswordAuditSchema();
    const updatedUserRes = await db.execute(sql`
      UPDATE users
      SET password = ${nextHash},
          password_reset_count = COALESCE(password_reset_count, 0) + 1,
          updated_at = NOW()
      WHERE id = ${resetUserId}
      RETURNING username, email, first_name, last_name, matricule
    `);
    const updatedAccount = extractSqlRows(updatedUserRes)[0];

    // Révoquer toutes les sessions actives et WebSockets après changement de mot de passe
    await revokeUserActiveSession(resetUserId).catch((err) => {
      console.warn('[CITES] Révocation session post-reset échouée:', err);
    });
    disconnectReplacedUserSockets(
      (req.app as any)?.io,
      (req.app as any)?.userSockets,
      resetUserId,
      '__password_reset_revoked__',
      {
        code: 'SESSION_REVOKED',
        reason: 'password_reset',
        message: "Votre mot de passe vient d'être réinitialisé. Veuillez vous reconnecter.",
      },
    );

    // Envoyer un e-mail de confirmation sécurité (sans mot de passe en clair)
    if (updatedAccount?.email && updatedAccount?.username && isPasswordResetSmtpConfigured()) {
      const recipientName = [updatedAccount.first_name, updatedAccount.last_name].filter(Boolean).join(' ').trim();
      void sendPasswordChangedConfirmEmail({
        toEmail: String(updatedAccount.email),
        recipientName: recipientName || undefined,
        username: String(updatedAccount.username),
        matricule: updatedAccount.matricule ? String(updatedAccount.matricule) : null,
      }).catch((mailErr) => {
        console.error('[CITES] Échec envoi confirmation mot de passe modifié:', mailErr);
      });
    }

    await logCitesEvent({
      permitId: null,
      eventType: 'PASSWORD_RESET_COMPLETED',
      actorUserId: resetUserId,
      actorName: [updatedAccount?.first_name, updatedAccount?.last_name].filter(Boolean).join(' ').trim() || String(otpRow.email),
      actorRole: 'cites-applicant',
      details: {
        ip: clientIp,
        userAgent,
        sessionsRevoked: true,
      },
    });

    return res.json({ success: true, message: 'Votre mot de passe a été réinitialisé avec succès.' });
  } catch (err) {
    console.error('[CITES] publicConfirmCitesPasswordReset failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la réinitialisation du mot de passe.' });
  }
}

export async function publicResendCitesOtp(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const challengeToken = String(req.body?.challengeToken || '').trim();
    if (challengeToken.length < 10 || challengeToken.length > 120) {
      return res.status(400).json({ message: 'Session de vérification invalide.' });
    }

    const clientIp = extractClientIp(req);
    const [ipLimit, tokenLimit] = await Promise.all([
      checkDistributedRateLimit(`cites-otp-resend:ip:${clientIp}`, 10, 15 * 60),
      checkDistributedRateLimit(`cites-otp-resend:tok:${challengeToken}`, 4, 15 * 60),
    ]);
    if (!ipLimit.allowed || !tokenLimit.allowed) {
      return res.status(429).json({
        message: 'Trop de demandes de renvoi. Veuillez patienter quelques minutes.',
      });
    }

    const rowRes = await db.execute(sql`
      SELECT * FROM cites_email_otps WHERE challenge_token = ${challengeToken} LIMIT 1
    `);
    const otpRow = extractSqlRows(rowRes)[0];
    if (!otpRow || otpRow.consumed_at) {
      // Réponse neutre en cas de jeton inconnu (anti-énumération)
      return res.json({
        resendCooldownSeconds: 30,
        emailSent: true,
      });
    }

    const elapsedSec = Math.floor((Date.now() - new Date(otpRow.last_sent_at).getTime()) / 1000);
    if (elapsedSec < 25) {
      return res.status(429).json({
        message: `Veuillez patienter ${25 - elapsedSec} s avant de renvoyer un code.`,
        retryAfterSeconds: 25 - elapsedSec,
      });
    }

    const otpCode = generateSixDigitOtp();
    const codeHash = hashCitesOtpCode(challengeToken, otpCode);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await db.execute(sql`
      UPDATE cites_email_otps
      SET code_hash = ${codeHash}, attempts = 0, ip_address = ${clientIp.slice(0, 128)}, last_sent_at = NOW(), expires_at = ${expiresAt}::timestamp
      WHERE id = ${Number(otpRow.id)}
    `);

    const p = (otpRow.payload && typeof otpRow.payload === 'object' ? otpRow.payload : {}) as Record<string, any>;
    const fullName = [p.firstName, p.lastName].filter(Boolean).join(' ').trim();
    const isProd = process.env.NODE_ENV === 'production';
    let emailSent = true;
    if (isProd) {
      void sendCitesOtpEmail(
        String(otpRow.email),
        otpCode,
        otpRow.purpose === 'PASSWORD_RESET' ? 'PASSWORD_RESET' : 'REGISTER',
        fullName
      ).catch((mailErr) => {
        console.error('[CITES] Échec renvoi OTP e-mail:', mailErr);
      });
    } else {
      emailSent = await sendCitesOtpEmail(
        String(otpRow.email),
        otpCode,
        otpRow.purpose === 'PASSWORD_RESET' ? 'PASSWORD_RESET' : 'REGISTER',
        fullName
      );
    }

    return res.json({
      resendCooldownSeconds: 30,
      emailSent,
      ...(!isProd && !emailSent ? { devOtpCode: otpCode } : {}),
    });
  } catch (err) {
    console.error('[CITES] publicResendCitesOtp failed:', err);
    return res.status(500).json({ message: 'Erreur lors du renvoi du code.' });
  }
}

export async function publicRegisterCitesApplicant(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const regPolicy = await isDomainSelfRegistrationAllowed('CITES', detectClientChannel(req).channel);
    if (!regPolicy.allowed) {
      return res.status(403).json({
        message: "L'inscription publique sur le portail e-CITES est actuellement désactivée sur cet appareil.",
      });
    }

    const parsed = registerApplicantSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    }
    const d = parsed.data;
    const clientIp = extractClientIp(req);
    const [ipLimit, emailLimit] = await Promise.all([
      checkDistributedRateLimit(`cites-reg-otp:ip:${clientIp}`, 10, 15 * 60),
      checkDistributedRateLimit(`cites-reg-otp:email:${d.email.toLowerCase()}`, 4, 15 * 60),
    ]);
    if (!ipLimit.allowed || !emailLimit.allowed) {
      return res.status(429).json({
        message: 'Trop de demandes de vérification. Veuillez patienter quelques minutes avant de réessayer.',
      });
    }

    const applicantTypeCode = String(d.applicantType || 'PARTICULIER').trim().toUpperCase();
    const typeRes = await db.execute(sql`
      SELECT code, label, requires_organization, organization_field_mode, organization_label, extra_field_mode, extra_field_label
      FROM cites_applicant_types
      WHERE UPPER(code) = ${applicantTypeCode} AND is_active = true
      LIMIT 1
    `);
    const typeRow = extractSqlRows(typeRes)[0];
    const orgMode = String(
      typeRow?.organization_field_mode || (typeRow?.requires_organization ? 'REQUIRED' : 'DISABLED')
    ).toUpperCase();
    const orgLabel = String(typeRow?.organization_label || "Nom de l'organisation / Société").trim();
    const extraMode = String(typeRow?.extra_field_mode || 'NONE').toUpperCase();
    const extraLabel = String(typeRow?.extra_field_label || 'Information complémentaire').trim();

    if (orgMode === 'REQUIRED' && (!d.organization || d.organization.trim().length < 2)) {
      return res.status(400).json({ message: `Le champ « ${orgLabel} » est obligatoire pour ce profil.` });
    }
    if (extraMode === 'REQUIRED' && (!d.extraFieldValue || d.extraFieldValue.trim().length < 2)) {
      return res.status(400).json({ message: `Le champ « ${extraLabel} » est obligatoire pour ce profil.` });
    }

    const existing = await db.execute(sql`
      SELECT id FROM users WHERE LOWER(username) = LOWER(${d.username}) OR LOWER(email) = LOWER(${d.email}) LIMIT 1
    `);
    if (extractSqlRows(existing).length > 0) {
      return res.status(409).json({ message: 'Un compte existe déjà avec cet identifiant ou cette adresse email.' });
    }

    const passwordHash = await hashPassword(d.password, 10);
    const createdUserRes = await db.execute(sql`
      INSERT INTO users (username, password, email, first_name, last_name, phone, role, is_active, active, is_suspended)
      VALUES (${d.username}, ${passwordHash}, ${d.email}, ${d.firstName}, ${d.lastName}, ${d.phone}, 'cites-applicant', true, true, false)
      RETURNING id, username, email, first_name, last_name, role
    `);
    const createdUser = extractSqlRows(createdUserRes)[0];
    const newUserId = Number(createdUser.id);

    const domRes = await db.execute(sql`
      SELECT id FROM domaines WHERE UPPER(nom_domaine) = 'CITES' OR LOWER(code_slug) = 'cites' LIMIT 1
    `);
    const citesDomaineId = extractSqlRows(domRes)[0]?.id ? Number(extractSqlRows(domRes)[0].id) : null;

    await db.execute(sql`
      INSERT INTO user_domains (user_id, domain, domaine_id, active)
      VALUES (${newUserId}, 'CITES', ${citesDomaineId}, true)
      ON CONFLICT DO NOTHING
    `);

    const applicantType = typeRow?.code || applicantTypeCode;
    const applicantTypeLabel = typeRow?.label || applicantType;
    const orgName =
      orgMode === 'DISABLED' ? null : d.organization?.trim() || null;
    const extraValue =
      extraMode === 'NONE' ? null : d.extraFieldValue?.trim() || null;

    await db.execute(sql`
      INSERT INTO cites_applicants (user_id, applicant_type, organization_name, ninea_or_rc, phone, email, country)
      VALUES (${newUserId}, ${applicantType}, ${orgName}, ${extraValue}, ${d.phone}, ${d.email}, 'Sénégal')
      ON CONFLICT (user_id) DO NOTHING
    `);

    await logCitesEvent({
      permitId: null,
      eventType: 'APPLICANT_ACCOUNT_CREATED',
      actorUserId: newUserId,
      actorName: `${d.firstName} ${d.lastName}`.trim(),
      actorRole: 'cites-applicant',
      details: { username: d.username, applicantType, organization: orgName },
    });

    const authority = await loadCitesAuthoritySettings();
    const portalUrl = `${authority.website.replace(/\/+$/, '')}/cites-login`;
    const emailSent = await sendCitesEmailNonBlocking(
      d.email,
      '[e-CITES Sénégal] Bienvenue - Votre compte demandeur est créé',
      `<!DOCTYPE html><html lang="fr"><body style="font-family:system-ui,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
        <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <div style="background:#0f766e;color:#fff;padding:18px 24px;">
            <h2 style="margin:0;font-size:18px;">Portail e-CITES Sénégal - DEFCCS</h2>
          </div>
          <div style="padding:24px;font-size:14px;line-height:1.6;">
            <p>Bonjour <strong>${d.firstName} ${d.lastName}</strong>,</p>
            <p>Votre compte demandeur sur le portail officiel <strong>e-CITES Sénégal</strong> a bien été créé.</p>
            <div style="margin:14px 0;padding:14px 16px;background:#f1f5f9;border-radius:8px;border:1px solid #e2e8f0;">
              <p style="margin:0 0 6px;"><strong>Identifiant de connexion :</strong> <code>${d.username}</code></p>
              <p style="margin:0 0 6px;"><strong>Catégorie :</strong> ${applicantTypeLabel}${orgName ? ` (${orgName})` : ''}</p>
              <p style="margin:0;"><strong>Accès portail :</strong> <a href="${portalUrl}">${portalUrl}</a></p>
            </div>
            <p style="font-size:12px;color:#64748b;">Par mesure de sécurité, votre mot de passe n'est jamais transmis par e-mail. Vous pouvez dès maintenant déposer et suivre vos demandes de permis CITES.</p>
          </div>
        </div>
      </body></html>`
    );

    return res.status(201).json({
      message: emailSent
        ? 'Compte demandeur e-CITES créé avec succès. Un e-mail de confirmation vous a été envoyé.'
        : 'Compte demandeur e-CITES créé avec succès. Vous pouvez vous connecter.',
      emailSent,
      user: {
        id: newUserId,
        username: createdUser.username,
        email: createdUser.email,
        firstName: createdUser.first_name,
        lastName: createdUser.last_name,
        role: createdUser.role,
      },
    });
  } catch (err) {
    console.error('[CITES] publicRegisterCitesApplicant failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la création du compte demandeur.' });
  }
}

// ============================================================================
// 7. ANNULATION OFFICIELLE, EXPORT XML EPIX, ÉQUIPE CITES & PROFIL DEMANDEUR
// ============================================================================

export async function cancelCitesPermit(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.canCancel) {
      return res.status(403).json({
        message: 'Seuls les administrateurs CITES ou signataires habilités peuvent annuler un permis délivré.',
      });
    }

    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      return res.status(400).json({ message: "Un motif réglementaire d'annulation (min. 5 caractères) est obligatoire." });
    }

    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Permis CITES introuvable.' });
    if (loaded.permit.status === 'ENDORSED') {
      return res.status(409).json({
        message: 'Impossible d’annuler un permis déjà visé et imputé en Case 14 à la frontière.',
      });
    }
    if (loaded.permit.status === 'CANCELLED') {
      return res.status(409).json({ message: 'Ce permis est déjà annulé.' });
    }

    await db.execute(sql`
      UPDATE cites_permits
      SET status = 'CANCELLED',
          cancelled_reason = ${reason},
          cancelled_at = NOW(),
          cancelled_by_name = ${caps.actorName},
          updated_at = NOW()
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: id,
      eventType: 'PERMIT_CANCELLED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { reason, permitNumber: loaded.permit.permitNumber },
    });

    const recipient = resolveNotificationRecipient(loaded.rawPermit);
    void sendCitesEmailNonBlocking(
      recipient,
      `[e-CITES Sénégal] Annulation officielle : ${loaded.permit.permitNumber || loaded.permit.requestNumber}`,
      `<p>Bonjour,</p><p>Le permis/dossier CITES <strong>${loaded.permit.permitNumber || loaded.permit.requestNumber}</strong> a été annulé par la DEFCCS pour le motif suivant :</p><blockquote>${reason}</blockquote>`
    );

    const updated = await loadPermitWithChildren(id);
    return res.json({ permit: updated?.permit });
  } catch (err) {
    console.error('[CITES] cancelCitesPermit failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'annulation du permis CITES." });
  }
}

export async function exportCitesPermitXml(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const id = Number(req.params.id);
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const loaded = await loadPermitWithChildren(id);
    if (!loaded) return res.status(404).json({ message: 'Permis CITES introuvable.' });
    if (caps.isApplicantOnly && loaded.permit.applicantUserId !== caps.userId) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }

    const xml = buildCitesEpixXml(loaded.rawPermit, loaded.rawItems);
    const fileRef = String(loaded.permit.permitNumber || loaded.permit.requestNumber).replace(/[^A-Za-z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="CITES_EPIX_${fileRef}.xml"`);
    return res.send(xml);
  } catch (err) {
    console.error('[CITES] exportCitesPermitXml failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'export XML EPIX." });
  }
}

export async function listCitesAgentRoles(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const rowsRes = await db.execute(sql`
      SELECT
        u.id AS user_id,
        u.username,
        COALESCE(NULLIF(u.first_name, ''), a.prenom) AS first_name,
        COALESCE(NULLIF(u.last_name, ''), a.nom) AS last_name,
        COALESCE(NULLIF(r.grade_override, ''), a.grade) AS agent_grade,
        u.email,
        u.role AS system_role,
        u.region,
        r.id AS role_record_id,
        r.cites_role,
        r.border_post_id,
        bp.code AS border_post_code,
        bp.name AS border_post_name,
        r.notes,
        r.signature_image_data,
        r.stamp_image_data,
        r.is_active AS role_active
      FROM users u
      JOIN user_domains ud ON ud.user_id = u.id AND UPPER(ud.domain) = 'CITES' AND ud.active = true
      LEFT JOIN agents a ON a.user_id = u.id
      LEFT JOIN cites_agent_roles r ON r.user_id = u.id
      LEFT JOIN cites_border_posts bp ON bp.id = r.border_post_id
      WHERE LOWER(COALESCE(u.role::text, '')) IN ('admin', 'agent', 'sub-agent')
        AND COALESCE(u.is_active, true) = true
      ORDER BY u.last_name ASC, u.first_name ASC, u.username ASC
    `);

    return res.json({
      agents: extractSqlRows(rowsRes).map((row) => {
        const grade = row.agent_grade ? String(row.agent_grade).trim() : null;
        const firstName = row.first_name ? String(row.first_name).trim() : '';
        const lastName = row.last_name ? String(row.last_name).trim() : '';
        const fullName = [firstName, lastName].filter(Boolean).join(' ').trim() || row.username;
        const displayName = [grade, firstName, lastName].filter(Boolean).join(' ').trim() || fullName;
        return {
          userId: Number(row.user_id),
          username: row.username,
          grade,
          firstName: firstName || null,
          lastName: lastName || null,
          fullName,
          displayName,
          email: row.email || null,
          systemRole: row.system_role,
          region: row.region || null,
          citesRole: (row.cites_role as CitesAgentRole) || null,
          borderPostId: row.border_post_id ? Number(row.border_post_id) : null,
          borderPostCode: row.border_post_code || null,
          borderPostName: row.border_post_name || null,
          notes: row.notes || null,
          signatureImageData: row.signature_image_data ? String(row.signature_image_data) : null,
          stampImageData: row.stamp_image_data ? String(row.stamp_image_data) : null,
          isActive: row.role_active !== false,
        };
      }),
    });
  } catch (err) {
    console.error('[CITES] listCitesAgentRoles failed:', err);
    return res.status(500).json({ message: "Erreur lors du chargement de l'équipe CITES." });
  }
}

export async function upsertCitesAgentRole(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const targetUserId = Number(req.params.userId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ message: 'Identifiant agent invalide.' });
    }

    const parsed = z
      .object({
        citesRole: z.enum(['ADMIN_CITES', 'INSTRUCTOR', 'SCIENTIFIC_AUTHORITY', 'SIGNATORY', 'BORDER_OFFICER']),
        borderPostId: z.coerce.number().int().positive().nullable().optional(),
        grade: z.string().trim().max(80).nullable().optional(),
        signatureImageData: z
          .string()
          .max(1_500_000, 'Image de signature trop volumineuse (max 1,2 Mo).')
          .refine(
            (v) => v === '' || /^data:image\/(png|jpeg|jpg);base64,/i.test(v),
            'Format de signature invalide (PNG ou JPEG).'
          )
          .nullable()
          .optional(),
        stampImageData: z
          .string()
          .max(1_500_000, 'Image de cachet trop volumineuse (max 1,2 Mo).')
          .refine(
            (v) => v === '' || /^data:image\/(png|jpeg|jpg);base64,/i.test(v),
            'Format de cachet invalide (PNG ou JPEG).'
          )
          .nullable()
          .optional(),
        clearSignature: z.boolean().optional(),
        clearStamp: z.boolean().optional(),
        notes: z.string().trim().max(400).nullable().optional(),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Fonction CITES invalide.' });
    }
    const d = parsed.data;
    const hasGradeField = Object.prototype.hasOwnProperty.call(req.body || {}, 'grade');
    const gradeVal = hasGradeField ? (d.grade ? d.grade.trim() : null) : undefined;
    const sigInsert =
      !d.clearSignature && typeof d.signatureImageData === 'string' && d.signatureImageData.trim().length > 0
        ? d.signatureImageData.trim()
        : null;
    const stampInsert =
      !d.clearStamp && typeof d.stampImageData === 'string' && d.stampImageData.trim().length > 0
        ? d.stampImageData.trim()
        : null;

    await db.execute(sql`
      INSERT INTO cites_agent_roles (
        user_id, cites_role, border_post_id, notes, grade_override, signature_image_data, stamp_image_data, is_active, updated_by_user_id
      )
      VALUES (
        ${targetUserId},
        ${d.citesRole},
        ${d.citesRole === 'BORDER_OFFICER' ? d.borderPostId ?? null : null},
        ${d.notes || null},
        ${gradeVal ?? null},
        ${sigInsert},
        ${stampInsert},
        true,
        ${caps.userId || null}
      )
      ON CONFLICT (user_id) DO UPDATE SET
        cites_role = EXCLUDED.cites_role,
        border_post_id = EXCLUDED.border_post_id,
        notes = COALESCE(EXCLUDED.notes, cites_agent_roles.notes),
        grade_override = CASE WHEN ${hasGradeField} THEN ${gradeVal ?? null} ELSE cites_agent_roles.grade_override END,
        signature_image_data = CASE WHEN ${Boolean(d.clearSignature)} THEN NULL ELSE COALESCE(${sigInsert}, cites_agent_roles.signature_image_data) END,
        stamp_image_data = CASE WHEN ${Boolean(d.clearStamp)} THEN NULL ELSE COALESCE(${stampInsert}, cites_agent_roles.stamp_image_data) END,
        is_active = true,
        updated_by_user_id = EXCLUDED.updated_by_user_id,
        updated_at = NOW()
    `);

    // Notification email non bloquante à l'agent habilité CITES
    const agentInfoRes = await db.execute(sql`
      SELECT u.username, u.email, u.first_name, u.last_name, bp.name AS post_name
      FROM users u
      LEFT JOIN cites_agent_roles r ON r.user_id = u.id
      LEFT JOIN cites_border_posts bp ON bp.id = r.border_post_id
      WHERE u.id = ${targetUserId}
      LIMIT 1
    `);
    const agInfo = extractSqlRows(agentInfoRes)[0];
    let emailSent = false;
    if (agInfo?.email) {
      const authority = await loadCitesAuthoritySettings();
      const portalUrl = `${authority.website.replace(/\/+$/, '')}/cites-login`;
      const roleMeta = CITES_AGENT_ROLES[parsed.data.citesRole];
      const fullName = [agInfo.first_name, agInfo.last_name].filter(Boolean).join(' ').trim() || agInfo.username;
      emailSent = await sendCitesEmailNonBlocking(
        agInfo.email,
        `[e-CITES Sénégal] Habilitation activée : ${roleMeta.label}`,
        `<!DOCTYPE html><html lang="fr"><body style="font-family:system-ui,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
          <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
            <div style="background:#0f766e;color:#fff;padding:18px 24px;">
              <h2 style="margin:0;font-size:18px;">Habilitation Agent e-CITES Sénégal - DEFCCS</h2>
            </div>
            <div style="padding:24px;font-size:14px;line-height:1.6;">
              <p>Bonjour <strong>${fullName}</strong>,</p>
              <p>Votre habilitation opérationnelle sur le domaine <strong>e-CITES Sénégal</strong> vient d'être activée par l'administration DEFCCS.</p>
              <div style="margin:14px 0;padding:14px 16px;background:#f1f5f9;border-radius:8px;border:1px solid #e2e8f0;">
                <p style="margin:0 0 6px;"><strong>Identifiant :</strong> <code>${agInfo.username}</code></p>
                <p style="margin:0 0 6px;"><strong>Fonction CITES :</strong> ${roleMeta.label}</p>
                ${agInfo.post_name ? `<p style="margin:0 0 6px;"><strong>Poste frontalier rattaché :</strong> ${agInfo.post_name}</p>` : ''}
                <p style="margin:0;"><strong>Connexion :</strong> <a href="${portalUrl}">${portalUrl}</a></p>
              </div>
              <p style="font-size:12px;color:#64748b;">Connectez-vous avec vos identifiants SYSCoDi habituels pour accéder au module e-CITES.</p>
            </div>
          </div>
        </body></html>`
      );
    }

    return res.json({ success: true, emailSent });
  } catch (err) {
    console.error('[CITES] upsertCitesAgentRole failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'enregistrement de la fonction CITES." });
  }
}

export async function deleteCitesAgentRole(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const targetUserId = Number(req.params.userId);
    await db.execute(sql`DELETE FROM cites_agent_roles WHERE user_id = ${targetUserId}`);
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesAgentRole failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la réinitialisation du rôle CITES.' });
  }
}

export async function getMyCitesApplicantProfile(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const user = getCurrentUser(req);
    const userId = Number(user?.id || 0);
    if (!userId) return res.status(401).json({ message: 'Non authentifié.' });

    const [profRes, idTypesRes] = await Promise.all([
      db.execute(sql`
        SELECT a.*, u.first_name, u.last_name, u.email AS user_email, u.phone AS user_phone
        FROM users u
        LEFT JOIN cites_applicants a ON a.user_id = u.id
        WHERE u.id = ${userId}
        LIMIT 1
      `),
      db.execute(sql`
        SELECT code, label, meta
        FROM cites_reference_items
        WHERE category = 'IDENTITY_DOC_TYPE' AND is_active = true
      `),
    ]);
    const r = extractSqlRows(profRes)[0];
    if (!r) return res.json({ profile: null });

    const expiryIso = r.id_document_expiry_date ? String(r.id_document_expiry_date).slice(0, 10) : '';
    const idDocTypes = extractSqlRows(idTypesRes).map((it) => ({
      code: String(it.code),
      label: String(it.label),
      meta: it.meta && typeof it.meta === 'object' ? it.meta : {},
    }));
    const identityStatus = evaluateApplicantIdentityCompleteness(
      {
        idDocumentType: r.id_document_type || '',
        idDocumentNumber: r.id_document_number || '',
        idDocumentExpiryDate: expiryIso,
        idDocumentFrontData: r.id_document_front_data || '',
        idDocumentBackData: r.id_document_back_data || '',
      },
      idDocTypes
    );

    return res.json({
      profile: {
        userId,
        fullName: [r.first_name, r.last_name].filter(Boolean).join(' ').trim(),
        applicantType: r.applicant_type || 'PARTICULIER',
        organizationName: r.organization_name || '',
        nineaOrRc: r.ninea_or_rc || '',
        idDocumentType: r.id_document_type || '',
        idDocumentNumber: r.id_document_number || '',
        idDocumentExpiryDate: expiryIso,
        idDocumentFrontData: r.id_document_front_data || '',
        idDocumentBackData: r.id_document_back_data || '',
        address: r.address || '',
        city: r.city || '',
        country: r.country || 'Sénégal',
        phone: r.phone || r.user_phone || '',
        email: r.email || r.user_email || '',
        isVerified: Boolean(r.is_verified),
        identityStatus,
      },
    });
  } catch (err) {
    console.error('[CITES] getMyCitesApplicantProfile failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement du profil demandeur.' });
  }
}

export async function updateMyCitesApplicantProfile(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const user = getCurrentUser(req);
    const userId = Number(user?.id || 0);
    if (!userId) return res.status(401).json({ message: 'Non authentifié.' });

    const idImageValidator = z
      .string()
      .max(2_200_000, 'Image trop volumineuse (max 2 Mo).')
      .refine(
        (v) => v === '' || /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(v),
        'Format image invalide (JPG, PNG ou WEBP requis).'
      )
      .nullable()
      .optional();

    const parsed = z
      .object({
        applicantType: z.string().trim().min(2).max(60).optional(),
        organizationName: z.string().trim().max(200).nullable().optional(),
        nineaOrRc: z.string().trim().max(80).nullable().optional(),
        idDocumentType: z.string().trim().max(60).nullable().optional(),
        idDocumentNumber: z.string().trim().max(80).nullable().optional(),
        idDocumentExpiryDate: z.string().trim().max(20).nullable().optional(),
        idDocumentFrontData: idImageValidator,
        idDocumentBackData: idImageValidator,
        address: z.string().trim().max(300).nullable().optional(),
        city: z.string().trim().max(120).nullable().optional(),
        country: z.string().trim().max(120).optional(),
        phone: z.string().trim().max(40).nullable().optional(),
        email: z.string().trim().email().or(z.literal('')).nullable().optional(),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Profil demandeur invalide.' });
    }
    const d = parsed.data;
    const expiryClean = d.idDocumentExpiryDate ? d.idDocumentExpiryDate.trim().slice(0, 10) : null;
    if (expiryClean && !isCitesValidUntilAfterRequestDate(expiryClean, getLocalIsoDate())) {
      return res.status(400).json({
        message: "Cette pièce d'identité est expirée (la date d'expiration doit être postérieure à aujourd'hui).",
      });
    }

    const existingRes = await db.execute(sql`SELECT * FROM cites_applicants WHERE user_id = ${userId} LIMIT 1`);
    const prev = extractSqlRows(existingRes)[0] || {};
    const nextApplicantType = d.applicantType || prev.applicant_type || 'PARTICULIER';
    const nextOrg = d.organizationName !== undefined ? d.organizationName || null : prev.organization_name || null;
    const nextNinea = d.nineaOrRc !== undefined ? d.nineaOrRc || null : prev.ninea_or_rc || null;
    const nextIdType = d.idDocumentType !== undefined ? d.idDocumentType || null : prev.id_document_type || null;
    const nextIdNum = d.idDocumentNumber !== undefined ? d.idDocumentNumber || null : prev.id_document_number || null;
    const nextExpiry =
      d.idDocumentExpiryDate !== undefined
        ? expiryClean
        : prev.id_document_expiry_date
          ? String(prev.id_document_expiry_date).slice(0, 10)
          : null;
    const nextFront =
      d.idDocumentFrontData !== undefined ? d.idDocumentFrontData || null : prev.id_document_front_data || null;
    const nextBack =
      d.idDocumentBackData !== undefined ? d.idDocumentBackData || null : prev.id_document_back_data || null;
    const nextAddr = d.address !== undefined ? d.address || null : prev.address || null;
    const nextCity = d.city !== undefined ? d.city || null : prev.city || null;
    const nextCountry = d.country || prev.country || 'Sénégal';
    const nextPhone = d.phone !== undefined ? d.phone || null : prev.phone || null;
    const nextEmail = d.email !== undefined ? d.email || null : prev.email || null;

    await db.execute(sql`
      INSERT INTO cites_applicants (
        user_id, applicant_type, organization_name, ninea_or_rc,
        id_document_type, id_document_number, id_document_expiry_date,
        id_document_front_data, id_document_back_data,
        address, city, country, phone, email
      ) VALUES (
        ${userId}, ${nextApplicantType}, ${nextOrg}, ${nextNinea},
        ${nextIdType}, ${nextIdNum}, ${nextExpiry},
        ${nextFront}, ${nextBack},
        ${nextAddr}, ${nextCity}, ${nextCountry}, ${nextPhone}, ${nextEmail}
      )
      ON CONFLICT (user_id) DO UPDATE SET
        applicant_type = EXCLUDED.applicant_type,
        organization_name = EXCLUDED.organization_name,
        ninea_or_rc = EXCLUDED.ninea_or_rc,
        id_document_type = EXCLUDED.id_document_type,
        id_document_number = EXCLUDED.id_document_number,
        id_document_expiry_date = EXCLUDED.id_document_expiry_date,
        id_document_front_data = EXCLUDED.id_document_front_data,
        id_document_back_data = EXCLUDED.id_document_back_data,
        address = EXCLUDED.address,
        city = EXCLUDED.city,
        country = EXCLUDED.country,
        phone = EXCLUDED.phone,
        email = EXCLUDED.email,
        updated_at = NOW()
    `);

    const idTypesRes = await db.execute(sql`
      SELECT code, label, meta
      FROM cites_reference_items
      WHERE category = 'IDENTITY_DOC_TYPE' AND is_active = true
    `);
    const identityStatus = evaluateApplicantIdentityCompleteness(
      {
        idDocumentType: nextIdType,
        idDocumentNumber: nextIdNum,
        idDocumentExpiryDate: nextExpiry,
        idDocumentFrontData: nextFront,
        idDocumentBackData: nextBack,
      },
      extractSqlRows(idTypesRes).map((it) => ({
        code: String(it.code),
        label: String(it.label),
        meta: it.meta && typeof it.meta === 'object' ? it.meta : {},
      }))
    );

    return res.json({ success: true, identityStatus });
  } catch (err) {
    console.error('[CITES] updateMyCitesApplicantProfile failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la sauvegarde du profil demandeur.' });
  }
}

// ============================================================================
// 8. PARAMÈTRES DYNAMIQUES CASE 6, IMPORT MASSE CSV & SYNCHRO API SPECIES+
// ============================================================================

export async function publicGetCitesBranding(_req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const cfg = await loadCitesAuthoritySettings();
    return res.json({
      branding: {
        portalLogoData: cfg.portalLogoData,
        portalLogoSize: cfg.portalLogoSize,
        otpAnimationStyle: cfg.otpAnimationStyle,
        republicName: cfg.republicName,
        shortAuthorityName: cfg.shortAuthorityName,
      },
    });
  } catch (err) {
    console.error('[CITES] publicGetCitesBranding failed:', err);
    return res.json({
      branding: {
        portalLogoData: null,
        portalLogoSize: 56,
        otpAnimationStyle: 'petals',
        republicName: CITES_AUTHORITY_SENEGAL.republic,
        shortAuthorityName: CITES_AUTHORITY_SENEGAL.shortAuthorityName,
      },
    });
  }
}

export async function getCitesSettings(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const { _rawToken: _hidden, ...settings } = await loadCitesAuthoritySettings();
    return res.json({ settings });
  } catch (err) {
    console.error('[CITES] getCitesSettings failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des paramètres CITES.' });
  }
}

export async function updateCitesSettings(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const parsed = z
      .object({
        republicName: z.string().trim().min(2).max(160).optional(),
        ministryName: z.string().trim().min(2).max(240).optional(),
        authorityName: z.string().trim().min(2).max(240).optional(),
        shortAuthorityName: z.string().trim().min(2).max(180).optional(),
        address: z.string().trim().min(2).max(300).optional(),
        phone: z.string().trim().max(60).optional(),
        website: z.string().trim().max(160).optional(),
        qrVerifyBaseUrl: z.string().trim().max(240).optional(),
        applicantNotesMaxWords: z.coerce.number().int().min(10).max(2000).optional(),
        portalLogoData: z
          .string()
          .max(1_600_000, 'Logo trop volumineux (max 1,5 Mo).')
          .refine(
            (v) => v === '' || /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(v),
            'Format de logo invalide (PNG, JPG, WEBP ou SVG).'
          )
          .nullable()
          .optional(),
        portalLogoSize: z.coerce.number().int().min(36).max(120).optional(),
        clearPortalLogo: z.boolean().optional(),
        otpAnimationStyle: z.enum(CITES_OTP_ANIMATION_IDS).optional(),
        pdfTemplateConfig: z.record(z.any()).nullable().optional(),
        resetPdfTemplate: z.boolean().optional(),
        countryCode: z.string().trim().min(2).max(4).optional(),
        defaultIssuePlace: z.string().trim().min(2).max(100).optional(),
        citesNumberPattern: z.string().trim().min(3).max(64).optional(),
        nonCitesNumberPattern: z.string().trim().min(3).max(64).optional(),
        speciesPlusApiToken: z.string().trim().max(250).optional(),
        clearSpeciesPlusToken: z.boolean().optional(),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Paramètres invalides.' });
    }
    const d = parsed.data;
    const tokenUpdate =
      typeof d.speciesPlusApiToken === 'string' && d.speciesPlusApiToken.trim().length > 0
        ? d.speciesPlusApiToken.trim()
        : null;

    if (d.clearSpeciesPlusToken) {
      await db.execute(sql`UPDATE cites_settings SET species_plus_api_token = NULL, updated_at = NOW() WHERE id = 1`);
    }
    if (d.clearPortalLogo) {
      await db.execute(sql`UPDATE cites_settings SET portal_logo_data = NULL, updated_at = NOW() WHERE id = 1`);
    }
    if (d.resetPdfTemplate) {
      await db.execute(sql`UPDATE cites_settings SET pdf_template_config = NULL, updated_at = NOW() WHERE id = 1`);
    }
    const normalizedPdfTemplateJson =
      !d.resetPdfTemplate && d.pdfTemplateConfig && typeof d.pdfTemplateConfig === 'object'
        ? JSON.stringify(normalizeCitesPdfTemplateConfig(d.pdfTemplateConfig))
        : null;
    const logoUpdate =
      typeof d.portalLogoData === 'string' && d.portalLogoData.trim().length > 0
        ? d.portalLogoData.trim()
        : null;

    const rawQrBase = typeof d.qrVerifyBaseUrl === 'string' ? d.qrVerifyBaseUrl.trim().replace(/\/+$/, '') : undefined;
    const hasQrBaseField = Object.prototype.hasOwnProperty.call(req.body || {}, 'qrVerifyBaseUrl');
    const qrBaseUpdate = hasQrBaseField ? (rawQrBase || null) : undefined;
    await db.execute(sql`
      UPDATE cites_settings
      SET republic_name = COALESCE(${d.republicName ?? null}, republic_name),
          ministry_name = COALESCE(${d.ministryName ?? null}, ministry_name),
          authority_name = COALESCE(${d.authorityName ?? null}, authority_name),
          short_authority_name = COALESCE(${d.shortAuthorityName ?? null}, short_authority_name),
          address = COALESCE(${d.address ?? null}, address),
          phone = COALESCE(${d.phone ?? null}, phone),
          website = COALESCE(${d.website ?? null}, website),
          qr_verify_base_url = CASE WHEN ${hasQrBaseField} THEN ${qrBaseUpdate ?? null} ELSE qr_verify_base_url END,
          applicant_notes_max_words = COALESCE(${d.applicantNotesMaxWords ?? null}, applicant_notes_max_words),
          portal_logo_data = COALESCE(${logoUpdate}, portal_logo_data),
          portal_logo_size = COALESCE(${d.portalLogoSize ?? null}, portal_logo_size),
          otp_animation_style = COALESCE(${d.otpAnimationStyle ?? null}, otp_animation_style),
          pdf_template_config = COALESCE(${normalizedPdfTemplateJson}::jsonb, pdf_template_config),
          country_code = COALESCE(${d.countryCode ? d.countryCode.toUpperCase() : null}, country_code),
          default_issue_place = COALESCE(${d.defaultIssuePlace ?? null}, default_issue_place),
          cites_number_pattern = COALESCE(${d.citesNumberPattern ?? null}, cites_number_pattern),
          non_cites_number_pattern = COALESCE(${d.nonCitesNumberPattern ?? null}, non_cites_number_pattern),
          species_plus_api_token = COALESCE(${tokenUpdate}, species_plus_api_token),
          updated_by_user_id = ${caps.userId || null},
          updated_at = NOW()
      WHERE id = 1
    `);

    const { _rawToken: _hidden, ...settings } = await loadCitesAuthoritySettings();
    await logCitesEvent({
      permitId: null,
      eventType: d.resetPdfTemplate
        ? 'PDF_TEMPLATE_RESTORED'
        : normalizedPdfTemplateJson
          ? 'PDF_TEMPLATE_UPDATED'
          : 'SETTINGS_UPDATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: {
        authorityName: d.authorityName,
        tokenUpdated: Boolean(tokenUpdate),
        pdfPreset: normalizedPdfTemplateJson ? settings.pdfTemplateConfig.preset : undefined,
      },
    });
    return res.json({ settings });
  } catch (err) {
    console.error('[CITES] updateCitesSettings failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la sauvegarde des paramètres CITES.' });
  }
}

export async function importCitesSpeciesBulk(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const parsed = z
      .object({
        items: z.array(speciesSchema).min(1, 'Aucune espèce à importer').max(2000),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || "Format d'import invalide." });
    }

    let imported = 0;
    for (const d of parsed.data.items) {
      await db.execute(sql`
        INSERT INTO cites_species (
          scientific_name, common_name_fr, common_name_en, kingdom,
          taxonomic_group, appendix, senegal_quota_annual, species_plus_id, notes, is_active
        ) VALUES (
          ${d.scientificName}, ${d.commonNameFr}, ${d.commonNameEn || null}, ${d.kingdom},
          ${d.taxonomicGroup || null}, ${d.appendix}, ${d.senegalQuotaAnnual ?? null},
          ${d.speciesPlusId || null}, ${d.notes || null}, ${d.isActive ?? true}
        )
        ON CONFLICT (scientific_name) DO UPDATE SET
          common_name_fr = EXCLUDED.common_name_fr,
          common_name_en = COALESCE(EXCLUDED.common_name_en, cites_species.common_name_en),
          kingdom = EXCLUDED.kingdom,
          taxonomic_group = COALESCE(EXCLUDED.taxonomic_group, cites_species.taxonomic_group),
          appendix = EXCLUDED.appendix,
          senegal_quota_annual = COALESCE(EXCLUDED.senegal_quota_annual, cites_species.senegal_quota_annual),
          species_plus_id = COALESCE(EXCLUDED.species_plus_id, cites_species.species_plus_id),
          notes = COALESCE(EXCLUDED.notes, cites_species.notes),
          is_active = true,
          updated_at = NOW()
      `);
      imported++;
    }

    return res.json({ imported, message: `${imported} espèce(s) CITES importée(s) / mise(s) à jour.` });
  } catch (err) {
    console.error('[CITES] importCitesSpeciesBulk failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'import en masse des espèces CITES." });
  }
}

export async function syncCitesSpeciesFromSpeciesPlus(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const cfg = await loadCitesAuthoritySettings();
    const token = cfg._rawToken;
    if (!token) {
      return res.status(400).json({
        message:
          "Aucun jeton API Species+ configuré. Renseignez votre clé gratuite api.speciesplus.net dans « Paramètres Organe CITES (Case 6) » (ou utilisez l'Import CSV en masse).",
      });
    }

    const queryName = String(req.body?.query || '').trim();
    const testOnly = Boolean(req.body?.testOnly);
    const page = Math.max(1, Number(req.body?.page || 1));
    const url = new URL('https://api.speciesplus.net/api/v1/taxon_concepts');
    url.searchParams.set('taxonomy', 'CITES');
    url.searchParams.set('per_page', testOnly ? '1' : '500');
    url.searchParams.set('page', String(page));
    if (queryName) url.searchParams.set('name', queryName);

    const apiResp = await fetch(url.toString(), {
      headers: { 'X-Authentication-Token': token, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!apiResp.ok) {
      return res.status(502).json({
        message: `L'API officielle Species+/CITES a retourné HTTP ${apiResp.status}. Vérifiez la validité de votre jeton API.`,
      });
    }

    const totalCountHeader = Number(apiResp.headers.get('total-count') || 0);
    const payload: any = await apiResp.json();
    const concepts: any[] = Array.isArray(payload?.taxon_concepts) ? payload.taxon_concepts : [];

    if (testOnly) {
      return res.json({
        ok: true,
        totalAvailable: totalCountHeader || concepts.length,
        message: `Connexion officielle Species+ / CITES validée (${totalCountHeader ? `${totalCountHeader.toLocaleString('fr-FR')} taxons CITES disponibles` : 'clé valide'}).`,
      });
    }

    // Déduplication par nom scientifique + upsert SQL batch ultra-rapide (1 seule requête par page de 500)
    const batchMap = new Map<string, any>();
    for (const tc of concepts) {
      const sci = String(tc?.full_name || '').trim();
      const rawListing = String(tc?.cites_listing || '').toUpperCase();
      const appendix: 'I' | 'II' | 'III' | null = rawListing.includes('III')
        ? 'III'
        : rawListing.includes('II')
          ? 'II'
          : rawListing.includes('I')
            ? 'I'
            : null;
      if (!sci || !appendix) continue;

      const commonNames: any[] = Array.isArray(tc?.common_names) ? tc.common_names : [];
      const frName =
        commonNames.find((c) => String(c?.language || '').toUpperCase() === 'FR')?.name ||
        commonNames.find((c) => String(c?.language || '').toUpperCase() === 'EN')?.name ||
        sci;
      const enName = commonNames.find((c) => String(c?.language || '').toUpperCase() === 'EN')?.name || null;
      const kingdomStr = String(tc?.higher_taxa?.kingdom || '').toUpperCase();
      const kingdom: 'FAUNA' | 'FLORA' = kingdomStr === 'PLANTAE' ? 'FLORA' : 'FAUNA';
      const group = String(tc?.higher_taxa?.class || tc?.higher_taxa?.family || '').trim() || null;

      batchMap.set(sci.toLowerCase(), {
        scientific_name: sci,
        common_name_fr: String(frName).trim(),
        common_name_en: enName ? String(enName).trim() : null,
        kingdom,
        taxonomic_group: group,
        appendix,
        species_plus_id: tc?.id ? String(tc.id) : null,
      });
    }

    const batchItems = Array.from(batchMap.values());
    if (batchItems.length > 0) {
      const payloadJson = JSON.stringify(batchItems);
      await db.execute(sql`
        INSERT INTO cites_species (
          scientific_name, common_name_fr, common_name_en, kingdom,
          taxonomic_group, appendix, species_plus_id, is_active
        )
        SELECT
          x.scientific_name, x.common_name_fr, x.common_name_en, x.kingdom,
          x.taxonomic_group, x.appendix, x.species_plus_id, true
        FROM jsonb_to_recordset(${payloadJson}::jsonb) AS x(
          scientific_name TEXT,
          common_name_fr TEXT,
          common_name_en TEXT,
          kingdom TEXT,
          taxonomic_group TEXT,
          appendix TEXT,
          species_plus_id TEXT
        )
        ON CONFLICT (scientific_name) DO UPDATE SET
          common_name_fr = COALESCE(NULLIF(cites_species.common_name_fr, ''), EXCLUDED.common_name_fr),
          common_name_en = COALESCE(EXCLUDED.common_name_en, cites_species.common_name_en),
          kingdom = EXCLUDED.kingdom,
          taxonomic_group = COALESCE(EXCLUDED.taxonomic_group, cites_species.taxonomic_group),
          appendix = EXCLUDED.appendix,
          species_plus_id = COALESCE(EXCLUDED.species_plus_id, cites_species.species_plus_id),
          updated_at = NOW()
      `);
    }

    const synced = batchItems.length;
    const perPage = 500;
    const totalPages = totalCountHeader > 0 ? Math.ceil(totalCountHeader / perPage) : concepts.length >= perPage ? page + 1 : page;
    const hasMore = page < totalPages && concepts.length > 0;

    if (page === 1) {
      await logCitesEvent({
        permitId: null,
        eventType: 'SPECIES_PLUS_SYNCED',
        actorUserId: caps.userId,
        actorName: caps.actorName,
        actorRole: caps.actorRole,
        details: { query: queryName || null, page, synced, totalAvailable: totalCountHeader },
      });
    }

    return res.json({
      synced,
      totalReceived: concepts.length,
      page,
      totalPages,
      totalAvailable: totalCountHeader,
      hasMore,
      message: `${synced} espèce(s) synchronisée(s) (page ${page}/${totalPages} sur ${totalCountHeader.toLocaleString('fr-FR')} taxons Species+).`,
    });
  } catch (err) {
    console.error('[CITES] syncCitesSpeciesFromSpeciesPlus failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la synchronisation Species+ / CITES.' });
  }
}

// ============================================================================
// 9. TYPES DYNAMIQUES DE DEMANDEURS & HISTORIQUE COMPLET DU COMPTE CITES
// ============================================================================

function formatApplicantTypeRow(r: Record<string, any>) {
  const orgMode = String(
    r.organization_field_mode || (r.requires_organization ? 'REQUIRED' : 'DISABLED')
  ).toUpperCase();
  const safeOrgMode = orgMode === 'REQUIRED' || orgMode === 'OPTIONAL' ? orgMode : 'DISABLED';
  const rawExtraMode = String(r.extra_field_mode || 'NONE').toUpperCase();
  const safeExtraMode = rawExtraMode === 'REQUIRED' || rawExtraMode === 'OPTIONAL' ? rawExtraMode : 'NONE';
  return {
    id: Number(r.id),
    code: r.code,
    label: r.label,
    requiresOrganization: safeOrgMode !== 'DISABLED',
    organizationFieldMode: safeOrgMode,
    organizationLabel: r.organization_label ? String(r.organization_label) : null,
    extraFieldMode: safeExtraMode,
    extraFieldLabel: r.extra_field_label ? String(r.extra_field_label) : null,
    sortOrder: Number(r.sort_order || 0),
    isActive: r.is_active !== false,
  };
}

export async function publicListCitesApplicantTypes(_req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const resRows = await db.execute(sql`
      SELECT id, code, label, requires_organization, organization_field_mode, organization_label, extra_field_mode, extra_field_label, sort_order, is_active
      FROM cites_applicant_types
      WHERE is_active = true
      ORDER BY sort_order ASC, label ASC
    `);
    return res.json({
      types: extractSqlRows(resRows).map(formatApplicantTypeRow),
    });
  } catch (err) {
    console.error('[CITES] publicListCitesApplicantTypes failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des types de demandeurs.' });
  }
}

export async function listCitesApplicantTypes(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const resRows = await db.execute(sql`
      SELECT * FROM cites_applicant_types ORDER BY sort_order ASC, label ASC
    `);
    return res.json({
      types: extractSqlRows(resRows).map(formatApplicantTypeRow),
    });
  } catch (err) {
    console.error('[CITES] listCitesApplicantTypes failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des types de demandeurs.' });
  }
}

export async function createCitesApplicantType(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const parsed = z
      .object({
        code: z.string().trim().min(2).max(40).optional(),
        label: z.string().trim().min(2, 'Libellé requis').max(140),
        requiresOrganization: z.boolean().optional(),
        organizationFieldMode: z.enum(['DISABLED', 'OPTIONAL', 'REQUIRED']).optional(),
        organizationLabel: z.string().trim().max(120).nullable().optional(),
        extraFieldMode: z.enum(['NONE', 'OPTIONAL', 'REQUIRED']).default('NONE'),
        extraFieldLabel: z.string().trim().max(120).nullable().optional(),
        sortOrder: z.coerce.number().int().min(0).max(999).default(10),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });

    const orgMode =
      parsed.data.organizationFieldMode ||
      (parsed.data.requiresOrganization ? 'REQUIRED' : 'DISABLED');
    const reqOrg = orgMode !== 'DISABLED';
    const extraMode = parsed.data.extraFieldLabel?.trim() ? parsed.data.extraFieldMode : 'NONE';

    const code = (
      parsed.data.code ||
      parsed.data.label
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
    )
      .toUpperCase()
      .slice(0, 40);

    const ins = await db.execute(sql`
      INSERT INTO cites_applicant_types (
        code, label, requires_organization, organization_field_mode, organization_label,
        extra_field_mode, extra_field_label, sort_order, is_active
      )
      VALUES (
        ${code}, ${parsed.data.label}, ${reqOrg}, ${orgMode}, ${parsed.data.organizationLabel?.trim() || null},
        ${extraMode}, ${parsed.data.extraFieldLabel?.trim() || null}, ${parsed.data.sortOrder}, true
      )
      RETURNING *
    `);

    await logCitesEvent({
      permitId: null,
      eventType: 'APPLICANT_TYPE_CREATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { code, label: parsed.data.label, orgMode, extraMode },
    });

    return res.status(201).json({ type: formatApplicantTypeRow(extractSqlRows(ins)[0]) });
  } catch (err: any) {
    if (String(err?.code) === '23505') return res.status(409).json({ message: 'Ce type de demandeur existe déjà.' });
    console.error('[CITES] createCitesApplicantType failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'ajout du type de demandeur." });
  }
}

export async function updateCitesApplicantType(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    const parsed = z
      .object({
        label: z.string().trim().min(2).max(140),
        requiresOrganization: z.boolean().optional(),
        organizationFieldMode: z.enum(['DISABLED', 'OPTIONAL', 'REQUIRED']).optional(),
        organizationLabel: z.string().trim().max(120).nullable().optional(),
        extraFieldMode: z.enum(['NONE', 'OPTIONAL', 'REQUIRED']).optional(),
        extraFieldLabel: z.string().trim().max(120).nullable().optional(),
        sortOrder: z.coerce.number().int().min(0).max(999).default(10),
        isActive: z.boolean().default(true),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: 'Données invalides.' });

    const orgMode =
      parsed.data.organizationFieldMode ||
      (parsed.data.requiresOrganization ? 'REQUIRED' : 'DISABLED');
    const reqOrg = orgMode !== 'DISABLED';
    const extraLabelClean = parsed.data.extraFieldLabel !== undefined ? parsed.data.extraFieldLabel?.trim() || null : undefined;
    const extraMode = parsed.data.extraFieldMode !== undefined
      ? (extraLabelClean === null ? 'NONE' : parsed.data.extraFieldMode)
      : undefined;

    await db.execute(sql`
      UPDATE cites_applicant_types
      SET label = ${parsed.data.label},
          requires_organization = ${reqOrg},
          organization_field_mode = ${orgMode},
          organization_label = ${parsed.data.organizationLabel !== undefined ? (parsed.data.organizationLabel?.trim() || null) : sql`organization_label`},
          extra_field_mode = ${extraMode !== undefined ? extraMode : sql`extra_field_mode`},
          extra_field_label = ${extraLabelClean !== undefined ? extraLabelClean : sql`extra_field_label`},
          sort_order = ${parsed.data.sortOrder},
          is_active = ${parsed.data.isActive}
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: null,
      eventType: 'APPLICANT_TYPE_UPDATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { id, label: parsed.data.label, orgMode },
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] updateCitesApplicantType failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour.' });
  }
}

export async function deleteCitesApplicantType(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    await db.execute(sql`DELETE FROM cites_applicant_types WHERE id = ${id}`);
    await logCitesEvent({
      permitId: null,
      eventType: 'APPLICANT_TYPE_DELETED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { id },
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesApplicantType failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression.' });
  }
}

export async function getCitesHistory(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const eventType = typeof req.query.eventType === 'string' ? req.query.eventType.trim() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const conds = [sql`1 = 1`];
    if (caps.isApplicantOnly) {
      conds.push(sql`(e.actor_user_id = ${caps.userId} OR p.applicant_user_id = ${caps.userId})`);
      conds.push(sql`e.event_type IN (${sql.join(APPLICANT_VISIBLE_EVENTS.map((t) => sql`${t}`), sql`, `)})`);
    }
    if (eventType && eventType !== 'ALL') {
      conds.push(sql`e.event_type = ${eventType}`);
    }
    if (search) {
      const like = `%${search}%`;
      conds.push(sql`(
        e.event_type ILIKE ${like}
        OR COALESCE(e.actor_name, '') ILIKE ${like}
        OR COALESCE(e.border_post_name, '') ILIKE ${like}
        OR COALESCE(p.permit_number, '') ILIKE ${like}
        OR COALESCE(p.request_number, '') ILIKE ${like}
        OR e.details::text ILIKE ${like}
      )`);
    }

    const resRows = await db.execute(sql`
      SELECT
        e.*,
        p.request_number,
        p.permit_number
      FROM cites_events e
      LEFT JOIN cites_permits p ON p.id = e.permit_id
      WHERE ${sql.join(conds, sql` AND `)}
      ORDER BY e.created_at DESC
      LIMIT 300
    `);

    const events = extractSqlRows(resRows).map((r) => ({
      id: Number(r.id),
      permitId: r.permit_id ? Number(r.permit_id) : null,
      requestNumber: r.request_number || null,
      permitNumber: r.permit_number || null,
      eventType: String(r.event_type),
      actorUserId: r.actor_user_id ? Number(r.actor_user_id) : null,
      actorName: r.actor_name || 'Système',
      actorRole: r.actor_role || null,
      borderPostName: r.border_post_name || null,
      details: r.details || {},
      createdAt: r.created_at,
    }));
    return res.json({
      events: caps.isApplicantOnly ? toApplicantEvents(events, caps.userId) : events,
    });
  } catch (err) {
    console.error('[CITES] getCitesHistory failed:', err);
    return res.status(500).json({ message: "Erreur lors du chargement de l'historique CITES." });
  }
}

// ============================================================================
// 10. TYPES DYNAMIQUES DE DEMANDES / PERMIS CITES (cites_permit_types)
// ============================================================================

export async function listCitesPermitTypes(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const resRows = caps.isAdmin
      ? await db.execute(sql`SELECT * FROM cites_permit_types ORDER BY sort_order ASC, label ASC`)
      : await db.execute(sql`SELECT * FROM cites_permit_types WHERE is_active = true ORDER BY sort_order ASC, label ASC`);
    return res.json({
      permitTypes: extractSqlRows(resRows).map((r) => ({
        id: Number(r.id),
        code: String(r.code),
        label: String(r.label),
        enLabel: r.en_label ? String(r.en_label) : null,
        prefix: String(r.prefix || 'CRT'),
        maxMonths: Number(r.max_months || 6),
        sortOrder: Number(r.sort_order || 0),
        isActive: Boolean(r.is_active),
      })),
    });
  } catch (err) {
    console.error('[CITES] listCitesPermitTypes failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des types de permis CITES.' });
  }
}

export async function createCitesPermitType(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const parsed = z
      .object({
        code: z.string().trim().min(2).max(40).optional(),
        label: z.string().trim().min(2, 'Libellé requis').max(140),
        enLabel: z.string().trim().max(140).nullable().optional(),
        prefix: z.string().trim().min(2, 'Préfixe requis (2 à 4 car.)').max(4),
        maxMonths: z.coerce.number().int().min(1).max(60).default(6),
        sortOrder: z.coerce.number().int().min(0).max(999).default(10),
        isActive: z.boolean().default(true),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });

    const code = (
      parsed.data.code ||
      parsed.data.label
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
    )
      .toUpperCase()
      .slice(0, 40);
    const prefix = parsed.data.prefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'CRT';

    const ins = await db.execute(sql`
      INSERT INTO cites_permit_types (code, label, en_label, prefix, max_months, sort_order, is_active)
      VALUES (${code}, ${parsed.data.label}, ${parsed.data.enLabel || null}, ${prefix}, ${parsed.data.maxMonths}, ${parsed.data.sortOrder}, ${parsed.data.isActive})
      RETURNING *
    `);

    await logCitesEvent({
      permitId: null,
      eventType: 'PERMIT_TYPE_CREATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { code, label: parsed.data.label, prefix, maxMonths: parsed.data.maxMonths },
    });

    const r = extractSqlRows(ins)[0];
    return res.status(201).json({
      permitType: {
        id: Number(r.id),
        code: String(r.code),
        label: String(r.label),
        enLabel: r.en_label ? String(r.en_label) : null,
        prefix: String(r.prefix),
        maxMonths: Number(r.max_months),
        sortOrder: Number(r.sort_order),
        isActive: Boolean(r.is_active),
      },
    });
  } catch (err: any) {
    if (String(err?.code) === '23505') return res.status(409).json({ message: 'Ce type de permis existe déjà.' });
    console.error('[CITES] createCitesPermitType failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'ajout du type de permis." });
  }
}

export async function updateCitesPermitType(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    const parsed = z
      .object({
        label: z.string().trim().min(2).max(140),
        enLabel: z.string().trim().max(140).nullable().optional(),
        prefix: z.string().trim().min(2).max(4),
        maxMonths: z.coerce.number().int().min(1).max(60).default(6),
        sortOrder: z.coerce.number().int().min(0).max(999).default(10),
        isActive: z.boolean().default(true),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });

    const prefix = parsed.data.prefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'CRT';
    await db.execute(sql`
      UPDATE cites_permit_types
      SET label = ${parsed.data.label},
          en_label = ${parsed.data.enLabel || null},
          prefix = ${prefix},
          max_months = ${parsed.data.maxMonths},
          sort_order = ${parsed.data.sortOrder},
          is_active = ${parsed.data.isActive}
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: null,
      eventType: 'PERMIT_TYPE_UPDATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { id, label: parsed.data.label, prefix, maxMonths: parsed.data.maxMonths, isActive: parsed.data.isActive },
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] updateCitesPermitType failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour du type de permis.' });
  }
}

export async function deleteCitesPermitType(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    const existingRes = await db.execute(sql`SELECT code, label FROM cites_permit_types WHERE id = ${id} LIMIT 1`);
    const existing = extractSqlRows(existingRes)[0];
    if (!existing) return res.status(404).json({ message: 'Type de permis introuvable.' });

    const usedRes = await db.execute(sql`
      SELECT COUNT(*)::int AS cnt FROM cites_permits WHERE UPPER(permit_type) = UPPER(${existing.code})
    `);
    const usedCount = Number(extractSqlRows(usedRes)[0]?.cnt || 0);
    if (usedCount > 0) {
      return res.status(409).json({
        message: `Ce type est utilisé par ${usedCount} dossier(s). Désactivez-le plutôt que de le supprimer afin de préserver la traçabilité.`,
      });
    }

    await db.execute(sql`DELETE FROM cites_permit_types WHERE id = ${id}`);
    await logCitesEvent({
      permitId: null,
      eventType: 'PERMIT_TYPE_DELETED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { id, code: existing.code, label: existing.label },
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesPermitType failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression du type de permis.' });
  }
}

// ============================================================================
// 11. RUBRIQUES DYNAMIQUES & ALERTES FRAUDE / DOCUMENTS FALSIFIÉS CITES
// ============================================================================

export async function listCitesAlertCategories(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const resRows = caps.isAdmin
      ? await db.execute(sql`SELECT * FROM cites_alert_categories ORDER BY sort_order ASC, label ASC`)
      : await db.execute(sql`SELECT * FROM cites_alert_categories WHERE is_active = true ORDER BY sort_order ASC, label ASC`);
    return res.json({
      categories: extractSqlRows(resRows).map((r) => ({
        id: Number(r.id),
        code: String(r.code),
        label: String(r.label),
        severity: String(r.severity || 'HIGH'),
        description: r.description ? String(r.description) : null,
        sortOrder: Number(r.sort_order || 0),
        isActive: Boolean(r.is_active),
      })),
    });
  } catch (err) {
    console.error('[CITES] listCitesAlertCategories failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des rubriques d’alertes.' });
  }
}

export async function createCitesAlertCategory(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const parsed = z
      .object({
        code: z.string().trim().min(2).max(40).optional(),
        label: z.string().trim().min(2, 'Libellé requis').max(140),
        severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('HIGH'),
        description: z.string().trim().max(400).nullable().optional(),
        sortOrder: z.coerce.number().int().min(0).max(999).default(10),
        isActive: z.boolean().default(true),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });

    const code = (
      parsed.data.code ||
      parsed.data.label
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
    )
      .toUpperCase()
      .slice(0, 40);

    const ins = await db.execute(sql`
      INSERT INTO cites_alert_categories (code, label, severity, description, sort_order, is_active)
      VALUES (${code}, ${parsed.data.label}, ${parsed.data.severity}, ${parsed.data.description || null}, ${parsed.data.sortOrder}, ${parsed.data.isActive})
      RETURNING *
    `);

    await logCitesEvent({
      permitId: null,
      eventType: 'ALERT_CATEGORY_CREATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { code, label: parsed.data.label, severity: parsed.data.severity },
    });

    const r = extractSqlRows(ins)[0];
    return res.status(201).json({
      category: {
        id: Number(r.id),
        code: String(r.code),
        label: String(r.label),
        severity: String(r.severity),
        description: r.description ? String(r.description) : null,
        sortOrder: Number(r.sort_order),
        isActive: Boolean(r.is_active),
      },
    });
  } catch (err: any) {
    if (String(err?.code) === '23505') return res.status(409).json({ message: 'Cette rubrique d’alerte existe déjà.' });
    console.error('[CITES] createCitesAlertCategory failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'ajout de la rubrique d’alerte." });
  }
}

export async function updateCitesAlertCategory(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    const parsed = z
      .object({
        label: z.string().trim().min(2).max(140),
        severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('HIGH'),
        description: z.string().trim().max(400).nullable().optional(),
        sortOrder: z.coerce.number().int().min(0).max(999).default(10),
        isActive: z.boolean().default(true),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });

    await db.execute(sql`
      UPDATE cites_alert_categories
      SET label = ${parsed.data.label},
          severity = ${parsed.data.severity},
          description = ${parsed.data.description || null},
          sort_order = ${parsed.data.sortOrder},
          is_active = ${parsed.data.isActive}
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: null,
      eventType: 'ALERT_CATEGORY_UPDATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { id, label: parsed.data.label, severity: parsed.data.severity, isActive: parsed.data.isActive },
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] updateCitesAlertCategory failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour de la rubrique.' });
  }
}

export async function deleteCitesAlertCategory(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    const existingRes = await db.execute(sql`SELECT code, label FROM cites_alert_categories WHERE id = ${id} LIMIT 1`);
    const existing = extractSqlRows(existingRes)[0];
    if (!existing) return res.status(404).json({ message: 'Rubrique introuvable.' });

    const usedRes = await db.execute(sql`
      SELECT COUNT(*)::int AS cnt FROM cites_alerts WHERE UPPER(category_code) = UPPER(${existing.code})
    `);
    const usedCount = Number(extractSqlRows(usedRes)[0]?.cnt || 0);
    if (usedCount > 0) {
      return res.status(409).json({
        message: `Cette rubrique est liée à ${usedCount} alerte(s). Désactivez-la plutôt que de la supprimer.`,
      });
    }

    await db.execute(sql`DELETE FROM cites_alert_categories WHERE id = ${id}`);
    await logCitesEvent({
      permitId: null,
      eventType: 'ALERT_CATEGORY_DELETED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { id, code: existing.code, label: existing.label },
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesAlertCategory failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression de la rubrique.' });
  }
}

export async function listCitesAlerts(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (caps.isApplicantOnly) {
      return res.status(403).json({ message: 'Les alertes fraude sont réservées aux agents DEFCCS habilités.' });
    }
    const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
    const categoryCode = typeof req.query.categoryCode === 'string' ? req.query.categoryCode.trim().toUpperCase() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const conds = [sql`1 = 1`];
    if (status && status !== 'ALL') {
      conds.push(sql`a.status = ${status}`);
    }
    if (categoryCode && categoryCode !== 'ALL') {
      conds.push(sql`UPPER(a.category_code) = ${categoryCode}`);
    }
    if (search) {
      const like = `%${search}%`;
      conds.push(sql`(
        a.title ILIKE ${like}
        OR a.description ILIKE ${like}
        OR COALESCE(a.permit_reference, '') ILIKE ${like}
        OR COALESCE(a.border_post_name, '') ILIKE ${like}
        OR COALESCE(a.created_by_name, '') ILIKE ${like}
      )`);
    }

    const resRows = await db.execute(sql`
      SELECT
        a.*,
        c.label AS category_label
      FROM cites_alerts a
      LEFT JOIN cites_alert_categories c ON UPPER(c.code) = UPPER(a.category_code)
      WHERE ${sql.join(conds, sql` AND `)}
      ORDER BY
        CASE a.status WHEN 'OPEN' THEN 0 WHEN 'INVESTIGATING' THEN 1 ELSE 2 END,
        a.created_at DESC
      LIMIT 200
    `);

    return res.json({
      alerts: extractSqlRows(resRows).map((r) => ({
        id: Number(r.id),
        categoryCode: String(r.category_code),
        categoryLabel: r.category_label ? String(r.category_label) : String(r.category_code),
        severity: String(r.severity || 'HIGH'),
        title: String(r.title),
        description: String(r.description),
        permitId: r.permit_id ? Number(r.permit_id) : null,
        permitReference: r.permit_reference ? String(r.permit_reference) : null,
        borderPostId: r.border_post_id ? Number(r.border_post_id) : null,
        borderPostName: r.border_post_name ? String(r.border_post_name) : null,
        status: String(r.status || 'OPEN'),
        createdByUserId: r.created_by_user_id ? Number(r.created_by_user_id) : null,
        createdByName: r.created_by_name ? String(r.created_by_name) : 'Système',
        resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
        resolvedByName: r.resolved_by_name ? String(r.resolved_by_name) : null,
        resolvedAt: r.resolved_at || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  } catch (err) {
    console.error('[CITES] listCitesAlerts failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des alertes CITES.' });
  }
}

export async function createCitesAlert(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (caps.isApplicantOnly) {
      return res.status(403).json({ message: 'La création d’alertes fraude est réservée aux agents DEFCCS habilités.' });
    }
    const parsed = z
      .object({
        categoryCode: z.string().trim().min(2, 'Rubrique requise').max(40),
        severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
        title: z.string().trim().min(3, 'Titre requis (min. 3 caractères)').max(180),
        description: z.string().trim().min(5, 'Description détaillée requise').max(2000),
        permitId: z.coerce.number().int().positive().nullable().optional(),
        permitReference: z.string().trim().max(120).nullable().optional(),
        borderPostId: z.coerce.number().int().positive().nullable().optional(),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });

    const catCode = parsed.data.categoryCode.toUpperCase();
    const catRes = await db.execute(sql`
      SELECT code, severity, label FROM cites_alert_categories WHERE UPPER(code) = ${catCode} LIMIT 1
    `);
    const catRow = extractSqlRows(catRes)[0];
    const severity = parsed.data.severity || String(catRow?.severity || 'HIGH');

    let permitReference = parsed.data.permitReference || null;
    if (parsed.data.permitId && !permitReference) {
      const pRes = await db.execute(sql`
        SELECT COALESCE(permit_number, request_number) AS ref_num FROM cites_permits WHERE id = ${parsed.data.permitId} LIMIT 1
      `);
      permitReference = extractSqlRows(pRes)[0]?.ref_num || null;
    }

    let borderPostName: string | null = null;
    if (parsed.data.borderPostId) {
      const bpRes = await db.execute(sql`
        SELECT name FROM cites_border_posts WHERE id = ${parsed.data.borderPostId} LIMIT 1
      `);
      borderPostName = extractSqlRows(bpRes)[0]?.name || null;
    }

    const ins = await db.execute(sql`
      INSERT INTO cites_alerts (
        category_code, severity, title, description,
        permit_id, permit_reference, border_post_id, border_post_name,
        status, created_by_user_id, created_by_name
      ) VALUES (
        ${catCode}, ${severity}, ${parsed.data.title}, ${parsed.data.description},
        ${parsed.data.permitId ?? null}, ${permitReference}, ${parsed.data.borderPostId ?? null}, ${borderPostName},
        'OPEN', ${caps.userId || null}, ${caps.actorName}
      )
      RETURNING id
    `);
    const alertId = Number(extractSqlRows(ins)[0]?.id);

    await logCitesEvent({
      permitId: parsed.data.permitId ?? null,
      eventType: 'CITES_ALERT_CREATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      borderPostName,
      details: { alertId, categoryCode: catCode, severity, title: parsed.data.title, permitReference },
    });

    return res.status(201).json({ id: alertId, success: true });
  } catch (err) {
    console.error('[CITES] createCitesAlert failed:', err);
    return res.status(500).json({ message: "Erreur lors de la création de l'alerte CITES." });
  }
}

export async function updateCitesAlertStatus(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isInstructor && !caps.isBorderOfficer) {
      return res.status(403).json({ message: 'Réservé aux agents DEFCCS habilités.' });
    }
    const id = Number(req.params.id);
    const parsed = z
      .object({
        status: z.enum(['OPEN', 'INVESTIGATING', 'RESOLVED']),
        resolutionNote: z.string().trim().max(1000).nullable().optional(),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: 'Statut invalide.' });

    const existingRes = await db.execute(sql`SELECT permit_id, title FROM cites_alerts WHERE id = ${id} LIMIT 1`);
    const existing = extractSqlRows(existingRes)[0];
    if (!existing) return res.status(404).json({ message: 'Alerte introuvable.' });

    if (parsed.data.status === 'RESOLVED') {
      await db.execute(sql`
        UPDATE cites_alerts
        SET status = 'RESOLVED',
            resolution_note = ${parsed.data.resolutionNote || null},
            resolved_by_name = ${caps.actorName},
            resolved_at = NOW(),
            updated_at = NOW()
        WHERE id = ${id}
      `);
    } else {
      await db.execute(sql`
        UPDATE cites_alerts
        SET status = ${parsed.data.status},
            resolution_note = COALESCE(${parsed.data.resolutionNote || null}, resolution_note),
            resolved_at = NULL,
            resolved_by_name = NULL,
            updated_at = NOW()
        WHERE id = ${id}
      `);
    }

    await logCitesEvent({
      permitId: existing.permit_id ? Number(existing.permit_id) : null,
      eventType: parsed.data.status === 'RESOLVED' ? 'CITES_ALERT_RESOLVED' : 'CITES_ALERT_UPDATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { alertId: id, status: parsed.data.status, title: existing.title },
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] updateCitesAlertStatus failed:', err);
    return res.status(500).json({ message: "Erreur lors de la mise à jour de l'alerte." });
  }
}

// ============================================================================
// 12. MESSAGERIE SMS E-CITES (réutilise la table existante `messages`)
// ============================================================================

export async function getCitesUnreadMessagesCount(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const domaineId = await resolveCitesDomaineId();
    if (!domaineId || !caps.userId) return res.json({ unreadCount: 0 });
    const countRes = await db.execute(sql`
      SELECT COUNT(*)::int AS cnt
      FROM messages
      WHERE recipient_id = ${caps.userId}
        AND domaine_id = ${domaineId}
        AND is_read = false
        AND deleted_at IS NULL
    `);
    return res.json({ unreadCount: Number(extractSqlRows(countRes)[0]?.cnt || 0) });
  } catch (err) {
    console.error('[CITES] getCitesUnreadMessagesCount failed:', err);
    return res.status(500).json({ message: 'Erreur lors du comptage des SMS.' });
  }
}

export async function listCitesMessageContacts(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const domaineId = await resolveCitesDomaineId();
    const domaineFilter = domaineId ? sql`m.domaine_id = ${domaineId}` : sql`1 = 0`;

    // Demandeur -> parle aux agents / admins DEFCCS affectés à CITES ; Agent -> parle aux demandeurs et collègues CITES
    const contactsRes = caps.isApplicantOnly
      ? await db.execute(sql`
          SELECT DISTINCT
            u.id,
            COALESCE(NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''), u.username) AS full_name,
            u.username,
            u.role,
            u.phone,
            u.email,
            car.cites_role,
            NULL::text AS organization_name,
            (
              SELECT COUNT(*)::int FROM messages m
              WHERE ${domaineFilter}
                AND m.sender_id = u.id
                AND m.recipient_id = ${caps.userId}
                AND m.is_read = false
                AND m.deleted_at IS NULL
            ) AS unread_count,
            (
              SELECT m.content FROM messages m
              WHERE ${domaineFilter}
                AND (
                  (m.sender_id = u.id AND m.recipient_id = ${caps.userId} AND m.deleted_at IS NULL)
                  OR (m.sender_id = ${caps.userId} AND m.recipient_id = u.id AND m.deleted_at_sender IS NULL)
                )
              ORDER BY m.created_at DESC
              LIMIT 1
            ) AS last_message,
            (
              SELECT m.created_at FROM messages m
              WHERE ${domaineFilter}
                AND (
                  (m.sender_id = u.id AND m.recipient_id = ${caps.userId} AND m.deleted_at IS NULL)
                  OR (m.sender_id = ${caps.userId} AND m.recipient_id = u.id AND m.deleted_at_sender IS NULL)
                )
              ORDER BY m.created_at DESC
              LIMIT 1
            ) AS last_message_at
          FROM users u
          LEFT JOIN cites_agent_roles car ON car.user_id = u.id AND car.is_active = true
          LEFT JOIN user_domains ud ON ud.user_id = u.id AND ud.active = true AND UPPER(ud.domain) = 'CITES'
          WHERE u.id <> ${caps.userId}
            AND COALESCE(u.is_active, true) = true
            AND (
              car.user_id IS NOT NULL
              OR (ud.user_id IS NOT NULL AND LOWER(u.role::text) IN ('admin', 'agent', 'sub-agent'))
              OR COALESCE(u.is_super_admin, false) = true
            )
          ORDER BY last_message_at DESC NULLS LAST, full_name ASC
          LIMIT 200
        `)
      : await db.execute(sql`
          SELECT DISTINCT
            u.id,
            COALESCE(NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''), u.username) AS full_name,
            u.username,
            u.role,
            u.phone,
            u.email,
            car.cites_role,
            ca.organization_name,
            (
              SELECT COUNT(*)::int FROM messages m
              WHERE ${domaineFilter}
                AND m.sender_id = u.id
                AND m.recipient_id = ${caps.userId}
                AND m.is_read = false
                AND m.deleted_at IS NULL
            ) AS unread_count,
            (
              SELECT m.content FROM messages m
              WHERE ${domaineFilter}
                AND (
                  (m.sender_id = u.id AND m.recipient_id = ${caps.userId} AND m.deleted_at IS NULL)
                  OR (m.sender_id = ${caps.userId} AND m.recipient_id = u.id AND m.deleted_at_sender IS NULL)
                )
              ORDER BY m.created_at DESC
              LIMIT 1
            ) AS last_message,
            (
              SELECT m.created_at FROM messages m
              WHERE ${domaineFilter}
                AND (
                  (m.sender_id = u.id AND m.recipient_id = ${caps.userId} AND m.deleted_at IS NULL)
                  OR (m.sender_id = ${caps.userId} AND m.recipient_id = u.id AND m.deleted_at_sender IS NULL)
                )
              ORDER BY m.created_at DESC
              LIMIT 1
            ) AS last_message_at
          FROM users u
          LEFT JOIN cites_applicants ca ON ca.user_id = u.id
          LEFT JOIN cites_agent_roles car ON car.user_id = u.id AND car.is_active = true
          LEFT JOIN user_domains ud ON ud.user_id = u.id AND ud.active = true AND UPPER(ud.domain) = 'CITES'
          WHERE u.id <> ${caps.userId}
            AND COALESCE(u.is_active, true) = true
            AND (
              ca.user_id IS NOT NULL
              OR car.user_id IS NOT NULL
              OR ud.user_id IS NOT NULL
              OR LOWER(u.role::text) = 'cites-applicant'
            )
          ORDER BY last_message_at DESC NULLS LAST, full_name ASC
          LIMIT 250
        `);

    return res.json({
      contacts: extractSqlRows(contactsRes).map((r) => ({
        userId: Number(r.id),
        fullName: String(r.full_name || r.username),
        username: String(r.username || ''),
        role: String(r.role || ''),
        citesRole: r.cites_role ? String(r.cites_role) : null,
        organizationName: r.organization_name ? String(r.organization_name) : null,
        phone: r.phone ? String(r.phone) : null,
        email: r.email ? String(r.email) : null,
        unreadCount: Number(r.unread_count || 0),
        lastMessage: r.last_message ? String(r.last_message) : null,
        lastMessageAt: r.last_message_at || null,
      })),
    });
  } catch (err) {
    console.error('[CITES] listCitesMessageContacts failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des contacts SMS CITES.' });
  }
}

export async function listCitesMessagesThread(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const peerId = Number(req.params.userId);
    if (!Number.isFinite(peerId) || peerId <= 0) {
      return res.status(400).json({ message: 'Destinataire invalide.' });
    }
    const domaineId = await resolveCitesDomaineId();
    if (!domaineId) return res.json({ messages: [] });

    await db.execute(sql`
      UPDATE messages
      SET is_read = true, read_at = NOW()
      WHERE sender_id = ${peerId}
        AND recipient_id = ${caps.userId}
        AND domaine_id = ${domaineId}
        AND is_read = false
    `);

    const msgRes = await db.execute(sql`
      SELECT id, sender_id, recipient_id, content, is_read, created_at, deleted_at, deleted_at_sender
      FROM messages
      WHERE domaine_id = ${domaineId}
        AND (
          (sender_id = ${caps.userId} AND recipient_id = ${peerId} AND deleted_at_sender IS NULL)
          OR (sender_id = ${peerId} AND recipient_id = ${caps.userId} AND deleted_at IS NULL)
        )
      ORDER BY created_at ASC
      LIMIT 300
    `);

    return res.json({
      messages: extractSqlRows(msgRes).map((m) => {
        const deletedByPeerAt = !caps.isApplicantOnly
          ? Number(m.sender_id) === peerId
            ? m.deleted_at_sender || null
            : m.deleted_at || null
          : null;
        return {
          id: Number(m.id),
          senderId: Number(m.sender_id),
          recipientId: Number(m.recipient_id),
          content: String(m.content || ''),
          isRead: Boolean(m.is_read),
          createdAt: m.created_at,
          deletedByPeer: Boolean(deletedByPeerAt),
          deletedByPeerAt,
        };
      }),
    });
  } catch (err) {
    console.error('[CITES] listCitesMessagesThread failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement de la conversation.' });
  }
}

export async function sendCitesMessage(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const parsed = z
      .object({
        recipientId: z.coerce.number().int().positive(),
        content: z.string().trim().min(1, 'Message vide').max(2000),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Message invalide.' });
    if (parsed.data.recipientId === caps.userId) {
      return res.status(400).json({ message: 'Impossible de vous envoyer un message à vous-même.' });
    }

    const domaineId = await resolveCitesDomaineId();
    if (!domaineId) {
      return res.status(500).json({ message: 'Domaine CITES non initialisé.' });
    }

    const ins = await db.execute(sql`
      INSERT INTO messages (sender_id, recipient_id, subject, content, type, is_read, domaine_id)
      VALUES (${caps.userId}, ${parsed.data.recipientId}, 'e-CITES', ${parsed.data.content}, 'standard', false, ${domaineId})
      RETURNING id, sender_id, recipient_id, content, is_read, created_at
    `);
    const m = extractSqlRows(ins)[0];
    return res.status(201).json({
      message: {
        id: Number(m.id),
        senderId: Number(m.sender_id),
        recipientId: Number(m.recipient_id),
        content: String(m.content),
        isRead: Boolean(m.is_read),
        createdAt: m.created_at,
      },
    });
  } catch (err) {
    console.error('[CITES] sendCitesMessage failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'envoi du message." });
  }
}

export async function deleteCitesMessage(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const messageId = Number(req.params.id);
    if (!Number.isFinite(messageId) || messageId <= 0) {
      return res.status(400).json({ message: 'Identifiant de message invalide.' });
    }
    const domaineId = await resolveCitesDomaineId();
    if (!domaineId) return res.status(404).json({ message: 'Message introuvable.' });

    const existingRes = await db.execute(sql`
      SELECT id, sender_id, recipient_id
      FROM messages
      WHERE id = ${messageId}
        AND domaine_id = ${domaineId}
        AND (sender_id = ${caps.userId} OR recipient_id = ${caps.userId})
      LIMIT 1
    `);
    const row = extractSqlRows(existingRes)[0];
    if (!row) return res.status(404).json({ message: 'Message introuvable.' });

    if (Number(row.sender_id) === caps.userId) {
      await db.execute(sql`
        UPDATE messages
        SET deleted_at_sender = NOW()
        WHERE id = ${messageId} AND sender_id = ${caps.userId} AND domaine_id = ${domaineId}
      `);
    } else {
      await db.execute(sql`
        UPDATE messages
        SET deleted_at = NOW(), is_read = true
        WHERE id = ${messageId} AND recipient_id = ${caps.userId} AND domaine_id = ${domaineId}
      `);
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesMessage failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression du message.' });
  }
}

export async function deleteCitesConversation(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const peerId = Number(req.params.userId);
    if (!Number.isFinite(peerId) || peerId <= 0) {
      return res.status(400).json({ message: 'Interlocuteur invalide.' });
    }
    const domaineId = await resolveCitesDomaineId();
    if (!domaineId) return res.json({ success: true });

    await db.transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE messages
        SET deleted_at_sender = NOW()
        WHERE sender_id = ${caps.userId}
          AND recipient_id = ${peerId}
          AND domaine_id = ${domaineId}
          AND deleted_at_sender IS NULL
      `);
      await tx.execute(sql`
        UPDATE messages
        SET deleted_at = NOW(), is_read = true
        WHERE sender_id = ${peerId}
          AND recipient_id = ${caps.userId}
          AND domaine_id = ${domaineId}
          AND deleted_at IS NULL
      `);
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesConversation failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression de la conversation.' });
  }
}

export async function bulkDeleteCitesMessages(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const parsed = z
      .object({
        messageIds: z.array(z.coerce.number().int().positive()).min(1).max(300),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Aucun message valide sélectionné.' });
    }
    const domaineId = await resolveCitesDomaineId();
    if (!domaineId) return res.json({ success: true, deletedCount: 0 });

    const uniqueIds = Array.from(new Set(parsed.data.messageIds));
    const idList = sql.join(
      uniqueIds.map((id) => sql`${id}`),
      sql`, `
    );

    await db.transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE messages
        SET deleted_at_sender = NOW()
        WHERE domaine_id = ${domaineId}
          AND sender_id = ${caps.userId}
          AND deleted_at_sender IS NULL
          AND id IN (${idList})
      `);
      await tx.execute(sql`
        UPDATE messages
        SET deleted_at = NOW(), is_read = true
        WHERE domaine_id = ${domaineId}
          AND recipient_id = ${caps.userId}
          AND deleted_at IS NULL
          AND id IN (${idList})
      `);
    });

    return res.json({ success: true, deletedCount: uniqueIds.length });
  } catch (err) {
    console.error('[CITES] bulkDeleteCitesMessages failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression des messages.' });
  }
}

export async function bulkDeleteCitesConversations(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const parsed = z
      .object({
        userIds: z.array(z.coerce.number().int().positive()).min(1).max(100),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Aucune conversation valide sélectionnée.' });
    }
    const domaineId = await resolveCitesDomaineId();
    if (!domaineId) return res.json({ success: true, deletedCount: 0 });

    const uniquePeerIds = Array.from(new Set(parsed.data.userIds));
    const peerList = sql.join(
      uniquePeerIds.map((id) => sql`${id}`),
      sql`, `
    );

    await db.transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE messages
        SET deleted_at_sender = NOW()
        WHERE domaine_id = ${domaineId}
          AND sender_id = ${caps.userId}
          AND deleted_at_sender IS NULL
          AND recipient_id IN (${peerList})
      `);
      await tx.execute(sql`
        UPDATE messages
        SET deleted_at = NOW(), is_read = true
        WHERE domaine_id = ${domaineId}
          AND recipient_id = ${caps.userId}
          AND deleted_at IS NULL
          AND sender_id IN (${peerList})
      `);
    });

    return res.json({ success: true, deletedCount: uniquePeerIds.length });
  } catch (err) {
    console.error('[CITES] bulkDeleteCitesConversations failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression des conversations.' });
  }
}

// ============================================================================
// 13. CODES DE BUT DE TRANSACTION DYNAMIQUES (CASE 5a - cites_purpose_codes)
// ============================================================================

export async function listCitesPurposeCodes(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const resRows = caps.isAdmin
      ? await db.execute(sql`SELECT * FROM cites_purpose_codes ORDER BY sort_order ASC, code ASC`)
      : await db.execute(sql`SELECT * FROM cites_purpose_codes WHERE is_active = true ORDER BY sort_order ASC, code ASC`);
    return res.json({
      purposeCodes: extractSqlRows(resRows).map((r) => ({
        id: Number(r.id),
        code: String(r.code),
        label: String(r.label),
        enLabel: r.en_label ? String(r.en_label) : null,
        sortOrder: Number(r.sort_order || 0),
        isActive: Boolean(r.is_active),
      })),
    });
  } catch (err) {
    console.error('[CITES] listCitesPurposeCodes failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des buts de transaction.' });
  }
}

export async function createCitesPurposeCode(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const parsed = z
      .object({
        code: z.string().trim().min(1, 'Code requis').max(16),
        label: z.string().trim().min(2, 'Libellé requis').max(140),
        enLabel: z.string().trim().max(140).nullable().optional(),
        sortOrder: z.coerce.number().int().min(0).max(999).default(10),
        isActive: z.boolean().default(true),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });

    const code = parsed.data.code.toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 16);
    if (!code) return res.status(400).json({ message: 'Code invalide.' });

    const ins = await db.execute(sql`
      INSERT INTO cites_purpose_codes (code, label, en_label, sort_order, is_active)
      VALUES (${code}, ${parsed.data.label}, ${parsed.data.enLabel || null}, ${parsed.data.sortOrder}, ${parsed.data.isActive})
      RETURNING *
    `);

    await logCitesEvent({
      permitId: null,
      eventType: 'PURPOSE_CODE_CREATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { code, label: parsed.data.label },
    });

    const r = extractSqlRows(ins)[0];
    return res.status(201).json({
      purposeCode: {
        id: Number(r.id),
        code: String(r.code),
        label: String(r.label),
        enLabel: r.en_label ? String(r.en_label) : null,
        sortOrder: Number(r.sort_order || 0),
        isActive: Boolean(r.is_active),
      },
    });
  } catch (err: any) {
    if (String(err?.code) === '23505') return res.status(409).json({ message: 'Ce code de transaction existe déjà.' });
    console.error('[CITES] createCitesPurposeCode failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'ajout du but de transaction." });
  }
}

export async function updateCitesPurposeCode(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    const parsed = z
      .object({
        label: z.string().trim().min(2).max(140),
        enLabel: z.string().trim().max(140).nullable().optional(),
        sortOrder: z.coerce.number().int().min(0).max(999).default(10),
        isActive: z.boolean().default(true),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });

    await db.execute(sql`
      UPDATE cites_purpose_codes
      SET label = ${parsed.data.label},
          en_label = ${parsed.data.enLabel || null},
          sort_order = ${parsed.data.sortOrder},
          is_active = ${parsed.data.isActive}
      WHERE id = ${id}
    `);

    await logCitesEvent({
      permitId: null,
      eventType: 'PURPOSE_CODE_UPDATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { id, label: parsed.data.label, isActive: parsed.data.isActive },
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] updateCitesPurposeCode failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour.' });
  }
}

export async function deleteCitesPurposeCode(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    const existingRes = await db.execute(sql`SELECT code, label FROM cites_purpose_codes WHERE id = ${id} LIMIT 1`);
    const existing = extractSqlRows(existingRes)[0];
    if (!existing) return res.status(404).json({ message: 'Code introuvable.' });

    const usedRes = await db.execute(sql`
      SELECT COUNT(*)::int AS cnt FROM cites_permits WHERE UPPER(purpose_code) = UPPER(${existing.code})
    `);
    const usedCount = Number(extractSqlRows(usedRes)[0]?.cnt || 0);
    if (usedCount > 0) {
      return res.status(409).json({
        message: `Ce code est utilisé par ${usedCount} dossier(s). Désactivez-le plutôt que de le supprimer.`,
      });
    }

    await db.execute(sql`DELETE FROM cites_purpose_codes WHERE id = ${id}`);
    await logCitesEvent({
      permitId: null,
      eventType: 'PURPOSE_CODE_DELETED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { id, code: existing.code, label: existing.label },
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesPurposeCode failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression.' });
  }
}

// ============================================================================
// 14. PHOTO DE PROFIL E-CITES (AVEC VALIDATION ADMIN - cites_user_profiles)
// ============================================================================

export async function uploadMyCitesProfilePhoto(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.userId) return res.status(401).json({ message: 'Non authentifié.' });

    const parsed = z
      .object({
        photoData: z
          .string()
          .trim()
          .refine((v) => v.startsWith('data:image/'), 'Format image invalide (JPG/PNG/WEBP attendu).')
          .refine((v) => v.length <= 1_600_000, 'Image trop volumineuse (max ~1 Mo).'),
      })
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Photo invalide.' });

    // Les admins CITES / SuperAdmin sont approuvés immédiatement ; les autres passent sous validation
    if (caps.isAdmin) {
      await db.execute(sql`
        INSERT INTO cites_user_profiles (user_id, photo_data, pending_photo_data, photo_status, updated_at)
        VALUES (${caps.userId}, ${parsed.data.photoData}, NULL, 'APPROVED', NOW())
        ON CONFLICT (user_id) DO UPDATE SET
          photo_data = EXCLUDED.photo_data,
          pending_photo_data = NULL,
          photo_status = 'APPROVED',
          updated_at = NOW()
      `);
      return res.json({ photoStatus: 'APPROVED', message: 'Photo de profil mise à jour.' });
    }

    await db.execute(sql`
      INSERT INTO cites_user_profiles (user_id, pending_photo_data, photo_status, updated_at)
      VALUES (${caps.userId}, ${parsed.data.photoData}, 'PENDING', NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        pending_photo_data = EXCLUDED.pending_photo_data,
        photo_status = 'PENDING',
        updated_at = NOW()
    `);
    await logCitesEvent({
      permitId: null,
      eventType: 'PROFILE_PHOTO_SUBMITTED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
    });
    return res.json({
      photoStatus: 'PENDING',
      message: 'Photo transmise avec succès. Elle sera affichée après validation par un administrateur CITES.',
    });
  } catch (err) {
    console.error('[CITES] uploadMyCitesProfilePhoto failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'envoi de la photo." });
  }
}

export async function listPendingCitesProfilePhotos(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const resRows = await db.execute(sql`
      SELECT
        p.user_id,
        p.pending_photo_data,
        p.updated_at,
        u.username,
        u.email,
        COALESCE(NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''), u.username) AS full_name,
        u.role
      FROM cites_user_profiles p
      JOIN users u ON u.id = p.user_id
      WHERE p.photo_status = 'PENDING' AND p.pending_photo_data IS NOT NULL
      ORDER BY p.updated_at DESC
    `);
    return res.json({
      pendingPhotos: extractSqlRows(resRows).map((r) => ({
        userId: Number(r.user_id),
        fullName: String(r.full_name || r.username),
        username: String(r.username || ''),
        email: r.email ? String(r.email) : null,
        role: String(r.role || ''),
        pendingPhotoData: String(r.pending_photo_data),
        updatedAt: r.updated_at,
      })),
    });
  } catch (err) {
    console.error('[CITES] listPendingCitesProfilePhotos failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des photos en attente.' });
  }
}

export async function reviewCitesProfilePhoto(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const targetUserId = Number(req.params.userId);
    const parsed = z.object({ action: z.enum(['APPROVE', 'REJECT']) }).safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: 'Action invalide.' });

    if (parsed.data.action === 'APPROVE') {
      await db.execute(sql`
        UPDATE cites_user_profiles
        SET photo_data = pending_photo_data,
            pending_photo_data = NULL,
            photo_status = 'APPROVED',
            updated_at = NOW()
        WHERE user_id = ${targetUserId} AND pending_photo_data IS NOT NULL
      `);
    } else {
      await db.execute(sql`
        UPDATE cites_user_profiles
        SET pending_photo_data = NULL,
            photo_status = 'REJECTED',
            updated_at = NOW()
        WHERE user_id = ${targetUserId}
      `);
    }

    await logCitesEvent({
      permitId: null,
      eventType: parsed.data.action === 'APPROVE' ? 'PROFILE_PHOTO_APPROVED' : 'PROFILE_PHOTO_REJECTED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { targetUserId },
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] reviewCitesProfilePhoto failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la validation.' });
  }
}

// =====================================================================
// LISTES DE RÉFÉRENCE DYNAMIQUES (Certificats, Provenances, Unités, Justificatifs, Pays & Indicatifs)
// =====================================================================

const referenceItemSchema = z.object({
  category: z.enum(CITES_REFERENCE_CATEGORIES),
  code: z.string().trim().min(1, 'Code requis').max(64).optional(),
  label: z.string().trim().min(1, 'Libellé requis').max(160),
  dialCode: z.string().trim().max(12).nullable().optional(),
  requiresBack: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
});

function formatRefItemRow(r: Record<string, any>) {
  return {
    id: Number(r.id),
    category: String(r.category),
    code: String(r.code),
    label: String(r.label),
    meta: r.meta && typeof r.meta === 'object' ? r.meta : {},
    sortOrder: Number(r.sort_order ?? 10),
    isActive: Boolean(r.is_active),
  };
}

export async function listCitesReferenceItems(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    const categoryRaw = typeof req.query.category === 'string' ? req.query.category.toUpperCase() : '';
    const hasCategory = (CITES_REFERENCE_CATEGORIES as readonly string[]).includes(categoryRaw);

    let rowsRes;
    if (hasCategory && !caps.isAdmin) {
      rowsRes = await db.execute(sql`
        SELECT id, category, code, label, meta, sort_order, is_active
        FROM cites_reference_items
        WHERE category = ${categoryRaw} AND is_active = true
        ORDER BY sort_order ASC, label ASC
      `);
    } else if (hasCategory) {
      rowsRes = await db.execute(sql`
        SELECT id, category, code, label, meta, sort_order, is_active
        FROM cites_reference_items
        WHERE category = ${categoryRaw}
        ORDER BY sort_order ASC, label ASC
      `);
    } else if (!caps.isAdmin) {
      rowsRes = await db.execute(sql`
        SELECT id, category, code, label, meta, sort_order, is_active
        FROM cites_reference_items
        WHERE is_active = true
        ORDER BY category ASC, sort_order ASC, label ASC
      `);
    } else {
      rowsRes = await db.execute(sql`
        SELECT id, category, code, label, meta, sort_order, is_active
        FROM cites_reference_items
        ORDER BY category ASC, sort_order ASC, label ASC
      `);
    }

    return res.json({ items: extractSqlRows(rowsRes).map(formatRefItemRow) });
  } catch (err) {
    console.error('[CITES] listCitesReferenceItems failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des listes de référence.' });
  }
}

export async function createCitesReferenceItem(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const parsed = referenceItemSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    }
    const data = parsed.data;
    const rawCode =
      data.code && data.code.trim()
        ? data.code.trim()
        : data.label
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^A-Za-z0-9]+/g, '_');
    const code = rawCode.replace(/^_+|_+$/g, '').toUpperCase().slice(0, 64);
    if (!code) {
      return res.status(400).json({ message: 'Code invalide.' });
    }
    if (
      data.category === 'PERMIT_STATUS' &&
      !(CITES_CORE_STATUS_CODES as readonly string[]).includes(code)
    ) {
      return res.status(400).json({
        message: 'Seuls les statuts système du workflow CITES sont autorisés dans cette liste.',
      });
    }
    if (
      data.category === 'AGENT_ROLE' &&
      !(Object.keys(CITES_AGENT_ROLES) as string[]).includes(code)
    ) {
      return res.status(400).json({
        message: 'Seules les fonctions internes CITES reconnues par le système sont autorisées dans cette liste.',
      });
    }

    const meta: Record<string, unknown> = {};
    if (data.category === 'COUNTRY' && data.dialCode) {
      const cleaned = data.dialCode.trim();
      meta.dialCode = cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
    }
    if (data.category === 'IDENTITY_DOC_TYPE') {
      meta.requiresBack = Boolean(data.requiresBack);
    }

    const inserted = await db.execute(sql`
      INSERT INTO cites_reference_items (category, code, label, meta, sort_order, is_active)
      VALUES (${data.category}, ${code}, ${data.label}, ${JSON.stringify(meta)}::jsonb, ${data.sortOrder ?? 10}, ${data.isActive ?? true})
      RETURNING id, category, code, label, meta, sort_order, is_active
    `);
    const item = formatRefItemRow(extractSqlRows(inserted)[0]);

    await logCitesEvent({
      permitId: null,
      eventType: 'SETTINGS_UPDATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { action: 'REFERENCE_ITEM_CREATED', category: item.category, code: item.code, label: item.label },
    });

    return res.status(201).json({ item });
  } catch (err: any) {
    if (String(err?.code || '') === '23505') {
      return res.status(409).json({ message: 'Un élément avec ce code existe déjà dans cette liste.' });
    }
    console.error('[CITES] createCitesReferenceItem failed:', err);
    return res.status(500).json({ message: "Impossible d'ajouter l'élément." });
  }
}

export async function updateCitesReferenceItem(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Identifiant invalide.' });

    const existingRes = await db.execute(sql`
      SELECT id, category, code, label, meta, sort_order, is_active FROM cites_reference_items WHERE id = ${id} LIMIT 1
    `);
    const existing = extractSqlRows(existingRes)[0];
    if (!existing) return res.status(404).json({ message: 'Élément introuvable.' });

    const parsed = referenceItemSchema.partial().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    }
    const data = parsed.data;
    const category = String(existing.category);
    const prevMeta = existing.meta && typeof existing.meta === 'object' ? { ...existing.meta } : {};
    if (category === 'COUNTRY' && data.dialCode !== undefined) {
      const cleaned = String(data.dialCode || '').trim();
      prevMeta.dialCode = cleaned ? (cleaned.startsWith('+') ? cleaned : `+${cleaned}`) : '';
    }
    if (category === 'IDENTITY_DOC_TYPE' && data.requiresBack !== undefined) {
      prevMeta.requiresBack = Boolean(data.requiresBack);
    }

    const updated = await db.execute(sql`
      UPDATE cites_reference_items
      SET label = ${data.label ?? existing.label},
          meta = ${JSON.stringify(prevMeta)}::jsonb,
          sort_order = ${data.sortOrder ?? Number(existing.sort_order ?? 10)},
          is_active = ${data.isActive ?? Boolean(existing.is_active)}
      WHERE id = ${id}
      RETURNING id, category, code, label, meta, sort_order, is_active
    `);
    const item = formatRefItemRow(extractSqlRows(updated)[0]);

    await logCitesEvent({
      permitId: null,
      eventType: 'SETTINGS_UPDATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { action: 'REFERENCE_ITEM_UPDATED', category: item.category, code: item.code, label: item.label },
    });

    return res.json({ item });
  } catch (err) {
    console.error('[CITES] updateCitesReferenceItem failed:', err);
    return res.status(500).json({ message: 'Impossible de modifier cet élément.' });
  }
}

export async function deleteCitesReferenceItem(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Identifiant invalide.' });

    const existingRes = await db.execute(sql`
      SELECT id, category, code, label FROM cites_reference_items WHERE id = ${id} LIMIT 1
    `);
    const existing = extractSqlRows(existingRes)[0];
    if (!existing) return res.status(404).json({ message: 'Élément introuvable.' });

    if (String(existing.category) === 'DOC_TYPE' && String(existing.code) === 'PHOTO_SPECIMEN') {
      return res.status(400).json({
        message: 'Le type « PHOTO_SPECIMEN » est requis par le workflow photo obligatoire et ne peut pas être supprimé.',
      });
    }
    if (String(existing.category) === 'PERMIT_STATUS') {
      return res.status(400).json({
        message:
          'Les statuts système du workflow CITES ne peuvent pas être supprimés (vous pouvez modifier leur libellé ou les désactiver dans les filtres).',
      });
    }
    if (String(existing.category) === 'AGENT_ROLE') {
      return res.status(400).json({
        message:
          'Les fonctions internes CITES ne peuvent pas être supprimées (vous pouvez modifier leur libellé ou leur ordre d’affichage).',
      });
    }

    await db.execute(sql`DELETE FROM cites_reference_items WHERE id = ${id}`);

    await logCitesEvent({
      permitId: null,
      eventType: 'SETTINGS_UPDATED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      details: { action: 'REFERENCE_ITEM_DELETED', category: existing.category, code: existing.code, label: existing.label },
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesReferenceItem failed:', err);
    return res.status(500).json({ message: 'Impossible de supprimer cet élément.' });
  }
}

const externalImportSchema = z.object({
  fluxCategory: z.enum(['CITES', 'HORS_CITES', 'ARTS_DIVERS']).default('CITES'),
  externalPermitNumber: z.string().trim().min(2, 'Numéro du permis ou autorisation étranger requis.').max(120),
  exporterCountry: z.string().trim().min(2, "Pays d'origine / exportateur requis.").max(120),
  exporterName: z.string().trim().max(200).optional(),
  exporterAddress: z.string().trim().max(400).optional(),
  importerName: z.string().trim().min(2, "Nom de l'importateur requis.").max(200),
  importerAddress: z.string().trim().max(400).optional(),
  borderPostId: z.coerce.number().int().positive('Poste frontalier requis.'),
  billOfLadingNumber: z.string().trim().max(120).nullable().optional(),
  issuedDate: z.string().trim().max(20).nullable().optional(),
  validUntil: z.string().trim().max(20).nullable().optional(),
  purposeCode: z.string().trim().min(1).max(4).default('T'),
  notes: z.string().trim().max(1500).nullable().optional(),
  items: z
    .array(
      z.object({
        declaredLabel: z.string().trim().min(2, "Libellé de l'espèce ou du produit requis.").max(200),
        description: z.string().trim().max(500).default(''),
        appendix: z.enum(['I', 'II', 'III']).nullable().optional(),
        sourceCode: z.enum(['W', 'R', 'D', 'A', 'C', 'F', 'U', 'I', 'O']).nullable().optional(),
        quantity: z.coerce.number().positive('La quantité doit être supérieure à 0.'),
        unit: z.string().trim().min(1).max(40).default('kg'),
      })
    )
    .min(1, 'Ajoutez au moins une ligne de spécimen ou de produit.'),
  attachments: z
    .array(
      z.object({
        docType: z.string().trim().min(2).max(60).default('PHOTO_PERMIS_ETRANGER'),
        fileName: z.string().trim().min(1).max(220),
        mimeType: z.string().trim().min(3).max(120),
        fileSize: z.coerce.number().int().min(0).max(MAX_ATTACHMENT_BYTES),
        fileData: z
          .string()
          .min(20)
          .max(8_000_000)
          .refine(
            (v) => /^data:(image\/(webp|jpeg|jpg|png)|application\/pdf);base64,/i.test(v),
            'Format de pièce invalide (image WebP, JPG, PNG ou PDF).'
          ),
      })
    )
    .max(8, 'Maximum 8 pièces justificatives par importation.')
    .optional(),
});

/**
 * Enregistrement d'une importation étrangère (permis émis par un pays tiers, hors circuit national digital)
 * avec choix du flux (CITES / HORS_CITES / ARTS_DIVERS), anti-doublon strict et photos justificatives.
 */
export async function createExternalImport(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isBorderOfficer && !caps.isInstructor && !caps.isAdmin) {
      return res.status(403).json({ message: 'Accès réservé aux agents de contrôle frontalier et administrateurs.' });
    }

    const parsed = externalImportSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.issues[0]?.message || "Données d'importation invalides.",
        issues: parsed.error.issues,
      });
    }
    const d = parsed.data;

    // Détection stricte anti-doublon sur (numéro externe, pays exportateur)
    const dupRes = await db.execute(sql`
      SELECT id, request_number, permit_number, external_permit_number, exporter_country
      FROM cites_permits
      WHERE is_external_import = true
        AND UPPER(TRIM(COALESCE(external_permit_number, ''))) = UPPER(TRIM(${d.externalPermitNumber}))
        AND UPPER(TRIM(exporter_country)) = UPPER(TRIM(${d.exporterCountry}))
      LIMIT 1
    `);
    const dup = extractSqlRows(dupRes)[0];
    if (dup) {
      const ref = dup.permit_number || dup.request_number;
      return res.status(409).json({
        code: 'DUPLICATE_EXTERNAL_PERMIT',
        message: `Doublon détecté : le permis étranger « ${d.externalPermitNumber} » (${d.exporterCountry}) est déjà enregistré sous la référence interne ${ref}.`,
      });
    }

    const postRes = await db.execute(sql`
      SELECT id, name FROM cites_border_posts WHERE id = ${d.borderPostId} LIMIT 1
    `);
    const postRow = extractSqlRows(postRes)[0];
    if (!postRow) {
      return res.status(400).json({ message: 'Poste frontalier introuvable.' });
    }

    const [authSettings, permitTypeRule, requestNumber] = await Promise.all([
      loadCitesAuthoritySettings(),
      loadPermitTypeRule('IMPORT'),
      generateNextRequestNumber(),
    ]);

    const { permitNumber, securityStampNumber } = await generateNextPermitNumber(
      'IMPORT',
      permitTypeRule?.prefix || 'IMP',
      {
        fluxCategory: d.fluxCategory,
        countryCode: authSettings.countryCode,
        citesNumberPattern: authSettings.citesNumberPattern,
        nonCitesNumberPattern: authSettings.nonCitesNumberPattern,
      }
    );

    const verificationToken = generateVerificationToken();
    const issuedAtIso =
      d.issuedDate && /^\d{4}-\d{2}-\d{2}$/.test(d.issuedDate)
        ? `${d.issuedDate}T12:00:00.000Z`
        : new Date().toISOString();
    const validUntil = d.validUntil && /^\d{4}-\d{2}-\d{2}$/.test(d.validUntil) ? d.validUntil : null;

    const ins = await db.execute(sql`
      INSERT INTO cites_permits (
        request_number,
        permit_number,
        external_permit_number,
        flux_category,
        is_external_import,
        verification_token,
        status,
        submission_channel,
        permit_type,
        valid_until,
        importer_name,
        importer_address,
        importer_country,
        exporter_name,
        exporter_address,
        exporter_country,
        purpose_code,
        security_stamp_number,
        management_authority_name,
        management_authority_address,
        scientific_opinion,
        issue_place,
        issued_at,
        endorsed_at,
        endorsed_by_user_id,
        endorsed_by_name,
        border_post_id,
        border_post_name_snapshot,
        endorsement_notes,
        bill_of_lading_number,
        created_by_user_id
      ) VALUES (
        ${requestNumber},
        ${permitNumber},
        ${d.externalPermitNumber},
        ${d.fluxCategory},
        true,
        ${verificationToken},
        'ENDORSED',
        'COUNTER',
        'IMPORT',
        ${validUntil},
        ${d.importerName},
        ${d.importerAddress?.trim() || 'Sénégal'},
        'Sénégal',
        ${d.exporterName?.trim() || 'Non précisé'},
        ${d.exporterAddress?.trim() || '-'},
        ${d.exporterCountry},
        ${d.purposeCode.toUpperCase()},
        ${securityStampNumber},
        ${authSettings.authorityName},
        ${authSettings.address},
        'NOT_REQUIRED',
        ${String(postRow.name)},
        ${issuedAtIso}::timestamp,
        NOW(),
        ${caps.userId},
        ${caps.actorName},
        ${Number(postRow.id)},
        ${String(postRow.name)},
        ${d.notes || null},
        ${d.billOfLadingNumber || null},
        ${caps.userId}
      )
      RETURNING id
    `);
    const newPermitId = Number(extractSqlRows(ins)[0]?.id);
    if (!newPermitId) {
      return res.status(500).json({ message: "Impossible de créer l'enregistrement d'importation." });
    }

    for (let i = 0; i < d.items.length; i++) {
      const it = d.items[i];
      const blockLabel = i < 26 ? String.fromCharCode(65 + i) : String(i + 1);
      await db.execute(sql`
        INSERT INTO cites_permit_items (
          permit_id,
          block_label,
          declared_label,
          scientific_name,
          description,
          appendix,
          source_code,
          quantity_authorized,
          quantity_endorsed,
          unit
        ) VALUES (
          ${newPermitId},
          ${blockLabel},
          ${it.declaredLabel},
          ${d.fluxCategory === 'CITES' ? it.declaredLabel : null},
          ${it.description || it.declaredLabel},
          ${it.appendix || null},
          ${it.sourceCode || null},
          ${it.quantity},
          ${it.quantity},
          ${it.unit}
        )
      `);
    }

    const atts = d.attachments || [];
    for (const att of atts) {
      await db.execute(sql`
        INSERT INTO cites_attachments (
          permit_id, doc_type, file_name, mime_type, file_size, file_data, uploaded_by_user_id, uploaded_by_name
        ) VALUES (
          ${newPermitId}, ${att.docType}, ${att.fileName}, ${att.mimeType}, ${att.fileSize}, ${att.fileData}, ${caps.userId}, ${caps.actorName}
        )
      `);
    }

    await logCitesEvent({
      permitId: newPermitId,
      eventType: 'EXTERNAL_IMPORT_RECORDED',
      actorUserId: caps.userId,
      actorName: caps.actorName,
      actorRole: caps.actorRole,
      borderPostName: String(postRow.name),
      details: {
        fluxCategory: d.fluxCategory,
        externalPermitNumber: d.externalPermitNumber,
        exporterCountry: d.exporterCountry,
        internalNumber: permitNumber,
        itemsCount: d.items.length,
        attachmentsCount: atts.length,
      },
    });

    const loaded = await loadPermitWithChildren(newPermitId);
    return res.status(201).json({ permit: loaded?.permit || null });
  } catch (err) {
    console.error('[CITES] createExternalImport failed:', err);
    return res.status(500).json({ message: "Erreur lors de l'enregistrement de l'importation." });
  }
}

// ============================================================================
// CATALOGUE PRODUITS NORMALISÉ (HORS CITES & ARTS / DIVERS)
// ============================================================================

const citesProductSchema = z.object({
  fluxCategory: z.enum(['HORS_CITES', 'ARTS_DIVERS']),
  label: z.string().trim().min(2, 'Libellé du produit requis.').max(200),
  scientificName: z.string().trim().max(200).nullable().optional(),
  defaultUnit: z.string().trim().min(1).max(40).default('kg'),
  categoryGroup: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(600).nullable().optional(),
  isActive: z.boolean().optional(),
});

function formatProductRow(r: Record<string, any>) {
  return {
    id: Number(r.id),
    fluxCategory: String(r.flux_category) as 'HORS_CITES' | 'ARTS_DIVERS',
    code: String(r.code),
    label: String(r.label),
    scientificName: r.scientific_name ? String(r.scientific_name) : null,
    defaultUnit: String(r.default_unit || 'kg'),
    categoryGroup: r.category_group ? String(r.category_group) : null,
    notes: r.notes ? String(r.notes) : null,
    isActive: r.is_active !== false,
    createdAt: r.created_at,
  };
}

export async function listCitesProducts(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const flux = typeof req.query.fluxCategory === 'string' ? req.query.fluxCategory.trim().toUpperCase() : '';
    const includeInactive = String(req.query.includeInactive || '') === 'true';
    const conds = [sql`1 = 1`];
    if (flux === 'HORS_CITES' || flux === 'ARTS_DIVERS') {
      conds.push(sql`flux_category = ${flux}`);
    }
    if (!includeInactive) {
      conds.push(sql`is_active = true`);
    }
    const whereSql = sql.join(conds, sql` AND `);
    const resRows = await db.execute(sql`
      SELECT * FROM cites_products WHERE ${whereSql} ORDER BY flux_category ASC, category_group ASC, label ASC
    `);
    return res.json({ products: extractSqlRows(resRows).map(formatProductRow) });
  } catch (err) {
    console.error('[CITES] listCitesProducts failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement du catalogue produits.' });
  }
}

export async function createCitesProduct(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const parsed = citesProductSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Produit invalide.' });
    }
    const d = parsed.data;
    const prefix = d.fluxCategory === 'HORS_CITES' ? 'HC' : 'ART';
    const slug = d.label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 32);
    const code = `${prefix}_${slug || 'PROD'}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const ins = await db.execute(sql`
      INSERT INTO cites_products (flux_category, code, label, scientific_name, default_unit, category_group, notes, is_active)
      VALUES (${d.fluxCategory}, ${code}, ${d.label}, ${d.scientificName || null}, ${d.defaultUnit}, ${d.categoryGroup || null}, ${d.notes || null}, ${d.isActive !== false})
      RETURNING *
    `);
    return res.status(201).json({ product: formatProductRow(extractSqlRows(ins)[0]) });
  } catch (err) {
    console.error('[CITES] createCitesProduct failed:', err);
    return res.status(500).json({ message: "Impossible d'ajouter ce produit." });
  }
}

export async function updateCitesProduct(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Identifiant invalide.' });
    const parsed = citesProductSchema.partial().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Mise à jour invalide.' });
    }
    const d = parsed.data;
    const upd = await db.execute(sql`
      UPDATE cites_products
      SET flux_category = COALESCE(${d.fluxCategory ?? null}, flux_category),
          label = COALESCE(${d.label ?? null}, label),
          scientific_name = CASE WHEN ${Object.prototype.hasOwnProperty.call(req.body || {}, 'scientificName')} THEN ${d.scientificName ?? null} ELSE scientific_name END,
          default_unit = COALESCE(${d.defaultUnit ?? null}, default_unit),
          category_group = CASE WHEN ${Object.prototype.hasOwnProperty.call(req.body || {}, 'categoryGroup')} THEN ${d.categoryGroup ?? null} ELSE category_group END,
          notes = CASE WHEN ${Object.prototype.hasOwnProperty.call(req.body || {}, 'notes')} THEN ${d.notes ?? null} ELSE notes END,
          is_active = COALESCE(${typeof d.isActive === 'boolean' ? d.isActive : null}, is_active),
          updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `);
    const row = extractSqlRows(upd)[0];
    if (!row) return res.status(404).json({ message: 'Produit introuvable.' });
    return res.json({ product: formatProductRow(row) });
  } catch (err) {
    console.error('[CITES] updateCitesProduct failed:', err);
    return res.status(500).json({ message: 'Impossible de modifier ce produit.' });
  }
}

export async function deleteCitesProduct(req: Request, res: Response) {
  try {
    await ensureCitesTables();
    const caps = await resolveCitesCapabilities(getCurrentUser(req));
    if (!caps.isAdmin) return res.status(403).json({ message: 'Réservé aux administrateurs CITES.' });
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Identifiant invalide.' });
    await db.execute(sql`DELETE FROM cites_products WHERE id = ${id}`);
    return res.json({ success: true });
  } catch (err) {
    console.error('[CITES] deleteCitesProduct failed:', err);
    return res.status(500).json({ message: 'Impossible de supprimer ce produit.' });
  }
}
