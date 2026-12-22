import crypto from 'node:crypto';
import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { pg } from '../db.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { requireSuperAdmin } from './superadmin-api-center.routes.js';
import { extractClientIp } from '../lib/clientIp.js';
import { getJwtSecret } from '../lib/securitySecrets.js';
import { ensureSecurityAndDiagnosticsTables, recordRateLimitHit } from '../lib/securityMonitor.js';
import { CLIENT_APP_REGISTRY, normalizeStoredClientApp } from '../../shared/clientApps.js';

const VALID_ERROR_TYPES = new Set([
  'js_error',
  'react_crash',
  'unhandled_promise',
  'api_error',
  'offline_sync_error',
  'ota_error',
  'permission_hardware_error',
  'chunk_load_error',
]);

const VALID_STATUSES = new Set(['new', 'investigating', 'resolved', 'ignored']);

const breadcrumbSchema = z.object({
  ts: z.string().max(40).optional(),
  type: z.string().max(32),
  message: z.string().max(300),
  data: z.record(z.unknown()).optional(),
});

const crashReportSchema = z.object({
  appName: z.string().min(1).max(64),
  appChannel: z.string().max(32).optional().nullable(),
  platform: z.string().min(1).max(32),
  appVersion: z.string().max(64).optional().nullable(),
  otaBundleId: z.string().max(64).optional().nullable(),
  deviceManufacturer: z.string().max(64).optional().nullable(),
  deviceModel: z.string().max(128).optional().nullable(),
  osName: z.string().max(32).optional().nullable(),
  osVersion: z.string().max(32).optional().nullable(),
  webviewVersion: z.string().max(64).optional().nullable(),
  screenResolution: z.string().max(32).optional().nullable(),
  networkType: z.string().max(32).optional().nullable(),
  isOnline: z.boolean().optional().default(true),
  batteryLevel: z.number().int().min(0).max(100).optional().nullable(),
  memoryUsedMb: z.number().int().min(0).max(65536).optional().nullable(),
  errorType: z.string().min(1).max(48),
  severity: z.enum(['fatal', 'error', 'warning']).optional().default('error'),
  isFatal: z.boolean().optional().default(false),
  errorName: z.string().max(128).optional().nullable(),
  errorMessage: z.string().min(1).max(2000),
  stackTrace: z.string().max(12000).optional().nullable(),
  componentStack: z.string().max(6000).optional().nullable(),
  route: z.string().max(500).optional().nullable(),
  apiEndpoint: z.string().max(500).optional().nullable(),
  httpStatus: z.number().int().min(0).max(599).optional().nullable(),
  breadcrumbs: z.array(breadcrumbSchema).max(20).optional().default([]),
  extraContext: z.record(z.unknown()).optional().default({}),
  clientUserHint: z
    .object({
      id: z.number().int().positive().optional().nullable(),
      username: z.string().max(128).optional().nullable(),
      fullName: z.string().max(160).optional().nullable(),
      role: z.string().max(64).optional().nullable(),
      matricule: z.string().max(64).optional().nullable(),
      region: z.string().max(64).optional().nullable(),
      departement: z.string().max(64).optional().nullable(),
    })
    .optional(),
});

function scrubText(input: string | null | undefined, maxLen: number): string | null {
  if (!input) return null;
  return String(input)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/(password|passwd|secret|token|authorization|cookie|api[_-]?key)["']?\s*[:=]\s*["']?[^"',&\s}]+/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .slice(0, maxLen);
}

function buildCrashFingerprint(p: z.infer<typeof crashReportSchema>): string {
  const firstStackLine = (p.stackTrace || '')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('at ') || l.includes('.js') || l.includes('.ts')) || '';
  const normalizedMsg = p.errorMessage
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
    .replace(/\b\d+\b/g, ':n')
    .slice(0, 180);
  const basis = [
    p.appName,
    p.errorType,
    p.errorName || '',
    normalizedMsg,
    firstStackLine.slice(0, 140),
    (p.route || '').split('?')[0].slice(0, 100),
  ].join('|');
  return crypto.createHash('sha256').update(basis).digest('hex').slice(0, 32);
}

