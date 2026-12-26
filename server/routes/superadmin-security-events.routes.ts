import { Router, Request, Response } from 'express';
import { pg } from '../db.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { requireSuperAdmin } from './superadmin-api-center.routes.js';
import {
  ensureSecurityAndDiagnosticsTables,
  flushSecurityEvents,
  getLiveSystemVitals,
} from '../lib/securityMonitor.js';
import {
  inferDomainFromApiPath,
  resolveClientAppIdentity,
} from '../../shared/clientApps.js';

function enrichSecurityRowOrigin(row: any) {
  const evidenceDomain =
    typeof row?.evidence?.domain === 'string' ? row.evidence.domain : null;
  const inferredDomain = inferDomainFromApiPath(row?.path) || evidenceDomain;
  const clientApp = resolveClientAppIdentity({
    userAgent: row?.userAgent || row?.user_agent,
    domain: inferredDomain,
    role: row?.actorRole || row?.actor_role,
  });
  return {
    ...row,
    clientApp,
  };
}

const router = Router();

router.use(isAuthenticated);
router.use(requireSuperAdmin);

const VALID_CATEGORIES = new Set([
  'intrusion',
  'auth_security',
  'overload',
  'system_error',
  'database_security',
  'rate_limit',
  'access_control',
  'csp_violation',
]);
const OVERLOAD_GROUP_CATEGORIES = ['overload', 'rate_limit', 'system_error'];
const SECURITY_GROUP_CATEGORIES = ['intrusion', 'auth_security', 'access_control', 'database_security'];
const CSP_GROUP_CATEGORIES = ['csp_violation'];
const KNOWN_GROUP_CATEGORIES = [
  ...OVERLOAD_GROUP_CATEGORIES,
  ...SECURITY_GROUP_CATEGORIES,
  ...CSP_GROUP_CATEGORIES,
];
const VALID_GROUPS = new Set(['overload', 'security', 'csp', 'other']);
const VALID_SEVERITIES = new Set(['info', 'warning', 'high', 'critical']);
const VALID_STATUSES = new Set(['open', 'investigating', 'resolved', 'false_positive']);

function parseTimeframeInterval(tf: unknown): string | null {
  switch (String(tf || '24h').toLowerCase()) {
    case '1h':
      return '1 hour';
    case '24h':
      return '24 hours';
    case '7d':
      return '7 days';
    case '30d':
      return '30 days';
    case 'all':
      return null;
    default:
      return '24 hours';
  }
}

/**
 * GET /api/superadmin/security-events/overview
 * Synthèse temps réel SOC : santé serveur, KPIs sécurité/surcharge, top IPs suspectes, répartition par catégorie & gravité.
 */
