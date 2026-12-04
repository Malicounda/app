import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { storage } from '../storage.js';
import { getJwtSecret } from '../lib/securitySecrets.js';
import {
  DATA_CATALOG,
  checkUserEffectiveDomainAccess,
  ensurePartnerApiTables,
  getPartnerSecurityPolicy,
  hashPartnerApiKey,
  parseJsonValue,
  resolveEffectiveFields,
  type SuperAdminAppRestrictions,
} from '../lib/partnerApiControl.js';

const router = Router();

// Limiteur de débit léger en mémoire par clé partenaire (fenêtre glissante 60s)
const keyRateBuckets = new Map<number, { windowStart: number; count: number }>();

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
      const dbUser: any = await storage.getUser(Number(decoded.id));
      const isSuper = await storage.isSuperAdmin(Number(decoded.id));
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

async function logPartnerAccess(entry: {
  appId?: number | null;
  appName?: string | null;
  keyId?: number | null;
  keyPrefix?: string | null;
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
    await db.execute(sql`
      INSERT INTO api_partner_access_logs (
        app_id, app_name, key_id, key_prefix, user_id, user_role,
        domain, module_key, operation, method, path, status_code,
        allowed, denial_reason, exposed_fields, blocked_fields, ip_address, duration_ms
      ) VALUES (
        ${entry.appId ?? null},
        ${entry.appName ?? null},
        ${entry.keyId ?? null},
        ${entry.keyPrefix ?? null},
        ${entry.userId ?? null},
        ${entry.userRole ?? null},
        ${entry.domain ?? null},
        ${entry.moduleKey ?? null},
        ${entry.operation ?? 'read'},
        ${entry.method},
        ${entry.path},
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

async function authenticatePartnerKey(req: Request, res: Response) {
  const startedAt = Date.now();
  await ensurePartnerApiTables();
  const policy = await getPartnerSecurityPolicy();
  const ip = getClientIp(req);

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
      k.key_prefix,
      k.status AS key_status,
      k.expires_at,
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

  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    await logPartnerAccess({
      appId,
      appName: String(row.app_name),
      keyId,
      keyPrefix,
      method: req.method,
      path: req.originalUrl,
      statusCode: 401,
      allowed: false,
      denialReason: 'Clé API expirée',
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
    });
    res.status(401).json({ code: 'EXPIRED_API_KEY', message: 'Cette clé API a expiré' });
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

  const effectiveLimit = Math.min(Number(row.rate_limit_per_min || 120), policy.globalMaxRateLimitPerMin);
  const now = Date.now();
  const bucket = keyRateBuckets.get(keyId);
  if (!bucket || now - bucket.windowStart >= 60_000) {
    keyRateBuckets.set(keyId, { windowStart: now, count: 1 });
  } else {
    bucket.count += 1;
    if (bucket.count > effectiveLimit) {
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
    keyPrefix,
    requireUserContext: Boolean(row.require_user_context) || policy.enforceUserIntersection,
    allowedDomains: parseJsonValue<string[]>(row.allowed_domains, []).map((d) => String(d).toUpperCase()),
    permissions: parseJsonValue<Record<string, { read: boolean; fields: string[] }>>(row.permissions, {}),
    appRestrictions: parseJsonValue<SuperAdminAppRestrictions>(row.superadmin_restrictions, {
      blockedFields: ['idNumber', 'phone', 'email', 'address', 'password'],
      readOnly: true,
    }),
  };
}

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

  const exposedModules = [];
  for (const mod of DATA_CATALOG) {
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
      endpoint: `/api/partner/v1/data/${mod.key}`,
    });
  }

  await logPartnerAccess({
    appId: ctx.appId,
    appName: ctx.appName,
    keyId: ctx.keyId,
    keyPrefix: ctx.keyPrefix,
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

  res.json({
    application: { id: ctx.appId, name: ctx.appName, clientType: ctx.clientType },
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
  const mod = DATA_CATALOG.find((m) => m.key === moduleKey);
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
    const limit = Math.max(1, Math.min(200, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const hunterUserScope =
      user && !isSuperAdminUser && String(user.role || '').toLowerCase() === 'hunter' && user.hunterId
        ? Number(user.hunterId)
        : null;

    let rawRows: any[] = [];
    if (mod.key === 'permits') {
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
      rawRows = extractRows(await db.execute(sql`
        SELECT
          id,
          activity_number AS "activityNumber",
          permit_number AS "permitNumber",
          species_name AS "speciesName",
          scientific_name AS "scientificName",
          sex,
          quantity,
          region,
          departement,
          hunting_date AS "huntingDate",
          'approved' AS status
        FROM hunting_activities
        ${hunterUserScope ? sql`WHERE hunter_id = ${hunterUserScope}` : sql``}
        ORDER BY id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'hunters') {
      rawRows = extractRows(await db.execute(sql`
        SELECT
          id, category, nationality, region, departement,
          is_active AS "isActive",
          first_name AS "firstName",
          last_name AS "lastName",
          id_number AS "idNumber",
          phone, address
        FROM hunters
        ${hunterUserScope ? sql`WHERE id = ${hunterUserScope}` : sql``}
        ORDER BY id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'species') {
      rawRows = extractRows(await db.execute(sql`
        SELECT
          id, nom, nom_scientifique AS "nomScientifique", groupe,
          statut_protection AS "statutProtection", cites_annexe AS "citesAnnexe",
          quota, chassable, taxable
        FROM especes
        ORDER BY nom ASC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'taxes') {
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
          created_at AS "createdAt"
        FROM alerts
        ORDER BY id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'infractions') {
      rawRows = extractRows(await db.execute(sql`
        SELECT
          i.id,
          pv.numero_pv AS "numeroPv",
          i.nature AS "natureInfraction",
          CASE WHEN i.numero_quittance IS NOT NULL THEN 'payee' ELSE 'en_cours' END AS statut,
          l.region,
          l.departement,
          i.montant_chiffre AS amende,
          i.date_infraction AS "dateInfraction"
        FROM infractions i
        LEFT JOIN lieux l ON l.id = i.lieu_id
        LEFT JOIN proces_verbaux pv ON pv.infraction_id = i.id
        ORDER BY i.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `));
    } else if (mod.key === 'reboisement') {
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
    }

    // Filtrage strict au niveau 3 : ne retourner QUE allowedFields
    const allowedSet = new Set(allowedFields);
    const filteredData = rawRows.map((row) => {
      const item: Record<string, any> = {};
      for (const field of allowedFields) {
        if (allowedSet.has(field)) {
          item[field] = row[field] ?? null;
        }
      }
      return item;
    });

    await logPartnerAccess({
      appId: ctx.appId,
      appName: ctx.appName,
      keyId: ctx.keyId,
      keyPrefix: ctx.keyPrefix,
      userId: user?.id ? Number(user.id) : null,
      userRole: user?.role ? String(user.role) : null,
      domain: mod.domain,
      moduleKey: mod.key,
      operation: 'read',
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

function startedAtSafe(ts: number): number {
  return Math.max(0, Date.now() - ts);
}

export default router;