async function resolveOptionalUserFromReq(req: Request): Promise<{
  id: number | null;
  username: string | null;
  fullName: string | null;
  matricule: string | null;
  role: string | null;
  region: string | null;
  departement: string | null;
} | null> {
  try {
    let userId: number | null = null;
    const sessionUser = (req as any).session?.user || (req as any).user;
    if (sessionUser?.id) {
      userId = Number(sessionUser.id);
    } else {
      const authHeader = req.headers.authorization;
      if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
        try {
          const decoded: any = jwt.verify(authHeader.slice(7), getJwtSecret());
          if (decoded?.id) userId = Number(decoded.id);
        } catch {
          // ignore expired/invalid token during crash reporting
        }
      }
    }

    if (!userId || !Number.isFinite(userId)) return null;

    const { rows } = await pg.query(
      `
      SELECT
        u.id,
        u.username,
        NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), '') AS full_name,
        COALESCE(u.matricule, ag.matricule_sol) AS matricule,
        u.role,
        u.region,
        u.departement
      FROM users u
      LEFT JOIN agents ag ON ag.user_id = u.id
      WHERE u.id = $1
      LIMIT 1
      `,
      [userId]
    );
    const u = rows[0];
    if (!u) return null;
    return {
      id: Number(u.id),
      username: u.username || null,
      fullName: u.full_name || null,
      matricule: u.matricule || null,
      role: u.role || null,
      region: u.region || null,
      departement: u.departement || null,
    };
  } catch {
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════════════
// 1. Routeur d'ingestion client/APK (public + auth optionnelle, rate-limité)
// ═══════════════════════════════════════════════════════════════════════
export const clientDiagnosticsPublicRoutes = Router();

const diagnosticsLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    recordRateLimitHit(req, 'diagnostics');
    res.status(429).json({ message: 'Trop de rapports de diagnostic envoyés.' });
  },
});

