import crypto from 'node:crypto';
import { pg } from '../db.js';
import { getJwtSecret } from './securitySecrets.js';
import {
  isPasswordResetSmtpConfigured,
  sendAccountWelcomeActivationEmail,
} from '../utils/mailer.js';

export const PASSWORD_RESET_OTP_LENGTH = 6;
export const PASSWORD_RESET_OTP_TTL_MINUTES = 15;
export const WELCOME_ACTIVATION_OTP_TTL_MINUTES = 24 * 60;
export const PASSWORD_RESET_MAX_ATTEMPTS = 5;

const OTP_FORMAT_RE = /^\d{6}$/;
const DELIVERABLE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const PLACEHOLDER_EMAIL_DOMAINS = [
  '.scodi.sn',
  '@scodi.sn',
  '.scodippc.com',
  '@scodippc.com',
  '@scodi.local',
  '@example.com',
  '@example.invalid',
  '@test.local',
];

/** Détermine si une adresse e-mail est une vraie boîte destinataire (exclut les adresses synthétiques internes). */
export function isDeliverableRealEmail(email?: string | null): boolean {
  const norm = normalizeResetEmail(email || '');
  if (!norm || !DELIVERABLE_EMAIL_RE.test(norm)) return false;
  return !PLACEHOLDER_EMAIL_DOMAINS.some((suffix) => norm.endsWith(suffix));
}

let tableEnsuredPromise: Promise<void> | null = null;
let welcomeColEnsuredPromise: Promise<void> | null = null;

/** Assure de façon idempotente la présence de la colonne `users.welcome_email_sent_at`. */
export async function ensureWelcomeEmailSentColumn(): Promise<void> {
  if (!welcomeColEnsuredPromise) {
    welcomeColEnsuredPromise = (async () => {
      await pg.query(`
        ALTER TABLE users
        ADD COLUMN IF NOT EXISTS welcome_email_sent_at TIMESTAMPTZ
      `);
    })().catch((err) => {
      welcomeColEnsuredPromise = null;
      throw err;
    });
  }
  return welcomeColEnsuredPromise;
}

/** Assure de façon idempotente la présence de la table `password_reset_tokens`. */
export async function ensurePasswordResetTable(): Promise<void> {
  if (!tableEnsuredPromise) {
    tableEnsuredPromise = (async () => {
      await pg.query(`
        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          email TEXT NOT NULL,
          domain TEXT NOT NULL DEFAULT 'CHASSE',
          code_hash TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 5,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ,
          ip_address TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_active
          ON password_reset_tokens (user_id)
          WHERE used_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_email_active
          ON password_reset_tokens (LOWER(email), created_at DESC)
          WHERE used_at IS NULL;
      `);
    })().catch((err) => {
      tableEnsuredPromise = null;
      throw err;
    });
  }
  return tableEnsuredPromise;
}

export function normalizeResetEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

export function isValidResetOtpFormat(code: string): boolean {
  return OTP_FORMAT_RE.test(String(code || '').trim());
}

/** Génère un code OTP numérique cryptographiquement sûr à 6 chiffres (100000–999999). */
export function generateNumericOtp(): string {
  return String(crypto.randomInt(100_000, 1_000_000));
}

/** Calcule le condensat HMAC-SHA256 d'un code OTP lié à l'utilisateur. */
export function hashPasswordResetOtp(
  userId: number,
  code: string,
  secret: string = getJwtSecret(),
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`scodi:pwd-reset:${userId}:${String(code).trim()}`)
    .digest('hex');
}

