import crypto from 'node:crypto';
import { pg } from '../db.js';
import { getJwtSecret } from './securitySecrets.js';
import {
  generateNumericOtp,
  isValidResetOtpFormat,
  normalizeResetEmail,
  PASSWORD_RESET_MAX_ATTEMPTS,
  PASSWORD_RESET_OTP_TTL_MINUTES,
} from './passwordReset.js';

let tableEnsuredPromise: Promise<void> | null = null;

/** Assure de façon idempotente la présence de la table `email_change_tokens`. */
export async function ensureEmailChangeTable(): Promise<void> {
  if (!tableEnsuredPromise) {
    tableEnsuredPromise = (async () => {
      await pg.query(`
        CREATE TABLE IF NOT EXISTS email_change_tokens (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          old_email TEXT NOT NULL,
          new_email TEXT NOT NULL,
          code_hash TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 5,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ,
          ip_address TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_email_change_tokens_user_active
          ON email_change_tokens (user_id, created_at DESC)
          WHERE used_at IS NULL;
      `);
    })().catch((err) => {
      tableEnsuredPromise = null;
      throw err;
    });
  }
  return tableEnsuredPromise;
}

/** Calcule le condensat HMAC-SHA256 d'un code OTP lié à `(userId, newEmail)`. */
export function hashEmailChangeOtp(
  userId: number,
  newEmail: string,
  code: string,
  secret: string = getJwtSecret(),
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`scodi:email-change:${userId}:${normalizeResetEmail(newEmail)}:${String(code).trim()}`)
    .digest('hex');
}

/** Vérifie en temps constant le code OTP de confirmation de changement d'e-mail. */
export function verifyEmailChangeOtpHash(
  userId: number,
  newEmail: string,
  candidateCode: string,
  expectedHash: string,
  secret: string = getJwtSecret(),
): boolean {
  if (!isValidResetOtpFormat(candidateCode) || !expectedHash) return false;
  const computed = hashEmailChangeOtp(userId, newEmail, candidateCode, secret);
  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(String(expectedHash).trim(), 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Masque partiellement une adresse e-mail pour les alertes de sécurité (ex. `l***@gmail.com`). */
export function maskEmailForAlert(email: string): string {
  const norm = normalizeResetEmail(email);
  const atIdx = norm.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = norm.slice(0, atIdx);
  const domain = norm.slice(atIdx + 1);
  const visiblePrefix = local.slice(0, Math.min(2, local.length));
  return `${visiblePrefix}***@${domain}`;
}

export async function issueEmailChangeOtp(params: {
  userId: number;
  oldEmail: string;
  newEmail: string;
  ipAddress?: string | null;
}): Promise<{ code: string; expiresAt: Date; ttlMinutes: number }> {
  await ensureEmailChangeTable();

  const normalizedOld = normalizeResetEmail(params.oldEmail);
  const normalizedNew = normalizeResetEmail(params.newEmail);
  const code = generateNumericOtp();
  const codeHash = hashEmailChangeOtp(params.userId, normalizedNew, code);
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_OTP_TTL_MINUTES * 60 * 1000);

  await pg.query(
    `UPDATE email_change_tokens
     SET used_at = NOW()
     WHERE user_id = $1 AND used_at IS NULL`,
    [params.userId],
  );

  await pg.query(
    `INSERT INTO email_change_tokens
       (user_id, old_email, new_email, code_hash, attempts, max_attempts, expires_at, ip_address)
     VALUES ($1, $2, $3, $4, 0, $5, $6::timestamptz, $7)`,
    [
      params.userId,
      normalizedOld,
      normalizedNew,
      codeHash,
      PASSWORD_RESET_MAX_ATTEMPTS,
      expiresAt.toISOString(),
      params.ipAddress ? String(params.ipAddress).slice(0, 128) : null,
    ],
  );

  return {
    code,
    expiresAt,
    ttlMinutes: PASSWORD_RESET_OTP_TTL_MINUTES,
  };
}

export type VerifyEmailChangeOtpResult =
  | { ok: true; userId: number; oldEmail: string; newEmail: string }
  | { ok: false; reason: 'NOT_FOUND' | 'EXPIRED' | 'MAX_ATTEMPTS' | 'INVALID_CODE' };

export async function verifyAndConsumeEmailChangeOtp(params: {
  userId: number;
  code: string;
}): Promise<VerifyEmailChangeOtpResult> {
  await ensureEmailChangeTable();

  const trimmedCode = String(params.code || '').trim();
  if (!Number.isInteger(params.userId) || params.userId <= 0 || !isValidResetOtpFormat(trimmedCode)) {
    return { ok: false, reason: 'INVALID_CODE' };
  }

  const res = await pg.query(
    `SELECT id, user_id, old_email, new_email, code_hash, attempts, max_attempts, expires_at
     FROM email_change_tokens
     WHERE user_id = $1 AND used_at IS NULL
     ORDER BY id DESC
     LIMIT 1`,
    [params.userId],
  );

  const token = res?.rows?.[0] as
    | {
        id: number;
        user_id: number;
        old_email: string;
        new_email: string;
        code_hash: string;
        attempts: number;
        max_attempts: number;
        expires_at: Date | string;
      }
    | undefined;

  if (!token) {
    return { ok: false, reason: 'NOT_FOUND' };
  }

  const expiresAtMs = new Date(token.expires_at).getTime();
  if (!Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs) {
    await pg.query(`UPDATE email_change_tokens SET used_at = NOW() WHERE id = $1`, [token.id]);
    return { ok: false, reason: 'EXPIRED' };
  }

  if (token.attempts >= token.max_attempts) {
    await pg.query(`UPDATE email_change_tokens SET used_at = NOW() WHERE id = $1`, [token.id]);
    return { ok: false, reason: 'MAX_ATTEMPTS' };
  }

  const matches = verifyEmailChangeOtpHash(token.user_id, token.new_email, trimmedCode, token.code_hash);
  if (!matches) {
    const nextAttempts = token.attempts + 1;
    if (nextAttempts >= token.max_attempts) {
      await pg.query(
        `UPDATE email_change_tokens SET attempts = $2, used_at = NOW() WHERE id = $1`,
        [token.id, nextAttempts],
      );
      return { ok: false, reason: 'MAX_ATTEMPTS' };
    }
    await pg.query(
      `UPDATE email_change_tokens SET attempts = $2 WHERE id = $1`,
      [token.id, nextAttempts],
    );
    return { ok: false, reason: 'INVALID_CODE' };
  }

  const consumeRes = await pg.query(
    `UPDATE email_change_tokens
     SET used_at = NOW()
     WHERE id = $1 AND used_at IS NULL
     RETURNING id`,
    [token.id],
  );
  if (!consumeRes?.rows?.[0]) {
    return { ok: false, reason: 'NOT_FOUND' };
  }

  return {
    ok: true,
    userId: token.user_id,
    oldEmail: token.old_email,
    newEmail: token.new_email,
  };
}
