import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { storage } from '../storage.js';
import { getJwtSecret } from '../lib/securitySecrets.js';
import { verifyActiveSessionForUser } from '../lib/singleSession.js';
import { getUserTokenVersion } from '../lib/deviceSecurity.js';
import { readMessageAttachment } from '../lib/messageAttachmentStorage.js';
import { checkDistributedRateLimit } from '../lib/redisClient.js';
import { resolveStoredBinary } from '../lib/objectStorage.js';
import { resolveSpeciesDefaultPhoto } from '../lib/speciesPhotoFallback.js';
import { ensureAiSpeciesTables } from '../lib/speciesAiService.js';
import {
  DATA_CATALOG,
  FORBIDDEN_CATALOG_COLUMNS,
  FORBIDDEN_CATALOG_TABLES,
  checkUserEffectiveDomainAccess,
  ensurePartnerApiTables,
  getDynamicPartnerCatalog,
  getPartnerSecurityPolicy,
  hashPartnerApiKey,
  inspectGovernableDbSchema,
  parseJsonValue,
  resolveEffectiveFields,
  type SuperAdminAppRestrictions,
} from '../lib/partnerApiControl.js';
import {
  approvePartnerPaymentAndExtendKey,
  ensurePartnerBillingTables,
  evaluateKeyBillingAccess,
  getPaymentProviderAdapter,
  isValidPaymentProvider,
  listPartnerPlans,
  listPaymentMethods,
  validateBase64Image,
  type PaymentProviderCode,
} from '../lib/partnerBilling.js';
import {
  deletePartnerSessionByToken,
  ensurePartnerAccessControlTables,
  findPartnerContactByIdentifier,
  getActivePartnerSessionDevice,
  getPartnerContactAliasIdentifiers,
  isPartnerEmail,
  isPhoneInAllowedList,
  markPartnerSessionOffline,
  normalizePartnerPhone,
  parseKeyAllowedContacts,
  parseKeyAllowedPhones,
  resolveMatchedAllowedIdentifier,
  updatePartnerDeviceStatus,
  upsertPartnerDeviceCheck,
  upsertSinglePartnerSession,
  verifySinglePartnerSession,
} from '../lib/partnerAccessControl.js';
import {
  answerTelegramCallback,
  escapeTelegramHtml,
  getPartnerTelegramConfig,
  notifyAdminTelegramDevicePending,
  notifyAdminTelegramPartnerMessage,
  notifyAdminTelegramPaymentPending,
  sendTelegramPlainNotification,
  updateTelegramCallbackMessage,
  verifyTelegramSecretHeader,
} from '../lib/partnerTelegram.js';

const router = Router();

// Limiteur de débit fallback mémoire par clé partenaire (utilisé uniquement si REDIS_URL est absent)
const keyRateBuckets = new Map<string, { windowStart: number; count: number }>();

function extractRows(res: unknown): Record<string, any>[] {
  if (Array.isArray(res)) return res as Record<string, any>[];
  if (res && typeof res === 'object' && Array.isArray((res as any).rows)) {
    return (res as any).rows as Record<string, any>[];
  }
  return [];
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd) ? fwd[0] : (fwd || req.socket?.remoteAddress || '');
  return String(raw).split(',')[0].trim() || 'unknown';
}

function extractPartnerKeyFromRequest(req: Request): string {
  const fromHeader = req.headers['x-api-key'];
  if (typeof fromHeader === 'string' && fromHeader.trim()) return fromHeader.trim();
  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && auth.startsWith('ApiKey ')) {
    return auth.slice(7).trim();
  }
  return '';
}

async function resolveOptionalUserContext(req: Request): Promise<{ user: any | null; tokenInvalid: boolean }> {
  const originHeader = String(req.headers['origin'] || '').trim();
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers['host'] || '').trim();
  const isCrossOriginOrNull =
    originHeader.length > 0 &&
    (originHeader === 'null' || !hostHeader || !originHeader.endsWith(`://${hostHeader}`));

  // Ne jamais réutiliser un cookie de session navigateur lors d'un appel cross-origin / file:// (Origin: null)
  const sessionUser = !isCrossOriginOrNull ? (req.session as any)?.user : null;
  if (sessionUser?.id) return { user: sessionUser, tokenInvalid: false };

  const userTokenHeader = req.headers['x-user-token'];
  const authHeader = req.headers['authorization'];
  let bearer = '';
  if (typeof userTokenHeader === 'string' && userTokenHeader.trim()) {
    bearer = userTokenHeader.replace(/^Bearer\s+/i, '').trim();
  } else if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    bearer = authHeader.slice(7).trim();
  }

  if (!bearer) return { user: null, tokenInvalid: false };
  try {
    const decoded: any = jwt.verify(bearer, getJwtSecret());
    if (decoded?.id) {
      const uid = Number(decoded.id);
      const jwtSid =
        typeof decoded.sid === 'string' && decoded.sid.trim().length > 0
          ? decoded.sid.trim()
          : null;
      const sessionCheck = await verifyActiveSessionForUser(uid, jwtSid);
      if (!sessionCheck.valid) {
        return { user: null, tokenInvalid: true };
      }

      if (process.env.NODE_ENV !== 'test') {
        const claimedVersion = decoded.token_version;
        const hasVersion =
          typeof claimedVersion === 'number' &&
          Number.isInteger(claimedVersion) &&
          claimedVersion > 0;
        if (!hasVersion) {
          return { user: null, tokenInvalid: true };
        }
        try {
          const currentVersion = await getUserTokenVersion(uid);
          if (claimedVersion !== currentVersion) {
            return { user: null, tokenInvalid: true };
          }
        } catch {
          // Ne pas bloquer en cas d'erreur transitoire de cache/DB
        }
      }

      const [dbUser, isSuper]: [any, boolean] = await Promise.all([
        storage.getUser(uid),
        storage.isSuperAdmin(uid),
      ]);
      if (!dbUser || dbUser.isActive === false || dbUser.isSuspended === true) {
        return { user: null, tokenInvalid: true };
      }
      return {
        user: {
          ...decoded,
          role: decoded.role || dbUser?.role,
          hunterId: decoded.hunterId ?? dbUser?.hunterId ?? null,
          guideId: decoded.guideId ?? null,
          region: decoded.region ?? dbUser?.region ?? null,
          departement: decoded.departement ?? dbUser?.departement ?? null,
          isSuperAdmin: isSuper,
        },
        tokenInvalid: false,
      };
    }
    return { user: null, tokenInvalid: true };
  } catch {
    return { user: null, tokenInvalid: true };
  }
}

function extractPartnerPhoneFromRequest(req: Request): string {
  const fromHeader = req.headers['x-partner-phone'];
  if (typeof fromHeader === 'string' && fromHeader.trim()) return normalizePartnerPhone(fromHeader);
  return '';
}

function extractPartnerSessionFromRequest(req: Request): string {
  const fromHeader = req.headers['x-partner-session'];
  if (typeof fromHeader === 'string' && fromHeader.trim()) return fromHeader.trim();
  return '';
}

function extractPartnerDeviceFromRequest(req: Request): string {
  const fromHeader = req.headers['x-partner-device'];
  if (typeof fromHeader === 'string' && fromHeader.trim()) return fromHeader.trim().slice(0, 128);
  return '';
}

async function logPartnerAccess(entry: {
  appId?: number | null;
  appName?: string | null;
  keyId?: number | null;
  keyPrefix?: string | null;
  partnerPhone?: string | null;
  userId?: number | null;
  userRole?: string | null;
  domain?: string | null;
  moduleKey?: string | null;
  operation?: string;
  method: string;
  path: string;
  statusCode: number;
  allowed: boolean;
  denialReason?: string | null;
  exposedFields?: string[];
  blockedFields?: string[];
  ipAddress?: string;
  durationMs: number;
}) {
  try {
    const safePath = String(entry.path || '').replace(/([?&]token=)[^&]+/gi, '$1[REDACTED]');
    await db.execute(sql`
      INSERT INTO api_partner_access_logs (
        app_id, app_name, key_id, key_prefix, partner_phone, user_id, user_role,
        domain, module_key, operation, method, path, status_code,
        allowed, denial_reason, exposed_fields, blocked_fields, ip_address, duration_ms
      ) VALUES (
        ${entry.appId ?? null},
        ${entry.appName ?? null},
        ${entry.keyId ?? null},
        ${entry.keyPrefix ?? null},
        ${entry.partnerPhone ?? null},
        ${entry.userId ?? null},
        ${entry.userRole ?? null},
        ${entry.domain ?? null},
        ${entry.moduleKey ?? null},
        ${entry.operation ?? 'read'},
        ${entry.method},
        ${safePath},
        ${entry.statusCode},
        ${entry.allowed},
        ${entry.denialReason ?? null},
        ${JSON.stringify(entry.exposedFields ?? [])}::jsonb,
        ${JSON.stringify(entry.blockedFields ?? [])}::jsonb,
        ${entry.ipAddress ?? null},
        ${entry.durationMs}
      )
    `);
  } catch (err) {
    console.warn('[Partner API Gateway] audit log skipped:', err);
  }
}

