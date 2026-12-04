import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Router, Request, Response, NextFunction } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { storage } from '../storage.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { defaultTelemetryCollector } from './middlewares/apiTelemetry.middleware.js';
import superadminPartnerApiRoutes from './superadmin-partner-api.routes.js';
import {
  captureCampaignHealthSnapshot,
  collectDbSessionsHealth,
  executeSessionsCleanup,
  listCampaignHealthSnapshots,
  previewSessionsCleanup,
  savePersistedSessionPolicy,
  type SnapshotPhase,
} from '../lib/sessionHealth.js';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml') as { load: (input: string) => unknown };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_OPENAPI_PATH = path.resolve(__dirname, '..', '..', 'docs', 'openapi.yaml');
const DIST_OPENAPI_PATH = path.resolve(__dirname, '..', '..', '..', 'docs', 'openapi.yaml');

const OPTIMISTIC_LOCK_SIGNATURES = new Set([
  'PUT /hunters/{id}',
  'PUT /hunters/{id}/activate',
  'PUT /hunters/{id}/suspend',
  'PUT /permits/{id}',
  'PATCH /permits/{id}/suspend',
  'PATCH /reboisement/reports/{id}/status',
  'PUT /infractions/infractions/{id}',
  'PATCH /messages/{id}/content',
]);

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head']);

function extractRows(result: unknown): Record<string, any>[] {
  if (Array.isArray(result)) return result as Record<string, any>[];
  if (result && typeof result === 'object' && Array.isArray((result as any).rows)) {
    return (result as any).rows as Record<string, any>[];
  }
  return [];
}

function toInt(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function toFloat(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : fallback;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function maskIdentifier(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return 'unknown';
  const digest = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 10);
  return `dev_${digest}`;
}

export function resolveOpenApiPath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'docs', 'openapi.yaml'),
    DIST_OPENAPI_PATH,
    DEFAULT_OPENAPI_PATH,
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return DEFAULT_OPENAPI_PATH;
}

export interface OpenApiCatalogItem {
  method: string;
  path: string;
  tag: string;
  summary: string;
  requiresAuth: boolean;
  supportsIdempotency: boolean;
  supportsOptimisticLock: boolean;
  has409: boolean;
}

export function loadOpenApiCatalog(): {
  available: boolean;
  spec: Record<string, any> | null;
  rawYaml: string | null;
  endpoints: OpenApiCatalogItem[];
} {
  try {
    const filePath = resolveOpenApiPath();
    if (!fs.existsSync(filePath)) {
      return { available: false, spec: null, rawYaml: null, endpoints: [] };
    }
    const rawYaml = fs.readFileSync(filePath, 'utf8');
    const parsed = yaml.load(rawYaml) as Record<string, any> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { available: false, spec: null, rawYaml: null, endpoints: [] };
    }

    const paths = parsed.paths && typeof parsed.paths === 'object' ? parsed.paths : {};
    const endpoints: OpenApiCatalogItem[] = [];

    for (const [routePath, pathItem] of Object.entries(paths)) {
      if (!pathItem || typeof pathItem !== 'object') continue;
      for (const [methodLower, op] of Object.entries(pathItem as Record<string, any>)) {
        if (!HTTP_METHODS.has(methodLower) || !op || typeof op !== 'object') continue;
        const method = methodLower.toUpperCase();
        const sig = `${method} ${routePath}`;
        const opSecurity = op.security !== undefined ? op.security : parsed.security;
        const requiresAuth = Array.isArray(opSecurity) && opSecurity.length > 0;
        const responses = op.responses && typeof op.responses === 'object' ? op.responses : {};
        const has409 = Boolean(responses['409']);
        const mutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
        const supportsIdempotency =
          mutating &&
          routePath !== '/attachments/chunk' &&
          routePath !== '/shapefile/upload' &&
          !routePath.startsWith('/auth/');

        endpoints.push({
          method,
          path: routePath,
          tag: Array.isArray(op.tags) && op.tags.length > 0 ? String(op.tags[0]) : 'Général',
          summary: typeof op.summary === 'string' ? op.summary : '',
          requiresAuth,
          supportsIdempotency,
          supportsOptimisticLock: OPTIMISTIC_LOCK_SIGNATURES.has(sig),
          has409,
        });
      }
    }

    return { available: true, spec: parsed, rawYaml, endpoints };
  } catch {
    return { available: false, spec: null, rawYaml: null, endpoints: [] };
  }
}

