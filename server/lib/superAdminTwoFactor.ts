import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { pg } from '../db.js';
import { getJwtSecret } from './securitySecrets.js';
import { generateNumericOtp, isValidResetOtpFormat } from './passwordReset.js';

export type SuperAdminTwoFactorMethod = 'totp' | 'email';

export interface BackupCodeEntry {
  hash: string;
  usedAt: string | null;
}

export interface SuperAdminTwoFactorStatus {
  enabled: boolean;
  method: SuperAdminTwoFactorMethod;
  enabledAt: string | null;
  backupCodesRemaining: number;
  hasTotpSecret: boolean;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BACKUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const CHALLENGE_TTL_SECONDS = 5 * 60;
const SETUP_OTP_TTL_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;

let tablesEnsuredPromise: Promise<void> | null = null;
let cachedEncKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  if (!cachedEncKey) {
    cachedEncKey = crypto.scryptSync(getJwtSecret(), 'scodi-superadmin-2fa-v1', 32);
  }
  return cachedEncKey;
}

export function encryptTwoFactorSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptTwoFactorSecret(payload: string): string {
  const parts = String(payload || '').split(':');
  if (parts.length !== 3) {
    throw new Error('Format de secret 2FA chiffré invalide');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = String(input || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecretBase32(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function generateTotpCode(secretBase32: string, timestampMs: number = Date.now()): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / TOTP_STEP_SECONDS);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const otp = binary % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, '0');
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyTotpCode(
  secretBase32: string,
  candidateCode: string,
  windowSteps = 1,
  nowMs: number = Date.now(),
): boolean {
  const cleaned = String(candidateCode || '').replace(/\s+/g, '').trim();
  if (!isValidResetOtpFormat(cleaned)) return false;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const expected = generateTotpCode(secretBase32, nowMs + delta * TOTP_STEP_SECONDS * 1000);
    if (timingSafeStringEqual(cleaned, expected)) {
      return true;
    }
  }
  return false;
}

export function buildTotpOtpAuthUri(accountLabel: string, secretBase32: string, issuer = 'SYSCoDi SuperAdmin'): string {
  const safeIssuer = encodeURIComponent(issuer);
  const safeAccount = encodeURIComponent(accountLabel);
  return `otpauth://totp/${safeIssuer}:${safeAccount}?secret=${encodeURIComponent(secretBase32)}&issuer=${safeIssuer}&algorithm=SHA1&digits=6&period=30`;
}

export async function generateTotpQrDataUrl(otpAuthUri: string): Promise<string> {
  return QRCode.toDataURL(otpAuthUri, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: 'M',
  });
}

function hashTwoFactorValue(scope: string, userId: number, value: string): string {
  return crypto
    .createHmac('sha256', getJwtSecret())
    .update(`scodi:sa-2fa:${scope}:${userId}:${value}`)
    .digest('hex');
}

function hashChallengeToken(rawToken: string): string {
  return crypto
    .createHmac('sha256', getJwtSecret())
    .update(`scodi:sa-2fa:challenge:${rawToken}`)
    .digest('hex');
}