/** Compare un code OTP candidat avec le hash stocké en temps constant. */
export function verifyPasswordResetOtpHash(
  userId: number,
  candidateCode: string,
  expectedHash: string,
  secret: string = getJwtSecret(),
): boolean {
  if (!isValidResetOtpFormat(candidateCode) || !expectedHash) return false;
  const computed = hashPasswordResetOtp(userId, candidateCode, secret);
  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(String(expectedHash).trim(), 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface IssueResetOtpResult {
  code: string;
  expiresAt: Date;
  ttlMinutes: number;
}

/**
 * Invalide les anciens codes non utilisés pour l'utilisateur et crée un nouveau code OTP
 * valable `PASSWORD_RESET_OTP_TTL_MINUTES` minutes.
 */
export async function issuePasswordResetOtp(params: {
  userId: number;
  email: string;
  domain: string;
  ipAddress?: string | null;
  ttlMinutes?: number;
}): Promise<IssueResetOtpResult> {
  await ensurePasswordResetTable();

  const normalizedEmail = normalizeResetEmail(params.email);
  const code = generateNumericOtp();
  const codeHash = hashPasswordResetOtp(params.userId, code);
  const ttlMinutes = Math.max(1, Math.round(Number(params.ttlMinutes || PASSWORD_RESET_OTP_TTL_MINUTES)));
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

  await pg.query(
    `UPDATE password_reset_tokens
     SET used_at = NOW()
     WHERE user_id = $1 AND used_at IS NULL`,
    [params.userId],
  );

  await pg.query(
    `INSERT INTO password_reset_tokens
       (user_id, email, domain, code_hash, attempts, max_attempts, expires_at, ip_address)
     VALUES ($1, $2, $3, $4, 0, $5, $6::timestamptz, $7)`,
    [
      params.userId,
      normalizedEmail,
      String(params.domain || 'CHASSE').trim().toUpperCase(),
      codeHash,
      PASSWORD_RESET_MAX_ATTEMPTS,
      expiresAt.toISOString(),
      params.ipAddress ? String(params.ipAddress).slice(0, 128) : null,
    ],
  );

  return {
    code,
    expiresAt,
    ttlMinutes,
  };
}

export type VerifyAndConsumeOtpResult =
  | { ok: true; userId: number; email: string }
  | { ok: false; reason: 'NOT_FOUND' | 'EXPIRED' | 'MAX_ATTEMPTS' | 'INVALID_CODE' };

/**
 * Vérifie le code OTP le plus récent pour l'adresse e-mail donnée :
 * - Incrémente `attempts` à chaque erreur et révoque le code dès `max_attempts`.
 * - Marque le code consommé (`used_at = NOW()`) uniquement en cas de succès.
 */
export async function verifyAndConsumePasswordResetOtp(params: {
  email: string;
  code: string;
}): Promise<VerifyAndConsumeOtpResult> {
  await ensurePasswordResetTable();

  const normalizedEmail = normalizeResetEmail(params.email);
  const trimmedCode = String(params.code || '').trim();
  if (!normalizedEmail || !isValidResetOtpFormat(trimmedCode)) {
    return { ok: false, reason: 'INVALID_CODE' };
  }

  const result = await pg.query(
    `SELECT id, user_id, email, code_hash, attempts, max_attempts, expires_at
     FROM password_reset_tokens
     WHERE LOWER(email) = $1 AND used_at IS NULL
     ORDER BY id DESC
     LIMIT 1`,
    [normalizedEmail],
  );

  const token = result?.rows?.[0] as
    | {
        id: number;
        user_id: number;
        email: string;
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
    await pg.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [token.id]);
    return { ok: false, reason: 'EXPIRED' };
  }

  if (token.attempts >= token.max_attempts) {
    await pg.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [token.id]);
    return { ok: false, reason: 'MAX_ATTEMPTS' };
  }

  const matches = verifyPasswordResetOtpHash(token.user_id, trimmedCode, token.code_hash);
  if (!matches) {
    const nextAttempts = token.attempts + 1;
    if (nextAttempts >= token.max_attempts) {
      await pg.query(
        `UPDATE password_reset_tokens SET attempts = $2, used_at = NOW() WHERE id = $1`,
        [token.id, nextAttempts],
      );
      return { ok: false, reason: 'MAX_ATTEMPTS' };
    }
    await pg.query(
      `UPDATE password_reset_tokens SET attempts = $2 WHERE id = $1`,
      [token.id, nextAttempts],
    );
    return { ok: false, reason: 'INVALID_CODE' };
  }

  // Consommation atomique (évite une double utilisation concurrente)
  const consumeRes = await pg.query(
    `UPDATE password_reset_tokens
     SET used_at = NOW()
     WHERE id = $1 AND used_at IS NULL
     RETURNING id`,
    [token.id],
  );
  if (!consumeRes.rows[0]) {
    return { ok: false, reason: 'NOT_FOUND' };
  }

  return {
    ok: true,
    userId: token.user_id,
    email: token.email,
  };
}