/**
 * Garde serveur stricte : vérifie l'identité Super Admin en base de données.
 * Ne fait jamais confiance à X-Domain ni aux en-têtes clients.
 */
export async function requireSuperAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = (req as any).user;
    const userId = Number(user?.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(401).json({ message: 'Non authentifié' });
      return;
    }

    const isSuper = await storage.isSuperAdmin(userId);
    if (!isSuper) {
      res.status(403).json({ message: 'Accès refusé : privilèges Super Administrateur requis' });
      return;
    }

    next();
  } catch (error) {
    console.error('[SuperAdmin API Center] Erreur vérification SuperAdmin:', error);
    res.status(500).json({ message: 'Erreur interne lors de la vérification des privilèges' });
  }
}

function handleSqlError(res: Response, context: string, error: unknown): void {
  console.error(`[SuperAdmin API Center] Erreur SQL (${context}):`, error);
  res.status(500).json({
    code: 'API_CENTER_QUERY_ERROR',
    message: 'Erreur interne lors de la récupération des métriques',
  });
}

const router = Router();

router.use(isAuthenticated);
router.use(requireSuperAdmin);

// 1. Tableau de bord général, santé, versions et KPI globaux
router.get('/overview', async (req: Request, res: Response) => {
  try {
    const hours = clampInt(req.query.hours, 24, 1, 720);

    let dbHealthy = false;
    let dbLatencyMs = 0;
    const dbStart = Date.now();
    try {
      await db.execute(sql`SELECT 1 AS ok`);
      dbHealthy = true;
      dbLatencyMs = Date.now() - dbStart;
    } catch {
      dbHealthy = false;
      dbLatencyMs = Date.now() - dbStart;
    }

    const summaryRes = await db.execute(sql`
      SELECT
        COUNT(*)::int AS total_requests,
        COUNT(*) FILTER (WHERE status_code >= 400 AND status_code < 500)::int AS error_4xx,
        COUNT(*) FILTER (WHERE status_code >= 500)::int AS error_5xx,
        COUNT(*) FILTER (WHERE status_code = 409)::int AS conflict_409,
        COALESCE(AVG(duration_ms), 0)::numeric(10,2) AS avg_duration_ms,
        COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY duration_ms), 0)::numeric(10,2) AS p50_duration_ms,
        COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms), 0)::numeric(10,2) AS p95_duration_ms
      FROM api_telemetry_events
      WHERE created_at >= NOW() - (${hours} * INTERVAL '1 hour')
    `);

    const byVersionRes = await db.execute(sql`
      SELECT api_version, COUNT(*)::int AS count
      FROM api_telemetry_events
      WHERE created_at >= NOW() - (${hours} * INTERVAL '1 hour')
      GROUP BY api_version
      ORDER BY count DESC
    `);

    const byStatusRes = await db.execute(sql`
      SELECT status_code, COUNT(*)::int AS count
      FROM api_telemetry_events
      WHERE created_at >= NOW() - (${hours} * INTERVAL '1 hour')
      GROUP BY status_code
      ORDER BY status_code ASC
    `);

    const summaryRow = extractRows(summaryRes)[0] ?? {};
    const totalRequests = toInt(summaryRow.total_requests);
    const error4xx = toInt(summaryRow.error_4xx);
    const error5xx = toInt(summaryRow.error_5xx);
    const totalErrors = error4xx + error5xx;
    const errorRatePercent =
      totalRequests > 0 ? Number(((totalErrors / totalRequests) * 100).toFixed(2)) : 0;

    const mem = process.memoryUsage();
    res.json({
      windowHours: hours,
      health: {
        apiStatus: 'ok',
        dbHealthy,
        dbLatencyMs,
        uptimeSeconds: Math.round(process.uptime()),
        nodeVersion: process.version,
        memoryMb: {
          rss: Math.round(mem.rss / 1024 / 1024),
          heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
        },
        telemetryCollector: defaultTelemetryCollector.getStats(),
      },
      summary: {
        totalRequests,
        error4xx,
        error5xx,
        conflict409: toInt(summaryRow.conflict_409),
        errorRatePercent,
        avgDurationMs: toFloat(summaryRow.avg_duration_ms),
        p50DurationMs: toFloat(summaryRow.p50_duration_ms),
        p95DurationMs: toFloat(summaryRow.p95_duration_ms),
      },
      byVersion: extractRows(byVersionRes).map((r) => ({
        apiVersion: String(r.api_version ?? 'legacy'),
        count: toInt(r.count),
      })),
      byStatus: extractRows(byStatusRes).map((r) => ({
        statusCode: toInt(r.status_code),
        count: toInt(r.count),
      })),
    });
  } catch (error) {
    handleSqlError(res, 'overview', error);
  }
});