export function normalizeBackupCode(raw: string): string {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateBackupCodes(userId: number, count = 8): { plainCodes: string[]; entries: BackupCodeEntry[] } {
  const plainCodes: string[] = [];
  const entries: BackupCodeEntry[] = [];
  for (let i = 0; i < count; i++) {
    let raw = '';
    for (let j = 0; j < 8; j++) {
      raw += BACKUP_ALPHABET[crypto.randomInt(0, BACKUP_ALPHABET.length)];
    }
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    plainCodes.push(formatted);
    entries.push({
      hash: hashTwoFactorValue('backup', userId, raw),
      usedAt: null,
    });
  }
  return { plainCodes, entries };
}

export async function ensureSuperAdminTwoFactorTables(): Promise<void> {
  if (!tablesEnsuredPromise) {
    tablesEnsuredPromise = (async () => {
      await pg.query(`
        CREATE TABLE IF NOT EXISTS superadmin_two_factor (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          enabled BOOLEAN NOT NULL DEFAULT FALSE,
          method TEXT NOT NULL DEFAULT 'totp',
          totp_secret_encrypted TEXT,
          pending_method TEXT,
          pending_totp_secret_encrypted TEXT,
          pending_email_otp_hash TEXT,
          pending_email_otp_expires_at TIMESTAMPTZ,
          pending_email_otp_attempts INTEGER NOT NULL DEFAULT 0,
          backup_codes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          enabled_at TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS superadmin_two_factor_challenges (
          id SERIAL PRIMARY KEY,
          challenge_token_hash TEXT NOT NULL UNIQUE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          method TEXT NOT NULL,
          email_otp_hash TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 5,
          login_context JSONB NOT NULL DEFAULT '{}'::jsonb,
          ip_address TEXT,
          expires_at TIMESTAMPTZ NOT NULL,
          consumed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_sa_2fa_challenges_user_active
          ON superadmin_two_factor_challenges (user_id, created_at DESC)
          WHERE consumed_at IS NULL;
      `);
    })().catch((err) => {
      tablesEnsuredPromise = null;
      throw err;
    });
  }
  return tablesEnsuredPromise;
}

function parseBackupEntries(raw: unknown): BackupCodeEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === 'object' && typeof (item as any).hash === 'string')
    .map((item: any) => ({
      hash: String(item.hash),
      usedAt: item.usedAt ? String(item.usedAt) : null,
    }));
}

export async function getSuperAdminTwoFactorRecord(userId: number): Promise<{
  enabled: boolean;
  method: SuperAdminTwoFactorMethod;
  totpSecretEncrypted: string | null;
  pendingMethod: SuperAdminTwoFactorMethod | null;
  pendingTotpSecretEncrypted: string | null;
  pendingEmailOtpHash: string | null;
  pendingEmailOtpExpiresAt: Date | null;
  pendingEmailOtpAttempts: number;
  backupCodes: BackupCodeEntry[];
  enabledAt: Date | null;
} | null> {
  await ensureSuperAdminTwoFactorTables();
  const res = await pg.query(
    `SELECT enabled, method, totp_secret_encrypted, pending_method, pending_totp_secret_encrypted,
            pending_email_otp_hash, pending_email_otp_expires_at, pending_email_otp_attempts,
            backup_codes_json, enabled_at
     FROM superadmin_two_factor
     WHERE user_id = $1
     LIMIT 1`,
    [userId],
  );
  const row = res?.rows?.[0];
  if (!row) return null;
  return {
    enabled: Boolean(row.enabled),
    method: row.method === 'email' ? 'email' : 'totp',
    totpSecretEncrypted: row.totp_secret_encrypted || null,
    pendingMethod: row.pending_method === 'email' ? 'email' : row.pending_method === 'totp' ? 'totp' : null,
    pendingTotpSecretEncrypted: row.pending_totp_secret_encrypted || null,
    pendingEmailOtpHash: row.pending_email_otp_hash || null,
    pendingEmailOtpExpiresAt: row.pending_email_otp_expires_at ? new Date(row.pending_email_otp_expires_at) : null,
    pendingEmailOtpAttempts: Number(row.pending_email_otp_attempts || 0),
    backupCodes: parseBackupEntries(row.backup_codes_json),
    enabledAt: row.enabled_at ? new Date(row.enabled_at) : null,
  };
}

export async function getSuperAdminTwoFactorStatus(userId: number): Promise<SuperAdminTwoFactorStatus> {
  const rec = await getSuperAdminTwoFactorRecord(userId);
  if (!rec) {
    return {
      enabled: false,
      method: 'totp',
      enabledAt: null,
      backupCodesRemaining: 0,
      hasTotpSecret: false,
    };
  }
  return {
    enabled: rec.enabled,
    method: rec.method,
    enabledAt: rec.enabledAt ? rec.enabledAt.toISOString() : null,
    backupCodesRemaining: rec.backupCodes.filter((c) => !c.usedAt).length,
    hasTotpSecret: Boolean(rec.totpSecretEncrypted),
  };
}