const ROLE_WELCOME_LABELS: Record<string, string> = {
  admin: 'Administrateur',
  agent: 'Agent',
  'sub-agent': 'Agent de secteur',
  cadre: 'Cadre',
  amodiataire: 'Amodiataire',
  'hunting-guide': 'Guide de chasse',
  hunter: 'Chasseur',
};

/**
 * Envoie de façon asynchrone et non-bloquante un e-mail de bienvenue sécurisé
 * (identifiant + code d'activation à 6 chiffres valable 24 h, SANS mot de passe en clair)
 * dès qu'un nouveau compte est créé avec une vraie adresse e-mail.
 */
export function notifyNewAccountWelcomeActivation(params: {
  userId: number;
  email?: string | null;
  username: string;
  matricule?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  role?: string | null;
  domain?: string | null;
}): void {
  if (!Number.isInteger(params.userId) || params.userId <= 0) return;
  if (!isDeliverableRealEmail(params.email)) return;
  if (!isPasswordResetSmtpConfigured()) return;

  const targetEmail = normalizeResetEmail(params.email || '');
  const recipientName = [params.firstName, params.lastName].filter(Boolean).join(' ').trim();
  const roleKey = String(params.role || '').trim().toLowerCase();
  const roleLabel = ROLE_WELCOME_LABELS[roleKey] || (roleKey ? roleKey : undefined);

  void (async () => {
    try {
      const otp = await issuePasswordResetOtp({
        userId: params.userId,
        email: targetEmail,
        domain: String(params.domain || 'CHASSE').trim().toUpperCase(),
        ttlMinutes: WELCOME_ACTIVATION_OTP_TTL_MINUTES,
      });
      const sendRes = await sendAccountWelcomeActivationEmail({
        toEmail: targetEmail,
        recipientName: recipientName || undefined,
        username: params.username,
        matricule: params.matricule || undefined,
        roleLabel,
        activationCode: otp.code,
        ttlHours: Math.round(otp.ttlMinutes / 60),
      });
      if (!sendRes?.skipped) {
        await ensureWelcomeEmailSentColumn();
        await pg.query(
          `UPDATE users SET welcome_email_sent_at = NOW() WHERE id = $1`,
          [params.userId],
        );
      }
    } catch (err) {
      console.error('[WELCOME-ACTIVATION] Échec envoi e-mail de bienvenue (non bloquant):', err);
    }
  })();
}

/**
 * Lorsqu'un administrateur corrige l'adresse e-mail d'un compte qui n'a jamais reçu
 * son e-mail de bienvenue et ne s'est jamais connecté, déclenche automatiquement
 * l'envoi de l'e-mail de bienvenue (identifiant + code d'activation 24 h).
 */
export function maybeSendDeferredWelcomeOnEmailFix(params: {
  userId: number;
  newEmail?: string | null;
  domain?: string | null;
}): void {
  if (!Number.isInteger(params.userId) || params.userId <= 0) return;
  if (!isDeliverableRealEmail(params.newEmail)) return;
  if (!isPasswordResetSmtpConfigured()) return;

  void (async () => {
    try {
      await ensureWelcomeEmailSentColumn();
      const res = await pg.query(
        `SELECT id, username, matricule, first_name, last_name, role, is_active, is_suspended, last_login, welcome_email_sent_at
         FROM users
         WHERE id = $1
         LIMIT 1`,
        [params.userId],
      );
      const row = res?.rows?.[0] as
        | {
            id: number;
            username: string;
            matricule: string | null;
            first_name: string | null;
            last_name: string | null;
            role: string | null;
            is_active: boolean | null;
            is_suspended: boolean | null;
            last_login: Date | string | null;
            welcome_email_sent_at: Date | string | null;
          }
        | undefined;

      if (!row) return;
      if (row.welcome_email_sent_at || row.last_login) return;
      if (row.is_active === false || row.is_suspended === true) return;

      notifyNewAccountWelcomeActivation({
        userId: row.id,
        email: params.newEmail,
        username: row.username,
        matricule: row.matricule,
        firstName: row.first_name,
        lastName: row.last_name,
        role: row.role,
        domain: params.domain || 'CHASSE',
      });
    } catch (err) {
      console.error('[WELCOME-ACTIVATION] Vérification renvoi différé échouée (non bloquant):', err);
    }
  })();
}