// 2. Catalogue des endpoints depuis docs/openapi.yaml + métriques réelles associées
router.get('/endpoints', async (req: Request, res: Response) => {
  try {
    const hours = clampInt(req.query.hours, 24, 1, 720);
    const catalog = loadOpenApiCatalog();

    const usageRes = await db.execute(sql`
      SELECT
        method,
        path_pattern,
        COUNT(*)::int AS hits,
        COUNT(*) FILTER (WHERE status_code >= 400)::int AS errors,
        COALESCE(AVG(duration_ms), 0)::numeric(10,2) AS avg_duration_ms
      FROM api_telemetry_events
      WHERE created_at >= NOW() - (${hours} * INTERVAL '1 hour')
      GROUP BY method, path_pattern
    `);

    const usageMap = new Map<string, { hits: number; errors: number; avgDurationMs: number }>();
    for (const row of extractRows(usageRes)) {
      const key = `${String(row.method).toUpperCase()} ${String(row.path_pattern)}`;
      usageMap.set(key, {
        hits: toInt(row.hits),
        errors: toInt(row.errors),
        avgDurationMs: toFloat(row.avg_duration_ms),
      });
    }

    const endpoints = catalog.endpoints.map((ep) => {
      const normalizedOpenApiPath = ep.path.replace(/\{[^}]+\}/g, ':id');
      const stats =
        usageMap.get(`${ep.method} ${normalizedOpenApiPath}`) ??
        usageMap.get(`${ep.method} ${ep.path}`) ?? { hits: 0, errors: 0, avgDurationMs: 0 };
      return { ...ep, ...stats };
    });

    res.json({
      openApiAvailable: catalog.available,
      totalEndpoints: endpoints.length,
      endpoints,
    });
  } catch (error) {
    handleSqlError(res, 'endpoints', error);
  }
});