export async function beginSuperAdminTwoFactorSetup(params: {
  userId: number;
  method: SuperAdminTwoFactorMethod;
  accountLabel: string;
}): Promise<{
  method: SuperAdminTwoFactorMethod;
  secretBase32?: string;
  otpAuthUri?: string;
  qrDataUrl?: string;
  emailOtpCode?: string;
  ttlMinutes?: number;
}> {
  await ensureSuperAdminTwoFactorTables();

  if (params.method === 'totp') {
    const secretBase32 = generateTotpSecretBase32();
    const encrypted = encryptTwoFactorSecret(secretBase32);
    const otpAuthUri = buildTotpOtpAuthUri(params.accountLabel, secretBase32);
    const qrDataUrl = await generateTotpQrDataUrl(otpAuthUri);

    await pg.query(
      `INSERT INTO superadmin_two_factor (user_id, pending_method, pending_totp_secret_encrypted, pending_email_otp_hash, pending_email_otp_expires_at, pending_email_otp_attempts, updated_at)
       VALUES ($1, 'totp', $2, NULL, NULL, 0, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         pending_method = 'totp',
         pending_totp_secret_encrypted = EXCLUDED.pending_totp_secret_encrypted,
         pending_email_otp_hash = NULL,
         pending_email_otp_expires_at = NULL,
         pending_email_otp_attempts = 0,
         updated_at = NOW()`,
      [params.userId, encrypted],
    );

    return { method: 'totp', secretBase32, otpAuthUri, qrDataUrl };
  }

  const code = generateNumericOtp();
  const codeHash = hashTwoFactorValue('setup-email', params.userId, code);
  const expiresAt = new Date(Date.now() + SETUP_OTP_TTL_MINUTES * 60 * 1000);

  await pg.query(
    `INSERT INTO superadmin_two_factor (user_id, pending_method, pending_totp_secret_encrypted, pending_email_otp_hash, pending_email_otp_expires_at, pending_email_otp_attempts, updated_at)
     VALUES ($1, 'email', NULL, $2, $3, 0, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       pending_method = 'email',
       pending_totp_secret_encrypted = NULL,
       pending_email_otp_hash = EXCLUDED.pending_email_otp_hash,
       pending_email_otp_expires_at = EXCLUDED.pending_email_otp_expires_at,
       pending_email_otp_attempts = 0,
       updated_at = NOW()`,
    [params.userId, codeHash, expiresAt.toISOString()],
  );

  return { method: 'email', emailOtpCode: code, ttlMinutes: SETUP_OTP_TTL_MINUTES };
}

export async function confirmEnableSuperAdminTwoFactor(params: {
  userId: number;
  code: string;
}): Promise<
  | { ok: true; method: SuperAdminTwoFactorMethod; backupCodes: string[] }
  | { ok: false; reason: 'NO_PENDING_SETUP' | 'EXPIRED' | 'MAX_ATTEMPTS' | 'INVALID_CODE' }
