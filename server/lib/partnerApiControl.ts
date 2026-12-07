import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { storage } from '../storage.js';
import { getSessionSecret } from './securitySecrets.js';

export type PartnerClientType = 'web' | 'android' | 'ios' | 'partner';

export interface CatalogFieldDef {
  key: string;
  column: string;
  label: string;
  type: 'number' | 'string' | 'boolean' | 'date' | 'attachment';
  sensitive?: boolean;
  defaultAllowed?: boolean;
}

export interface CatalogModuleDef {
  key: string;
  domain: string;
  label: string;
  tableName: string;
  description: string;
  operations: ('read')[];
  fields: CatalogFieldDef[];
}

export interface ModulePermission {
  read: boolean;
  fields: string[];
}

export interface SuperAdminAppRestrictions {
  blockedFields: string[];
  readOnly: boolean;
}

export interface PartnerSecurityPolicy {
  maintenanceMode: boolean;
  enforceUserIntersection: boolean;
  globalMaxRateLimitPerMin: number;
  defaultKeyTtlDays: number;
  globalBlockedFields: string[];
  auditRetentionDays: number;
}

export const DEFAULT_SECURITY_POLICY: PartnerSecurityPolicy = {
  maintenanceMode: false,
  enforceUserIntersection: false,
  globalMaxRateLimitPerMin: 240,
  defaultKeyTtlDays: 90,
  globalBlockedFields: ['password', 'idNumber', 'phone', 'email', 'address'],
  auditRetentionDays: 90,
};

export const PARTNER_DOMAINS: { code: string; label: string; description: string }[] = [
  { code: 'CHASSE', label: 'Chasse & Faune', description: 'Permis, déclarations, espèces chassables, taxes et chasseurs' },
  { code: 'ALERTE', label: 'Alertes & Surveillance', description: 'Signalements feux de brousse, braconnage et incidents' },
  { code: 'INFRACTIONS', label: 'Contentieux & Infractions', description: 'Procès-verbaux et suivi des infractions forestières/fauniques' },
  { code: 'REBOISEMENT', label: 'Reboisement', description: 'Campagnes et bilans de plantation et restauration' },
  { code: 'TERRITOIRE', label: 'Référentiel Territorial', description: 'Régions, départements et statuts territoriaux' },
];