clientDiagnosticsPublicRoutes.post('/report', diagnosticsLimiter, async (req: Request, res: Response) => {
  try {
    await ensureSecurityAndDiagnosticsTables();
    const parsed = crashReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Rapport de diagnostic invalide' });
    }

    const p = parsed.data;
    const errorType = VALID_ERROR_TYPES.has(p.errorType) ? p.errorType : 'js_error';
    const fingerprint = buildCrashFingerprint(p);
    const sourceIp = extractClientIp(req);
    const rawUa = scrubText(String(req.headers['user-agent'] || ''), 500);

    // Enrichissement utilisateur fiable depuis la session/JWT si disponible (fallback hint client non privilégié)
    const verifiedUser = await resolveOptionalUserFromReq(req);
    const userId = verifiedUser?.id ?? (p.clientUserHint?.id ? Number(p.clientUserHint.id) : null);
    const username = verifiedUser?.username ?? scrubText(p.clientUserHint?.username, 128);
    const userFullName = verifiedUser?.fullName ?? scrubText(p.clientUserHint?.fullName, 160);
    const userMatricule = verifiedUser?.matricule ?? scrubText(p.clientUserHint?.matricule, 64);
    const userRole = verifiedUser?.role ?? scrubText(p.clientUserHint?.role, 64);
    const userRegion = verifiedUser?.region ?? scrubText(p.clientUserHint?.region, 64);
    const userDepartement = verifiedUser?.departement ?? scrubText(p.clientUserHint?.departement, 64);

    const safeMessage = scrubText(p.errorMessage, 2000) || 'Erreur inconnue';
    const safeStack = scrubText(p.stackTrace, 12000);
    const safeCompStack = scrubText(p.componentStack, 6000);
    const safeRoute = scrubText(p.route, 500);
    const safeApiEndpoint = scrubText(p.apiEndpoint, 500);
    const breadcrumbsJson = JSON.stringify(p.breadcrumbs ?? []);
    const extraJson = JSON.stringify(p.extraContext ?? {});

    // Déduplication intelligente : regrouper si même fingerprint + même appareil + même utilisateur dans les 24h et non résolu
    const existing = await pg.query(
      `
      SELECT id
      FROM apk_crash_reports
      WHERE fingerprint = $1
        AND status IN ('new', 'investigating')
        AND COALESCE(device_model, '') = COALESCE($2, '')
        AND COALESCE(user_id, 0) = COALESCE($3, 0)
        AND last_seen_at >= NOW() - INTERVAL '24 hours'
      ORDER BY last_seen_at DESC
      LIMIT 1
      `,
      [fingerprint, p.deviceModel || null, userId]
    );

    if (existing.rows[0]?.id) {
      const updatedId = existing.rows[0].id;
      await pg.query(
        `
        UPDATE apk_crash_reports
        SET
          occurrence_count = occurrence_count + 1,
          last_seen_at = NOW(),
          app_version = COALESCE($1, app_version),
          ota_bundle_id = COALESCE($2, ota_bundle_id),
          network_type = COALESCE($3, network_type),
          is_online = $4,
          battery_level = COALESCE($5, battery_level),
          memory_used_mb = COALESCE($6, memory_used_mb),
          breadcrumbs = $7::jsonb,
          extra_context = $8::jsonb,
          source_ip = COALESCE($9, source_ip)
        WHERE id = $10
        `,
        [
          p.appVersion || null,
          p.otaBundleId || null,
          p.networkType || null,
          p.isOnline ?? true,
          p.batteryLevel ?? null,
          p.memoryUsedMb ?? null,
          breadcrumbsJson,
          extraJson,
          sourceIp,
          updatedId,
        ]
      );
      return res.status(202).json({ accepted: true, deduplicated: true, id: updatedId });
    }

    const inserted = await pg.query(
      `
      INSERT INTO apk_crash_reports (
        fingerprint, app_name, app_channel, platform, app_version, ota_bundle_id,
        device_manufacturer, device_model, os_name, os_version, webview_version,
        screen_resolution, network_type, is_online, battery_level, memory_used_mb,
        user_id, username, user_full_name, user_matricule, user_role, user_region, user_departement,
        source_ip, error_type, severity, is_fatal, error_name, error_message,
        stack_trace, component_stack, route, api_endpoint, http_status,
        breadcrumbs, extra_context, raw_user_agent, status
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, $11,
        $12, $13, $14, $15, $16,
        $17, $18, $19, $20, $21, $22, $23,
        $24, $25, $26, $27, $28, $29,
        $30, $31, $32, $33, $34,
        $35::jsonb, $36::jsonb, $37, 'new'
      )
      RETURNING id
      `,
      [
        fingerprint,
        p.appName,
        p.appChannel || null,
        p.platform,
        p.appVersion || null,
        p.otaBundleId || null,
        p.deviceManufacturer || null,
        p.deviceModel || null,
        p.osName || null,
        p.osVersion || null,
        p.webviewVersion || null,
        p.screenResolution || null,
        p.networkType || null,
        p.isOnline ?? true,
        p.batteryLevel ?? null,
        p.memoryUsedMb ?? null,
        userId,
        username,
        userFullName,
        userMatricule,
        userRole,
        userRegion,
        userDepartement,
        sourceIp,
        errorType,
        p.severity,
        p.isFatal,
        scrubText(p.errorName, 128),
        safeMessage,
        safeStack,
        safeCompStack,
        safeRoute,
        safeApiEndpoint,
        p.httpStatus ?? null,
        breadcrumbsJson,
        extraJson,
        rawUa,
      ]
    );

    return res.status(201).json({ accepted: true, deduplicated: false, id: inserted.rows[0]?.id });
  } catch (err) {
    console.warn('[client-diagnostics] Échec enregistrement rapport crash APK:', err);
    return res.status(500).json({ message: 'Impossible d\'enregistrer le diagnostic' });
  }
});

// ═══════════════════════════════════════════════════════════════════════
// 2. Routeur SuperAdmin de consultation & résolution des crashs APK
// ═══════════════════════════════════════════════════════════════════════
export const superadminApkDiagnosticsRoutes = Router();

superadminApkDiagnosticsRoutes.use(isAuthenticated);
superadminApkDiagnosticsRoutes.use(requireSuperAdmin);