async function authenticatePartnerKey(
  req: Request,
  res: Response,
  options?: { allowExpiredForBilling?: boolean; skipSessionCheck?: boolean }
) {
  const startedAt = Date.now();
  await Promise.all([ensurePartnerBillingTables(), ensurePartnerAccessControlTables()]);
  const policy = await getPartnerSecurityPolicy();
  const ip = getClientIp(req);
  const reqPartnerPhone = extractPartnerPhoneFromRequest(req);
  const reqPartnerSession = extractPartnerSessionFromRequest(req);
  const reqPartnerDevice = extractPartnerDeviceFromRequest(req);

  if (policy.maintenanceMode) {
    await logPartnerAccess({
      method: req.method,
      path: req.originalUrl,
      statusCode: 503,
      allowed: false,
      denialReason: 'Mode maintenance API partenaires actif',
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
    });
    res.status(503).json({ code: 'PARTNER_API_MAINTENANCE', message: 'Passerelle API partenaires momentanément en maintenance' });
    return null;
  }

  const rawKey = extractPartnerKeyFromRequest(req);
  if (!rawKey) {
    res.status(401).json({ code: 'MISSING_API_KEY', message: 'En-tête X-API-Key requis' });
    return null;
  }

  const keyHash = hashPartnerApiKey(rawKey);
  const rows = extractRows(await db.execute(sql`
    SELECT
      k.id AS key_id,
      k.label AS key_label,
      k.key_prefix,
      k.status AS key_status,
      k.expires_at,
      k.billing_mode,
      k.subscription_status,
      k.current_plan_code,
      k.last_paid_at,
      k.allowed_phones,
      k.allowed_contacts,
      k.require_device_approval,
      a.id AS app_id,
      a.name AS app_name,
      a.slug AS app_slug,
      a.client_type,
      a.status AS app_status,
      a.require_user_context,
      a.rate_limit_per_min,
      a.allowed_domains,
      a.permissions,
      a.superadmin_restrictions
    FROM api_partner_keys k
    INNER JOIN api_partner_apps a ON a.id = k.app_id
    WHERE k.key_hash = ${keyHash}
    LIMIT 1
  `));

  if (rows.length === 0) {
    const invalidKeyLimit = await checkDistributedRateLimit(
      `partner:invalid-key:${ip}`,
      30,
      60,
      keyRateBuckets
    );
    if (!invalidKeyLimit.allowed) {
      res.status(429).json({ code: 'RATE_LIMIT_EXCEEDED', message: 'Trop de tentatives avec une clé API invalide. Réessayez dans une minute.' });
      return null;
    }
    await logPartnerAccess({
      keyPrefix: rawKey.slice(0, 12),
      method: req.method,
      path: req.originalUrl,
      statusCode: 401,
      allowed: false,
      denialReason: 'Clé API inconnue',
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
    });
    res.status(401).json({ code: 'INVALID_API_KEY', message: 'Clé API invalide' });
    return null;
  }

  const row = rows[0];
  const appId = Number(row.app_id);
  const keyId = Number(row.key_id);
  const keyPrefix = String(row.key_prefix || '');

  if (row.key_status !== 'active') {
    await logPartnerAccess({
      appId,
      appName: String(row.app_name),
      keyId,
      keyPrefix,
      method: req.method,
      path: req.originalUrl,
      statusCode: 401,
      allowed: false,
      denialReason: 'Clé API révoquée',
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
    });
    res.status(401).json({ code: 'REVOKED_API_KEY', message: 'Cette clé API a été révoquée' });
    return null;
  }

  if (row.app_status !== 'active') {
    await logPartnerAccess({
      appId,
      appName: String(row.app_name),
      keyId,
      keyPrefix,
      method: req.method,
      path: req.originalUrl,
      statusCode: 403,
      allowed: false,
      denialReason: 'Application cliente suspendue',
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
    });
    res.status(403).json({ code: 'APP_SUSPENDED', message: "L'application associée est suspendue" });
    return null;
  }

  const allowedPhones = parseKeyAllowedPhones(row.allowed_phones);
  const allowedContacts = parseKeyAllowedContacts(row.allowed_contacts, row.allowed_phones);
  const requireDeviceApproval = Boolean(row.require_device_approval);
  const phoneRestricted = allowedPhones.length > 0;
  const resolvedPartnerPhone = reqPartnerPhone
    ? resolveMatchedAllowedIdentifier(reqPartnerPhone, allowedPhones)
    : '';
  const partnerAliases = resolvedPartnerPhone
    ? getPartnerContactAliasIdentifiers(allowedContacts, resolvedPartnerPhone)
    : [];

  // Contrôle d'accès par liste blanche de téléphones + 1 seule session active par numéro
  if (!options?.skipSessionCheck && (phoneRestricted || requireDeviceApproval)) {
    if (!resolvedPartnerPhone) {
      await logPartnerAccess({
        appId,
        appName: String(row.app_name),
        keyId,
        keyPrefix,
        method: req.method,
        path: req.originalUrl,
        statusCode: 403,
        allowed: false,
        denialReason: 'Numéro de téléphone autorisé requis (X-Partner-Phone)',
        ipAddress: ip,
        durationMs: Date.now() - startedAt,
      });
      res.status(403).json({
        code: 'PHONE_REQUIRED',
        message: 'Cette clé API requiert un identifiant autorisé (téléphone ou e-mail) pour accéder aux données.',
      });
      return null;
    }

    if (phoneRestricted && !isPhoneInAllowedList(resolvedPartnerPhone, allowedPhones)) {
      await logPartnerAccess({
        appId,
        appName: String(row.app_name),
        keyId,
        keyPrefix,
        partnerPhone: resolvedPartnerPhone,
        method: req.method,
        path: req.originalUrl,
        statusCode: 403,
        allowed: false,
        denialReason: `Identifiant ${resolvedPartnerPhone} non autorisé pour cette clé API`,
        ipAddress: ip,
        durationMs: Date.now() - startedAt,
      });
      res.status(403).json({
        code: 'PHONE_NOT_AUTHORIZED',
        message: "Cet identifiant (téléphone ou e-mail) n'est pas autorisé pour cette clé API. Contactez l'administration SYSCoDi.",
      });
      return null;
    }

    const sessionCheck = await verifySinglePartnerSession({
      keyId,
      phoneNormalized: resolvedPartnerPhone,
      sessionToken: reqPartnerSession,
    });
    if (!sessionCheck.ok) {
      const isReplaced = sessionCheck.reason === 'SESSION_REPLACED';
      await logPartnerAccess({
        appId,
        appName: String(row.app_name),
        keyId,
        keyPrefix,
        partnerPhone: resolvedPartnerPhone,
        method: req.method,
        path: req.originalUrl,
        statusCode: 401,
        allowed: false,
        denialReason: isReplaced
          ? 'Session remplacée par une nouvelle connexion avec cet identifiant sur un autre ordinateur'
          : 'Session partenaire requise (connectez-vous via /session/connect)',
        ipAddress: ip,
        durationMs: Date.now() - startedAt,
      });
      res.status(401).json({
        code: isReplaced ? 'SESSION_REPLACED' : 'SESSION_REQUIRED',
        message: isReplaced
          ? 'Votre session a été fermée car cet identifiant a été connecté sur un autre ordinateur. Réimportez votre fichier clé (.json) pour reconnecter ce poste.'
          : 'Session partenaire expirée ou manquante. Veuillez vous reconnecter.',
      });
      return null;
    }

    if (requireDeviceApproval) {
      const effectiveDeviceId = reqPartnerDevice || sessionCheck.deviceId || '';
      if (!effectiveDeviceId) {
        res.status(403).json({
          code: 'DEVICE_APPROVAL_PENDING',
          message: "Cet appareil doit être autorisé par l'administration avant d'accéder aux données.",
        });
        return null;
      }
      const lookupIds = partnerAliases.length > 0 ? partnerAliases : [resolvedPartnerPhone];
      const devRows = extractRows(await db.execute(sql`
        SELECT status FROM api_partner_devices
        WHERE key_id = ${keyId}
          AND phone_normalized IN (${sql.join(lookupIds.map((id) => sql`${id}`), sql`, `)})
          AND device_id = ${effectiveDeviceId}
        ORDER BY CASE status WHEN 'blocked' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END ASC, last_seen_at DESC
        LIMIT 1
      `));
      const devStatus = devRows[0]?.status ? String(devRows[0].status) : 'pending';
      if (devStatus === 'blocked') {
        res.status(403).json({
          code: 'DEVICE_BLOCKED',
          message: "Cet appareil a été bloqué par l'administration SYSCoDi.",
        });
        return null;
      }
      if (devStatus !== 'approved') {
        res.status(403).json({
          code: 'DEVICE_APPROVAL_PENDING',
          message: "Cet appareil est en attente d'autorisation par l'administration.",
        });
        return null;
      }
    }
  } else if (!options?.skipSessionCheck && resolvedPartnerPhone && reqPartnerSession) {
    // Clé sans restriction stricte : si le portail a ouvert une session avec téléphone, on vérifie quand même l'unicité
    const sessionCheck = await verifySinglePartnerSession({
      keyId,
      phoneNormalized: resolvedPartnerPhone,
      sessionToken: reqPartnerSession,
    });
    if (!sessionCheck.ok && sessionCheck.reason === 'SESSION_REPLACED') {
      res.status(401).json({
        code: 'SESSION_REPLACED',
        message: 'Votre session a été déconnectée car ce numéro a été utilisé sur un autre poste.',
      });
      return null;
    }
  }

  let pendingPaymentSummary: Record<string, any> | null = null;
  if (String(row.billing_mode || 'exempt') === 'paid') {
    const pendingRows = extractRows(await db.execute(sql`
      SELECT id, plan_code, plan_name, duration_months, provider, expected_amount_xof, currency, transaction_ref, sender_account, status, created_at
      FROM api_partner_payments
      WHERE key_id = ${keyId} AND status = 'pending_review'
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    `));
    if (pendingRows.length > 0) {
      const pr = pendingRows[0];
      pendingPaymentSummary = {
        id: Number(pr.id),
        planCode: String(pr.plan_code),
        planName: String(pr.plan_name),
        durationMonths: Number(pr.duration_months),
        provider: String(pr.provider),
        expectedAmountXof: Number(pr.expected_amount_xof),
        currency: String(pr.currency || 'XOF'),
        transactionRef: pr.transaction_ref ? String(pr.transaction_ref) : null,
        senderAccount: pr.sender_account ? String(pr.sender_account) : null,
        status: String(pr.status),
        createdAt: pr.created_at,
      };
    }
  }

  const billingAccess = evaluateKeyBillingAccess({
    status: row.key_status,
    billingMode: row.billing_mode,
    subscriptionStatus: row.subscription_status,
    expiresAt: row.expires_at,
    hasPendingPayment: Boolean(pendingPaymentSummary),
  });

  if (!options?.allowExpiredForBilling && !billingAccess.allowed) {
    const httpStatus = billingAccess.httpStatus || 401;
    await logPartnerAccess({
      appId,
      appName: String(row.app_name),
      keyId,
      keyPrefix,
      method: req.method,
      path: req.originalUrl,
      statusCode: httpStatus,
      allowed: false,
      denialReason: billingAccess.message || 'Clé API expirée ou abonnement requis',
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
    });
    res.status(httpStatus).json({
      code: billingAccess.code || 'EXPIRED_API_KEY',
      message: billingAccess.message || 'Cette clé API a expiré',
      billingMode: String(row.billing_mode || 'exempt'),
      subscriptionStatus: String(row.subscription_status || 'active'),
      expiresAt: row.expires_at,
      hasPendingPayment: Boolean(pendingPaymentSummary),
      canSubmitPayment: !pendingPaymentSummary,
      pendingPayment: pendingPaymentSummary,
      billingStatusEndpoint: '/api/partner/v1/billing/status',
    });
    return null;
  }

  const effectiveLimit = Math.min(Number(row.rate_limit_per_min || 120), policy.globalMaxRateLimitPerMin);
  const rateCheck = await checkDistributedRateLimit(
    `partner:key:${keyId}`,
    effectiveLimit,
    60,
    keyRateBuckets
  );
  if (!rateCheck.allowed) {
    await logPartnerAccess({
      appId,
      appName: String(row.app_name),
      keyId,
      keyPrefix,
      method: req.method,
      path: req.originalUrl,
      statusCode: 429,
      allowed: false,
      denialReason: `Quota dépassé (${effectiveLimit} req/min)`,
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
    });
    res.status(429).json({ code: 'RATE_LIMIT_EXCEEDED', message: `Limite de ${effectiveLimit} requêtes/minute atteinte` });
    return null;
  }

  // Mettre à jour last_used_at de façon non bloquante
  db.execute(sql`UPDATE api_partner_keys SET last_used_at = NOW(), last_used_ip = ${ip} WHERE id = ${keyId}`).catch(() => {});

  return {
    startedAt,
    ip,
    policy,
    appId,
    appName: String(row.app_name),
    appSlug: String(row.app_slug),
    clientType: String(row.client_type || 'partner'),
    keyId,
    keyLabel: String(row.key_label || ''),
    keyPrefix,
    billingMode: (String(row.billing_mode || 'exempt') === 'paid' ? 'paid' : 'exempt') as 'exempt' | 'paid',
    subscriptionStatus: String(row.subscription_status || 'active'),
    currentPlanCode: row.current_plan_code ? String(row.current_plan_code) : null,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    lastPaidAt: row.last_paid_at ? new Date(row.last_paid_at).toISOString() : null,
    canAccessData: billingAccess.allowed,
    billingAccess,
    pendingPaymentSummary,
    allowedPhones,
    allowedContacts,
    requireDeviceApproval,
    partnerPhone: resolvedPartnerPhone || null,
    partnerSessionToken: reqPartnerSession || null,
    requireUserContext: Boolean(row.require_user_context) || policy.enforceUserIntersection,
    allowedDomains: parseJsonValue<string[]>(row.allowed_domains, []).map((d) => String(d).toUpperCase()),
    permissions: parseJsonValue<Record<string, { read: boolean; fields: string[] }>>(row.permissions, {}),
    appRestrictions: parseJsonValue<SuperAdminAppRestrictions>(row.superadmin_restrictions, {
      blockedFields: ['idNumber', 'phone', 'email', 'address', 'password'],
      readOnly: true,
    }),
  };
}