export const DATA_CATALOG: CatalogModuleDef[] = [
  {
    key: 'permits',
    domain: 'CHASSE',
    label: 'Permis de chasse',
    tableName: 'permits',
    description: 'Numéros de permis, statuts, catégories et validité (sans exposer les données personnelles par défaut)',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID interne', type: 'number', defaultAllowed: true },
      { key: 'permitNumber', column: 'permit_number', label: 'Numéro de permis', type: 'string', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'type', column: 'type', label: 'Type de permis', type: 'string', defaultAllowed: true },
      { key: 'categoryId', column: 'category_id', label: 'Catégorie', type: 'string', defaultAllowed: true },
      { key: 'issueDate', column: 'issue_date', label: 'Date délivrance', type: 'date', defaultAllowed: true },
      { key: 'expiryDate', column: 'expiry_date', label: 'Date expiration', type: 'date', defaultAllowed: true },
      { key: 'area', column: 'area', label: 'Zone / Secteur', type: 'string', defaultAllowed: false },
      { key: 'price', column: 'price', label: 'Montant (FCFA)', type: 'number', defaultAllowed: false },
      { key: 'hunterRegion', column: 'hunter_region', label: 'Région du titulaire', type: 'string', defaultAllowed: true },
      { key: 'hunterDepartement', column: 'hunter_departement', label: 'Département du titulaire', type: 'string', defaultAllowed: false },
      { key: 'hunterFirstName', column: 'hunter_first_name', label: 'Prénom chasseur', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'hunterLastName', column: 'hunter_last_name', label: 'Nom chasseur', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'idNumber', column: 'hunter_id_number', label: 'CNI / Passeport (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'phone', column: 'hunter_phone', label: 'Téléphone (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
    ],
  },
  {
    key: 'declarations',
    domain: 'CHASSE',
    label: 'Déclarations & Prélèvements',
    tableName: 'hunting_activities / declaration_especes',
    description: 'Prélèvements fauniques validés ou déclarés (espèce, quantité, date, localisation agrégée)',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'activityNumber', column: 'activity_number', label: 'Numéro activité', type: 'string', defaultAllowed: true },
      { key: 'permitNumber', column: 'permit_number', label: 'Numéro de permis', type: 'string', defaultAllowed: true },
      { key: 'speciesName', column: 'species_name', label: 'Espèce', type: 'string', defaultAllowed: true },
      { key: 'scientificName', column: 'scientific_name', label: 'Nom scientifique', type: 'string', defaultAllowed: true },
      { key: 'sex', column: 'sex', label: 'Sexe', type: 'string', defaultAllowed: true },
      { key: 'quantity', column: 'quantity', label: 'Quantité', type: 'number', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'departement', column: 'departement', label: 'Département', type: 'string', defaultAllowed: true },
      { key: 'huntingDate', column: 'hunting_date', label: 'Date prélèvement', type: 'date', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'photo', column: 'photo_data', label: 'Photo du prélèvement (pièce jointe)', type: 'attachment', defaultAllowed: false },
    ],
  },
  {
    key: 'hunters',
    domain: 'CHASSE',
    label: 'Chasseurs (profils contrôlés)',
    tableName: 'hunters',
    description: 'Statistiques et profils chasseurs avec protection stricte des données personnelles (CNI, téléphone, adresse)',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID chasseur', type: 'number', defaultAllowed: true },
      { key: 'category', column: 'category', label: 'Catégorie', type: 'string', defaultAllowed: true },
      { key: 'nationality', column: 'nationality', label: 'Nationalité', type: 'string', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'departement', column: 'departement', label: 'Département', type: 'string', defaultAllowed: true },
      { key: 'isActive', column: 'is_active', label: 'Actif', type: 'boolean', defaultAllowed: true },
      { key: 'firstName', column: 'first_name', label: 'Prénom (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'lastName', column: 'last_name', label: 'Nom (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'idNumber', column: 'id_number', label: 'CNI / Passeport (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'phone', column: 'phone', label: 'Téléphone (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'address', column: 'address', label: 'Adresse (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'photo', column: 'hunter_photo_data', label: 'Photo du chasseur (pièce jointe - sensible)', type: 'attachment', sensitive: true, defaultAllowed: false },
    ],
  },
  {
    key: 'species',
    domain: 'CHASSE',
    label: 'Espèces fauniques & Quotas',
    tableName: 'especes',
    description: 'Référentiel des espèces, statuts de protection, annexes CITES et quotas',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'nom', column: 'nom', label: 'Nom commun', type: 'string', defaultAllowed: true },
      { key: 'nomScientifique', column: 'nom_scientifique', label: 'Nom scientifique', type: 'string', defaultAllowed: true },
      { key: 'groupe', column: 'groupe', label: 'Groupe', type: 'string', defaultAllowed: true },
      { key: 'statutProtection', column: 'statut_protection', label: 'Statut protection', type: 'string', defaultAllowed: true },
      { key: 'citesAnnexe', column: 'cites_annexe', label: 'Annexe CITES', type: 'string', defaultAllowed: true },
      { key: 'quota', column: 'quota', label: 'Quota', type: 'number', defaultAllowed: true },
      { key: 'chassable', column: 'chassable', label: 'Chassable', type: 'boolean', defaultAllowed: true },
      { key: 'taxable', column: 'taxable', label: 'Taxable', type: 'boolean', defaultAllowed: true },
      { key: 'photo', column: 'photo_data', label: 'Photo de l’espèce (pièce jointe)', type: 'attachment', defaultAllowed: false },
    ],
  },
  {
    key: 'taxes',
    domain: 'CHASSE',
    label: 'Taxes d’abattage',
    tableName: 'taxes',
    description: 'Quittances et montants de taxes d’abattage par espèce et zone',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'taxNumber', column: 'tax_number', label: 'Numéro taxe', type: 'string', defaultAllowed: true },
      { key: 'animalType', column: 'animal_type', label: 'Espèce', type: 'string', defaultAllowed: true },
      { key: 'quantity', column: 'quantity', label: 'Quantité', type: 'number', defaultAllowed: true },
      { key: 'amount', column: 'amount', label: 'Montant (FCFA)', type: 'number', defaultAllowed: true },
      { key: 'location', column: 'location', label: 'Localisation', type: 'string', defaultAllowed: true },
      { key: 'issueDate', column: 'issue_date', label: 'Date émission', type: 'date', defaultAllowed: true },
    ],
  },
  {
    key: 'alerts',
    domain: 'ALERTE',
    label: 'Alertes & Signalements',
    tableName: 'alerts',
    description: 'Signalements opérationnels (feux, braconnage, environnement)',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'type', column: 'type', label: 'Type d’alerte', type: 'string', defaultAllowed: true },
      { key: 'title', column: 'title', label: 'Titre', type: 'string', defaultAllowed: true },
      { key: 'severity', column: 'severity', label: 'Gravité', type: 'string', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'departement', column: 'departement', label: 'Département', type: 'string', defaultAllowed: true },
      { key: 'commune', column: 'commune', label: 'Commune', type: 'string', defaultAllowed: true },
      { key: 'latitude', column: 'latitude', label: 'Latitude', type: 'string', defaultAllowed: false },
      { key: 'longitude', column: 'longitude', label: 'Longitude', type: 'string', defaultAllowed: false },
      { key: 'createdAt', column: 'created_at', label: 'Date création', type: 'date', defaultAllowed: true },
      { key: 'photo', column: 'image_path', label: 'Photo / Pièce jointe de l’alerte', type: 'attachment', defaultAllowed: false },
    ],
  },
  {
    key: 'infractions',
    domain: 'INFRACTIONS',
    label: 'Infractions & PV',
    tableName: 'infractions',
    description: 'Données statistiques et suivi des infractions sans divulguer l’identité des contrevenants par défaut',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'numeroPv', column: 'numero_pv', label: 'Numéro PV', type: 'string', defaultAllowed: true },
      { key: 'natureInfraction', column: 'nature_infraction', label: 'Nature infraction', type: 'string', defaultAllowed: true },
      { key: 'statut', column: 'statut', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'departement', column: 'departement', label: 'Département', type: 'string', defaultAllowed: true },
      { key: 'amende', column: 'amende', label: 'Amende', type: 'number', defaultAllowed: true },
      { key: 'dateInfraction', column: 'date_infraction', label: 'Date infraction', type: 'date', defaultAllowed: true },
      { key: 'photo', column: 'photo_infraction', label: 'Photo de l’infraction (pièce jointe)', type: 'attachment', defaultAllowed: false },
    ],
  },
  {
    key: 'reboisement',
    domain: 'REBOISEMENT',
    label: 'Rapports de Reboisement',
    tableName: 'reboisement_reports',
    description: 'Actions et surfaces reboisées par localité et essence',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'title', column: 'title', label: 'Intitulé', type: 'string', defaultAllowed: true },
      { key: 'essence', column: 'essence', label: 'Essence', type: 'string', defaultAllowed: true },
      { key: 'nombrePlants', column: 'nombre_plants', label: 'Nombre de plants', type: 'number', defaultAllowed: true },
      { key: 'superficieHa', column: 'superficie_ha', label: 'Superficie (ha)', type: 'number', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'departement', column: 'departement', label: 'Département', type: 'string', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'createdAt', column: 'created_at', label: 'Date', type: 'date', defaultAllowed: true },
    ],
  },
  {
    key: 'territories',
    domain: 'TERRITOIRE',
    label: 'Régions & Statuts territoriaux',
    tableName: 'regions',
    description: 'Découpage administratif et statut d’ouverture / fermeture par région',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'code', column: 'code', label: 'Code région', type: 'string', defaultAllowed: true },
      { key: 'nom', column: 'nom', label: 'Nom région', type: 'string', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut ouverture', type: 'string', defaultAllowed: true },
    ],
  },
];