router.get('/overview', async (req: Request, res: Response) => {
  try {
    await ensureSecurityAndDiagnosticsTables();
    await flushSecurityEvents();

    const interval = parseTimeframeInterval(req.query.timeframe) ?? '24 hours';
    const timeClause = interval ? `last_seen_at >= NOW() - INTERVAL '${interval}'` : 'TRUE';

    const [vitals, kpiRes, byCatRes, bySevRes, topIpsRes, originRes] = await Promise.all([
      getLiveSystemVitals(),
      pg.query(`
        SELECT
          COUNT(*)::int AS total_events,
          COALESCE(SUM(occurrence_count), 0)::int AS total_occurrences,
          COUNT(*) FILTER (WHERE severity IN ('high', 'critical') AND status = 'open')::int AS open_high_critical,
          COUNT(*) FILTER (WHERE category IN ('intrusion', 'auth_security', 'access_control', 'rate_limit'))::int AS security_threats,
          COUNT(*) FILTER (WHERE category IN ('overload', 'system_error'))::int AS overload_and_errors,
          COUNT(*) FILTER (WHERE category IN ('overload', 'rate_limit', 'system_error'))::int AS overload_group_count,
          COUNT(*) FILTER (WHERE category IN ('intrusion', 'auth_security', 'access_control', 'database_security'))::int AS security_group_count,
          COUNT(*) FILTER (WHERE category = 'csp_violation')::int AS csp_group_count,
          COUNT(*) FILTER (WHERE category NOT IN ('overload', 'rate_limit', 'system_error', 'intrusion', 'auth_security', 'access_control', 'database_security', 'csp_violation'))::int AS other_group_count,
          COUNT(*) FILTER (WHERE category = 'intrusion')::int AS waf_intrusions,
          COUNT(*) FILTER (WHERE event_type = 'BRUTE_FORCE_DETECTED')::int AS brute_force_alerts,
          COUNT(DISTINCT source_ip) FILTER (WHERE severity IN ('high', 'critical') AND source_ip IS NOT NULL AND source_ip <> '-')::int AS suspect_ips
        FROM system_security_events
        WHERE ${timeClause}
      `),
      pg.query(`
        SELECT category, COUNT(*)::int AS count, COALESCE(SUM(occurrence_count), 0)::int AS occurrences
        FROM system_security_events
        WHERE ${timeClause}
        GROUP BY category
        ORDER BY count DESC
      `),
      pg.query(`
        SELECT severity, COUNT(*)::int AS count
        FROM system_security_events
        WHERE ${timeClause}
        GROUP BY severity
      `),
      pg.query(`
        SELECT
          source_ip AS "sourceIp",
          COUNT(*)::int AS events,
          COALESCE(SUM(occurrence_count), 0)::int AS occurrences,
          MAX(risk_score)::int AS "maxRiskScore",
          MAX(last_seen_at) AS "lastSeenAt",
          ARRAY_AGG(DISTINCT category) AS categories
        FROM system_security_events
        WHERE ${timeClause}
          AND source_ip IS NOT NULL
          AND source_ip <> ''
          AND source_ip <> '-'
          AND severity IN ('warning', 'high', 'critical')
        GROUP BY source_ip
        ORDER BY "maxRiskScore" DESC, occurrences DESC
        LIMIT 8
      `),
      pg.query(`
        SELECT
          path,
          user_agent AS "userAgent",
          actor_role AS "actorRole",
          evidence,
          occurrence_count AS "occurrenceCount"
        FROM system_security_events
        WHERE ${timeClause}
      `),
    ]);

    const appMap = new Map<
      string,
      {
        appKey: string;
        appName: string;
        channel: string;
        domain: string;
        domainLabel: string;
        badgeClass: string;
        events: number;
        occurrences: number;
      }
    >();
    const domainMap = new Map<
      string,
      { domain: string; domainLabel: string; events: number; occurrences: number }
    >();

    for (const row of originRes.rows) {
      const enriched = enrichSecurityRowOrigin(row);
      const app = enriched.clientApp;
      const occ = Number(row.occurrenceCount || 1);
      const existingApp = appMap.get(app.appName);
      if (existingApp) {
        existingApp.events += 1;
        existingApp.occurrences += occ;
      } else {
        appMap.set(app.appName, {
          appKey: app.appKey,
          appName: app.appName,
          channel: app.channel,
          domain: app.domain,
          domainLabel: app.domainLabel,
          badgeClass: app.badgeClass,
          events: 1,
          occurrences: occ,
        });
      }
      const domKey = app.domain || 'GLOBAL';
      const existingDom = domainMap.get(domKey);
      if (existingDom) {
        existingDom.events += 1;
        existingDom.occurrences += occ;
      } else {
        domainMap.set(domKey, {
          domain: domKey,
          domainLabel: app.domainLabel,
          events: 1,
          occurrences: occ,
        });
      }
    }

    const kpi = kpiRes.rows[0] || {};
    return res.json({
      vitals,
      timeframe: String(req.query.timeframe || '24h'),
      kpis: {
        totalEvents: Number(kpi.total_events ?? 0),
        totalOccurrences: Number(kpi.total_occurrences ?? 0),
        openHighCritical: Number(kpi.open_high_critical ?? 0),
        securityThreats: Number(kpi.security_threats ?? 0),
        overloadAndErrors: Number(kpi.overload_and_errors ?? 0),
        overloadGroupCount: Number(kpi.overload_group_count ?? 0),
        securityGroupCount: Number(kpi.security_group_count ?? 0),
        cspGroupCount: Number(kpi.csp_group_count ?? 0),
        otherGroupCount: Number(kpi.other_group_count ?? 0),
        wafIntrusions: Number(kpi.waf_intrusions ?? 0),
        bruteForceAlerts: Number(kpi.brute_force_alerts ?? 0),
        suspectIps: Number(kpi.suspect_ips ?? 0),
      },
      byCategory: byCatRes.rows,
      bySeverity: bySevRes.rows,
      byApp: Array.from(appMap.values()).sort((a, b) => b.occurrences - a.occurrences),
      byDomain: Array.from(domainMap.values()).sort((a, b) => b.occurrences - a.occurrences),
      topOffendingIps: topIpsRes.rows,
    });
  } catch (err: any) {
    console.error('[superadmin/security-events] GET /overview error:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement de la synthèse sécurité.' });
  }
});