// 3. Authentification, sessions agrégées et activité par domaine contrôlé
router.get('/auth-domains', async (req: Request, res: Response) => {
  try {
    const hours = clampInt(req.query.hours, 24, 1, 720);

    const authModeRes = await db.execute(sql`
      SELECT auth_mode, COUNT(*)::int AS count
      FROM api_telemetry_events
      WHERE created_at >= NOW() - (${hours} * INTERVAL '1 hour')
      GROUP BY auth_mode
      ORDER BY count DESC
    `);

    const authErrRes = await db.execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE status_code = 401)::int AS unauthorized_401,
        COUNT(*) FILTER (WHERE status_code = 403)::int AS forbidden_403
      FROM api_telemetry_events
      WHERE created_at >= NOW() - (${hours} * INTERVAL '1 hour')
    `);

    const controlledDomainsRes = await db.execute(sql`
      SELECT
        COALESCE(controlled_domain, 'NON_SPECIFIE') AS domain,
        COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE status_code = 403)::int AS errors_403
      FROM api_telemetry_events
      WHERE created_at >= NOW() - (${hours} * INTERVAL '1 hour')
      GROUP BY COALESCE(controlled_domain, 'NON_SPECIFIE')
      ORDER BY count DESC
    `);

    const xDomainRes = await db.execute(sql`
      SELECT
        x_domain_header,
        COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE status_code = 403)::int AS errors_403
      FROM api_telemetry_events
      WHERE created_at >= NOW() - (${hours} * INTERVAL '1 hour')
        AND x_domain_header IS NOT NULL
      GROUP BY x_domain_header
      ORDER BY count DESC
    `);

    const activeSessionsRes = await db.execute(sql`
      SELECT
        COALESCE(domain, 'NON_SPECIFIE') AS domain,
        COUNT(*)::int AS active_count
      FROM active_sessions
      WHERE is_active = TRUE
      GROUP BY COALESCE(domain, 'NON_SPECIFIE')
      ORDER BY active_count DESC
    `);

    const configuredDomainsRes = await db.execute(sql`
      SELECT
        d.code_slug AS code,
        d.nom_domaine AS nom,
        d.is_active AS actif,
        COUNT(ud.id)::int AS habilitated_users
      FROM domaines d
      LEFT JOIN user_domains ud ON ud.domaine_id = d.id AND ud.active = TRUE
      GROUP BY d.id, d.code_slug, d.nom_domaine, d.is_active
      ORDER BY d.code_slug ASC
    `);

    const errRow = extractRows(authErrRes)[0] ?? {};
    const activeByDomain = extractRows(activeSessionsRes).map((r) => ({
      domain: String(r.domain),
      activeCount: toInt(r.active_count),
    }));

    res.json({
      windowHours: hours,
      authModes: extractRows(authModeRes).map((r) => ({
        authMode: String(r.auth_mode ?? 'none'),
        count: toInt(r.count),
      })),
      authErrors: {
        unauthorized401: toInt(errRow.unauthorized_401),
        forbidden403: toInt(errRow.forbidden_403),
      },
      activeSessions: {
        totalActive: activeByDomain.reduce((acc, item) => acc + item.activeCount, 0),
        byDomain: activeByDomain,
      },
      controlledDomains: extractRows(controlledDomainsRes).map((r) => ({
        domain: String(r.domain),
        count: toInt(r.count),
        errors403: toInt(r.errors_403),
      })),
      xDomainSignals: {
        isInformationalOnly: true,
        items: extractRows(xDomainRes).map((r) => ({
          xDomainHeader: String(r.x_domain_header),
          count: toInt(r.count),
          errors403: toInt(r.errors_403),
        })),
      },
      configuredDomains: extractRows(configuredDomainsRes).map((r) => ({
        code: String(r.code ?? ''),
        name: String(r.nom ?? ''),
        active: Boolean(r.actif),
        habilitatedUsers: toInt(r.habilitated_users),
      })),
    });
  } catch (error) {
    handleSqlError(res, 'auth-domains', error);
  }
});

// 4. Suivi de l'idempotence (anonymisé : aucune clé brute, aucun request_hash, aucun response_body)
router.get('/idempotency', async (req: Request, res: Response) => {
  try {
    const limit = clampInt(req.query.limit, 25, 1, 100);
    const offset = clampInt(req.query.offset, 0, 0, 10000);
    const hours = clampInt(req.query.hours, 72, 1, 720);

    const summaryRes = await db.execute(sql`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'processing')::int AS processing,
        COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
        COUNT(*) FILTER (WHERE expires_at <= NOW())::int AS expired
      FROM idempotency_keys
    `);

    const telemetryRes = await db.execute(sql`
      SELECT idempotency_status, COUNT(*)::int AS count
      FROM api_telemetry_events
      WHERE created_at >= NOW() - (${hours} * INTERVAL '1 hour')
        AND idempotency_status <> 'none'
      GROUP BY idempotency_status
      ORDER BY count DESC
    `);

    const recentRes = await db.execute(sql`
      SELECT id, user_id, method, path, status, status_code, created_at, updated_at, expires_at
      FROM idempotency_keys
      ORDER BY created_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const s = extractRows(summaryRes)[0] ?? {};
    res.json({
      summary: {
        total: toInt(s.total),
        processing: toInt(s.processing),
        completed: toInt(s.completed),
        expired: toInt(s.expired),
      },
      telemetryBreakdown: extractRows(telemetryRes).map((r) => ({
        status: String(r.idempotency_status),
        count: toInt(r.count),
      })),
      recent: extractRows(recentRes).map((r) => ({
        id: toInt(r.id),
        userId: r.user_id != null ? toInt(r.user_id) : null,
        method: String(r.method ?? ''),
        path: String(r.path ?? ''),
        status: String(r.status ?? ''),
        statusCode: r.status_code != null ? toInt(r.status_code) : null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        expiresAt: r.expires_at,
      })),
    });
  } catch (error) {
    handleSqlError(res, 'idempotency', error);
  }
});