function parseTimeframe(tf: unknown): string | null {
  switch (String(tf || '30d').toLowerCase()) {
    case '24h':
      return '24 hours';
    case '7d':
      return '7 days';
    case '30d':
      return '30 days';
    case 'all':
      return null;
    default:
      return '30 days';
  }
}

superadminApkDiagnosticsRoutes.get('/overview', async (req: Request, res: Response) => {
  try {
    await ensureSecurityAndDiagnosticsTables();
    const interval = parseTimeframe(req.query.timeframe);
    const timeClause = interval ? `last_seen_at >= NOW() - INTERVAL '${interval}'` : 'TRUE';

    const [kpiRes, byAppRes, byDeviceRes, byErrorTypeRes, byOtaRes] = await Promise.all([
      pg.query(`
        SELECT
          COUNT(*)::int AS total_reports,
          COALESCE(SUM(occurrence_count), 0)::int AS total_occurrences,
          COUNT(*) FILTER (WHERE status = 'new')::int AS unresolved_new,
          COUNT(*) FILTER (WHERE is_fatal = true OR severity = 'fatal')::int AS fatal_reports,
          COUNT(*) FILTER (WHERE last_seen_at >= NOW() - INTERVAL '24 hours')::int AS last_24h,
          COUNT(DISTINCT COALESCE(user_id::text, username, source_ip))::int AS affected_users
        FROM apk_crash_reports
        WHERE ${timeClause}
      `),
      pg.query(`
        SELECT
          app_name AS "appName",
          app_channel AS "appChannel",
          platform,
          raw_user_agent AS "rawUserAgent",
          user_role AS "userRole",
          route,
          COUNT(*)::int AS reports,
          COALESCE(SUM(occurrence_count), 0)::int AS occurrences,
          COUNT(*) FILTER (WHERE status = 'new')::int AS unresolved
        FROM apk_crash_reports
        WHERE ${timeClause}
        GROUP BY app_name, app_channel, platform, raw_user_agent, user_role, route
        ORDER BY occurrences DESC
      `),
      pg.query(`
        SELECT
          COALESCE(NULLIF(TRIM(CONCAT(COALESCE(device_manufacturer, ''), ' ', COALESCE(device_model, ''))), ''), 'Modèle inconnu') AS device,
          COALESCE(os_name, '') AS "osName",
          COUNT(*)::int AS reports,
          COALESCE(SUM(occurrence_count), 0)::int AS occurrences
        FROM apk_crash_reports
        WHERE ${timeClause}
        GROUP BY 1, 2
        ORDER BY occurrences DESC
        LIMIT 8
      `),
      pg.query(`
        SELECT
          error_type AS "errorType",
          COUNT(*)::int AS reports,
          COALESCE(SUM(occurrence_count), 0)::int AS occurrences
        FROM apk_crash_reports
        WHERE ${timeClause}
        GROUP BY error_type
        ORDER BY occurrences DESC
      `),
      pg.query(`
        SELECT
          COALESCE(ota_bundle_id, 'Inconnu') AS "otaBundleId",
          COALESCE(app_version, '-') AS "appVersion",
          COUNT(*)::int AS reports,
          COALESCE(SUM(occurrence_count), 0)::int AS occurrences
        FROM apk_crash_reports
        WHERE ${timeClause}
        GROUP BY 1, 2
        ORDER BY occurrences DESC
        LIMIT 6
      `),
    ]);

    const k = kpiRes.rows[0] || {};
    const appMap = new Map<
      string,
      {
        appKey: string;
        appName: string;
        channel: string;
        domain: string;
        domainLabel: string;
        badgeClass: string;
        reports: number;
        occurrences: number;
        unresolved: number;
      }
    >();
    const domainMap = new Map<
      string,
      { domain: string; domainLabel: string; reports: number; occurrences: number }
    >();

    for (const row of byAppRes.rows) {
      const resolved = normalizeStoredClientApp({
        appName: row.appName,
        appChannel: row.appChannel,
        rawUserAgent: row.rawUserAgent,
        platform: row.platform,
        userRole: row.userRole,
        route: row.route,
      });
      const existingApp = appMap.get(resolved.appName);
      if (existingApp) {
        existingApp.reports += Number(row.reports || 0);
        existingApp.occurrences += Number(row.occurrences || 0);
        existingApp.unresolved += Number(row.unresolved || 0);
      } else {
        appMap.set(resolved.appName, {
          appKey: resolved.appKey,
          appName: resolved.appName,
          channel: resolved.channel,
          domain: resolved.domain,
          domainLabel: resolved.domainLabel,
          badgeClass: resolved.badgeClass,
          reports: Number(row.reports || 0),
          occurrences: Number(row.occurrences || 0),
          unresolved: Number(row.unresolved || 0),
        });
      }
      const domKey = resolved.domain || 'GLOBAL';
      const existingDom = domainMap.get(domKey);
      if (existingDom) {
        existingDom.reports += Number(row.reports || 0);
        existingDom.occurrences += Number(row.occurrences || 0);
      } else {
        domainMap.set(domKey, {
          domain: domKey,
          domainLabel: resolved.domainLabel,
          reports: Number(row.reports || 0),
          occurrences: Number(row.occurrences || 0),
        });
      }
    }

    const normalizedByApp = Array.from(appMap.values()).sort((a, b) => b.occurrences - a.occurrences);
    const normalizedByDomain = Array.from(domainMap.values()).sort((a, b) => b.occurrences - a.occurrences);

    return res.json({
      kpis: {
        totalReports: Number(k.total_reports ?? 0),
        totalOccurrences: Number(k.total_occurrences ?? 0),
        unresolvedNew: Number(k.unresolved_new ?? 0),
        fatalReports: Number(k.fatal_reports ?? 0),
        last24h: Number(k.last_24h ?? 0),
        affectedUsers: Number(k.affected_users ?? 0),
      },
      byApp: normalizedByApp,
      byDomain: normalizedByDomain,
      topDevices: byDeviceRes.rows,
      byErrorType: byErrorTypeRes.rows,
      byOta: byOtaRes.rows,
    });
  } catch (err) {
    console.error('[superadmin/apk-diagnostics] GET /overview error:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement de la synthèse APK.' });
  }
});