> {
  const rec = await getSuperAdminTwoFactorRecord(params.userId);
  if (!rec || !rec.pendingMethod) {
    return { ok: false, reason: 'NO_PENDING_SETUP' };
  }

  const cleanedCode = String(params.code || '').replace(/\s+/g, '').trim();
  if (!isValidResetOtpFormat(cleanedCode)) {
    return { ok: false, reason: 'INVALID_CODE' };
  }

  if (rec.pendingMethod === 'totp') {
    if (!rec.pendingTotpSecretEncrypted) {
      return { ok: false, reason: 'NO_PENDING_SETUP' };
    }
    const secretBase32 = decryptTwoFactorSecret(rec.pendingTotpSecretEncrypted);
    if (!verifyTotpCode(secretBase32, cleanedCode, 1)) {
      return { ok: false, reason: 'INVALID_CODE' };
    }
    const { plainCodes, entries } = generateBackupCodes(params.userId, 8);
    await pg.query(
      `UPDATE superadmin_two_factor
       SET enabled = TRUE,
           method = 'totp',
           totp_secret_encrypted = pending_totp_secret_encrypted,
           pending_method = NULL,
           pending_totp_secret_encrypted = NULL,
           pending_email_otp_hash = NULL,
           pending_email_otp_expires_at = NULL,
           pending_email_otp_attempts = 0,
           backup_codes_json = $2::jsonb,
           enabled_at = NOW(),
           updated_at = NOW()
       WHERE user_id = $1`,
      [params.userId, JSON.stringify(entries)],
    );
    return { ok: true, method: 'totp', backupCodes: plainCodes };
  }

  // Validation setup mode Email OTP
  if (!rec.pendingEmailOtpHash || !rec.pendingEmailOtpExpiresAt) {
    return { ok: false, reason: 'NO_PENDING_SETUP' };
  }
  if (rec.pendingEmailOtpExpiresAt.getTime() <= Date.now()) {
    return { ok: false, reason: 'EXPIRED' };
  }
  if (rec.pendingEmailOtpAttempts >= MAX_OTP_ATTEMPTS) {
    return { ok: false, reason: 'MAX_ATTEMPTS' };
  }

  const expectedHash = hashTwoFactorValue('setup-email', params.userId, cleanedCode);
  if (!timingSafeStringEqual(expectedHash, rec.pendingEmailOtpHash)) {
    await pg.query(
      `UPDATE superadmin_two_factor
       SET pending_email_otp_attempts = pending_email_otp_attempts + 1, updated_at = NOW()
       WHERE user_id = $1`,
      [params.userId],
    );
    return { ok: false, reason: 'INVALID_CODE' };
  }

  const { plainCodes, entries } = generateBackupCodes(params.userId, 8);
  await pg.query(
    `UPDATE superadmin_two_factor
     SET enabled = TRUE,
         method = 'email',
         pending_method = NULL,
         pending_totp_secret_encrypted = NULL,
         pending_email_otp_hash = NULL,
         pending_email_otp_expires_at = NULL,
         pending_email_otp_attempts = 0,
         backup_codes_json = $2::jsonb,
         enabled_at = NOW(),
         updated_at = NOW()
     WHERE user_id = $1`,
    [params.userId, JSON.stringify(entries)],
  );
  return { ok: true, method: 'email', backupCodes: plainCodes };
}

export async function verifyAndConsumeBackupCode(userId: number, candidate: string): Promise<boolean> {
  const norm = normalizeBackupCode(candidate);
  if (norm.length !== 8) return false;
  const rec = await getSuperAdminTwoFactorRecord(userId);
  if (!rec || !rec.enabled) return false;

  const candidateHash = hashTwoFactorValue('backup', userId, norm);
  const idx = rec.backupCodes.findIndex(
    (entry) => !entry.usedAt && timingSafeStringEqual(candidateHash, entry.hash),
  );
  if (idx === -1) return false;

  const updated = rec.backupCodes.map((entry, i) =>
    i === idx ? { ...entry, usedAt: new Date().toISOString() } : entry,
  );
  await pg.query(
    `UPDATE superadmin_two_factor SET backup_codes_json = $2::jsonb, updated_at = NOW() WHERE user_id = $1`,
    [userId, JSON.stringify(updated)],
  );
  return true;
}

/**
 * Vérifie un code 2FA pour une action sensible authentifiée (désactivation 2FA, changement e-mail, régénération codes).
 * Accepte soit un code TOTP à 6 chiffres (si mode totp), soit un code de secours à usage unique (8 caractères).
 */
export async function verifySuperAdminSensitiveActionCode(params: {
  userId: number;
  code: string;
}): Promise<{ ok: boolean; usedBackupCode: boolean }> {
  const rec = await getSuperAdminTwoFactorRecord(params.userId);
  if (!rec || !rec.enabled) {
    return { ok: true, usedBackupCode: false };
  }

  const trimmed = String(params.code || '').trim();
  if (!trimmed) return { ok: false, usedBackupCode: false };

  if (rec.method === 'totp' && rec.totpSecretEncrypted && isValidResetOtpFormat(trimmed.replace(/\s+/g, ''))) {
    const secretBase32 = decryptTwoFactorSecret(rec.totpSecretEncrypted);
    if (verifyTotpCode(secretBase32, trimmed, 1)) {
      return { ok: true, usedBackupCode: false };
    }
  }

  if (await verifyAndConsumeBackupCode(params.userId, trimmed)) {
    return { ok: true, usedBackupCode: true };
  }

  return { ok: false, usedBackupCode: false };
}