// 5. Suivi des conflits HTTP 409 (VERSION_CONFLICT vs concurrence idempotence)
router.get('/conflicts', async (req: Request, res: Response) => {
  try {
    const hours = clampInt(req.query.hours, 72, 1, 720);
    const limit = clampInt(req.query.limit, 50, 1, 100);

    const summaryRes = await db.execute(sql`
      SELECT
        COUNT(*)::int AS total_409,
        COUNT(*) FILTER (WHERE error_code = 'VERSION_CONFLICT')::int AS version_conflicts,
        COUNT(*) FILTER (WHERE error_code = 'IDEMPOTENCY_CONCURRENT_IN_PROGRESS')::int AS idempotency_concurrent
      FROM api_telemetry_events
      WHERE status_code = 409
        AND created_at >= NOW() - (${hours} * INTERVAL '1 hour')
    `);

    const byRouteRes = await db.execute(sql`
      SELECT method, path_pattern, COALESCE(error_code, 'HTTP_409') AS error_code, COUNT(*)::int AS count
      FROM api_telemetry_events
      WHERE status_code = 409
        AND created_at >= NOW() - (${hours} * INTERVAL '1 hour')
      GROUP BY method, path_pattern, COALESCE(error_code, 'HTTP_409')
      ORDER BY count DESC
    `);

    const recentRes = await db.execute(sql`
      SELECT id, created_at, api_version, method, path_pattern, error_code, duration_ms, controlled_domain, user_id
      FROM api_telemetry_events
      WHERE status_code = 409
      ORDER BY created_at DESC
      LIMIT ${limit}
    `);

    const s = extractRows(summaryRes)[0] ?? {};
    const total409 = toInt(s.total_409);
    const versionConflicts = toInt(s.version_conflicts);
    const idempotencyConcurrent = toInt(s.idempotency_concurrent);

    res.json({
      windowHours: hours,
      summary: {
        total409,
        versionConflicts,
        idempotencyConcurrent,
        other409: Math.max(0, total409 - versionConflicts - idempotencyConcurrent),
      },
      byRoute: extractRows(byRouteRes).map((r) => ({
        method: String(r.method),
        pathPattern: String(r.path_pattern),
        errorCode: String(r.error_code),
        count: toInt(r.count),
      })),
      recent: extractRows(recentRes).map((r) => ({
        id: toInt(r.id),
        createdAt: r.created_at,
        apiVersion: String(r.api_version),
        method: String(r.method),
        pathPattern: String(r.path_pattern),
        errorCode: String(r.error_code ?? 'HTTP_409'),
        durationMs: toInt(r.duration_ms),
        controlledDomain: r.controlled_domain ? String(r.controlled_domain) : null,
        userId: r.user_id != null ? toInt(r.user_id) : null,
      })),
    });
  } catch (error) {
    handleSqlError(res, 'conflicts', error);
  }
});

// 6. Suivi des synchronisations offline (client_mutations + télémétrie /sync/batch)
router.get('/sync', async (req: Request, res: Response) => {
  try {
    const limit = clampInt(req.query.limit, 30, 1, 100);

    const summaryRes = await db.execute(sql`
      SELECT COUNT(*)::int AS total_mutations
      FROM client_mutations
    `);

    const byEntityRes = await db.execute(sql`
      SELECT entity, action, COUNT(*)::int AS count
      FROM client_mutations
      GROUP BY entity, action
      ORDER BY count DESC
    `);

    const recentRes = await db.execute(sql`
      SELECT id, device_id, entity, action, user_id, created_at, applied_at
      FROM client_mutations
      ORDER BY applied_at DESC
      LIMIT ${limit}
    `);

    const batchTelemetryRes = await db.execute(sql`
      SELECT status_code, COUNT(*)::int AS count
      FROM api_telemetry_events
      WHERE path_pattern LIKE '/sync%'
      GROUP BY status_code
      ORDER BY status_code ASC
    `);

    const s = extractRows(summaryRes)[0] ?? {};
    res.json({
      totalMutations: toInt(s.total_mutations),
      byEntityAction: extractRows(byEntityRes).map((r) => ({
        entity: String(r.entity ?? ''),
        action: String(r.action ?? ''),
        count: toInt(r.count),
      })),
      batchEndpointsTelemetry: extractRows(batchTelemetryRes).map((r) => ({
        statusCode: toInt(r.status_code),
        count: toInt(r.count),
      })),
      recent: extractRows(recentRes).map((r) => ({
        id: toInt(r.id),
        deviceLabel: maskIdentifier(r.device_id),
        entity: String(r.entity ?? ''),
        action: String(r.action ?? ''),
        userId: r.user_id != null ? toInt(r.user_id) : null,
        createdAt: r.created_at,
        appliedAt: r.applied_at,
      })),
    });
  } catch (error) {
    handleSqlError(res, 'sync', error);
  }
});