// Ouverture de session partenaire sécurisée (liste blanche de téléphones + 1 session unique par numéro + approbation d'appareil)
router.post('/session/connect', async (req: Request, res: Response) => {
  try {
    const ip = getClientIp(req);
    const connectLimit = await checkDistributedRateLimit(`partner:connect:${ip}`, 30, 60, keyRateBuckets);
    if (!connectLimit.allowed) {
      return res.status(429).json({ code: 'RATE_LIMIT_EXCEEDED', message: 'Trop de tentatives de connexion partenaire.' });
    }
    const ctx = await authenticatePartnerKey(req, res, {
      allowExpiredForBilling: true,
      skipSessionCheck: true,
    });
    if (!ctx) return;

    const body = req.body || {};
    const rawPhone = body.identifier || body.phone || req.headers['x-partner-phone'] || '';
    const phoneNormalized = resolveMatchedAllowedIdentifier(rawPhone, ctx.allowedPhones);
    const aliasIdentifiers = phoneNormalized
      ? getPartnerContactAliasIdentifiers(ctx.allowedContacts, phoneNormalized)
      : [];
    const deviceId = String(body.deviceId || req.headers['x-partner-device'] || '').trim().slice(0, 128);
    const deviceLabel = String(body.deviceLabel || 'Portail Partenaire').trim().slice(0, 160);
    const reusingStoredKey = Boolean(body.reusingStoredKey);
    const phoneRestricted = ctx.allowedPhones.length > 0;

    if ((phoneRestricted || ctx.requireDeviceApproval) && !phoneNormalized) {
      return res.status(403).json({
        code: 'PHONE_REQUIRED',
        phoneRequired: true,
        message: 'Veuillez saisir votre identifiant autorisé (numéro de téléphone ou e-mail) pour vous connecter.',
      });
    }

    if (phoneRestricted && !isPhoneInAllowedList(phoneNormalized, ctx.allowedPhones)) {
      await logPartnerAccess({
        appId: ctx.appId,
        appName: ctx.appName,
        keyId: ctx.keyId,
        keyPrefix: ctx.keyPrefix,
        partnerPhone: phoneNormalized,
        moduleKey: 'session',
        operation: 'connect',
        method: req.method,
        path: req.originalUrl,
        statusCode: 403,
        allowed: false,
        denialReason: `Identifiant ${phoneNormalized} non autorisé sur cette clé`,
        ipAddress: ctx.ip,
        durationMs: Date.now() - ctx.startedAt,
      });
      return res.status(403).json({
        code: 'PHONE_NOT_AUTHORIZED',
        phoneRequired: true,
        message: "Cet identifiant (téléphone ou e-mail) n'est pas autorisé pour cette clé API. Contactez l'administration SYSCoDi.",
      });
    }

    // Si le poste tente de réutiliser une clé mémorisée alors qu'un AUTRE ordinateur s'est connecté entre-temps :
    // exiger la réimportation complète du fichier clé (.json) + code PIN (sans déconnecter l'autre poste).
    if (reusingStoredKey && phoneNormalized) {
      const existingSession = await getActivePartnerSessionDevice({
        keyId: ctx.keyId,
        phoneNormalized,
        aliasIdentifiers,
      });
      if (existingSession && existingSession.deviceId && deviceId && existingSession.deviceId !== deviceId) {
        await logPartnerAccess({
          appId: ctx.appId,
          appName: ctx.appName,
          keyId: ctx.keyId,
          keyPrefix: ctx.keyPrefix,
          partnerPhone: phoneNormalized,
          moduleKey: 'session',
          operation: 'connect',
          method: req.method,
          path: req.originalUrl,
          statusCode: 401,
          allowed: false,
          denialReason: 'Réutilisation clé mémorisée refusée : un autre ordinateur a ouvert une session',
          ipAddress: ctx.ip,
          durationMs: Date.now() - ctx.startedAt,
        });
        return res.status(401).json({
          code: 'DEVICE_REAUTH_REQUIRED',
          message: "Une connexion a été effectuée sur un autre ordinateur. Veuillez réimporter votre fichier clé (.json) et saisir votre code PIN pour reconnecter ce poste.",
        });
      }
    }

    if (ctx.requireDeviceApproval) {
      if (!deviceId) {
        return res.status(400).json({
          code: 'DEVICE_ID_REQUIRED',
          message: "Identifiant d'appareil requis pour cette clé API.",
        });
      }
      const { device, isNewPending } = await upsertPartnerDeviceCheck({
        keyId: ctx.keyId,
        phoneNormalized,
        aliasIdentifiers,
        deviceId,
        deviceLabel,
        ipAddress: ctx.ip,
        autoApprove: false,
      });

      if (device.status === 'blocked') {
        return res.status(403).json({
          code: 'DEVICE_BLOCKED',
          deviceStatus: 'blocked',
          message: "Cet appareil a été bloqué par l'administration SYSCoDi.",
        });
      }

      if (device.status !== 'approved') {
        if (isNewPending || body.notifyAdmin === true) {
          notifyAdminTelegramDevicePending({
            deviceRowId: device.id,
            appName: ctx.appName,
            keyLabel: ctx.keyLabel,
            keyPrefix: ctx.keyPrefix,
            phoneNormalized,
            deviceLabel: device.deviceLabel,
            ipAddress: ctx.ip,
          }).catch(() => {});
        }
        return res.status(403).json({
          code: 'DEVICE_APPROVAL_PENDING',
          deviceStatus: 'pending',
          deviceRowId: device.id,
          phoneNormalized,
          message: "Nouvel appareil détecté : en attente d'autorisation par l'administration SYSCoDi.",
        });
      }
    }

    let sessionToken: string | null = null;
    if (phoneNormalized) {
      sessionToken = await upsertSinglePartnerSession({
        keyId: ctx.keyId,
        phoneNormalized,
        aliasIdentifiers,
        deviceId: deviceId || null,
        deviceLabel,
        ipAddress: ctx.ip,
      });
    }

    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      partnerPhone: phoneNormalized || null,
      moduleKey: 'session',
      operation: 'connect',
      method: req.method,
      path: req.originalUrl,
      statusCode: 200,
      allowed: true,
      ipAddress: ctx.ip,
      durationMs: Date.now() - ctx.startedAt,
    });

    const matchedContact = phoneNormalized
      ? findPartnerContactByIdentifier(ctx.allowedContacts, phoneNormalized)
      : (ctx.allowedContacts.length === 1 ? ctx.allowedContacts[0] : null);

    res.json({
      ok: true,
      sessionToken,
      phoneNormalized: phoneNormalized || null,
      phoneRequired: phoneRestricted || ctx.requireDeviceApproval,
      deviceApprovalRequired: ctx.requireDeviceApproval,
      application: { id: ctx.appId, name: ctx.appName, clientType: ctx.clientType },
      contact: matchedContact
        ? {
            firstName: matchedContact.firstName || '',
            lastName: matchedContact.lastName || '',
            roleTitle: matchedContact.roleTitle || null,
            phone: matchedContact.phone || null,
            email: matchedContact.email || null,
          }
        : null,
      billingAccess: {
        allowed: ctx.canAccessData,
        code: ctx.billingAccess.code || null,
        message: ctx.billingAccess.message || null,
        hasPendingPayment: Boolean(ctx.pendingPaymentSummary),
        pendingPayment: ctx.pendingPaymentSummary,
      },
    });
  } catch (error) {
    console.error('[Partner API Gateway] session/connect error:', error);
    res.status(500).json({ code: 'SESSION_CONNECT_ERROR', message: "Impossible d'ouvrir la session partenaire" });
  }
});