export async function disableSuperAdminTwoFactor(userId: number): Promise<void> {
  await ensureSuperAdminTwoFactorTables();
  await pg.query(
    `UPDATE superadmin_two_factor
     SET enabled = FALSE,
         totp_secret_encrypted = NULL,
         pending_method = NULL,
         pending_totp_secret_encrypted = NULL,
         pending_email_otp_hash = NULL,
         pending_email_otp_expires_at = NULL,
         pending_email_otp_attempts = 0,
         backup_codes_json = '[]'::jsonb,
         enabled_at = NULL,
         updated_at = NOW()
     WHERE user_id = $1`,
    [userId],
  );
  await pg.query(
    `UPDATE superadmin_two_factor_challenges SET consumed_at = NOW() WHERE user_id = $1 AND consumed_at IS NULL`,
    [userId],
  );
}

export async function regenerateSuperAdminBackupCodes(userId: number): Promise<string[]> {
  await ensureSuperAdminTwoFactorTables();
  const { plainCodes, entries } = generateBackupCodes(userId, 8);
  await pg.query(
    `UPDATE superadmin_two_factor
     SET backup_codes_json = $2::jsonb, updated_at = NOW()
     WHERE user_id = $1 AND enabled = TRUE`,
    [userId, JSON.stringify(entries)],
  );
  return plainCodes;
}

export async function createLoginTwoFactorChallenge(params: {
  userId: number;
  method: SuperAdminTwoFactorMethod;
  loginContext: Record<string, unknown>;
  ipAddress?: string | null;
}): Promise<{
  challengeToken: string;
  emailOtpCode?: string;
  expiresInSeconds: number;
}> {
  await ensureSuperAdminTwoFactorTables();
  const challengeToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashChallengeToken(challengeToken);
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_SECONDS * 1000);

  let emailOtpCode: string | undefined;
  let emailOtpHash: string | null = null;
  if (params.method === 'email') {
    emailOtpCode = generateNumericOtp();
    emailOtpHash = hashTwoFactorValue('login-email', params.userId, emailOtpCode);
  }

  // Invalider les anciens challenges non consommés pour limiter la surface active
  await pg.query(
    `UPDATE superadmin_two_factor_challenges
     SET consumed_at = NOW()
     WHERE user_id = $1 AND consumed_at IS NULL`,
    [params.userId],
  );

  await pg.query(
    `INSERT INTO superadmin_two_factor_challenges
       (challenge_token_hash, user_id, method, email_otp_hash, attempts, max_attempts, login_context, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, 0, $5, $6::jsonb, $7, $8)`,
    [
      tokenHash,
      params.userId,
      params.method,
      emailOtpHash,
      MAX_OTP_ATTEMPTS,
      JSON.stringify(params.loginContext || {}),
      params.ipAddress || null,
      expiresAt.toISOString(),
    ],
  );

  return {
    challengeToken,
    emailOtpCode,
    expiresInSeconds: CHALLENGE_TTL_SECONDS,
  };
}

export async function resendLoginTwoFactorEmailOtp(challengeToken: string): Promise<
  | { ok: true; userId: number; code: string; ttlMinutes: number }
  | { ok: false; reason: 'NOT_FOUND' | 'EXPIRED' | 'WRONG_METHOD' }
> {
  await ensureSuperAdminTwoFactorTables();
  const tokenHash = hashChallengeToken(String(challengeToken || '').trim());
  const res = await pg.query(
    `SELECT id, user_id, method, expires_at, consumed_at
     FROM superadmin_two_factor_challenges
     WHERE challenge_token_hash = $1
     LIMIT 1`,
    [tokenHash],
  );
  const row = res?.rows?.[0];
  if (!row || row.consumed_at) return { ok: false, reason: 'NOT_FOUND' };
  if (new Date(row.expires_at).getTime() <= Date.now()) return { ok: false, reason: 'EXPIRED' };
  if (row.method !== 'email') return { ok: false, reason: 'WRONG_METHOD' };

  const code = generateNumericOtp();
  const emailOtpHash = hashTwoFactorValue('login-email', Number(row.user_id), code);
  const newExpiresAt = new Date(Date.now() + CHALLENGE_TTL_SECONDS * 1000);
  await pg.query(
    `UPDATE superadmin_two_factor_challenges
     SET email_otp_hash = $2, attempts = 0, expires_at = $3
     WHERE id = $1 AND consumed_at IS NULL`,
    [row.id, emailOtpHash, newExpiresAt.toISOString()],
  );
  return { ok: true, userId: Number(row.user_id), code, ttlMinutes: Math.round(CHALLENGE_TTL_SECONDS / 60) };
}