// 7. Journal anonymisé des requêtes et événements de télémétrie
router.get('/events', async (req: Request, res: Response) => {
  try {
    const limit = clampInt(req.query.limit, 50, 1, 100);
    const offset = clampInt(req.query.offset, 0, 0, 10000);
    const statusCodeFilter = req.query.statusCode ? clampInt(req.query.statusCode, 0, 100, 599) : null;
    const methodFilter =
      typeof req.query.method === 'string' && req.query.method.trim()
        ? req.query.method.trim().toUpperCase().slice(0, 10)
        : null;
    const versionFilter =
      req.query.apiVersion === 'v1' || req.query.apiVersion === 'legacy'
        ? req.query.apiVersion
        : null;

    const conditions = [sql`1 = 1`];
    if (statusCodeFilter) conditions.push(sql`status_code = ${statusCodeFilter}`);
    if (methodFilter) conditions.push(sql`method = ${methodFilter}`);
    if (versionFilter) conditions.push(sql`api_version = ${versionFilter}`);
    const whereClause = sql.join(conditions, sql` AND `);

    const rowsRes = await db.execute(sql`
      SELECT
        id, created_at, api_version, method, path_pattern, status_code,
        error_code, duration_ms, controlled_domain, x_domain_header,
        auth_mode, idempotency_status, user_id
      FROM api_telemetry_events
      WHERE ${whereClause}
      ORDER BY created_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `);

    res.json({
      limit,
      offset,
      events: extractRows(rowsRes).map((r) => ({
        id: toInt(r.id),
        createdAt: r.created_at,
        apiVersion: String(r.api_version),
        method: String(r.method),
        pathPattern: String(r.path_pattern),
        statusCode: toInt(r.status_code),
        errorCode: r.error_code ? String(r.error_code) : null,
        durationMs: toInt(r.duration_ms),
        controlledDomain: r.controlled_domain ? String(r.controlled_domain) : null,
        xDomainHeader: r.x_domain_header ? String(r.x_domain_header) : null,
        authMode: String(r.auth_mode ?? 'none'),
        idempotencyStatus: String(r.idempotency_status ?? 'none'),
        userId: r.user_id != null ? toInt(r.user_id) : null,
      })),
    });
  } catch (error) {
    handleSqlError(res, 'events', error);
  }
});

// 8. Documentation OpenAPI 3.1
router.get('/openapi', (req: Request, res: Response) => {
  const catalog = loadOpenApiCatalog();
  if (!catalog.available || !catalog.spec) {
    res.status(404).json({ message: 'Spécification OpenAPI introuvable' });
    return;
  }

  if (req.query.format === 'yaml' && catalog.rawYaml) {
    res.setHeader('Content-Type', 'application/yaml; charset=utf-8');
    res.status(200).send(catalog.rawYaml);
    return;
  }

  res.json({
    openapi: catalog.spec.openapi,
    info: catalog.spec.info,
    servers: catalog.spec.servers ?? [],
    tags: catalog.spec.tags ?? [],
    stats: {
      paths: Object.keys(catalog.spec.paths ?? {}).length,
      operations: catalog.endpoints.length,
      schemas: Object.keys(catalog.spec.components?.schemas ?? {}).length,
    },
    spec: catalog.spec,
  });
});

// 9. Indicateurs de performance (séries horaires + collecteur)
router.get('/performance', async (req: Request, res: Response) => {
  try {
    const hours = clampInt(req.query.hours, 24, 1, 720);

    const seriesRes = await db.execute(sql`
      SELECT
        date_trunc('hour', created_at) AS bucket,
        COUNT(*)::int AS requests,
        COUNT(*) FILTER (WHERE status_code >= 400)::int AS errors,
        COALESCE(AVG(duration_ms), 0)::numeric(10,2) AS avg_duration_ms,
        COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms), 0)::numeric(10,2) AS p95_duration_ms
      FROM api_telemetry_events
      WHERE created_at >= NOW() - (${hours} * INTERVAL '1 hour')
      GROUP BY date_trunc('hour', created_at)
      ORDER BY bucket ASC
    `);

    res.json({
      windowHours: hours,
      collector: defaultTelemetryCollector.getStats(),
      series: extractRows(seriesRes).map((r) => ({
        bucket: r.bucket,
        requests: toInt(r.requests),
        errors: toInt(r.errors),
        avgDurationMs: toFloat(r.avg_duration_ms),
        p95DurationMs: toFloat(r.p95_duration_ms),
      })),
    });
  } catch (error) {
    handleSqlError(res, 'performance', error);
  }
});