let initPromise: Promise<void> | null = null;

export async function ensurePartnerApiTables(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_apps (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          slug TEXT NOT NULL UNIQUE,
          client_type TEXT NOT NULL DEFAULT 'partner',
          organization TEXT,
          description TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          require_user_context BOOLEAN NOT NULL DEFAULT FALSE,
          rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
          allowed_domains JSONB NOT NULL DEFAULT '[]'::jsonb,
          permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
          superadmin_restrictions JSONB NOT NULL DEFAULT '{"blockedFields": ["idNumber", "phone", "email", "address", "password"], "readOnly": true}'::jsonb,
          created_by INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_keys (
          id SERIAL PRIMARY KEY,
          app_id INTEGER NOT NULL REFERENCES api_partner_apps(id) ON DELETE CASCADE,
          label TEXT NOT NULL,
          key_prefix TEXT NOT NULL,
          key_hash TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'active',
          expires_at TIMESTAMPTZ,
          last_used_at TIMESTAMPTZ,
          last_used_ip TEXT,
          revoked_at TIMESTAMPTZ,
          revoked_reason TEXT,
          created_by INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_access_logs (
          id BIGSERIAL PRIMARY KEY,
          app_id INTEGER,
          app_name TEXT,
          key_id INTEGER,
          key_prefix TEXT,
          user_id INTEGER,
          user_role TEXT,
          domain TEXT,
          module_key TEXT,
          operation TEXT,
          method TEXT NOT NULL,
          path TEXT NOT NULL,
          status_code INTEGER NOT NULL,
          allowed BOOLEAN NOT NULL DEFAULT FALSE,
          denial_reason TEXT,
          exposed_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
          blocked_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
          ip_address TEXT,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_api_partner_keys_hash ON api_partner_keys(key_hash)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_api_partner_keys_app_id ON api_partner_keys(app_id)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_api_partner_logs_created_at ON api_partner_access_logs(created_at DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_api_partner_logs_app_id ON api_partner_access_logs(app_id)`);
      await db.execute(sql`ALTER TABLE api_partner_keys ADD COLUMN IF NOT EXISTS key_encrypted TEXT`);
      await db.execute(sql`ALTER TABLE api_partner_keys ADD COLUMN IF NOT EXISTS pin_encrypted TEXT`);
      await db.execute(sql`ALTER TABLE api_partner_keys ADD COLUMN IF NOT EXISTS pin_enabled BOOLEAN NOT NULL DEFAULT FALSE`);
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

function getPartnerVaultAesKey(): Buffer {
  const configured = process.env.PARTNER_KEY_VAULT_SECRET?.trim() || getSessionSecret();
  return crypto.createHmac('sha256', configured).update('scodi-partner-key-vault-v1').digest();
}

export function encryptPartnerSecretForVault(rawKey: string): string {
  const key = getPartnerVaultAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(rawKey, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptPartnerSecretFromVault(payload: string): string {
  const parts = String(payload || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Format de coffre chiffré invalide');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getPartnerVaultAesKey(), iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function hashPartnerApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function generatePartnerApiKey(): { rawKey: string; keyPrefix: string; keyHash: string } {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `scodi_live_${randomPart}`;
  const keyPrefix = rawKey.slice(0, 18);
  const keyHash = hashPartnerApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function slugifyAppName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || `app-${Date.now()}`;
}

export function parseJsonValue<T>(val: unknown, fallback: T): T {
  if (val == null) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val as T;
}

export async function getPartnerSecurityPolicy(): Promise<PartnerSecurityPolicy> {
  try {
    const rows: any = await db.execute(
      sql`SELECT value FROM settings WHERE key = 'partner_api_security_policy' LIMIT 1`
    );
    const list = Array.isArray(rows) ? rows : (rows?.rows ?? []);
    if (list.length > 0) {
      const parsed = parseJsonValue<Partial<PartnerSecurityPolicy>>(list[0].value, {});
      return {
        ...DEFAULT_SECURITY_POLICY,
        ...parsed,
        globalBlockedFields: Array.isArray(parsed.globalBlockedFields)
          ? parsed.globalBlockedFields.map(String)
          : DEFAULT_SECURITY_POLICY.globalBlockedFields,
      };
    }
  } catch {
    // Fallback sur les défauts
  }
  return { ...DEFAULT_SECURITY_POLICY };
}

export async function savePartnerSecurityPolicy(nextPolicy: Partial<PartnerSecurityPolicy>): Promise<PartnerSecurityPolicy> {
  const current = await getPartnerSecurityPolicy();
  const merged: PartnerSecurityPolicy = {
    maintenanceMode: typeof nextPolicy.maintenanceMode === 'boolean' ? nextPolicy.maintenanceMode : current.maintenanceMode,
    enforceUserIntersection:
      typeof nextPolicy.enforceUserIntersection === 'boolean'
        ? nextPolicy.enforceUserIntersection
        : current.enforceUserIntersection,
    globalMaxRateLimitPerMin: Math.max(
      10,
      Math.min(5000, Number(nextPolicy.globalMaxRateLimitPerMin ?? current.globalMaxRateLimitPerMin) || 240)
    ),
    defaultKeyTtlDays: Math.max(
      1,
      Math.min(3650, Number(nextPolicy.defaultKeyTtlDays ?? current.defaultKeyTtlDays) || 90)
    ),
    globalBlockedFields: Array.isArray(nextPolicy.globalBlockedFields)
      ? Array.from(new Set(nextPolicy.globalBlockedFields.map((f) => String(f).trim()).filter(Boolean)))
      : current.globalBlockedFields,
    auditRetentionDays: Math.max(
      7,
      Math.min(730, Number(nextPolicy.auditRetentionDays ?? current.auditRetentionDays) || 90)
    ),
  };

  const payloadJson = JSON.stringify(merged);
  const existingRows: any = await db.execute(
    sql`SELECT id FROM settings WHERE key = 'partner_api_security_policy' LIMIT 1`
  );
  const existing = Array.isArray(existingRows) ? existingRows : (existingRows?.rows ?? []);
  if (existing.length > 0) {
    await db.execute(sql`
      UPDATE settings
      SET value = ${payloadJson}, updated_at = NOW()
      WHERE key = 'partner_api_security_policy'
    `);
  } else {
    await db.execute(sql`
      INSERT INTO settings (key, value, created_at, updated_at)
      VALUES ('partner_api_security_policy', ${payloadJson}, NOW(), NOW())
    `);
  }
  return merged;
}

export function normalizePermissionsInput(
  rawPermissions: unknown
): Record<string, ModulePermission> {
  const parsed = parseJsonValue<Record<string, any>>(rawPermissions, {});
  const out: Record<string, ModulePermission> = {};
  const catalogByKey = new Map(DATA_CATALOG.map((m) => [m.key, m]));

  for (const [modKey, modVal] of Object.entries(parsed)) {
    const def = catalogByKey.get(modKey);
    if (!def || !modVal || typeof modVal !== 'object') continue;
    const validFieldKeys = new Set(def.fields.map((f) => f.key));
    const fields: string[] = Array.isArray(modVal.fields)
      ? Array.from(new Set<string>(modVal.fields.map((v: unknown) => String(v)).filter((f: string) => validFieldKeys.has(f))))
      : [];
    out[modKey] = {
      read: Boolean(modVal.read),
      fields,
    };
  }
  return out;
}

export async function checkUserEffectiveDomainAccess(
  user: any,
  requiredDomain: string
): Promise<{ ok: boolean; reason?: string; isSuperAdmin: boolean }> {
  const userId = Number(user?.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    return { ok: false, reason: 'Utilisateur non authentifié', isSuperAdmin: false };
  }

  const roleLower = String(user?.role || '').toLowerCase();
  if (
    user?.isSuperAdmin === true ||
    user?.is_super_admin === true ||
    roleLower === 'superadmin' ||
    roleLower === 'super_admin' ||
    (await storage.isSuperAdmin(userId))
  ) {
    return { ok: true, isSuperAdmin: true };
  }

  if (requiredDomain === 'TERRITOIRE') {
    return { ok: true, isSuperAdmin: false };
  }

  const domains = await storage.getUserDomainsByUserId(userId);
  const active = Array.isArray(domains)
    ? domains.filter((d: any) => d?.active !== false && String(d?.domain || '').trim().toUpperCase() === requiredDomain)
    : [];
  if (active.length === 0) {
    return {
      ok: false,
      reason: `Droits utilisateur insuffisants : domaine ${requiredDomain} non autorisé pour ce compte`,
      isSuperAdmin: false,
    };
  }
  return { ok: true, isSuperAdmin: false };
}

export function resolveEffectiveFields(params: {
  moduleDef: CatalogModuleDef;
  appModulePerm?: ModulePermission;
  appRestrictions: SuperAdminAppRestrictions;
  globalPolicy: PartnerSecurityPolicy;
  connectedUser?: any;
  isSuperAdminUser?: boolean;
}): { allowedFields: string[]; blockedFields: string[] } {
  const { moduleDef, appModulePerm, appRestrictions, globalPolicy, connectedUser, isSuperAdminUser } = params;
  const appFields = new Set(appModulePerm?.fields ?? []);
  const blockedSet = new Set([
    ...(globalPolicy.globalBlockedFields ?? []),
    ...(appRestrictions?.blockedFields ?? []),
  ]);

  const roleLower = String(connectedUser?.role || '').toLowerCase();
  const isRestrictedFieldRole =
    Boolean(connectedUser) &&
    !isSuperAdminUser &&
    (roleLower === 'hunter' || roleLower === 'hunting-guide' || roleLower === 'guide');

  const allowedFields: string[] = [];
  const blockedFields: string[] = [];

  for (const field of moduleDef.fields) {
    if (!appFields.has(field.key)) continue;

    // Intersection avec restrictions SuperAdmin (app + globales)
    if (blockedSet.has(field.key)) {
      blockedFields.push(field.key);
      continue;
    }

    // Intersection avec droits utilisateur connecté (ex: guide de chasse ne doit pas lire la CNI)
    if (isRestrictedFieldRole && field.key === 'idNumber') {
      blockedFields.push(field.key);
      continue;
    }

    allowedFields.push(field.key);
  }

  return { allowedFields, blockedFields };
}