/**
 * GET /api/superadmin/security-events
 * Liste paginée et filtrable du journal SOC / Sécurité / Surcharge.
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    await ensureSecurityAndDiagnosticsTables();
    await flushSecurityEvents();

    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(200, Math.max(10, parseInt(String(req.query.limit || '25'), 10) || 25));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = [];
    const params: any[] = [];
    let idx = 1;

    const interval = parseTimeframeInterval(req.query.timeframe);
    if (interval) {
      whereClauses.push(`last_seen_at >= NOW() - INTERVAL '${interval}'`);
    }

    const group = String(req.query.group || '').trim().toLowerCase();
    if (group && group !== 'all' && VALID_GROUPS.has(group)) {
      if (group === 'overload') {
        whereClauses.push(`category = ANY($${idx++}::text[])`);
        params.push(OVERLOAD_GROUP_CATEGORIES);
      } else if (group === 'security') {
        whereClauses.push(`category = ANY($${idx++}::text[])`);
        params.push(SECURITY_GROUP_CATEGORIES);
      } else if (group === 'csp') {
        whereClauses.push(`category = ANY($${idx++}::text[])`);
        params.push(CSP_GROUP_CATEGORIES);
      } else if (group === 'other') {
        whereClauses.push(`NOT (category = ANY($${idx++}::text[]))`);
        params.push(KNOWN_GROUP_CATEGORIES);
      }
    }

    const category = String(req.query.category || '').trim().toLowerCase();
    if (category && category !== 'all' && VALID_CATEGORIES.has(category)) {
      whereClauses.push(`category = $${idx++}`);
      params.push(category);
    }

    const severity = String(req.query.severity || '').trim().toLowerCase();
    if (severity && severity !== 'all' && VALID_SEVERITIES.has(severity)) {
      whereClauses.push(`severity = $${idx++}`);
      params.push(severity);
    }

    const status = String(req.query.status || '').trim().toLowerCase();
    if (status && status !== 'all' && VALID_STATUSES.has(status)) {
      whereClauses.push(`status = $${idx++}`);
      params.push(status);
    }

    const sourceIp = String(req.query.sourceIp || '').trim();
    if (sourceIp) {
      whereClauses.push(`source_ip = $${idx++}`);
      params.push(sourceIp);
    }

    const search = String(req.query.search || '').trim();
    if (search) {
      whereClauses.push(
        `(summary ILIKE $${idx} OR path ILIKE $${idx} OR source_ip ILIKE $${idx} OR actor_username ILIKE $${idx} OR event_type ILIKE $${idx} OR rule_id ILIKE $${idx} OR mitre_tactic ILIKE $${idx})`
      );
      params.push(`%${search}%`);
      idx++;
    }

    const appNameFilter = String(req.query.appName || '').trim();
    const domainFilter = String(req.query.domain || '').trim().toUpperCase();
    const hasOriginFilter =
      (appNameFilter && appNameFilter !== 'all') || (domainFilter && domainFilter !== 'ALL');

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const baseSelect = `
      SELECT
        id,
        created_at AS "createdAt",
        last_seen_at AS "lastSeenAt",
        occurrence_count AS "occurrenceCount",
        category,
        event_type AS "eventType",
        severity,
        risk_score AS "riskScore",
        source_ip AS "sourceIp",
        method,
        path,
        status_code AS "statusCode",
        duration_ms AS "durationMs",
        user_id AS "userId",
        actor_username AS "actorUsername",
        actor_role AS "actorRole",
        user_agent AS "userAgent",
        rule_id AS "ruleId",
        mitre_tactic AS "mitreTactic",
        summary,
        evidence,
        status,
        resolved_by AS "resolvedBy",
        resolved_at AS "resolvedAt",
        resolution_note AS "resolutionNote"
      FROM system_security_events
      ${whereSql}
      ORDER BY last_seen_at DESC, id DESC
    `;

    if (hasOriginFilter) {
      // Filtrage exact via le registre dynamique shared/clientApps.ts (coherent avec les pastilles overview)
      const allRes = await pg.query(`${baseSelect} LIMIT 1000`, params);
      const filtered = allRes.rows
        .map(enrichSecurityRowOrigin)
        .filter((ev: any) => {
          if (appNameFilter && appNameFilter !== 'all' && ev.clientApp.appName !== appNameFilter) {
            return false;
          }
          if (domainFilter && domainFilter !== 'ALL' && ev.clientApp.domain !== domainFilter) {
            return false;
          }
          return true;
        });
      const total = filtered.length;
      return res.json({
        events: filtered.slice(offset, offset + limit),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      });
    }

    const [countRes, rowsRes] = await Promise.all([
      pg.query(`SELECT COUNT(*)::int AS total FROM system_security_events ${whereSql}`, params),
      pg.query(`${baseSelect} LIMIT $${idx} OFFSET $${idx + 1}`, [...params, limit, offset]),
    ]);

    const total = Number(countRes.rows[0]?.total ?? 0);
    return res.json({
      events: rowsRes.rows.map(enrichSecurityRowOrigin),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err: any) {
    console.error('[superadmin/security-events] GET / error:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement du journal sécurité.' });
  }
});

/**
 * PATCH /api/superadmin/security-events/:id/status
 * Met à jour le statut d'un incident (open | investigating | resolved | false_positive).
 */