// Déconnexion explicite du portail : supprime la session active uniquement si le jeton de session correspond
router.post('/session/disconnect', async (req: Request, res: Response) => {
  try {
    const ctx = await authenticatePartnerKey(req, res, {
      allowExpiredForBilling: true,
      skipSessionCheck: true,
    });
    if (!ctx) return;
    const rawPhone = req.body?.identifier || req.body?.phone || ctx.partnerPhone || '';
    const phoneNormalized = normalizePartnerPhone(rawPhone);
    const sessionToken = String(req.body?.sessionToken || ctx.partnerSessionToken || '').trim();
    if (!sessionToken) {
      return res.status(401).json({ ok: false, code: 'SESSION_REQUIRED', message: 'Jeton de session requis pour fermer la session.' });
    }
    if (phoneNormalized) {
      await deletePartnerSessionByToken({
        keyId: ctx.keyId,
        phoneNormalized,
        sessionToken,
      });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('[Partner API Gateway] session/disconnect error:', error);
    res.status(500).json({ ok: false });
  }
});

// Fermeture de fenêtre du portail : passe immédiatement Hors ligne uniquement si le jeton de session correspond
router.post('/session/offline', async (req: Request, res: Response) => {
  try {
    const ctx = await authenticatePartnerKey(req, res, {
      allowExpiredForBilling: true,
      skipSessionCheck: true,
    });
    if (!ctx) return;
    const rawPhone = req.body?.identifier || req.body?.phone || ctx.partnerPhone || '';
    const phoneNormalized = normalizePartnerPhone(rawPhone);
    const sessionToken = String(req.body?.sessionToken || ctx.partnerSessionToken || '').trim();
    if (!sessionToken) {
      return res.status(401).json({ ok: false, code: 'SESSION_REQUIRED', message: 'Jeton de session requis.' });
    }
    if (phoneNormalized) {
      await markPartnerSessionOffline({
        keyId: ctx.keyId,
        phoneNormalized,
        sessionToken,
      });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('[Partner API Gateway] session/offline error:', error);
    res.status(500).json({ ok: false });
  }
});

// Endpoint de découverte effectif : montre à l'application exactement ce à quoi elle a droit après intersection 3 niveaux
router.get('/catalog', async (req: Request, res: Response) => {
  const ctx = await authenticatePartnerKey(req, res);
  if (!ctx) return;

  const { user, tokenInvalid } = await resolveOptionalUserContext(req);
  if (tokenInvalid) {
    return res.status(401).json({ code: 'INVALID_USER_TOKEN', message: 'Jeton utilisateur invalide ou expiré' });
  }
  if (ctx.requireUserContext && !user) {
    return res.status(401).json({
      code: 'USER_CONTEXT_REQUIRED',
      message: "Cette application exige un contexte utilisateur connecté (Bearer JWT) pour calculer l'accès effectif",
    });
  }

  const dynamicCatalog = await getDynamicPartnerCatalog();
  const exposedModules = [];
  for (const mod of dynamicCatalog.modules) {
    if (!ctx.allowedDomains.includes(mod.domain)) continue;
    const perm = ctx.permissions[mod.key];
    if (!perm?.read) continue;

    let isSuperUser = false;
    if (user) {
      const userAccess = await checkUserEffectiveDomainAccess(user, mod.domain);
      if (!userAccess.ok) continue;
      isSuperUser = userAccess.isSuperAdmin;
    }

    const { allowedFields, blockedFields } = resolveEffectiveFields({
      moduleDef: mod,
      appModulePerm: perm,
      appRestrictions: ctx.appRestrictions,
      globalPolicy: ctx.policy,
      connectedUser: user,
      isSuperAdminUser: isSuperUser,
    });
    if (allowedFields.length === 0) continue;

    exposedModules.push({
      domain: mod.domain,
      module: mod.key,
      label: mod.label,
      operations: ['read'],
      allowedFields,
      blockedFields,
      attachmentFields: allowedFields.filter((k) => mod.fields.some((f) => f.key === k && f.type === 'attachment')),
      endpoint: `/api/partner/v1/data/${mod.key}`,
    });
  }

  await logPartnerAccess({
    appId: ctx.appId,
    appName: ctx.appName,
    keyId: ctx.keyId,
    keyPrefix: ctx.keyPrefix,
    partnerPhone: ctx.partnerPhone,
    userId: user?.id ? Number(user.id) : null,
    userRole: user?.role ? String(user.role) : null,
    moduleKey: 'catalog',
    operation: 'read',
    method: req.method,
    path: req.originalUrl,
    statusCode: 200,
    allowed: true,
    ipAddress: ctx.ip,
    durationMs: Date.now() - ctx.startedAt,
  });

  const matchedContact = ctx.partnerPhone
    ? findPartnerContactByIdentifier(ctx.allowedContacts, ctx.partnerPhone)
    : (ctx.allowedContacts.length === 1 ? ctx.allowedContacts[0] : null);

  res.json({
    application: { id: ctx.appId, name: ctx.appName, clientType: ctx.clientType },
    contact: matchedContact
      ? {
          firstName: matchedContact.firstName || '',
          lastName: matchedContact.lastName || '',
          roleTitle: matchedContact.roleTitle || null,
          phone: matchedContact.phone || null,
          email: matchedContact.email || null,
        }
      : null,
    intersectionModel: 'App ∩ User ∩ SuperAdminRestrictions',
    userContextActive: Boolean(user),
    modules: exposedModules,
  });
});

// Lecture filtrée sur 3 niveaux d'un module autorisé
router.get('/data/:moduleKey', async (req: Request, res: Response) => {
  const ctx = await authenticatePartnerKey(req, res);
  if (!ctx) return;

  const moduleKey = String(req.params.moduleKey || '').trim();
  const dynamicCatalog = await getDynamicPartnerCatalog();
  const mod = dynamicCatalog.modules.find((m) => m.key === moduleKey);
  if (!mod) {
    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      moduleKey,
      method: req.method,
      path: req.originalUrl,
      statusCode: 404,
      allowed: false,
      denialReason: 'Ressource inconnue dans le catalogue',
      ipAddress: ctx.ip,
      durationMs: Date.now() - ctx.startedAt,
    });
    return res.status(404).json({ code: 'UNKNOWN_MODULE', message: `Module '${moduleKey}' introuvable` });
  }

  const { user, tokenInvalid } = await resolveOptionalUserContext(req);
  if (tokenInvalid) {
    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      domain: mod.domain,
      moduleKey: mod.key,
      method: req.method,
      path: req.originalUrl,
      statusCode: 401,
      allowed: false,
      denialReason: 'Jeton utilisateur invalide',
      ipAddress: ctx.ip,
      durationMs: Date.now() - ctx.startedAt,
    });
    return res.status(401).json({ code: 'INVALID_USER_TOKEN', message: 'Jeton utilisateur invalide ou expiré' });
  }

  if (ctx.requireUserContext && !user) {
    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      domain: mod.domain,
      moduleKey: mod.key,
      method: req.method,
      path: req.originalUrl,
      statusCode: 401,
      allowed: false,
      denialReason: 'Contexte utilisateur connecté requis',
      ipAddress: ctx.ip,
      durationMs: Date.now() - ctx.startedAt,
    });
    return res.status(401).json({ code: 'USER_CONTEXT_REQUIRED', message: 'Authentification utilisateur requise pour cette application' });
  }

  // Niveau 1 : Domaine (Application)
  if (!ctx.allowedDomains.includes(mod.domain)) {
    const reason = `Niveau 1 refusé : domaine ${mod.domain} non autorisé pour l'application`;
    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      userId: user?.id ? Number(user.id) : null,
      userRole: user?.role ? String(user.role) : null,
      domain: mod.domain,
      moduleKey: mod.key,
      method: req.method,
      path: req.originalUrl,
      statusCode: 403,
      allowed: false,
      denialReason: reason,
      ipAddress: ctx.ip,
      durationMs: Date.now() - ctx.startedAt,
    });
    return res.status(403).json({ code: 'DOMAIN_FORBIDDEN', message: reason });
  }

  // Intersection Domaine avec Utilisateur connecté
  let isSuperAdminUser = false;
  if (user) {
    const userAccess = await checkUserEffectiveDomainAccess(user, mod.domain);
    if (!userAccess.ok) {
      await logPartnerAccess({
        appId: ctx.appId,
        appName: ctx.appName,
        keyId: ctx.keyId,
        keyPrefix: ctx.keyPrefix,
        userId: Number(user.id),
        userRole: String(user.role || ''),
        domain: mod.domain,
        moduleKey: mod.key,
        method: req.method,
        path: req.originalUrl,
        statusCode: 403,
        allowed: false,
        denialReason: userAccess.reason || 'Domaine utilisateur refusé',
        ipAddress: ctx.ip,
        durationMs: Date.now() - ctx.startedAt,
      });
      return res.status(403).json({ code: 'USER_DOMAIN_FORBIDDEN', message: userAccess.reason });
    }
    isSuperAdminUser = userAccess.isSuperAdmin;
  }

  // Niveau 2 : Module & opération
  const appModulePerm = ctx.permissions[mod.key];
  if (!appModulePerm?.read) {
    const reason = `Niveau 2 refusé : module ${mod.key} non autorisé pour l'application`;
    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      userId: user?.id ? Number(user.id) : null,
      userRole: user?.role ? String(user.role) : null,
      domain: mod.domain,
      moduleKey: mod.key,
      method: req.method,
      path: req.originalUrl,
      statusCode: 403,
      allowed: false,
      denialReason: reason,
      ipAddress: ctx.ip,
      durationMs: startedAtSafe(ctx.startedAt),
    });
    return res.status(403).json({ code: 'MODULE_FORBIDDEN', message: reason });
  }

  // Niveau 3 : Champs autorisés après intersection App ∩ User ∩ SuperAdmin
  const { allowedFields, blockedFields } = resolveEffectiveFields({
    moduleDef: mod,
    appModulePerm,
    appRestrictions: ctx.appRestrictions,
    globalPolicy: ctx.policy,
    connectedUser: user,
    isSuperAdminUser,
  });

  if (allowedFields.length === 0) {
    const reason = 'Niveau 3 refusé : aucun champ autorisé après application des restrictions';
    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      userId: user?.id ? Number(user.id) : null,
      userRole: user?.role ? String(user.role) : null,
      domain: mod.domain,
      moduleKey: mod.key,
      method: req.method,
      path: req.originalUrl,
      statusCode: 403,
      allowed: false,
      denialReason: reason,
      blockedFields,
      ipAddress: ctx.ip,
      durationMs: startedAtSafe(ctx.startedAt),
    });
    return res.status(403).json({ code: 'NO_ALLOWED_FIELDS', message: reason });
  }

  try {
    const limit = Math.max(1, Math.min(1000, Number(req.query.limit || 200)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const hunterUserScope =
      user && !isSuperAdminUser && String(user.role || '').toLowerCase() === 'hunter' && user.hunterId
        ? Number(user.hunterId)
        : null;

    let rawRows: any[] = [];
    let totalCount = 0;

    if (mod.key === 'permits') {
      const cntRows = extractRows(await db.execute(sql`
        SELECT COUNT(*)::int AS total FROM permits p
        ${hunterUserScope ? sql`WHERE p.hunter_id = ${hunterUserScope}` : sql``}
      `));
      totalCount = Number(cntRows[0]?.total || 0);
      rawRows = extractRows(await db.execute(sql`
        SELECT
          p.id,
          p.permit_number AS "permitNumber",
          p.status,
          p.type,
          p.category_id AS "categoryId",
          p.issue_date AS "issueDate",
          p.expiry_date AS "expiryDate",
          p.area,
          p.price,
          h.region AS "hunterRegion",
          h.departement AS "hunterDepartement",
          h.first_name AS "hunterFirstName",
          h.last_name AS "hunterLastName",
          h.id_number AS "idNumber",
          h.phone AS "phone"
        FROM permits p
        LEFT JOIN hunters h ON h.id = p.hunter_id
        ${hunterUserScope ? sql`WHERE p.hunter_id = ${hunterUserScope}` : sql``}
        ORDER BY p.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'declarations') {
      await ensureAiSpeciesTables().catch(() => {});
      // N'exposer aux partenaires QUE les prélèvements officiellement validés (exclure en attente, rejetés et signalements IA non arbitrés)
      const cntRows = extractRows(await db.execute(sql`
        WITH all_decl AS (
          SELECT ha.id
          FROM hunting_activities ha
          WHERE NOT EXISTS (
            SELECT 1 FROM prelevement_ai_analyses pa
            WHERE pa.record_source = 'activity'
              AND pa.record_id = ha.id
              AND pa.status = 'completed'
              AND pa.match_status = 'no_animal'
              AND COALESCE(pa.quarantine_cleared, false) = false
          )
          ${hunterUserScope ? sql`AND ha.hunter_id = ${hunterUserScope}` : sql``}
          UNION ALL
          SELECT de.id
          FROM declaration_especes de
          WHERE COALESCE(de.status, 'pending') = 'approved'
            AND NOT EXISTS (
              SELECT 1 FROM hunting_activities ha2 WHERE ha2.source_id = de.id
            )
            AND NOT EXISTS (
              SELECT 1 FROM prelevement_ai_analyses pa
              WHERE pa.record_source = 'declaration'
                AND pa.record_id = de.id
                AND pa.status = 'completed'
                AND pa.match_status = 'no_animal'
                AND COALESCE(pa.quarantine_cleared, false) = false
            )
          ${hunterUserScope ? sql`AND de.hunter_id = ${hunterUserScope}` : sql``}
        )
        SELECT COUNT(*)::int AS total FROM all_decl
      `));
      totalCount = Number(cntRows[0]?.total || 0);
      rawRows = extractRows(await db.execute(sql`
        WITH all_decl AS (
          SELECT
            ha.id,
            ha.activity_number AS "activityNumber",
            ha.permit_number AS "permitNumber",
            ha.species_name AS "speciesName",
            ha.scientific_name AS "scientificName",
            ha.sex,
            COALESCE(ha.quantity, 1) AS quantity,
            ha.region,
            ha.departement,
            COALESCE(ha.hunting_date, ha.created_at) AS "huntingDate",
            'approved'::text AS status,
            (ha.photo_data IS NOT NULL OR esp.id IS NOT NULL) AS "_hasPhoto",
            COALESCE(NULLIF(TRIM(ha.photo_name), ''), esp.photo_name, 'espece-' || COALESCE(esp.id::text, ha.id::text) || '.jpg') AS "_photoName",
            COALESCE(NULLIF(TRIM(ha.photo_mime), ''), esp.photo_mime, 'image/jpeg') AS "_photoMime",
            ('ha-' || ha.id::text) AS "_mediaRef",
            COALESCE(ha.hunting_date, ha.created_at) AS "_sortDate"
          FROM hunting_activities ha
          LEFT JOIN LATERAL (
            SELECT e.id, e.photo_name, e.photo_mime
            FROM especes e
            WHERE e.photo_data IS NOT NULL AND e.photo_data <> ''
              AND (
                (COALESCE(ha.species_id::text, '') ~ '^[0-9]+$' AND e.id = ha.species_id::int)
                OR (NULLIF(TRIM(ha.species_name), '') IS NOT NULL AND LOWER(TRIM(e.nom)) = LOWER(TRIM(ha.species_name)))
                OR (NULLIF(TRIM(ha.scientific_name), '') IS NOT NULL AND LOWER(TRIM(COALESCE(e.nom_scientifique, ''))) = LOWER(TRIM(ha.scientific_name)))
              )
            ORDER BY
              CASE WHEN (COALESCE(ha.species_id::text, '') ~ '^[0-9]+$' AND e.id = ha.species_id::int) THEN 0 ELSE 1 END,
              e.id ASC
            LIMIT 1
          ) esp ON TRUE
          WHERE NOT EXISTS (
            SELECT 1 FROM prelevement_ai_analyses pa
            WHERE pa.record_source = 'activity'
              AND pa.record_id = ha.id
              AND pa.status = 'completed'
              AND pa.match_status = 'no_animal'
              AND COALESCE(pa.quarantine_cleared, false) = false
          )
          ${hunterUserScope ? sql`AND ha.hunter_id = ${hunterUserScope}` : sql``}
          UNION ALL
          SELECT
            de.id,
            NULL::text AS "activityNumber",
            de.permit_number AS "permitNumber",
            de.nom_espece AS "speciesName",
            de.nom_scientifique AS "scientificName",
            de.sexe AS sex,
            COALESCE(de.quantity, 1) AS quantity,
            de.region,
            de.departement,
            de.created_at AS "huntingDate",
            'approved'::text AS status,
            (de.photo_data IS NOT NULL OR esp.id IS NOT NULL) AS "_hasPhoto",
            COALESCE(NULLIF(TRIM(de.photo_name), ''), esp.photo_name, 'espece-' || COALESCE(esp.id::text, de.id::text) || '.jpg') AS "_photoName",
            COALESCE(NULLIF(TRIM(de.photo_mime), ''), esp.photo_mime, 'image/jpeg') AS "_photoMime",
            ('de-' || de.id::text) AS "_mediaRef",
            de.created_at AS "_sortDate"
          FROM declaration_especes de
          LEFT JOIN LATERAL (
            SELECT e.id, e.photo_name, e.photo_mime
            FROM especes e
            WHERE e.photo_data IS NOT NULL AND e.photo_data <> ''
              AND (
                (COALESCE(de.espece_id::text, '') ~ '^[0-9]+$' AND e.id = de.espece_id::int)
                OR (NULLIF(TRIM(de.nom_espece), '') IS NOT NULL AND LOWER(TRIM(e.nom)) = LOWER(TRIM(de.nom_espece)))
                OR (NULLIF(TRIM(de.nom_scientifique), '') IS NOT NULL AND LOWER(TRIM(COALESCE(e.nom_scientifique, ''))) = LOWER(TRIM(de.nom_scientifique)))
              )
            ORDER BY
              CASE WHEN (COALESCE(de.espece_id::text, '') ~ '^[0-9]+$' AND e.id = de.espece_id::int) THEN 0 ELSE 1 END,
              e.id ASC
            LIMIT 1
          ) esp ON TRUE
          WHERE COALESCE(de.status, 'pending') = 'approved'
            AND NOT EXISTS (
              SELECT 1 FROM hunting_activities ha2 WHERE ha2.source_id = de.id
            )
            AND NOT EXISTS (
              SELECT 1 FROM prelevement_ai_analyses pa
              WHERE pa.record_source = 'declaration'
                AND pa.record_id = de.id
                AND pa.status = 'completed'
                AND pa.match_status = 'no_animal'
                AND COALESCE(pa.quarantine_cleared, false) = false
            )
          ${hunterUserScope ? sql`AND de.hunter_id = ${hunterUserScope}` : sql``}
        )
        SELECT
          id, "activityNumber", "permitNumber", "speciesName", "scientificName",
          sex, quantity, region, departement, "huntingDate", status,
          "_hasPhoto", "_photoName", "_photoMime", "_mediaRef"
        FROM all_decl
        ORDER BY "_sortDate" DESC NULLS LAST, id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'hunters') {
      const cntRows = extractRows(await db.execute(sql`
        SELECT COUNT(*)::int AS total FROM hunters h
        ${hunterUserScope ? sql`WHERE h.id = ${hunterUserScope}` : sql``}
      `));
      totalCount = Number(cntRows[0]?.total || 0);
      rawRows = extractRows(await db.execute(sql`
        SELECT
          h.id, h.category, h.nationality, h.region, h.departement,
          h.is_active AS "isActive",
          h.first_name AS "firstName",
          h.last_name AS "lastName",
          h.id_number AS "idNumber",
          h.phone, h.address,
          (ha.hunter_photo_data IS NOT NULL OR NULLIF(TRIM(h.photo), '') IS NOT NULL) AS "_hasPhoto",
          COALESCE(ha.hunter_photo_name, 'chasseur-' || h.id::text || '.jpg') AS "_photoName",
          COALESCE(ha.hunter_photo_mime, 'image/jpeg') AS "_photoMime",
          ('hu-' || h.id::text) AS "_mediaRef"
        FROM hunters h
        LEFT JOIN hunter_attachments ha ON ha.hunter_id = h.id
        ${hunterUserScope ? sql`WHERE h.id = ${hunterUserScope}` : sql``}
        ORDER BY h.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'species') {
      const cntRows = extractRows(await db.execute(sql`SELECT COUNT(*)::int AS total FROM especes`));
      totalCount = Number(cntRows[0]?.total || 0);
      rawRows = extractRows(await db.execute(sql`
        SELECT
          id, nom, nom_scientifique AS "nomScientifique", groupe,
          statut_protection AS "statutProtection", cites_annexe AS "citesAnnexe",
          quota, chassable, taxable,
          (photo_data IS NOT NULL OR NULLIF(TRIM(photo_url), '') IS NOT NULL) AS "_hasPhoto",
          COALESCE(photo_name, 'espece-' || id::text || '.jpg') AS "_photoName",
          COALESCE(photo_mime, 'image/jpeg') AS "_photoMime",
          ('sp-' || id::text) AS "_mediaRef"
        FROM especes
        ORDER BY nom ASC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'taxes') {
      const cntRows = extractRows(await db.execute(sql`
        SELECT COUNT(*)::int AS total FROM taxes
        ${hunterUserScope ? sql`WHERE hunter_id = ${hunterUserScope}` : sql``}
      `));
      totalCount = Number(cntRows[0]?.total || 0);
      rawRows = extractRows(await db.execute(sql`
        SELECT
          id,
          tax_number AS "taxNumber",
          animal_type AS "animalType",
          quantity,
          amount,
          COALESCE(external_hunter_region, issuer_service_snapshot) AS location,
          issue_date AS "issueDate"
        FROM taxes
        ${hunterUserScope ? sql`WHERE hunter_id = ${hunterUserScope}` : sql``}
        ORDER BY id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'alerts') {
      const cntRows = extractRows(await db.execute(sql`SELECT COUNT(*)::int AS total FROM alerts`));
      totalCount = Number(cntRows[0]?.total || 0);
      rawRows = extractRows(await db.execute(sql`
        SELECT
          id,
          nature AS type,
          title,
          NULL::text AS severity,
          CASE WHEN is_read THEN 'read' ELSE 'unread' END AS status,
          region,
          departement,
          commune,
          lat AS latitude,
          lon AS longitude,
          created_at AS "createdAt",
          (NULLIF(TRIM(image_path), '') IS NOT NULL) AS "_hasPhoto",
          COALESCE(image_name, 'alerte-' || id::text || '.jpg') AS "_photoName",
          COALESCE(image_mime, 'image/jpeg') AS "_photoMime",
          ('al-' || id::text) AS "_mediaRef"
        FROM alerts
        ORDER BY id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'infractions') {
      const cntRows = extractRows(await db.execute(sql`SELECT COUNT(*)::int AS total FROM infractions`));
      totalCount = Number(cntRows[0]?.total || 0);
      rawRows = extractRows(await db.execute(sql`
        SELECT
          i.id,
          pv.numero_pv AS "numeroPv",
          i.nature AS "natureInfraction",
          CASE WHEN i.numero_quittance IS NOT NULL THEN 'payee' ELSE 'en_cours' END AS statut,
          l.region,
          l.departement,
          i.montant_chiffre AS amende,
          i.date_infraction AS "dateInfraction",
          (i.photo_infraction IS NOT NULL) AS "_hasPhoto",
          ('infraction-' || i.id::text || '.jpg') AS "_photoName",
          'image/jpeg'::text AS "_photoMime",
          ('inf-' || i.id::text) AS "_mediaRef"
        FROM infractions i
        LEFT JOIN lieux l ON l.id = i.lieu_id
        LEFT JOIN proces_verbaux pv ON pv.infraction_id = i.id
        ORDER BY i.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'reboisement') {
      const cntRows = extractRows(await db.execute(sql`SELECT COUNT(*)::int AS total FROM reforestation_reports`));
      totalCount = Number(cntRows[0]?.total || 0);
      rawRows = extractRows(await db.execute(sql`
        SELECT
          id,
          CONCAT(period, ' - ', level) AS title,
          NULL::text AS essence,
          NULL::integer AS "nombrePlants",
          NULL::numeric AS "superficieHa",
          region,
          departement,
          status,
          created_at AS "createdAt"
        FROM reforestation_reports
        ORDER BY id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'territories') {
      const cntRows = extractRows(await db.execute(sql`SELECT COUNT(*)::int AS total FROM regions`));
      totalCount = Number(cntRows[0]?.total || 0);
      rawRows = extractRows(await db.execute(sql`
        SELECT
          id,
          code,
          nom,
          statut_chasse AS status
        FROM regions
        ORDER BY nom ASC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else {
      // Moteur SQL générique sécurisé pour toute table dynamique gouvernée (CITES, Produits Forestiers, nouveaux domaines)
      const targetTable = String(mod.tableName || '').split('/')[0].trim();
      const tblLower = targetTable.toLowerCase();
      if (!targetTable || FORBIDDEN_CATALOG_TABLES.has(tblLower)) {
        return res.status(403).json({ code: 'TABLE_FORBIDDEN', message: 'Table non autorisée par la politique de sécurité' });
      }
      const schemaTables = await inspectGovernableDbSchema();
      const verifiedTable = schemaTables.find((t) => t.tableName.toLowerCase() === tblLower);
      if (!verifiedTable) {
        return res.status(404).json({ code: 'TABLE_NOT_FOUND', message: `Table '${targetTable}' introuvable ou non exposable` });
      }
      const verifiedCols = new Map(verifiedTable.columns.map((c) => [c.column.toLowerCase(), c.column]));
      const selectParts = [];
      for (const fieldKey of allowedFields) {
        const fieldDef = mod.fields.find((f) => f.key === fieldKey);
        if (!fieldDef) continue;
        const colLower = String(fieldDef.column || '').toLowerCase();
        if (FORBIDDEN_CATALOG_COLUMNS.has(colLower)) continue;
        const exactCol = verifiedCols.get(colLower);
        if (!exactCol) continue;
        selectParts.push(sql`${sql.identifier(exactCol)} AS ${sql.identifier(fieldDef.key)}`);
      }
      if (selectParts.length === 0) {
        return res.status(403).json({ code: 'NO_ALLOWED_FIELDS', message: 'Aucune colonne valide exposable pour cette ressource' });
      }
      const hasIdCol = verifiedCols.has('id');
      const orderExpr = hasIdCol ? sql`ORDER BY ${sql.identifier('id')} DESC` : sql``;
      const cntRows = extractRows(await db.execute(sql`SELECT COUNT(*)::int AS total FROM ${sql.identifier(verifiedTable.tableName)}`));
      totalCount = Number(cntRows[0]?.total || 0);
      rawRows = extractRows(await db.execute(sql`
        SELECT ${sql.join(selectParts, sql`, `)}
        FROM ${sql.identifier(verifiedTable.tableName)}
        ${orderExpr}
        LIMIT ${limit} OFFSET ${offset}
      `));
    }

    // Filtrage strict au niveau 3 : ne retourner QUE allowedFields
    const allowedSet = new Set(allowedFields);
    const filteredData = rawRows.map((row) => {
      const item: Record<string, any> = {};
      for (const field of allowedFields) {
        if (!allowedSet.has(field)) continue;
        if (field === 'photo') {
          if (row._hasPhoto && row._mediaRef) {
            const ref = String(row._mediaRef);
            item.photo = {
              type: 'partner_media',
              module: mod.key,
              ref,
              url: `/api/partner/v1/media/${encodeURIComponent(mod.key)}/${encodeURIComponent(ref)}`,
              name: row._photoName || `${mod.key}-${ref}.jpg`,
              mime: row._photoMime || 'image/jpeg',
            };
          } else {
            item.photo = null;
          }
          continue;
        }
        item[field] = row[field] ?? null;
      }
      return item;
    });

    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      partnerPhone: ctx.partnerPhone,
      userId: user?.id ? Number(user.id) : null,
      userRole: user?.role ? String(user.role) : null,
      domain: mod.domain,
      moduleKey: mod.key,
      operation:
        String(req.query?.download || '') === '1' ||
        String(req.query?.export || '') === '1' ||
        Boolean(req.query?.format)
          ? 'download'
          : 'read',
      method: req.method,
      path: req.originalUrl,
      statusCode: 200,
      allowed: true,
      exposedFields: allowedFields,
      blockedFields,
      ipAddress: ctx.ip,
      durationMs: startedAtSafe(ctx.startedAt),
    });

    res.json({
      _meta: {
        domain: mod.domain,
        module: mod.key,
        count: filteredData.length,
        total: totalCount,
        limit,
        offset,
        hasMore: offset + filteredData.length < totalCount,
        exposedFields: allowedFields,
        blockedFields,
        userScoped: Boolean(hunterUserScope),
      },
      data: filteredData,
    });
  } catch (error) {
    console.error(`[Partner API Gateway] data query error (${mod.key}):`, error);
    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      userId: user?.id ? Number(user.id) : null,
      userRole: user?.role ? String(user.role) : null,
      domain: mod.domain,
      moduleKey: mod.key,
      method: req.method,
      path: req.originalUrl,
      statusCode: 500,
      allowed: false,
      denialReason: 'Erreur interne SQL',
      ipAddress: ctx.ip,
      durationMs: startedAtSafe(ctx.startedAt),
    });
    res.status(500).json({ code: 'PARTNER_QUERY_ERROR', message: 'Erreur lors de la lecture des données' });
  }
});

function detectImageMime(buf: Buffer, fallbackMime?: string | null): string {
  if (fallbackMime && typeof fallbackMime === 'string' && fallbackMime.includes('/')) {
    return fallbackMime.trim();
  }
  if (buf.length >= 4) {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
    if (buf.subarray(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
  }
  return 'image/jpeg';
}

// Lecture sécurisée d'une photo / pièce jointe autorisée pour un module (contrôle strict 3 niveaux + champ 'photo')
router.get('/media/:moduleKey/:recordRef', async (req: Request, res: Response) => {
  const ctx = await authenticatePartnerKey(req, res);
  if (!ctx) return;

  const moduleKey = String(req.params.moduleKey || '').trim();
  const recordRef = String(req.params.recordRef || '').trim();
  const mod = DATA_CATALOG.find((m) => m.key === moduleKey);
  if (!mod) {
    return res.status(404).json({ code: 'UNKNOWN_MODULE', message: `Module '${moduleKey}' introuvable` });
  }

  const { user, tokenInvalid } = await resolveOptionalUserContext(req);
  if (tokenInvalid) {
    return res.status(401).json({ code: 'INVALID_USER_TOKEN', message: 'Jeton utilisateur invalide ou expiré' });
  }
  if (ctx.requireUserContext && !user) {
    return res.status(401).json({ code: 'USER_CONTEXT_REQUIRED', message: 'Authentification utilisateur requise' });
  }

  if (!ctx.allowedDomains.includes(mod.domain)) {
    return res.status(403).json({ code: 'DOMAIN_FORBIDDEN', message: `Domaine ${mod.domain} non autorisé` });
  }

  let isSuperAdminUser = false;
  if (user) {
    const userAccess = await checkUserEffectiveDomainAccess(user, mod.domain);
    if (!userAccess.ok) {
      return res.status(403).json({ code: 'USER_DOMAIN_FORBIDDEN', message: userAccess.reason });
    }
    isSuperAdminUser = userAccess.isSuperAdmin;
  }

  const appModulePerm = ctx.permissions[mod.key];
  if (!appModulePerm?.read) {
    return res.status(403).json({ code: 'MODULE_FORBIDDEN', message: `Module ${mod.key} non autorisé` });
  }

  const { allowedFields, blockedFields } = resolveEffectiveFields({
    moduleDef: mod,
    appModulePerm,
    appRestrictions: ctx.appRestrictions,
    globalPolicy: ctx.policy,
    connectedUser: user,
    isSuperAdminUser,
  });

  if (!allowedFields.includes('photo')) {
    const reason = `Pièce jointe/photo non autorisée pour le module ${mod.key}`;
    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      partnerPhone: ctx.partnerPhone,
      userId: user?.id ? Number(user.id) : null,
      userRole: user?.role ? String(user.role) : null,
      domain: mod.domain,
      moduleKey: mod.key,
      operation: 'read',
      method: req.method,
      path: req.originalUrl,
      statusCode: 403,
      allowed: false,
      denialReason: reason,
      blockedFields,
      ipAddress: ctx.ip,
      durationMs: startedAtSafe(ctx.startedAt),
    });
    return res.status(403).json({ code: 'ATTACHMENT_FORBIDDEN', message: reason });
  }

  const refMatch = /^(ha|de|hu|sp|al|inf)-(\d+)$/.exec(recordRef);
  if (!refMatch) {
    return res.status(400).json({ code: 'INVALID_MEDIA_REF', message: 'Référence média invalide' });
  }
  const refPrefix = refMatch[1];
  const numericId = Number(refMatch[2]);
  const hunterUserScope =
    user && !isSuperAdminUser && String(user.role || '').toLowerCase() === 'hunter' && user.hunterId
      ? Number(user.hunterId)
      : null;

  try {
    let buffer: Buffer | null = null;
    let mime: string | null = null;
    let fileName = `${mod.key}-${recordRef}.jpg`;

    if (mod.key === 'declarations' && refPrefix === 'ha') {
      await ensureAiSpeciesTables().catch(() => {});
      const rows = extractRows(await db.execute(sql`
        SELECT ha.photo_data, ha.photo_mime, ha.photo_name, ha.hunter_id, ha.species_id, ha.species_name, ha.scientific_name, ha.source_type, ha.source_id
        FROM hunting_activities ha
        WHERE ha.id = ${numericId}
          AND NOT EXISTS (
            SELECT 1 FROM prelevement_ai_analyses pa
            WHERE pa.record_source = 'activity'
              AND pa.record_id = ha.id
              AND pa.status = 'completed'
              AND pa.match_status = 'no_animal'
              AND COALESCE(pa.quarantine_cleared, false) = false
          )
        ${hunterUserScope ? sql`AND ha.hunter_id = ${hunterUserScope}` : sql``}
        LIMIT 1
      `));
      const row = rows[0];
      if (row?.photo_data) {
        buffer = await resolveStoredBinary(row.photo_data);
        mime = row.photo_mime || null;
        if (row.photo_name) fileName = String(row.photo_name);
      }
      if ((!buffer || buffer.length === 0) && row?.source_type === 'guide_declaration' && row?.source_id != null) {
        const srcId = Number(row.source_id);
        if (Number.isFinite(srcId) && srcId > 0) {
          const deRows = extractRows(await db.execute(sql`
            SELECT photo_data, photo_mime, photo_name
            FROM declaration_especes
            WHERE id = ${srcId}
            LIMIT 1
          `));
          if (deRows[0]?.photo_data) {
            buffer = await resolveStoredBinary(deRows[0].photo_data);
            mime = deRows[0].photo_mime || null;
            if (deRows[0].photo_name) fileName = String(deRows[0].photo_name);
          }
        }
      }
      if ((!buffer || buffer.length === 0) && row) {
        const fallback = await resolveSpeciesDefaultPhoto({
          speciesId: row.species_id,
          speciesName: typeof row.species_name === 'string' ? row.species_name : null,
          scientificName: typeof row.scientific_name === 'string' ? row.scientific_name : null,
        });
        if (fallback) {
          buffer = fallback.binary;
          mime = fallback.mime;
          if (fallback.filename) fileName = fallback.filename;
        }
      }
    } else if (mod.key === 'declarations' && refPrefix === 'de') {
      await ensureAiSpeciesTables().catch(() => {});
      const rows = extractRows(await db.execute(sql`
        SELECT de.photo_data, de.photo_mime, de.photo_name, de.hunter_id, de.espece_id, de.nom_espece, de.nom_scientifique
        FROM declaration_especes de
        WHERE de.id = ${numericId}
          AND COALESCE(de.status, 'pending') = 'approved'
          AND NOT EXISTS (
            SELECT 1 FROM prelevement_ai_analyses pa
            WHERE pa.record_source = 'declaration'
              AND pa.record_id = de.id
              AND pa.status = 'completed'
              AND pa.match_status = 'no_animal'
              AND COALESCE(pa.quarantine_cleared, false) = false
          )
        ${hunterUserScope ? sql`AND de.hunter_id = ${hunterUserScope}` : sql``}
        LIMIT 1
      `));
      const row = rows[0];
      if (row?.photo_data) {
        buffer = await resolveStoredBinary(row.photo_data);
        mime = row.photo_mime || null;
        if (row.photo_name) fileName = String(row.photo_name);
      }
      if ((!buffer || buffer.length === 0) && row) {
        const fallback = await resolveSpeciesDefaultPhoto({
          speciesId: row.espece_id,
          speciesName: typeof row.nom_espece === 'string' ? row.nom_espece : null,
          scientificName: typeof row.nom_scientifique === 'string' ? row.nom_scientifique : null,
        });
        if (fallback) {
          buffer = fallback.binary;
          mime = fallback.mime;
          if (fallback.filename) fileName = fallback.filename;
        }
      }
    } else if (mod.key === 'species' && refPrefix === 'sp') {
      const rows = extractRows(await db.execute(sql`
        SELECT photo_data, photo_mime, photo_name, photo_url
        FROM especes
        WHERE id = ${numericId}
        LIMIT 1
      `));
      if (rows[0]?.photo_data) {
        buffer = await resolveStoredBinary(rows[0].photo_data);
        mime = rows[0].photo_mime || null;
        if (rows[0].photo_name) fileName = String(rows[0].photo_name);
      } else if (rows[0]?.photo_url) {
        const rawUrl = String(rows[0].photo_url).trim();
        buffer = await resolveStoredBinary(rawUrl);
        if (!buffer && rawUrl && !/^https?:\/\//i.test(rawUrl)) {
          const stored = await readMessageAttachment(rawUrl).catch(() => null);
          if (stored?.buffer && stored.buffer.length > 0) buffer = stored.buffer;
        }
        mime = rows[0].photo_mime || null;
        if (rows[0].photo_name) fileName = String(rows[0].photo_name);
      }
    } else if (mod.key === 'alerts' && refPrefix === 'al') {
      const rows = extractRows(await db.execute(sql`
        SELECT image_path, image_mime, image_name
        FROM alerts
        WHERE id = ${numericId}
        LIMIT 1
      `));
      const imagePath = rows[0]?.image_path ? String(rows[0].image_path).trim() : '';
      if (imagePath) {
        const stored = await readMessageAttachment(imagePath).catch(() => null);
        if (stored?.buffer && stored.buffer.length > 0) {
          buffer = stored.buffer;
        } else {
          buffer = await resolveStoredBinary(imagePath);
        }
        if (buffer && buffer.length > 0) {
          mime = rows[0].image_mime || null;
          if (rows[0].image_name) fileName = String(rows[0].image_name);
        }
      }
    } else if (mod.key === 'infractions' && refPrefix === 'inf') {
      const rows = extractRows(await db.execute(sql`
        SELECT photo_infraction
        FROM infractions
        WHERE id = ${numericId}
        LIMIT 1
      `));
      if (rows[0]?.photo_infraction) {
        buffer = await resolveStoredBinary(rows[0].photo_infraction);
        fileName = `infraction-${numericId}.jpg`;
      }
    } else if (mod.key === 'hunters' && refPrefix === 'hu') {
      if (hunterUserScope && hunterUserScope !== numericId) {
        return res.status(403).json({ code: 'HUNTER_SCOPE_FORBIDDEN', message: 'Accès limité à votre propre profil' });
      }
      const rows = extractRows(await db.execute(sql`
        SELECT ha.hunter_photo_data, ha.hunter_photo_mime, ha.hunter_photo_name, h.photo
        FROM hunters h
        LEFT JOIN hunter_attachments ha ON ha.hunter_id = h.id
        WHERE h.id = ${numericId}
        LIMIT 1
      `));
      if (rows[0]?.hunter_photo_data) {
        buffer = await resolveStoredBinary(rows[0].hunter_photo_data);
        mime = rows[0].hunter_photo_mime || null;
        if (rows[0].hunter_photo_name) fileName = String(rows[0].hunter_photo_name);
      } else if (rows[0]?.photo) {
        buffer = await resolveStoredBinary(rows[0].photo);
      }
    } else {
      return res.status(400).json({ code: 'MEDIA_REF_MISMATCH', message: 'Référence média incompatible avec ce module' });
    }

    if (!buffer || buffer.length === 0) {
      return res.status(404).json({ code: 'MEDIA_NOT_FOUND', message: 'Aucune photo/pièce jointe disponible pour cet enregistrement' });
    }

    const finalMime = detectImageMime(buffer, mime);
    const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');

    res.setHeader('Content-Type', finalMime);
    res.setHeader('Content-Disposition', `inline; filename="${safeFileName}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    const isExplicitDownload = String(req.query.download || '') === '1';
    logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      partnerPhone: ctx.partnerPhone,
      userId: user?.id ? Number(user.id) : null,
      userRole: user?.role ? String(user.role) : null,
      domain: mod.domain,
      moduleKey: mod.key,
      operation: isExplicitDownload ? 'download' : 'media_view',
      method: req.method,
      path: req.originalUrl,
      statusCode: 200,
      allowed: true,
      ipAddress: ctx.ip,
      durationMs: startedAtSafe(ctx.startedAt),
    }).catch(() => {});
    res.send(buffer);
  } catch (error) {
    console.error(`[Partner API Gateway] media error (${mod.key}/${recordRef}):`, error);
    res.status(500).json({ code: 'PARTNER_MEDIA_ERROR', message: 'Impossible de charger la pièce jointe' });
  }
});

// Enregistrement explicite d'un téléchargement / export client-side effectué depuis le portail partenaire
router.post('/events/download', async (req: Request, res: Response) => {
  try {
    const ctx = await authenticatePartnerKey(req, res);
    if (!ctx) return;
    const body = req.body || {};
    const moduleKey = String(body.moduleKey || body.table || 'export').trim().slice(0, 64) || 'export';
    const format = String(body.format || 'csv').trim().toLowerCase().slice(0, 16) || 'csv';
    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      partnerPhone: ctx.partnerPhone,
      moduleKey,
      operation: 'download',
      method: req.method,
      path: `${req.originalUrl}?format=${encodeURIComponent(format)}`,
      statusCode: 200,
      allowed: true,
      ipAddress: ctx.ip,
      durationMs: Date.now() - ctx.startedAt,
    });
    res.json({ ok: true });
  } catch (error) {
    console.error('[Partner API Gateway] track download error:', error);
    res.status(500).json({ message: 'Impossible de journaliser le téléchargement' });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// MESSAGERIE PARTENAIRE <-> ADMINISTRATION SYSCoDi (RELAYÉE EN TEMPS RÉEL SUR TELEGRAM)
// ════════════════════════════════════════════════════════════════════════════
router.get('/messages', async (req: Request, res: Response) => {
  try {
    const ctx = await authenticatePartnerKey(req, res, { allowExpiredForBilling: true });
    if (!ctx) return;

    const partnerIdentifier = ctx.partnerPhone || `key:${ctx.keyId}`;
    const rows = extractRows(await db.execute(sql`
      SELECT id, sender_type, message_text, read_by_partner, created_at
      FROM api_partner_messages
      WHERE key_id = ${ctx.keyId}
        AND partner_identifier = ${partnerIdentifier}
      ORDER BY created_at ASC, id ASC
      LIMIT 150
    `));

    const messages = rows.map((r) => ({
      id: Number(r.id),
      senderType: String(r.sender_type || 'partner') as 'partner' | 'admin',
      text: String(r.message_text || ''),
      readByPartner: Boolean(r.read_by_partner),
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    }));
    const unreadCount = messages.filter((m) => m.senderType === 'admin' && !m.readByPartner).length;

    res.json({ ok: true, messages, unreadCount });
  } catch (error) {
    console.error('[Partner Messages] list error:', error);
    res.status(500).json({ code: 'PARTNER_MESSAGES_ERROR', message: 'Impossible de charger les messages' });
  }
});

router.post('/messages', async (req: Request, res: Response) => {
  try {
    const ctx = await authenticatePartnerKey(req, res, { allowExpiredForBilling: true });
    if (!ctx) return;

    const text = String(req.body?.text || req.body?.message || '').trim();
    if (!text) {
      return res.status(400).json({ code: 'EMPTY_MESSAGE', message: 'Veuillez saisir un message.' });
    }
    if (text.length > 2000) {
      return res.status(400).json({ code: 'MESSAGE_TOO_LONG', message: 'Message trop long (2000 caractères max).' });
    }

    const partnerIdentifier = ctx.partnerPhone || `key:${ctx.keyId}`;
    const matchedContact = ctx.partnerPhone
      ? findPartnerContactByIdentifier(ctx.allowedContacts, ctx.partnerPhone)
      : (ctx.allowedContacts.length === 1 ? ctx.allowedContacts[0] : null);
    const partnerName = matchedContact
      ? [matchedContact.firstName, matchedContact.lastName].filter(Boolean).join(' ').trim()
      : '';

    const inserted = extractRows(await db.execute(sql`
      INSERT INTO api_partner_messages (
        app_id, key_id, partner_identifier, partner_name,
        sender_type, message_text, read_by_partner
      ) VALUES (
        ${ctx.appId},
        ${ctx.keyId},
        ${partnerIdentifier},
        ${partnerName || null},
        'partner',
        ${text},
        TRUE
      )
      RETURNING id, sender_type, message_text, read_by_partner, created_at
    `));
    const row = inserted[0];

    const tgMessageId = await notifyAdminTelegramPartnerMessage({
      appName: ctx.appName,
      keyLabel: ctx.keyLabel,
      partnerName,
      partnerIdentifier,
      messageText: text,
    });

    if (tgMessageId && row?.id) {
      await db.execute(sql`
        UPDATE api_partner_messages
        SET telegram_message_id = ${tgMessageId}
        WHERE id = ${Number(row.id)}
      `).catch(() => {});
    }

    res.status(201).json({
      ok: true,
      telegramDelivered: Boolean(tgMessageId),
      message: {
        id: Number(row?.id || 0),
        senderType: 'partner',
        text: String(row?.message_text || text),
        readByPartner: true,
        createdAt: row?.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
      },
    });
  } catch (error) {
    console.error('[Partner Messages] send error:', error);
    res.status(500).json({ code: 'PARTNER_MESSAGE_SEND_ERROR', message: "Impossible d'envoyer le message" });
  }
});

router.post('/messages/read', async (req: Request, res: Response) => {
  try {
    const ctx = await authenticatePartnerKey(req, res, { allowExpiredForBilling: true });
    if (!ctx) return;

    const partnerIdentifier = ctx.partnerPhone || `key:${ctx.keyId}`;
    await db.execute(sql`
      UPDATE api_partner_messages
      SET read_by_partner = TRUE
      WHERE key_id = ${ctx.keyId}
        AND partner_identifier = ${partnerIdentifier}
        AND sender_type = 'admin'
        AND read_by_partner = FALSE
    `);
    res.json({ ok: true });
  } catch (error) {
    console.error('[Partner Messages] mark read error:', error);
    res.status(500).json({ ok: false });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// ABONNEMENTS & PAIEMENTS PARTENAIRES (Wave & PI-SPI : lien, alias, carte QR)
// Accessibles avec la même X-API-Key même si la clé est expirée (sauf révoquée)
// ════════════════════════════════════════════════════════════════════════════

// Image QR publique Wave ou PI-SPI (pour affichage direct <img src="..."> sur le portail partenaire)
router.get('/billing/qr/:provider', async (req: Request, res: Response) => {
  try {
    await ensurePartnerBillingTables();
    const provider = String(req.params.provider || '').trim().toLowerCase();
    if (!isValidPaymentProvider(provider)) {
      return res.status(404).json({ code: 'UNKNOWN_PROVIDER', message: 'Moyen de paiement inconnu' });
    }
    const rows = extractRows(await db.execute(sql`
      SELECT qr_image_data, qr_image_mime, is_enabled
      FROM api_payment_methods
      WHERE provider = ${provider}
      LIMIT 1
    `));
    if (rows.length === 0 || !rows[0].qr_image_data) {
      return res.status(404).json({ code: 'QR_NOT_CONFIGURED', message: 'Aucune carte QR configurée pour ce moyen de paiement' });
    }
    const buf = Buffer.from(String(rows[0].qr_image_data), 'base64');
    res.setHeader('Content-Type', String(rows[0].qr_image_mime || 'image/png'));
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(buf);
  } catch (error) {
    console.error('[Partner Billing] qr image error:', error);
    res.status(500).json({ code: 'QR_READ_ERROR', message: 'Impossible de charger la carte QR' });
  }
});

// Statut d'abonnement de la clé + formules actives + moyens de paiement Wave/PI-SPI (liens, alias, QR)
router.get('/billing/status', async (req: Request, res: Response) => {
  try {
    const ctx = await authenticatePartnerKey(req, res, { allowExpiredForBilling: true });
    if (!ctx) return;
    const [plans, methods, recentRows] = await Promise.all([
      listPartnerPlans(true),
      listPaymentMethods(true),
      db.execute(sql`
        SELECT
          id, plan_code, plan_name, duration_months, provider, verification_mode,
          expected_amount_xof, paid_amount_xof, currency, transaction_ref,
          sender_account, status, rejection_reason,
          applied_expires_from, applied_expires_to, created_at, reviewed_at
        FROM api_partner_payments
        WHERE key_id = ${ctx.keyId}
        ORDER BY created_at DESC, id DESC
        LIMIT 10
      `),
    ]);

    const plansWithCheckout = plans.map((plan) => ({
      ...plan,
      checkoutOptions: methods.map((m) =>
        getPaymentProviderAdapter(m.provider).buildCheckout(m, plan.code, plan.amountXof)
      ),
    }));

    const paymentMethodsSummary = methods.map((m) =>
      getPaymentProviderAdapter(m.provider).buildCheckout(m)
    );

    const isExpired = Boolean(ctx.expiresAt && new Date(ctx.expiresAt).getTime() <= Date.now());
    const recentPayments = extractRows(recentRows).map((r) => ({
      id: Number(r.id),
      planCode: String(r.plan_code),
      planName: String(r.plan_name),
      durationMonths: Number(r.duration_months),
      provider: String(r.provider),
      verificationMode: String(r.verification_mode),
      expectedAmountXof: Number(r.expected_amount_xof),
      paidAmountXof: r.paid_amount_xof != null ? Number(r.paid_amount_xof) : null,
      currency: String(r.currency || 'XOF'),
      transactionRef: r.transaction_ref ? String(r.transaction_ref) : null,
      senderAccount: r.sender_account ? String(r.sender_account) : null,
      status: String(r.status),
      rejectionReason: r.rejection_reason
        ? String(r.rejection_reason)
            .replace(/\s*\([^)]*telegram[^)]*\)/gi, '')
            .replace(/\s*(?:via|par|sur)\s+telegram\b/gi, '')
            .trim() || "Paiement non confirmé par l'administration."
        : null,
      appliedExpiresFrom: r.applied_expires_from,
      appliedExpiresTo: r.applied_expires_to,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at,
    }));

    const pendingPayment = recentPayments.find((p) => p.status === 'pending_review') || null;
    const lastRejectedPayment = !pendingPayment
      ? (recentPayments.find((p) => p.status === 'rejected') || null)
      : null;
    const hasPendingPayment = Boolean(pendingPayment);
    const canSubmitPayment = !hasPendingPayment && ctx.subscriptionStatus !== 'suspended';

    let uiStatus: 'active' | 'pending_validation' | 'payment_required' | 'expired' | 'suspended' = 'active';
    let statusMessage = 'Votre clé API est active.';
    if (ctx.subscriptionStatus === 'suspended') {
      uiStatus = 'suspended';
      statusMessage = "L'abonnement lié à cette clé API est suspendu. Veuillez contacter l'administration.";
    } else if (hasPendingPayment) {
      uiStatus = 'pending_validation';
      statusMessage = "Votre paiement est déjà enregistré et en attente de validation par l'administration. Merci de ne pas repayer.";
    } else if (ctx.billingMode === 'paid' && !ctx.canAccessData) {
      uiStatus = isExpired || ctx.subscriptionStatus === 'expired' ? 'expired' : 'payment_required';
      statusMessage =
        uiStatus === 'expired'
          ? 'Votre abonnement API a expiré.'
          : 'Abonnement en attente de règlement ou de validation.';
    }

    res.json({
      hasPendingPayment,
      canSubmitPayment,
      uiStatus,
      statusMessage,
      pendingPayment,
      lastRejectedPayment,
      key: {
        id: ctx.keyId,
        appId: ctx.appId,
        appName: ctx.appName,
        label: ctx.keyLabel,
        keyPrefix: ctx.keyPrefix,
        billingMode: ctx.billingMode,
        subscriptionStatus: ctx.subscriptionStatus,
        currentPlanCode: ctx.currentPlanCode,
        expiresAt: ctx.expiresAt,
        isExpired,
        lastPaidAt: ctx.lastPaidAt,
        canAccessData: ctx.canAccessData,
        hasPendingPayment,
        canSubmitPayment,
        uiStatus,
        statusMessage,
        partnerPhone: ctx.partnerPhone,
        phoneRestricted: ctx.allowedPhones.length > 0,
        requireDeviceApproval: ctx.requireDeviceApproval,
      },
      plans: plansWithCheckout,
      paymentMethods: paymentMethodsSummary,
      recentPayments,
    });
  } catch (error) {
    console.error('[Partner Billing] status error:', error);
    res.status(500).json({ code: 'BILLING_STATUS_ERROR', message: "Impossible de charger le statut d'abonnement" });
  }
});

// Soumission d'une preuve / référence de transaction Wave ou PI-SPI par le portail partenaire
router.post('/billing/proofs', async (req: Request, res: Response) => {
  try {
    const ctx = await authenticatePartnerKey(req, res, { allowExpiredForBilling: true });
    if (!ctx) return;
    const body = req.body || {};
    const planCode = String(body.planCode || '').trim();
    const providerRaw = String(body.provider || '').trim().toLowerCase();
    const transactionRef = String(body.transactionRef || '').trim();
    const fallbackSender = ctx.partnerPhone && !isPartnerEmail(ctx.partnerPhone) ? ctx.partnerPhone : '';
    const rawSender = String(body.senderAccount || body.phone || fallbackSender).trim();
    const senderAccount = normalizePartnerPhone(rawSender) || rawSender;
    const partnerNote = String(body.note || body.partnerNote || '').trim();

    if (!isValidPaymentProvider(providerRaw)) {
      return res.status(400).json({ code: 'INVALID_PROVIDER', message: 'Moyen de paiement invalide (wave, orange_money, tigo ou pispi).' });
    }
    const provider = providerRaw as PaymentProviderCode;

    if (!planCode) {
      return res.status(400).json({ code: 'PLAN_REQUIRED', message: "Veuillez choisir une formule d'abonnement." });
    }

    let proofImageData: string | null = null;
    let proofImageMime: string | null = null;
    if (body.proofImageBase64) {
      try {
        const validated = validateBase64Image(body.proofImageBase64, body.proofImageMime, 4 * 1024 * 1024);
        proofImageData = validated.base64;
        proofImageMime = validated.mime;
      } catch (imgErr: any) {
        return res.status(400).json({ code: 'INVALID_PROOF_IMAGE', message: imgErr?.message || 'Capture invalide' });
      }
    }

    if (!transactionRef && !proofImageData && !senderAccount) {
      return res.status(400).json({
        code: 'PROOF_REQUIRED',
        message: 'Veuillez renseigner la référence de transaction (ID), le numéro/compte émetteur ou joindre une capture du reçu.',
      });
    }

    const planRows = extractRows(await db.execute(sql`
      SELECT * FROM api_partner_plans WHERE code = ${planCode} AND is_active = TRUE LIMIT 1
    `));
    if (planRows.length === 0) {
      return res.status(404).json({ code: 'PLAN_NOT_FOUND', message: "Formule d'abonnement introuvable ou inactive." });
    }
    const plan = planRows[0];

    const methodRows = extractRows(await db.execute(sql`
      SELECT * FROM api_payment_methods WHERE provider = ${provider} AND is_enabled = TRUE LIMIT 1
    `));
    if (methodRows.length === 0) {
      return res.status(400).json({ code: 'PROVIDER_DISABLED', message: 'Ce moyen de paiement est momentanément désactivé.' });
    }

    // Empêcher l'envoi d'une deuxième demande tant qu'une preuve est déjà en attente de validation sur cette clé
    const existingPendingRows = extractRows(await db.execute(sql`
      SELECT id, plan_code, plan_name, duration_months, provider, expected_amount_xof, currency, transaction_ref, sender_account, status, created_at
      FROM api_partner_payments
      WHERE key_id = ${ctx.keyId} AND status = 'pending_review'
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    `));
    if (existingPendingRows.length > 0) {
      const ep = existingPendingRows[0];
      return res.status(409).json({
        code: 'PENDING_PAYMENT_EXISTS',
        hasPendingPayment: true,
        canSubmitPayment: false,
        message: "Un paiement est déjà en attente de validation pour cette clé. Merci de ne pas repayer.",
        pendingPayment: {
          id: Number(ep.id),
          planCode: String(ep.plan_code),
          planName: String(ep.plan_name),
          durationMonths: Number(ep.duration_months),
          provider: String(ep.provider),
          expectedAmountXof: Number(ep.expected_amount_xof),
          currency: String(ep.currency || 'XOF'),
          transactionRef: ep.transaction_ref ? String(ep.transaction_ref) : null,
          senderAccount: ep.sender_account ? String(ep.sender_account) : null,
          status: String(ep.status),
          createdAt: ep.created_at,
        },
      });
    }

    // Vérification explicite anti-réutilisation de référence Wave / PI-SPI (avant même la contrainte UNIQUE SQL)
    if (transactionRef) {
      const dupRows = extractRows(await db.execute(sql`
        SELECT id FROM api_partner_payments
        WHERE provider = ${provider}
          AND LOWER(BTRIM(transaction_ref)) = LOWER(BTRIM(${transactionRef}))
          AND status IN ('pending_review', 'approved')
        LIMIT 1
      `));
      if (dupRows.length > 0) {
        return res.status(409).json({
          code: 'DUPLICATE_TRANSACTION_REF',
          message: 'Cette référence de transaction a déjà été utilisée.',
        });
      }
    }

    const inserted = extractRows(await db.execute(sql`
      INSERT INTO api_partner_payments (
        key_id, app_id, plan_code, plan_name, duration_months,
        provider, verification_mode, expected_amount_xof, currency,
        transaction_ref, sender_account, proof_image_data, proof_image_mime,
        partner_note, status, created_at, updated_at
      ) VALUES (
        ${ctx.keyId},
        ${ctx.appId},
        ${String(plan.code)},
        ${String(plan.name)},
        ${Number(plan.duration_months)},
        ${provider},
        'manual_proof',
        ${Number(plan.amount_xof)},
        ${String(plan.currency || 'XOF')},
        ${transactionRef || null},
        ${senderAccount || null},
        ${proofImageData},
        ${proofImageMime},
        ${partnerNote || null},
        'pending_review',
        NOW(),
        NOW()
      )
      RETURNING id, plan_code, plan_name, duration_months, provider, expected_amount_xof, currency, transaction_ref, status, created_at
    `));

    const created = inserted[0];

    // Notification Telegram privée SuperAdmin (100 % invisible pour le client)
    const phoneAuthorized =
      ctx.allowedPhones.length > 0 && senderAccount
        ? isPhoneInAllowedList(senderAccount, ctx.allowedPhones)
        : null;
    notifyAdminTelegramPaymentPending({
      paymentId: Number(created.id),
      appName: ctx.appName,
      keyLabel: ctx.keyLabel,
      keyPrefix: ctx.keyPrefix,
      planName: String(created.plan_name),
      durationMonths: Number(created.duration_months),
      amountXof: Number(created.expected_amount_xof),
      provider: String(created.provider),
      senderPhone: senderAccount || ctx.partnerPhone || null,
      phoneAuthorized,
      transactionRef: created.transaction_ref ? String(created.transaction_ref) : null,
      proofImageBase64: proofImageData,
      proofImageMime: proofImageMime,
    }).catch(() => {});

    res.status(201).json({
      ok: true,
      hasPendingPayment: true,
      canSubmitPayment: false,
      uiStatus: 'pending_validation',
      message: "Paiement enregistré et placé en attente de validation par l'administration. Merci de ne pas repayer : votre même clé API sera prolongée dès validation.",
      payment: {
        id: Number(created.id),
        planCode: String(created.plan_code),
        planName: String(created.plan_name),
        durationMonths: Number(created.duration_months),
        provider: String(created.provider),
        expectedAmountXof: Number(created.expected_amount_xof),
        currency: String(created.currency || 'XOF'),
        transactionRef: created.transaction_ref ? String(created.transaction_ref) : null,
        senderAccount: senderAccount || null,
        status: String(created.status),
        createdAt: created.created_at,
      },
    });
  } catch (error: any) {
    if (error?.code === '23505' || error?.cause?.code === '23505') {
      return res.status(409).json({
        code: 'DUPLICATE_TRANSACTION_REF',
        message: 'Cette référence de transaction a déjà été utilisée.',
      });
    }
    console.error('[Partner Billing] submit proof error:', error);
    res.status(500).json({ code: 'PROOF_SUBMIT_ERROR', message: 'Erreur lors de la soumission de la preuve de paiement' });
  }
});

// Webhook privé Telegram SuperAdmin (Option B : validation/rejet paiement & autorisation d'appareil en 1 clic)
router.post('/webhooks/telegram', async (req: Request, res: Response) => {
  try {
    await Promise.all([ensurePartnerBillingTables(), ensurePartnerAccessControlTables()]);
    const cfg = await getPartnerTelegramConfig();
    if (!cfg.enabled || !cfg.webhookSecret) {
      return res.status(404).json({ ok: false });
    }

    const receivedSecret = req.headers['x-telegram-bot-api-secret-token'];
    if (!verifyTelegramSecretHeader(cfg.webhookSecret, receivedSecret)) {
      return res.status(401).json({ ok: false });
    }

    const update = req.body || {};

    // Réponse texte de l'administrateur depuis Telegram vers un message partenaire (via "Répondre" / Reply)
    if (update.message && typeof update.message === 'object') {
      const incoming = update.message;
      const msgChatId = String(incoming.chat?.id ?? incoming.from?.id ?? '').trim();
      const replyText = String(incoming.text || incoming.caption || '').trim();
      if (msgChatId && msgChatId === String(cfg.adminChatId).trim() && replyText && !replyText.startsWith('/')) {
        const replyToId = Number(incoming.reply_to_message?.message_id || 0);
        if (replyToId > 0) {
          const refRows = extractRows(await db.execute(sql`
            SELECT m.app_id, m.key_id, m.partner_identifier, m.partner_name, a.name AS app_name
            FROM api_partner_messages m
            LEFT JOIN api_partner_apps a ON a.id = m.app_id
            WHERE m.telegram_message_id = ${replyToId}
            LIMIT 1
          `));
          if (refRows.length > 0) {
            const target = refRows[0];
            const incomingMsgId = Number(incoming.message_id || 0) || null;
            const ackId = await sendTelegramPlainNotification({
              botToken: cfg.botToken,
              chatId: msgChatId,
              replyToMessageId: incomingMsgId || undefined,
              text: `✅ Réponse transmise à <b>${escapeTelegramHtml(target.partner_name || target.partner_identifier)}</b> (${escapeTelegramHtml(target.app_name || 'Partenaire')}).`,
            });
            await db.execute(sql`
              INSERT INTO api_partner_messages (
                app_id, key_id, partner_identifier, partner_name,
                sender_type, message_text, telegram_message_id, read_by_partner
              ) VALUES (
                ${Number(target.app_id)},
                ${Number(target.key_id)},
                ${String(target.partner_identifier)},
                ${target.partner_name ? String(target.partner_name) : null},
                'admin',
                ${replyText.slice(0, 2000)},
                ${ackId ?? incomingMsgId},
                FALSE
              )
            `);
          }
        } else {
          await sendTelegramPlainNotification({
            botToken: cfg.botToken,
            chatId: msgChatId,
            replyToMessageId: Number(incoming.message_id || 0) || undefined,
            text: `ℹ️ Pour répondre à un partenaire dans son portail, faites <b>Répondre</b> (Reply) directement sur son message.`,
          });
        }
      }
      return res.status(200).json({ ok: true });
    }

    const callback = update.callback_query;
    if (!callback) {
      return res.status(200).json({ ok: true });
    }

    const chatId = String(callback.message?.chat?.id ?? callback.from?.id ?? '').trim();
    if (!chatId || chatId !== String(cfg.adminChatId).trim()) {
      await answerTelegramCallback({
        botToken: cfg.botToken,
        callbackQueryId: String(callback.id),
        text: 'Action non autorisée pour ce compte Telegram.',
        showAlert: true,
      });
      return res.status(200).json({ ok: true });
    }

    const dataStr = String(callback.data || '').trim();
    const messageId = Number(callback.message?.message_id || 0);
    const hasPhoto = Array.isArray(callback.message?.photo) && callback.message.photo.length > 0;
    const originalText = escapeTelegramHtml(
      hasPhoto ? (callback.message?.caption || '') : (callback.message?.text || '')
    );

    const payOkMatch = /^pay_ok:(\d+)$/.exec(dataStr);
    const payNoMatch = /^pay_no:(\d+)$/.exec(dataStr);
    const devOkMatch = /^dev_ok:(\d+)$/.exec(dataStr);
    const devNoMatch = /^dev_no:(\d+)$/.exec(dataStr);

    if (payOkMatch) {
      const paymentId = Number(payOkMatch[1]);
      try {
        const result = await approvePartnerPaymentAndExtendKey({
          paymentId,
          reviewerUserId: null,
          verificationMode: 'manual_proof',
        });
        const expStr = result.appliedExpiresTo
          ? new Date(result.appliedExpiresTo).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
          : '-';
        await answerTelegramCallback({
          botToken: cfg.botToken,
          callbackQueryId: String(callback.id),
          text: `Paiement #${paymentId} validé - clé prolongée jusqu'au ${expStr}.`,
        });
        if (messageId > 0) {
          await updateTelegramCallbackMessage({
            botToken: cfg.botToken,
            chatId,
            messageId,
            hasPhoto,
            originalText,
            statusFooter: `<b>VALIDÉ</b> (clé active jusqu'au ${escapeTelegramHtml(expStr)})`,
          });
        }
      } catch (err: any) {
        const code = String(err?.message || '');
        const friendly =
          code === 'PAYMENT_ALREADY_APPROVED'
            ? 'Déjà validé.'
            : code === 'PAYMENT_ALREADY_REJECTED'
              ? 'Ce paiement a déjà été rejeté.'
              : 'Impossible de valider ce paiement.';
        await answerTelegramCallback({
          botToken: cfg.botToken,
          callbackQueryId: String(callback.id),
          text: friendly,
          showAlert: true,
        });
      }
      return res.status(200).json({ ok: true });
    }

    if (payNoMatch) {
      const paymentId = Number(payNoMatch[1]);
      const rows = extractRows(await db.execute(sql`
        UPDATE api_partner_payments
        SET
          status = 'rejected',
          rejection_reason = 'Paiement non confirmé par l''administration. Veuillez vérifier votre transaction et réessayer.',
          reviewed_at = NOW(),
          updated_at = NOW()
        WHERE id = ${paymentId} AND status = 'pending_review'
        RETURNING id
      `));
      if (rows.length > 0) {
        await answerTelegramCallback({
          botToken: cfg.botToken,
          callbackQueryId: String(callback.id),
          text: `Paiement #${paymentId} rejeté. Le partenaire peut soumettre à nouveau.`,
        });
        if (messageId > 0) {
          await updateTelegramCallbackMessage({
            botToken: cfg.botToken,
            chatId,
            messageId,
            hasPhoto,
            originalText,
            statusFooter: `<b>REJETÉ</b>`,
          });
        }
      } else {
        await answerTelegramCallback({
          botToken: cfg.botToken,
          callbackQueryId: String(callback.id),
          text: 'Paiement déjà traité ou introuvable.',
          showAlert: true,
        });
      }
      return res.status(200).json({ ok: true });
    }

    if (devOkMatch || devNoMatch) {
      const deviceRowId = Number((devOkMatch || devNoMatch)![1]);
      const nextStatus = devOkMatch ? 'approved' : 'blocked';
      const updated = await updatePartnerDeviceStatus({
        deviceRowId,
        status: nextStatus,
        actor: 'administration',
      });
      if (updated) {
        await answerTelegramCallback({
          botToken: cfg.botToken,
          callbackQueryId: String(callback.id),
          text: nextStatus === 'approved' ? 'Poste autorisé ! Le partenaire peut se connecter.' : 'Poste bloqué.',
        });
        if (messageId > 0) {
          await updateTelegramCallbackMessage({
            botToken: cfg.botToken,
            chatId,
            messageId,
            hasPhoto,
            originalText,
            statusFooter: nextStatus === 'approved' ? `<b>POSTE AUTORISÉ</b>` : `<b>POSTE BLOQUÉ</b>`,
          });
        }
      } else {
        await answerTelegramCallback({
          botToken: cfg.botToken,
          callbackQueryId: String(callback.id),
          text: 'Appareil introuvable.',
          showAlert: true,
        });
      }
      return res.status(200).json({ ok: true });
    }

    await answerTelegramCallback({
      botToken: cfg.botToken,
      callbackQueryId: String(callback.id),
      text: 'Action non reconnue.',
    });
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('[Partner Telegram] webhook error:', error);
    return res.status(200).json({ ok: true });
  }
});

// Point d'extension prêt pour future validation automatique via webhook Wave / PI-SPI / Agrégateur
router.post('/webhooks/payments/:provider', async (req: Request, res: Response) => {
  const provider = String(req.params.provider || '').trim().toLowerCase();
  return res.status(501).json({
    code: 'WEBHOOK_NOT_ENABLED',
    provider,
    message: 'Validation automatique par webhook non encore activée (mode lien/alias + validation manuelle actif).',
  });
});

function startedAtSafe(ts: number): number {
  return Math.max(0, Date.now() - ts);
}

export default router;