superadminApkDiagnosticsRoutes.get('/', async (req: Request, res: Response) => {
  try {
    await ensureSecurityAndDiagnosticsTables();
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(200, Math.max(10, parseInt(String(req.query.limit || '25'), 10) || 25));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = [];
    const params: any[] = [];
    let idx = 1;

    const interval = parseTimeframe(req.query.timeframe);
    if (interval) {
      whereClauses.push(`last_seen_at >= NOW() - INTERVAL '${interval}'`);
    }

    const appName = String(req.query.appName || '').trim();
    const domainFilter = String(req.query.domain || '').trim().toUpperCase();
    if (appName && appName !== 'all') {
      const regEntry = CLIENT_APP_REGISTRY.find(
        (d) => d.label.toLowerCase() === appName.toLowerCase() || d.key === appName.toLowerCase()
      );
      if (regEntry) {
        const names = [regEntry.label, ...(regEntry.legacyNames || [])];
        if (regEntry.key === 'chasse-desktop') {
          whereClauses.push(
            `(app_name = ANY($${idx}::text[]) OR platform ILIKE '%desktop-electron%' OR raw_user_agent ~* 'Electron/|SN-Chasse-Desktop|SYSCODI-Desktop')`
          );
          params.push(names);
          idx++;
        } else if (regEntry.key === 'cites-apk') {
          whereClauses.push(
            `(app_name = ANY($${idx}::text[]) OR raw_user_agent ILIKE '%CitesAPK%' OR (app_name = 'APK SYSCoDi' AND (LOWER(COALESCE(app_channel,'')) = 'cites' OR route ILIKE '/cites%' OR user_role ILIKE 'cites%')))`
          );
          params.push(names);
          idx++;
        } else if (regEntry.key === 'web') {
          whereClauses.push(
            `(app_name = ANY($${idx}::text[]) AND NOT (platform ILIKE '%desktop-electron%' OR COALESCE(raw_user_agent, '') ~* 'Electron/|SN-Chasse-Desktop|SYSCODI-Desktop'))`
          );
          params.push(names);
          idx++;
        } else {
          whereClauses.push(`app_name = ANY($${idx++}::text[])`);
          params.push(names);
        }
      } else {
        whereClauses.push(`app_name = $${idx++}`);
        params.push(appName);
      }
    }

    if (domainFilter && domainFilter !== 'ALL') {
      if (domainFilter === 'CITES') {
        whereClauses.push(`(UPPER(COALESCE(app_channel,'')) LIKE '%CITES%' OR raw_user_agent ILIKE '%CitesAPK%' OR route ILIKE '/cites%' OR user_role ILIKE 'cites%')`);
      } else if (domainFilter === 'CHASSE') {
        whereClauses.push(`(UPPER(COALESCE(app_channel,'')) LIKE '%CHASSE%' OR app_name IN ('SN Chasse', 'SN Chasse APK', 'SN Chasse Desktop') OR raw_user_agent ~* 'ChasseAPK|SN-Chasse-Desktop|SYSCODI-Desktop|Electron/' OR user_role IN ('hunter','hunting-guide'))`);
      } else if (domainFilter === 'ALERTE') {
        whereClauses.push(`(UPPER(COALESCE(app_channel,'')) LIKE '%ALERTE%' OR app_name IN ('EF Alerte', 'EF Alerte APK') OR raw_user_agent ILIKE '%AlerteAPK%' OR route ILIKE '/alerte%')`);
      } else if (domainFilter === 'REBOISEMENT') {
        whereClauses.push(`(UPPER(COALESCE(app_channel,'')) LIKE '%REBOIS%' OR app_name IN ('Reboisement', 'Reboisement APK') OR raw_user_agent ILIKE '%ReboisementAPK%' OR route ILIKE '/reboisement%')`);
      } else {
        whereClauses.push(`UPPER(COALESCE(app_channel,'')) = $${idx++}`);
        params.push(domainFilter);
      }
    }

    const errorType = String(req.query.errorType || '').trim();
    if (errorType && errorType !== 'all' && VALID_ERROR_TYPES.has(errorType)) {
      whereClauses.push(`error_type = $${idx++}`);
      params.push(errorType);
    }

    const severity = String(req.query.severity || '').trim().toLowerCase();
    if (severity && severity !== 'all' && ['fatal', 'error', 'warning'].includes(severity)) {
      whereClauses.push(`severity = $${idx++}`);
      params.push(severity);
    }

    const status = String(req.query.status || '').trim().toLowerCase();
    if (status && status !== 'all' && VALID_STATUSES.has(status)) {
      whereClauses.push(`status = $${idx++}`);
      params.push(status);
    }

    const search = String(req.query.search || '').trim();
    if (search) {
      whereClauses.push(
        `(error_message ILIKE $${idx} OR error_name ILIKE $${idx} OR device_model ILIKE $${idx} OR device_manufacturer ILIKE $${idx} OR user_full_name ILIKE $${idx} OR username ILIKE $${idx} OR user_matricule ILIKE $${idx} OR route ILIKE $${idx} OR ota_bundle_id ILIKE $${idx})`
      );
      params.push(`%${search}%`);
      idx++;
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const [countRes, rowsRes] = await Promise.all([
      pg.query(`SELECT COUNT(*)::int AS total FROM apk_crash_reports ${whereSql}`, params),
      pg.query(
        `
        SELECT
          id,
          created_at AS "createdAt",
          last_seen_at AS "lastSeenAt",
          occurrence_count AS "occurrenceCount",
          fingerprint,
          app_name AS "appName",
          app_channel AS "appChannel",
          platform,
          app_version AS "appVersion",
          ota_bundle_id AS "otaBundleId",
          device_manufacturer AS "deviceManufacturer",
          device_model AS "deviceModel",
          os_name AS "osName",
          os_version AS "osVersion",
          webview_version AS "webviewVersion",
          screen_resolution AS "screenResolution",
          network_type AS "networkType",
          is_online AS "isOnline",
          battery_level AS "batteryLevel",
          memory_used_mb AS "memoryUsedMb",
          user_id AS "userId",
          username,
          user_full_name AS "userFullName",
          user_matricule AS "userMatricule",
          user_role AS "userRole",
          user_region AS "userRegion",
          user_departement AS "userDepartement",
          source_ip AS "sourceIp",
          error_type AS "errorType",
          severity,
          is_fatal AS "isFatal",
          error_name AS "errorName",
          error_message AS "errorMessage",
          stack_trace AS "stackTrace",
          component_stack AS "componentStack",
          route,
          api_endpoint AS "apiEndpoint",
          http_status AS "httpStatus",
          breadcrumbs,
          extra_context AS "extraContext",
          raw_user_agent AS "rawUserAgent",
          status,
          resolved_by AS "resolvedBy",
          resolved_at AS "resolvedAt",
          resolution_note AS "resolutionNote"
        FROM apk_crash_reports
        ${whereSql}
        ORDER BY last_seen_at DESC, id DESC
        LIMIT $${idx} OFFSET $${idx + 1}
        `,
        [...params, limit, offset]
      ),
    ]);

    const total = Number(countRes.rows[0]?.total ?? 0);
    return res.json({
      reports: rowsRes.rows,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err) {
    console.error('[superadmin/apk-diagnostics] GET / error:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des crashs APK.' });
  }
});

superadminApkDiagnosticsRoutes.patch('/:id/status', async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ message: 'ID invalide' });
    const nextStatus = String(req.body?.status || '').trim().toLowerCase();
    if (!VALID_STATUSES.has(nextStatus)) return res.status(400).json({ message: 'Statut invalide' });
    const note = typeof req.body?.resolutionNote === 'string' ? req.body.resolutionNote.trim().slice(0, 1000) : null;
    const actor = (req as any).user || (req as any).session?.user;
    const resolvedBy = actor?.id ? Number(actor.id) : null;
    const isClosed = nextStatus === 'resolved' || nextStatus === 'ignored';

    const { rows } = await pg.query(
      `
      UPDATE apk_crash_reports
      SET
        status = $1,
        resolution_note = COALESCE($2, resolution_note),
        resolved_by = CASE WHEN $3 THEN $4 ELSE NULL END,
        resolved_at = CASE WHEN $3 THEN NOW() ELSE NULL END
      WHERE id = $5
      RETURNING id, status, resolution_note AS "resolutionNote", resolved_at AS "resolvedAt"
      `,
      [nextStatus, note, isClosed, resolvedBy, id]
    );
    if (!rows[0]) return res.status(404).json({ message: 'Rapport introuvable' });
    return res.json(rows[0]);
  } catch (err) {
    console.error('[superadmin/apk-diagnostics] PATCH /:id/status error:', err);
    return res.status(500).json({ message: 'Mise à jour impossible.' });
  }
});

superadminApkDiagnosticsRoutes.delete('/:id', async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ message: 'ID invalide' });
    await pg.query('DELETE FROM apk_crash_reports WHERE id = $1', [id]);
    return res.json({ deleted: true, id });
  } catch (err) {
    console.error('[superadmin/apk-diagnostics] DELETE /:id error:', err);
    return res.status(500).json({ message: 'Suppression impossible.' });
  }
});

superadminApkDiagnosticsRoutes.post('/bulk-delete', async (req: Request, res: Response) => {
  try {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids = rawIds.map((x: any) => parseInt(String(x), 10)).filter((n: number) => Number.isFinite(n) && n > 0);
    if (ids.length === 0) return res.status(400).json({ message: 'Aucun identifiant sélectionné' });
    const result = await pg.query('DELETE FROM apk_crash_reports WHERE id = ANY($1::bigint[]) RETURNING id', [ids]);
    return res.json({ deletedCount: result.rows.length });
  } catch (err) {
    console.error('[superadmin/apk-diagnostics] POST /bulk-delete error:', err);
    return res.status(500).json({ message: 'Suppression groupée impossible.' });
  }
});