export async function verifyAndConsumeLoginTwoFactorChallenge(params: {
  challengeToken: string;
  code: string;
}): Promise<
  | { ok: true; userId: number; method: SuperAdminTwoFactorMethod; usedBackupCode: boolean; loginContext: Record<string, any> }
  | { ok: false; reason: 'NOT_FOUND' | 'EXPIRED' | 'MAX_ATTEMPTS' | 'INVALID_CODE' }
> {
  await ensureSuperAdminTwoFactorTables();
  const tokenHash = hashChallengeToken(String(params.challengeToken || '').trim());
  const res = await pg.query(
    `SELECT id, user_id, method, email_otp_hash, attempts, max_attempts, login_context, expires_at, consumed_at
     FROM superadmin_two_factor_challenges
     WHERE challenge_token_hash = $1
     LIMIT 1`,
    [tokenHash],
  );
  const row = res?.rows?.[0];
  if (!row || row.consumed_at) return { ok: false, reason: 'NOT_FOUND' };
  if (new Date(row.expires_at).getTime() <= Date.now()) return { ok: false, reason: 'EXPIRED' };
  if (Number(row.attempts || 0) >= Number(row.max_attempts || MAX_OTP_ATTEMPTS)) {
    return { ok: false, reason: 'MAX_ATTEMPTS' };
  }

  const userId = Number(row.user_id);
  const method: SuperAdminTwoFactorMethod = row.method === 'email' ? 'email' : 'totp';
  const trimmedCode = String(params.code || '').trim();
  const numericClean = trimmedCode.replace(/\s+/g, '');

  let matched = false;
  let usedBackupCode = false;

  if (method === 'totp' && isValidResetOtpFormat(numericClean)) {
    const rec = await getSuperAdminTwoFactorRecord(userId);
    if (rec?.enabled && rec.totpSecretEncrypted) {
      const secretBase32 = decryptTwoFactorSecret(rec.totpSecretEncrypted);
      matched = verifyTotpCode(secretBase32, numericClean, 1);
    }
  } else if (method === 'email' && isValidResetOtpFormat(numericClean) && row.email_otp_hash) {
    const candidateHash = hashTwoFactorValue('login-email', userId, numericClean);
    matched = timingSafeStringEqual(candidateHash, String(row.email_otp_hash));
  }

  if (!matched) {
    // Repli : accepter aussi un code de secours à 8 caractères à usage unique
    const backupOk = await verifyAndConsumeBackupCode(userId, trimmedCode);
    if (backupOk) {
      matched = true;
      usedBackupCode = true;
    }
  }

  if (!matched) {
    await pg.query(
      `UPDATE superadmin_two_factor_challenges SET attempts = attempts + 1 WHERE id = $1`,
      [row.id],
    );
    return { ok: false, reason: 'INVALID_CODE' };
  }

  // Consommation atomique pour empêcher tout rejeu concurrent
  const consumeRes = await pg.query(
    `UPDATE superadmin_two_factor_challenges
     SET consumed_at = NOW()
     WHERE id = $1 AND consumed_at IS NULL
     RETURNING id`,
    [row.id],
  );
  if (!consumeRes?.rows?.[0]) {
    return { ok: false, reason: 'NOT_FOUND' };
  }

  return {
    ok: true,
    userId,
    method,
    usedBackupCode,
    loginContext: (row.login_context && typeof row.login_context === 'object' ? row.login_context : {}) as Record<string, any>,
  };
}
