import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { ensurePartnerApiTables, parseJsonValue } from './partnerApiControl.js';
import {
  extractAllowedIdentifiersFromContacts,
  normalizePartnerContactsList,
  type PartnerContactRecord,
} from '../../shared/partnerContacts.js';

export type { PartnerContactRecord };

export type PartnerDeviceStatus = 'pending' | 'approved' | 'blocked';

export interface PartnerDeviceRecord {
  id: number;
  keyId: number;
  phoneNormalized: string;
  deviceId: string;
  deviceLabel: string;
  ipAddress: string | null;
  status: PartnerDeviceStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface PartnerActiveSessionRecord {
  keyId: number;
  phoneNormalized: string;
  deviceId: string | null;
  deviceLabel: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastSeenAt: string;
}

function extractRows(res: unknown): Record<string, any>[] {
  if (Array.isArray(res)) return res as Record<string, any>[];
  if (res && typeof res === 'object' && Array.isArray((res as any).rows)) {
    return (res as any).rows as Record<string, any>[];
  }
  return [];
}

/**
 * Détecte si une valeur est une adresse e-mail valide.
 */
export function isPartnerEmail(raw: unknown): boolean {
  const str = String(raw ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(str);
}

/**
 * Normalise un identifiant partenaire :
 * - Adresse e-mail -> minuscules ("Contact@Org.sn" -> "contact@org.sn")
 * - Numéro de téléphone -> format international ("77 164 48 90" -> "+221771644890")
 */
export function normalizePartnerPhone(raw: unknown): string {
  const str = String(raw ?? '').trim();
  if (!str) return '';

  if (str.includes('@')) {
    const lower = str.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(lower) ? lower : '';
  }

  const hasLeadingPlus = str.startsWith('+');
  const digits = str.replace(/\D+/g, '');
  if (digits.length < 7 || digits.length > 15) return '';

  if (hasLeadingPlus) {
    return `+${digits}`;
  }
  if (digits.startsWith('00') && digits.length >= 9) {
    return `+${digits.slice(2)}`;
  }
  if (digits.startsWith('221') && digits.length === 12) {
    return `+${digits}`;
  }
  if (digits.length === 9 && /^(70|75|76|77|78|33|30)/.test(digits)) {
    return `+221${digits}`;
  }
  return `+${digits}`;
}

export const normalizePartnerIdentifier = normalizePartnerPhone;

export function normalizeAllowedPhonesList(input: unknown): string[] {
  let rawItems: unknown[] = [];
  if (Array.isArray(input)) {
    rawItems = input;
  } else if (typeof input === 'string') {
    rawItems = input.split(/[\n,;]+/g);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawItems) {
    const norm = normalizePartnerPhone(item);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export function resolveMatchedAllowedIdentifier(
  rawInput: unknown,
  allowedPhones: string[]
): string {
  const norm = normalizePartnerPhone(rawInput);
  if (!Array.isArray(allowedPhones) || allowedPhones.length === 0) {
    return norm;
  }

  if (norm) {
    const exact = allowedPhones.find((p) => normalizePartnerPhone(p) === norm);
    if (exact) return normalizePartnerPhone(exact);
  }

  const rawStr = String(rawInput ?? '').trim();
  if (!rawStr || rawStr.includes('@')) return norm;

  const rawDigits = rawStr.replace(/\D+/g, '');
  const localDigits = rawDigits.replace(/^0+/, '');
  if (localDigits.length < 7) return norm;

  const candidates = new Set<string>();
  for (const allowed of allowedPhones) {
    const aNorm = normalizePartnerPhone(allowed);
    if (!aNorm || aNorm.includes('@')) continue;
    const aDigits = aNorm.replace(/\D+/g, '');
    if (
      aDigits === rawDigits ||
      (aDigits.endsWith(localDigits) && aDigits.length - localDigits.length <= 4)
    ) {
      candidates.add(aNorm);
    }
  }

  if (candidates.size === 1) {
    return Array.from(candidates)[0];
  }
  return norm;
}

export function isPhoneInAllowedList(phone: string, allowedPhones: string[]): boolean {
  if (!Array.isArray(allowedPhones) || allowedPhones.length === 0) return true;
  const resolved = resolveMatchedAllowedIdentifier(phone, allowedPhones);
  if (!resolved) return false;
  return allowedPhones.some((p) => normalizePartnerPhone(p) === resolved);
}

let accessInitPromise: Promise<void> | null = null;

export async function ensurePartnerAccessControlTables(): Promise<void> {
  if (!accessInitPromise) {
    accessInitPromise = (async () => {
      await ensurePartnerApiTables();
      await db.execute(sql`
        ALTER TABLE api_partner_keys
        ADD COLUMN IF NOT EXISTS allowed_phones JSONB NOT NULL DEFAULT '[]'::jsonb
      `);
      await db.execute(sql`
        ALTER TABLE api_partner_keys
        ADD COLUMN IF NOT EXISTS allowed_contacts JSONB NOT NULL DEFAULT '[]'::jsonb
      `);
      await db.execute(sql`
        ALTER TABLE api_partner_keys
        ADD COLUMN IF NOT EXISTS require_device_approval BOOLEAN NOT NULL DEFAULT FALSE
      `);
      await db.execute(sql`
        ALTER TABLE api_partner_access_logs
        ADD COLUMN IF NOT EXISTS partner_phone TEXT
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_sessions (
          key_id INTEGER NOT NULL REFERENCES api_partner_keys(id) ON DELETE CASCADE,
          phone_normalized TEXT NOT NULL,
          session_token TEXT NOT NULL,
          device_id TEXT,
          device_label TEXT,
          ip_address TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (key_id, phone_normalized)
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_devices (
          id SERIAL PRIMARY KEY,
          key_id INTEGER NOT NULL REFERENCES api_partner_keys(id) ON DELETE CASCADE,
          phone_normalized TEXT NOT NULL,
          device_id TEXT NOT NULL,
          device_label TEXT NOT NULL DEFAULT 'Appareil inconnu',
          ip_address TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          approved_by TEXT,
          approved_at TIMESTAMPTZ,
          last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (key_id, phone_normalized, device_id)
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_api_partner_devices_key_id
        ON api_partner_devices(key_id, status)
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_messages (
          id SERIAL PRIMARY KEY,
          app_id INTEGER NOT NULL,
          key_id INTEGER NOT NULL REFERENCES api_partner_keys(id) ON DELETE CASCADE,
          partner_identifier TEXT NOT NULL,
          partner_name TEXT,
          sender_type VARCHAR(20) NOT NULL,
          message_text TEXT NOT NULL,
          telegram_message_id BIGINT,
          read_by_partner BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_api_partner_messages_thread
        ON api_partner_messages(key_id, partner_identifier, created_at DESC)
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_api_partner_messages_tg
        ON api_partner_messages(telegram_message_id)
        WHERE telegram_message_id IS NOT NULL
      `);
    })().catch((err) => {
      accessInitPromise = null;
      throw err;
    });
  }
  return accessInitPromise;
}

export function parseKeyAllowedPhones(raw: unknown): string[] {
  const parsed = parseJsonValue<unknown>(raw, []);
  return normalizeAllowedPhonesList(parsed);
}

export function parseKeyAllowedContacts(rawContacts: unknown, rawPhones?: unknown): PartnerContactRecord[] {
  const parsedContacts = parseJsonValue<unknown>(rawContacts, []);
  const fallbackPhones = rawPhones !== undefined ? parseKeyAllowedPhones(rawPhones) : [];
  return normalizePartnerContactsList(parsedContacts, fallbackPhones);
}

export function syncAllowedContactsAndPhones(params: {
  allowedContacts?: unknown;
  allowedPhones?: unknown;
}): { allowedContacts: PartnerContactRecord[]; allowedPhones: string[] } {
  const hasStructuredContacts = Array.isArray(params.allowedContacts);
  const fallbackPhones =
    params.allowedPhones !== undefined ? normalizeAllowedPhonesList(params.allowedPhones) : [];
  const allowedContacts = hasStructuredContacts
    ? normalizePartnerContactsList(params.allowedContacts)
    : normalizePartnerContactsList([], fallbackPhones);
  const allowedPhones = hasStructuredContacts
    ? extractAllowedIdentifiersFromContacts(allowedContacts)
    : fallbackPhones;
  return { allowedContacts, allowedPhones };
}

export function findPartnerContactByIdentifier(
  contacts: PartnerContactRecord[],
  rawIdentifier: string | null | undefined
): PartnerContactRecord | null {
  const norm = normalizePartnerPhone(rawIdentifier);
  if (!norm || !Array.isArray(contacts) || contacts.length === 0) return null;
  for (const c of contacts) {
    if (c.phone && normalizePartnerPhone(c.phone) === norm) return c;
    if (c.email && normalizePartnerPhone(c.email) === norm) return c;
  }
  return null;
}

export function getPartnerContactAliasIdentifiers(
  contacts: PartnerContactRecord[],
  rawIdentifier: string | null | undefined
): string[] {
  const norm = normalizePartnerPhone(rawIdentifier);
  const set = new Set<string>();
  if (norm) set.add(norm);
  const matched = findPartnerContactByIdentifier(contacts, norm);
  if (matched) {
    const np = matched.phone ? normalizePartnerPhone(matched.phone) : '';
    const ne = matched.email ? normalizePartnerPhone(matched.email) : '';
    if (np) set.add(np);
    if (ne) set.add(ne);
  }
  return Array.from(set);
}

export function generatePartnerSessionToken(): string {
  return `psess_${crypto.randomBytes(24).toString('base64url')}`;
}

export async function getActivePartnerSessionDevice(params: {
  keyId: number;
  phoneNormalized: string;
  aliasIdentifiers?: string[];
}): Promise<{ deviceId: string | null; deviceLabel: string | null } | null> {
  await ensurePartnerAccessControlTables();
  const ids = Array.from(
    new Set([params.phoneNormalized, ...(params.aliasIdentifiers || [])].map((x) => normalizePartnerPhone(x)).filter(Boolean))
  );
  if (ids.length === 0) return null;
  const rows = extractRows(await db.execute(sql`
    SELECT device_id, device_label
    FROM api_partner_sessions
    WHERE key_id = ${params.keyId}
      AND phone_normalized IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
    ORDER BY last_seen_at DESC
    LIMIT 1
  `));
  if (rows.length === 0) return null;
  return {
    deviceId: rows[0].device_id ? String(rows[0].device_id) : null,
    deviceLabel: rows[0].device_label ? String(rows[0].device_label) : null,
  };
}

export async function upsertSinglePartnerSession(params: {
  keyId: number;
  phoneNormalized: string;
  aliasIdentifiers?: string[];
  deviceId?: string | null;
  deviceLabel?: string | null;
  ipAddress?: string | null;
}): Promise<string> {
  await ensurePartnerAccessControlTables();
  const sessionToken = generatePartnerSessionToken();
  const safeDeviceId = params.deviceId ? String(params.deviceId).trim().slice(0, 128) : null;
  const safeDeviceLabel = params.deviceLabel ? String(params.deviceLabel).trim().slice(0, 160) : null;
  const safeIp = params.ipAddress ? String(params.ipAddress).trim().slice(0, 64) : null;

  // Garantir une seule session active par PERSONNE même si le contact bascule entre téléphone et e-mail
  const siblingAliases = Array.from(
    new Set((params.aliasIdentifiers || []).map((x) => normalizePartnerPhone(x)).filter((x) => x && x !== params.phoneNormalized))
  );
  if (siblingAliases.length > 0) {
    await db.execute(sql`
      DELETE FROM api_partner_sessions
      WHERE key_id = ${params.keyId}
        AND phone_normalized IN (${sql.join(siblingAliases.map((id) => sql`${id}`), sql`, `)})
    `);
  }

  await db.execute(sql`
    INSERT INTO api_partner_sessions (
      key_id, phone_normalized, session_token, device_id, device_label, ip_address, created_at, last_seen_at
    ) VALUES (
      ${params.keyId},
      ${params.phoneNormalized},
      ${sessionToken},
      ${safeDeviceId},
      ${safeDeviceLabel},
      ${safeIp},
      NOW(),
      NOW()
    )
    ON CONFLICT (key_id, phone_normalized) DO UPDATE SET
      session_token = EXCLUDED.session_token,
      device_id = EXCLUDED.device_id,
      device_label = EXCLUDED.device_label,
      ip_address = EXCLUDED.ip_address,
      created_at = NOW(),
      last_seen_at = NOW()
  `);

  return sessionToken;
}

export async function verifySinglePartnerSession(params: {
  keyId: number;
  phoneNormalized: string;
  sessionToken: string;
}): Promise<{ ok: boolean; reason?: 'SESSION_REQUIRED' | 'SESSION_REPLACED'; deviceId?: string | null }> {
  await ensurePartnerAccessControlTables();
  const token = String(params.sessionToken || '').trim();
  if (!token) {
    return { ok: false, reason: 'SESSION_REQUIRED' };
  }

  const rows = extractRows(await db.execute(sql`
    SELECT session_token, device_id
    FROM api_partner_sessions
    WHERE key_id = ${params.keyId} AND phone_normalized = ${params.phoneNormalized}
    LIMIT 1
  `));

  if (rows.length === 0) {
    return { ok: false, reason: 'SESSION_REQUIRED' };
  }

  const storedToken = String(rows[0].session_token || '');
  const a = Buffer.from(storedToken, 'utf8');
  const b = Buffer.from(token, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'SESSION_REPLACED' };
  }

  db.execute(sql`
    UPDATE api_partner_sessions
    SET last_seen_at = NOW()
    WHERE key_id = ${params.keyId} AND phone_normalized = ${params.phoneNormalized}
  `).catch(() => {});

  return { ok: true, deviceId: rows[0].device_id ? String(rows[0].device_id) : null };
}

export async function upsertPartnerDeviceCheck(params: {
  keyId: number;
  phoneNormalized: string;
  aliasIdentifiers?: string[];
  deviceId: string;
  deviceLabel?: string | null;
  ipAddress?: string | null;
  autoApprove?: boolean;
}): Promise<{ device: PartnerDeviceRecord; isNewPending: boolean }> {
  await ensurePartnerAccessControlTables();
  const cleanDeviceId = String(params.deviceId || '').trim().slice(0, 128);
  const cleanLabel = String(params.deviceLabel || 'Appareil partenaire').trim().slice(0, 160);
  const cleanIp = params.ipAddress ? String(params.ipAddress).trim().slice(0, 64) : null;
  const ids = Array.from(
    new Set([params.phoneNormalized, ...(params.aliasIdentifiers || [])].map((x) => normalizePartnerPhone(x)).filter(Boolean))
  );

  // Vérifier tous les identifiants (téléphone + e-mail) de la MÊME personne sur ce poste :
  // si l'appareil est déjà approuvé (ou bloqué) pour son e-mail, inutile de redemander pour son téléphone.
  const existing = extractRows(await db.execute(sql`
    SELECT * FROM api_partner_devices
    WHERE key_id = ${params.keyId}
      AND phone_normalized IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
      AND device_id = ${cleanDeviceId}
    ORDER BY
      CASE status WHEN 'blocked' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END ASC,
      last_seen_at DESC
    LIMIT 1
  `));

  if (existing.length > 0) {
    const r = existing[0];
    await db.execute(sql`
      UPDATE api_partner_devices
      SET device_label = ${cleanLabel}, ip_address = ${cleanIp}, last_seen_at = NOW()
      WHERE id = ${Number(r.id)}
    `);
    return {
      device: mapDeviceRow({ ...r, device_label: cleanLabel, ip_address: cleanIp }),
      isNewPending: false,
    };
  }

  const initialStatus: PartnerDeviceStatus = params.autoApprove ? 'approved' : 'pending';
  const inserted = extractRows(await db.execute(sql`
    INSERT INTO api_partner_devices (
      key_id, phone_normalized, device_id, device_label, ip_address, status,
      approved_by, approved_at, last_seen_at, created_at
    ) VALUES (
      ${params.keyId},
      ${params.phoneNormalized},
      ${cleanDeviceId},
      ${cleanLabel},
      ${cleanIp},
      ${initialStatus},
      ${params.autoApprove ? 'auto' : null},
      ${params.autoApprove ? new Date().toISOString() : null},
      NOW(),
      NOW()
    )
    RETURNING *
  `));

  return {
    device: mapDeviceRow(inserted[0]),
    isNewPending: initialStatus === 'pending',
  };
}

export async function updatePartnerDeviceStatus(params: {
  deviceRowId: number;
  status: PartnerDeviceStatus;
  actor: string;
}): Promise<PartnerDeviceRecord | null> {
  await ensurePartnerAccessControlTables();
  const approvedAt = params.status === 'approved' ? new Date().toISOString() : null;
  const rows = extractRows(await db.execute(sql`
    UPDATE api_partner_devices
    SET
      status = ${params.status},
      approved_by = ${params.actor},
      approved_at = ${approvedAt}
    WHERE id = ${params.deviceRowId}
    RETURNING *
  `));
  if (rows.length === 0) return null;

  const rec = mapDeviceRow(rows[0]);
  if (params.status === 'blocked') {
    await db.execute(sql`
      DELETE FROM api_partner_sessions
      WHERE key_id = ${rec.keyId} AND phone_normalized = ${rec.phoneNormalized} AND device_id = ${rec.deviceId}
    `);
  }
  return rec;
}

export async function listKeyDevicesAndSessions(keyId: number): Promise<{
  devices: PartnerDeviceRecord[];
  sessions: PartnerActiveSessionRecord[];
}> {
  await ensurePartnerAccessControlTables();
  const [devRes, sessRes] = await Promise.all([
    db.execute(sql`
      SELECT * FROM api_partner_devices
      WHERE key_id = ${keyId}
      ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END ASC, last_seen_at DESC, id DESC
    `),
    db.execute(sql`
      SELECT * FROM api_partner_sessions
      WHERE key_id = ${keyId}
      ORDER BY last_seen_at DESC
    `),
  ]);

  return {
    devices: extractRows(devRes).map(mapDeviceRow),
    sessions: extractRows(sessRes).map((s) => ({
      keyId: Number(s.key_id),
      phoneNormalized: String(s.phone_normalized),
      deviceId: s.device_id ? String(s.device_id) : null,
      deviceLabel: s.device_label ? String(s.device_label) : null,
      ipAddress: s.ip_address ? String(s.ip_address) : null,
      createdAt: s.created_at,
      lastSeenAt: s.last_seen_at,
    })),
  };
}

function mapDeviceRow(r: Record<string, any>): PartnerDeviceRecord {
  return {
    id: Number(r.id),
    keyId: Number(r.key_id),
    phoneNormalized: String(r.phone_normalized || ''),
    deviceId: String(r.device_id || ''),
    deviceLabel: String(r.device_label || 'Appareil'),
    ipAddress: r.ip_address ? String(r.ip_address) : null,
    status: (['pending', 'approved', 'blocked'].includes(String(r.status)) ? String(r.status) : 'pending') as PartnerDeviceStatus,
    approvedBy: r.approved_by ? String(r.approved_by) : null,
    approvedAt: r.approved_at || null,
    lastSeenAt: r.last_seen_at || null,
    createdAt: r.created_at,
  };
}

export async function markPartnerSessionOffline(params: {
  keyId: number;
  phoneNormalized: string;
  sessionToken?: string | null;
}): Promise<boolean> {
  await ensurePartnerAccessControlTables();
  const norm = normalizePartnerPhone(params.phoneNormalized);
  if (!norm) return false;
  const tok = String(params.sessionToken || '').trim();
  const res = tok
    ? await db.execute(sql`
        UPDATE api_partner_sessions
        SET last_seen_at = NOW() - INTERVAL '15 minutes'
        WHERE key_id = ${params.keyId}
          AND phone_normalized = ${norm}
          AND session_token = ${tok}
        RETURNING key_id
      `)
    : await db.execute(sql`
        UPDATE api_partner_sessions
        SET last_seen_at = NOW() - INTERVAL '15 minutes'
        WHERE key_id = ${params.keyId}
          AND phone_normalized = ${norm}
        RETURNING key_id
      `);
  return extractRows(res).length > 0;
}

export async function deletePartnerSessionByToken(params: {
  keyId: number;
  phoneNormalized: string;
  sessionToken?: string | null;
}): Promise<boolean> {
  await ensurePartnerAccessControlTables();
  const norm = normalizePartnerPhone(params.phoneNormalized);
  if (!norm) return false;
  const tok = String(params.sessionToken || '').trim();
  const res = tok
    ? await db.execute(sql`
        DELETE FROM api_partner_sessions
        WHERE key_id = ${params.keyId}
          AND phone_normalized = ${norm}
          AND session_token = ${tok}
        RETURNING key_id
      `)
    : await db.execute(sql`
        DELETE FROM api_partner_sessions
        WHERE key_id = ${params.keyId}
          AND phone_normalized = ${norm}
        RETURNING key_id
      `);
  return extractRows(res).length > 0;
}