// 10. Santé Base de données, Pool & Sessions (Avant / Après campagne)
router.get('/db-sessions-health', async (req: Request, res: Response) => {
  try {
    const limit = clampInt(req.query.limit, 25, 1, 100);
    const [health, snapshots] = await Promise.all([
      collectDbSessionsHealth(),
      listCampaignHealthSnapshots(limit),
    ]);
    res.json({ health, snapshots });
  } catch (error) {
    handleSqlError(res, 'db-sessions-health', error);
  }
});

// 11. Capture d'un instantané Avant / Pendant / Après campagne
router.post('/db-sessions-health/snapshots', async (req: Request, res: Response) => {
  try {
    const rawPhase = typeof req.body?.phase === 'string' ? req.body.phase.trim().toLowerCase() : '';
    const allowedPhases = new Set<SnapshotPhase>(['before', 'during', 'after', 'manual']);
    const phase: SnapshotPhase | undefined = allowedPhases.has(rawPhase as SnapshotPhase)
      ? (rawPhase as SnapshotPhase)
      : undefined;
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const userId = Number((req as any).user?.id);

    const snapshot = await captureCampaignHealthSnapshot({
      label,
      phase,
      source: 'manual',
      userId: Number.isInteger(userId) && userId > 0 ? userId : null,
    });
    const snapshots = await listCampaignHealthSnapshots(25);
    res.status(201).json({ snapshot, snapshots });
  } catch (error) {
    handleSqlError(res, 'db-sessions-health-snapshot', error);
  }
});

// 12. Simulation (Dry Run) de purge des sessions expirées / inactives > 30j
router.post('/db-sessions-health/dry-run', async (_req: Request, res: Response) => {
  try {
    const preview = await previewSessionsCleanup();
    res.json({ preview });
  } catch (error) {
    handleSqlError(res, 'db-sessions-health-dry-run', error);
  }
});

// 13. Purge transactionnelle encadrée (sessions HTTP expirées + active_sessions inactives > 30j)
router.post('/db-sessions-health/cleanup', async (req: Request, res: Response) => {
  try {
    if (req.body?.confirm !== true) {
      res.status(400).json({
        code: 'CLEANUP_CONFIRMATION_REQUIRED',
        message: 'Confirmation explicite requise (confirm: true) pour exécuter le nettoyage.',
      });
      return;
    }
    const userId = Number((req as any).user?.id);
    const result = await executeSessionsCleanup();
    console.info(
      `[SuperAdmin API Center] Nettoyage sessions exécuté par userId=${Number.isInteger(userId) ? userId : 'unknown'}: ` +
        `session=${result.deleted.httpSessions}, active_sessions=${result.deleted.activeSessions}`
    );
    const health = await collectDbSessionsHealth();
    res.json({ result, health });
  } catch (error) {
    handleSqlError(res, 'db-sessions-health-cleanup', error);
  }
});

// 14. Configuration dynamique de la politique cookie / purge HTTP (sans redémarrage)
router.put('/db-sessions-health/policy', async (req: Request, res: Response) => {
  try {
    const policy = await savePersistedSessionPolicy(req.body ?? {});
    const health = await collectDbSessionsHealth();
    res.json({ policy, health });
  } catch (error: any) {
    if (error?.message === 'INVALID_SESSION_POLICY') {
      res.status(400).json({
        code: 'INVALID_SESSION_POLICY',
        message: 'Paramètres de politique session/purge invalides.',
      });
      return;
    }
    handleSqlError(res, 'db-sessions-health-policy', error);
  }
});

// Contrôleur Partenaires, Clés API & Permissions à 3 niveaux (SuperAdmin)
router.use('/partners', superadminPartnerApiRoutes);

export default router;