router.patch('/:id/status', async (req: Request, res: Response) => {
  try {
    await ensureSecurityAndDiagnosticsTables();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ message: 'ID invalide' });
    }
    const nextStatus = String(req.body?.status || '').trim().toLowerCase();
    if (!VALID_STATUSES.has(nextStatus)) {
      return res.status(400).json({ message: 'Statut invalide' });
    }
    const note = typeof req.body?.resolutionNote === 'string' ? req.body.resolutionNote.trim().slice(0, 1000) : null;
    const actor = (req as any).user || (req as any).session?.user;
    const resolvedBy = actor?.id ? Number(actor.id) : null;
    const isClosed = nextStatus === 'resolved' || nextStatus === 'false_positive';

    const { rows } = await pg.query(
      `
      UPDATE system_security_events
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
    if (!rows[0]) {
      return res.status(404).json({ message: 'Événement introuvable' });
    }
    return res.json(rows[0]);
  } catch (err) {
    console.error('[superadmin/security-events] PATCH /:id/status error:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour du statut.' });
  }
});

/**
 * DELETE /api/superadmin/security-events/:id
 */
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ message: 'ID invalide' });
    await pg.query('DELETE FROM system_security_events WHERE id = $1', [id]);
    return res.json({ deleted: true, id });
  } catch (err) {
    console.error('[superadmin/security-events] DELETE /:id error:', err);
    return res.status(500).json({ message: 'Suppression impossible.' });
  }
});

/**
 * POST /api/superadmin/security-events/bulk-delete
 */
router.post('/bulk-delete', async (req: Request, res: Response) => {
  try {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids = rawIds.map((x: any) => parseInt(String(x), 10)).filter((n: number) => Number.isFinite(n) && n > 0);
    if (ids.length === 0) return res.status(400).json({ message: 'Aucun identifiant sélectionné' });
    const result = await pg.query('DELETE FROM system_security_events WHERE id = ANY($1::bigint[]) RETURNING id', [ids]);
    return res.json({ deletedCount: result.rows.length });
  } catch (err) {
    console.error('[superadmin/security-events] POST /bulk-delete error:', err);
    return res.status(500).json({ message: 'Suppression groupée impossible.' });
  }
});

/**
 * POST /api/superadmin/security-events/purge
 * Purge les incidents résolus/faux positifs ou anciens (> N jours).
 */
router.post('/purge', async (req: Request, res: Response) => {
  try {
    const mode = String(req.body?.mode || 'resolved').toLowerCase();
    let result;
    if (mode === 'resolved') {
      result = await pg.query(`DELETE FROM system_security_events WHERE status IN ('resolved', 'false_positive') RETURNING id`);
    } else {
      const days = Math.max(1, Math.min(365, parseInt(String(req.body?.days || '30'), 10) || 30));
      result = await pg.query(`DELETE FROM system_security_events WHERE last_seen_at < NOW() - ($1 || ' days')::interval RETURNING id`, [days]);
    }
    return res.json({ purgedCount: result.rows.length });
  } catch (err) {
    console.error('[superadmin/security-events] POST /purge error:', err);
    return res.status(500).json({ message: 'Purge impossible.' });
  }
});

export default router;
