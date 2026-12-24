import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import {
  clampInactivityLockMs,
  clampPruneIntervalMs,
  clampSessionMaxAgeMs,
  getSessionInactivityLockMs,
  getSessionMaxAgeMs,
  getSessionPruneIntervalMs,
  resetRuntimeSessionPolicyForTests,
  setRuntimeSessionPolicy,
} from '../sessionConfig.js';
import { resolveDbPoolConfig } from './dbPoolConfig.js';
import { revokeUserActiveSession } from './singleSession.js';

export type CampaignTemporalStatus =
  | 'unconfigured'
  | 'inactive'
  | 'before_open'
  | 'open'
  | 'after_close';

export type SnapshotPhase = 'before' | 'during' | 'after' | 'manual';

export interface CampaignWindowInfo {
  id: number | null;
  year: string | null;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
  status: CampaignTemporalStatus;
  recommendedPhase: SnapshotPhase;
  daysUntilStart: number | null;
  daysRemaining: number | null;
}

export interface LongIdleTransactionItem {
  pid: number;
  username: string;
  applicationName: string;
  state: string;
  durationSeconds: number;
  queryPreview: string;
}

export interface DbSessionsHealthSnapshotData {
  capturedAt: string;
  campaign: CampaignWindowInfo;
  activeSessions: {
    available: boolean;
    total: number;
    active: number;
    inactive: number;
    stale30d: number;
    purgable30d: number;
    inactivityLockMs: number;
  };
  httpSessions: {
    available: boolean;
    storeType: 'redis' | 'postgres_custom' | 'memory';
    total: number;
    active: number;
    expired: number;
    maxAgeMs: number;
    pruneIntervalMs: number;
    saveUninitialized: boolean;
    rolling: boolean;
  };
  postgres: {
    available: boolean;
    maxConnections: number;
    totalConnections: number;
    activeConnections: number;
    idleConnections: number;
    idleInTransaction: number;
    usagePercent: number;
    alertLevel: 'ok' | 'warning' | 'critical';
    poolMax: number;
    statementTimeoutMs: number;
    idleInTransactionTimeoutMs: number;
    startupTimeoutsEnabled: boolean;
    byState: { state: string; count: number }[];
    longIdleInTransaction: LongIdleTransactionItem[];
  };
}

export interface CampaignHealthSnapshotRecord {
  id: number;
  label: string;
  phase: SnapshotPhase;
  source: 'auto' | 'manual';
  campaignId: number | null;
  campaignYear: string | null;
  campaignStartDate: string | null;
  campaignEndDate: string | null;
  createdByUserId: number | null;
  activeSessionsTotal: number;
  activeSessionsActive: number;
  activeSessionsInactive: number;
  activeSessionsPurgable30d: number;
  httpSessionsTotal: number;
  httpSessionsActive: number;
  httpSessionsExpired: number;
  pgMaxConnections: number;
  pgTotalConnections: number;
  pgActiveConnections: number;
  pgIdleConnections: number;
  pgIdleInTx: number;
  pgUsagePercent: number;
  createdAt: string;
}

export interface CleanupDryRunResult {
  checkedAt: string;
  httpSessionsToDelete: number;
  activeSessionsToDelete: number;
  totalToDelete: number;
  ruleDescription: {
    httpSessions: string;
    activeSessions: string;
  };
}

export interface CleanupExecutionResult {
  executedAt: string;
  deleted: {
    httpSessions: number;
    activeSessions: number;
    total: number;
  };
  before: CleanupDryRunResult;
  after: CleanupDryRunResult;
}

let snapshotsTableEnsured = false;
let ensureSnapshotsPromise: Promise<void> | null = null;
let sessionPolicyLoaded = false;
let sessionPolicyLoadedAt = 0;
const SESSION_POLICY_CACHE_TTL_MS = 10_000; // Relecture DB max toutes les 10s (propagation multi-processus sans redémarrage)
let loadSessionPolicyPromise: Promise<void> | null = null;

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

function toYmd(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const str = String(value).trim();
  if (!str) return null;
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return null;
  const candidate = match[1];
  const parsed = new Date(`${candidate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== candidate) {
    return null;
  }
  return candidate;
}

function diffDaysYmd(fromYmd: string, toYmdStr: string): number {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmdStr}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function resolveCampaignWindowStatus(
  row: {
    id?: unknown;
    year?: unknown;
    start_date?: unknown;
    end_date?: unknown;
    is_active?: unknown;
  } | null,
  now: Date = new Date()
): CampaignWindowInfo {
  if (!row) {
    return {
      id: null,
      year: null,
      startDate: null,
      endDate: null,
      isActive: false,
      status: 'unconfigured',
      recommendedPhase: 'manual',
      daysUntilStart: null,
      daysRemaining: null,
    };
  }

  const startDate = toYmd(row.start_date);
  const endDate = toYmd(row.end_date);
  const isActive = Boolean(row.is_active);
  const year = row.year ? String(row.year) : null;
  const id = row.id != null ? toInt(row.id) : null;

  if (!startDate || !endDate || startDate > endDate) {
    return {
      id,
      year,
      startDate,
      endDate,
      isActive,
      status: 'unconfigured',
      recommendedPhase: 'manual',
      daysUntilStart: null,
      daysRemaining: null,
    };
  }

  const todayYmd = now.toISOString().slice(0, 10);
  const daysUntilStart = diffDaysYmd(todayYmd, startDate);
  const daysRemaining = diffDaysYmd(todayYmd, endDate);

  let status: CampaignTemporalStatus;
  let recommendedPhase: SnapshotPhase;

  if (!isActive) {
    status = 'inactive';
    recommendedPhase = todayYmd > endDate ? 'after' : todayYmd < startDate ? 'before' : 'manual';
  } else if (todayYmd < startDate) {
    status = 'before_open';
    recommendedPhase = 'before';
  } else if (todayYmd <= endDate) {
    status = 'open';
    recommendedPhase = 'during';
  } else {
    status = 'after_close';
    recommendedPhase = 'after';
  }

  return {
    id,
    year,
    startDate,
    endDate,
    isActive,
    status,
    recommendedPhase,
    daysUntilStart,
    daysRemaining,
  };
}

export async function ensureCampaignHealthSnapshotsTable(): Promise<void> {
  if (snapshotsTableEnsured) return;
  if (ensureSnapshotsPromise) return ensureSnapshotsPromise;

  ensureSnapshotsPromise = (async () => {
    try {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS campaign_health_snapshots (
          id SERIAL PRIMARY KEY,
          label TEXT NOT NULL,
          phase VARCHAR(24) NOT NULL DEFAULT 'manual',
          source VARCHAR(16) NOT NULL DEFAULT 'manual',
          campaign_id INTEGER,
          campaign_year TEXT,
          campaign_start_date DATE,
          campaign_end_date DATE,
          created_by_user_id INTEGER,
          active_sessions_total INTEGER NOT NULL DEFAULT 0,
          active_sessions_active INTEGER NOT NULL DEFAULT 0,
          active_sessions_inactive INTEGER NOT NULL DEFAULT 0,
          active_sessions_purgable_30d INTEGER NOT NULL DEFAULT 0,
          http_sessions_total INTEGER NOT NULL DEFAULT 0,
          http_sessions_active INTEGER NOT NULL DEFAULT 0,
          http_sessions_expired INTEGER NOT NULL DEFAULT 0,
          pg_max_connections INTEGER NOT NULL DEFAULT 0,
          pg_total_connections INTEGER NOT NULL DEFAULT 0,
          pg_active_connections INTEGER NOT NULL DEFAULT 0,
          pg_idle_connections INTEGER NOT NULL DEFAULT 0,
          pg_idle_in_tx INTEGER NOT NULL DEFAULT 0,
          pg_usage_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
          metrics_json JSONB,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_campaign_health_snapshots_campaign_phase
        ON campaign_health_snapshots (campaign_id, phase, created_at DESC)
      `);
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS uq_campaign_health_snapshots_auto_phase
        ON campaign_health_snapshots (campaign_id, phase)
        WHERE source = 'auto' AND campaign_id IS NOT NULL
      `);
      snapshotsTableEnsured = true;
    } finally {
      ensureSnapshotsPromise = null;
    }
  })();

  return ensureSnapshotsPromise;
}

export function resetSessionHealthCacheForTests(): void {
  snapshotsTableEnsured = false;
  ensureSnapshotsPromise = null;
  sessionPolicyLoaded = false;
  sessionPolicyLoadedAt = 0;
  loadSessionPolicyPromise = null;
  resetRuntimeSessionPolicyForTests();
}

export async function loadPersistedSessionPolicy(force = false): Promise<{
  maxAgeMs: number;
  pruneIntervalMs: number;
  inactivityLockMs: number;
}> {
  const isFresh = sessionPolicyLoaded && Date.now() - sessionPolicyLoadedAt < SESSION_POLICY_CACHE_TTL_MS;
  if (isFresh && !force) {
    return {
      maxAgeMs: getSessionMaxAgeMs(),
      pruneIntervalMs: getSessionPruneIntervalMs(),
      inactivityLockMs: getSessionInactivityLockMs(),
    };
  }
  if (loadSessionPolicyPromise && !force) {
    await loadSessionPolicyPromise;
    return {
      maxAgeMs: getSessionMaxAgeMs(),
      pruneIntervalMs: getSessionPruneIntervalMs(),
      inactivityLockMs: getSessionInactivityLockMs(),
    };
  }

  loadSessionPolicyPromise = (async () => {
    try {
      const res = await db.execute(sql`
        SELECT setting_key, setting_value
        FROM system_settings
        WHERE setting_key IN ('session_max_age_ms', 'session_prune_interval_ms', 'session_inactivity_lock_ms')
      `);
      const rows = extractRows(res);
      let loadedMaxAgeMs: number | undefined;
      let loadedPruneMs: number | undefined;
      let loadedInactivityLockMs: number | undefined;

      for (const row of rows) {
        const key = String(row.setting_key ?? '');
        const val = Number(row.setting_value);
        if (!Number.isFinite(val) || val <= 0) continue;
        if (key === 'session_max_age_ms') loadedMaxAgeMs = val;
        if (key === 'session_prune_interval_ms') loadedPruneMs = val;
        if (key === 'session_inactivity_lock_ms') loadedInactivityLockMs = val;
      }

      if (
        loadedMaxAgeMs !== undefined ||
        loadedPruneMs !== undefined ||
        loadedInactivityLockMs !== undefined
      ) {
        setRuntimeSessionPolicy({
          maxAgeMs: loadedMaxAgeMs,
          pruneIntervalMs: loadedPruneMs,
          inactivityLockMs: loadedInactivityLockMs,
        });
      }
      sessionPolicyLoaded = true;
      sessionPolicyLoadedAt = Date.now();
    } catch {
      // Table system_settings peut être absente en tests unitaires ou au tout premier boot
    } finally {
      loadSessionPolicyPromise = null;
    }
  })();

  await loadSessionPolicyPromise;
  return {
    maxAgeMs: getSessionMaxAgeMs(),
    pruneIntervalMs: getSessionPruneIntervalMs(),
    inactivityLockMs: getSessionInactivityLockMs(),
  };
}

export interface SessionPolicyUpdateInput {
  maxAgeMs?: unknown;
  maxAgeDays?: unknown;
  maxAgeHours?: unknown;
  maxAgeMinutes?: unknown;
  pruneIntervalMs?: unknown;
  pruneIntervalMinutes?: unknown;
  inactivityLockMs?: unknown;
  inactivityLockHours?: unknown;
  inactivityLockMinutes?: unknown;
  inactivityLockSeconds?: unknown;
}

export async function savePersistedSessionPolicy(input: SessionPolicyUpdateInput): Promise<{
  maxAgeMs: number;
  pruneIntervalMs: number;
  inactivityLockMs: number;
}> {
  let nextMaxAgeMs: number | undefined;
  if (input.maxAgeMs !== undefined && Number.isFinite(Number(input.maxAgeMs)) && Number(input.maxAgeMs) > 0) {
    nextMaxAgeMs = clampSessionMaxAgeMs(Number(input.maxAgeMs));
  } else if (input.maxAgeDays !== undefined && Number.isFinite(Number(input.maxAgeDays)) && Number(input.maxAgeDays) > 0) {
    nextMaxAgeMs = clampSessionMaxAgeMs(Number(input.maxAgeDays) * 86_400_000);
  } else if (input.maxAgeHours !== undefined && Number.isFinite(Number(input.maxAgeHours)) && Number(input.maxAgeHours) > 0) {
    nextMaxAgeMs = clampSessionMaxAgeMs(Number(input.maxAgeHours) * 3_600_000);
  } else if (input.maxAgeMinutes !== undefined && Number.isFinite(Number(input.maxAgeMinutes)) && Number(input.maxAgeMinutes) > 0) {
    nextMaxAgeMs = clampSessionMaxAgeMs(Number(input.maxAgeMinutes) * 60_000);
  }

  let nextPruneMs: number | undefined;
  if (input.pruneIntervalMs !== undefined && Number.isFinite(Number(input.pruneIntervalMs)) && Number(input.pruneIntervalMs) > 0) {
    nextPruneMs = clampPruneIntervalMs(Number(input.pruneIntervalMs));
  } else if (
    input.pruneIntervalMinutes !== undefined &&
    Number.isFinite(Number(input.pruneIntervalMinutes)) &&
    Number(input.pruneIntervalMinutes) > 0
  ) {
    nextPruneMs = clampPruneIntervalMs(Number(input.pruneIntervalMinutes) * 60_000);
  }

  let nextInactivityLockMs: number | undefined;
  if (
    input.inactivityLockMs !== undefined &&
    Number.isFinite(Number(input.inactivityLockMs)) &&
    Number(input.inactivityLockMs) > 0
  ) {
    nextInactivityLockMs = clampInactivityLockMs(Number(input.inactivityLockMs));
  } else if (
    input.inactivityLockHours !== undefined &&
    Number.isFinite(Number(input.inactivityLockHours)) &&
    Number(input.inactivityLockHours) > 0
  ) {
    nextInactivityLockMs = clampInactivityLockMs(Number(input.inactivityLockHours) * 3_600_000);
  } else if (
    input.inactivityLockMinutes !== undefined &&
    Number.isFinite(Number(input.inactivityLockMinutes)) &&
    Number(input.inactivityLockMinutes) > 0
  ) {
    nextInactivityLockMs = clampInactivityLockMs(Number(input.inactivityLockMinutes) * 60_000);
  } else if (
    input.inactivityLockSeconds !== undefined &&
    Number.isFinite(Number(input.inactivityLockSeconds)) &&
    Number(input.inactivityLockSeconds) > 0
  ) {
    nextInactivityLockMs = clampInactivityLockMs(Number(input.inactivityLockSeconds) * 1_000);
  }

  if (nextMaxAgeMs === undefined && nextPruneMs === undefined && nextInactivityLockMs === undefined) {
    throw new Error('INVALID_SESSION_POLICY');
  }

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS system_settings (
      id SERIAL PRIMARY KEY,
      setting_key TEXT NOT NULL UNIQUE,
      setting_value TEXT,
      description TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  if (nextMaxAgeMs !== undefined) {
    await db.execute(sql`
      INSERT INTO system_settings (setting_key, setting_value, description)
      VALUES ('session_max_age_ms', ${String(nextMaxAgeMs)}, 'Durée de validité cookie/JWT/session (ms)')
      ON CONFLICT (setting_key)
      DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = CURRENT_TIMESTAMP
    `);
  }

  if (nextPruneMs !== undefined) {
    await db.execute(sql`
      INSERT INTO system_settings (setting_key, setting_value, description)
      VALUES ('session_prune_interval_ms', ${String(nextPruneMs)}, 'Intervalle de purge automatique de la table session (ms)')
      ON CONFLICT (setting_key)
      DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = CURRENT_TIMESTAMP
    `);
  }

  if (nextInactivityLockMs !== undefined) {
    await db.execute(sql`
      INSERT INTO system_settings (setting_key, setting_value, description)
      VALUES ('session_inactivity_lock_ms', ${String(nextInactivityLockMs)}, 'Durée d''inactivité avant verrouillage automatique de session (ms)')
      ON CONFLICT (setting_key)
      DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = CURRENT_TIMESTAMP
    `);
  }

  sessionPolicyLoaded = true;
  sessionPolicyLoadedAt = Date.now();
  return setRuntimeSessionPolicy({
    maxAgeMs: nextMaxAgeMs,
    pruneIntervalMs: nextPruneMs,
    inactivityLockMs: nextInactivityLockMs,
  });
}

export async function getCurrentCampaignWindow(now: Date = new Date()): Promise<CampaignWindowInfo> {
  try {
    const res = await db.execute(sql`
      SELECT id, start_date, end_date, year, is_active
      FROM hunting_campaigns
      ORDER BY (CASE WHEN is_active THEN 0 ELSE 1 END), updated_at DESC NULLS LAST, id DESC
      LIMIT 1
    `);
    const row = extractRows(res)[0] ?? null;
    return resolveCampaignWindowStatus(row, now);
  } catch {
    return resolveCampaignWindowStatus(null, now);
  }
}

export async function collectDbSessionsHealth(
  now: Date = new Date(),
  campaignOverride?: CampaignWindowInfo
): Promise<DbSessionsHealthSnapshotData> {
  // Relire de façon fraîche depuis system_settings pour garantir la persistance inter-instances
  await loadPersistedSessionPolicy(true);
  const poolCfg = resolveDbPoolConfig();
  const campaign = campaignOverride ?? (await getCurrentCampaignWindow(now));

  let activeAvailable = false;
  let activeTotal = 0;
  let activeCount = 0;
  let inactiveCount = 0;
  let stale30d = 0;
  let purgable30d = 0;

  try {
    const res = await db.execute(sql`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE is_active = TRUE)::int AS active,
        COUNT(*) FILTER (WHERE is_active = FALSE)::int AS inactive,
        COUNT(*) FILTER (WHERE last_activity < NOW() - INTERVAL '30 days')::int AS stale_30d,
        COUNT(*) FILTER (WHERE is_active = FALSE AND last_activity < NOW() - INTERVAL '30 days')::int AS purgable_30d
      FROM active_sessions
    `);
    const row = extractRows(res)[0];
    if (row) {
      activeAvailable = true;
      activeTotal = toInt(row.total);
      activeCount = toInt(row.active);
      inactiveCount = toInt(row.inactive);
      stale30d = toInt(row.stale_30d);
      purgable30d = toInt(row.purgable_30d);
    }
  } catch {
    activeAvailable = false;
  }

  const storeType: 'redis' | 'postgres_custom' | 'memory' = process.env.REDIS_URL
    ? 'redis'
    : process.env.DATABASE_URL
      ? 'postgres_custom'
      : 'memory';

  let httpAvailable = false;
  let httpTotal = 0;
  let httpActive = 0;
  let httpExpired = 0;

  try {
    const res = await db.execute(sql`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE expire > NOW())::int AS active,
        COUNT(*) FILTER (WHERE expire <= NOW())::int AS expired
      FROM session
    `);
    const row = extractRows(res)[0];
    if (row) {
      httpAvailable = true;
      httpTotal = toInt(row.total);
      httpActive = toInt(row.active);
      httpExpired = toInt(row.expired);
    }
  } catch {
    httpAvailable = false;
  }

  let pgAvailable = false;
  let maxConnections = 0;
  let byState: { state: string; count: number }[] = [];
  let longIdleInTransaction: LongIdleTransactionItem[] = [];

  try {
    const maxRes = await db.execute(sql`SHOW max_connections`);
    const maxRow = extractRows(maxRes)[0];
    if (maxRow) {
      maxConnections = toInt(maxRow.max_connections);
      pgAvailable = true;
    }
  } catch {
    // ignore
  }

  try {
    const stateRes = await db.execute(sql`
      SELECT
        COALESCE(state, 'unknown') AS state,
        COUNT(*)::int AS count
      FROM pg_stat_activity
      WHERE datname = current_database()
      GROUP BY COALESCE(state, 'unknown')
      ORDER BY count DESC
    `);
    const rows = extractRows(stateRes);
    if (rows.length > 0) pgAvailable = true;
    byState = rows.map((r) => ({
      state: String(r.state ?? 'unknown'),
      count: toInt(r.count),
    }));
  } catch {
    // ignore
  }

  try {
    const longRes = await db.execute(sql`
      SELECT
        pid,
        COALESCE(usename, '') AS username,
        COALESCE(application_name, '') AS application_name,
        COALESCE(state, 'idle in transaction') AS state,
        EXTRACT(EPOCH FROM (NOW() - state_change))::int AS duration_seconds,
        LEFT(COALESCE(query, ''), 160) AS query_preview
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND state = 'idle in transaction'
        AND state_change < NOW() - INTERVAL '10 minutes'
      ORDER BY state_change ASC
      LIMIT 20
    `);
    longIdleInTransaction = extractRows(longRes).map((r) => ({
      pid: toInt(r.pid),
      username: String(r.username ?? ''),
      applicationName: String(r.application_name ?? ''),
      state: String(r.state ?? 'idle in transaction'),
      durationSeconds: toInt(r.duration_seconds),
      queryPreview: String(r.query_preview ?? ''),
    }));
  } catch {
    longIdleInTransaction = [];
  }

  const totalConnections = byState.reduce((acc, item) => acc + item.count, 0);
  const activeConnections = byState
    .filter((s) => s.state === 'active')
    .reduce((acc, item) => acc + item.count, 0);
  const idleConnections = byState
    .filter((s) => s.state === 'idle')
    .reduce((acc, item) => acc + item.count, 0);
  const idleInTransaction = byState
    .filter((s) => s.state.startsWith('idle in transaction'))
    .reduce((acc, item) => acc + item.count, 0);

  const usagePercent =
    maxConnections > 0 ? Number(((totalConnections / maxConnections) * 100).toFixed(1)) : 0;

  let alertLevel: 'ok' | 'warning' | 'critical' = 'ok';
  if (usagePercent >= 80 || longIdleInTransaction.length > 0) {
    alertLevel = 'critical';
  } else if (usagePercent >= 70) {
    alertLevel = 'warning';
  }

  return {
    capturedAt: now.toISOString(),
    campaign,
    activeSessions: {
      available: activeAvailable,
      total: activeTotal,
      active: activeCount,
      inactive: inactiveCount,
      stale30d,
      purgable30d,
      inactivityLockMs: getSessionInactivityLockMs(),
    },
    httpSessions: {
      available: httpAvailable,
      storeType,
      total: httpTotal,
      active: httpActive,
      expired: httpExpired,
      maxAgeMs: getSessionMaxAgeMs(),
      pruneIntervalMs: getSessionPruneIntervalMs(),
      saveUninitialized: false,
      rolling: false,
    },
    postgres: {
      available: pgAvailable,
      maxConnections,
      totalConnections,
      activeConnections,
      idleConnections,
      idleInTransaction,
      usagePercent,
      alertLevel,
      poolMax: poolCfg.poolMax,
      statementTimeoutMs: poolCfg.statementTimeoutMs,
      idleInTransactionTimeoutMs: poolCfg.idleInTransactionTimeoutMs,
      startupTimeoutsEnabled: poolCfg.startupTimeoutsEnabled,
      byState,
      longIdleInTransaction,
    },
  };
}

function mapSnapshotRow(r: Record<string, any>): CampaignHealthSnapshotRecord {
  const phaseRaw = String(r.phase ?? 'manual');
  const phase: SnapshotPhase =
    phaseRaw === 'before' || phaseRaw === 'during' || phaseRaw === 'after' ? phaseRaw : 'manual';
  const source: 'auto' | 'manual' = String(r.source ?? 'manual') === 'auto' ? 'auto' : 'manual';

  return {
    id: toInt(r.id),
    label: String(r.label ?? ''),
    phase,
    source,
    campaignId: r.campaign_id != null ? toInt(r.campaign_id) : null,
    campaignYear: r.campaign_year ? String(r.campaign_year) : null,
    campaignStartDate: toYmd(r.campaign_start_date),
    campaignEndDate: toYmd(r.campaign_end_date),
    createdByUserId: r.created_by_user_id != null ? toInt(r.created_by_user_id) : null,
    activeSessionsTotal: toInt(r.active_sessions_total),
    activeSessionsActive: toInt(r.active_sessions_active),
    activeSessionsInactive: toInt(r.active_sessions_inactive),
    activeSessionsPurgable30d: toInt(r.active_sessions_purgable_30d),
    httpSessionsTotal: toInt(r.http_sessions_total),
    httpSessionsActive: toInt(r.http_sessions_active),
    httpSessionsExpired: toInt(r.http_sessions_expired),
    pgMaxConnections: toInt(r.pg_max_connections),
    pgTotalConnections: toInt(r.pg_total_connections),
    pgActiveConnections: toInt(r.pg_active_connections),
    pgIdleConnections: toInt(r.pg_idle_connections),
    pgIdleInTx: toInt(r.pg_idle_in_tx),
    pgUsagePercent: toFloat(r.pg_usage_percent),
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at ?? ''),
  };
}

export async function listCampaignHealthSnapshots(limit = 30): Promise<CampaignHealthSnapshotRecord[]> {
  try {
    await ensureCampaignHealthSnapshotsTable();
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const res = await db.execute(sql`
      SELECT
        id, label, phase, source, campaign_id, campaign_year,
        campaign_start_date, campaign_end_date, created_by_user_id,
        active_sessions_total, active_sessions_active, active_sessions_inactive,
        active_sessions_purgable_30d, http_sessions_total, http_sessions_active,
        http_sessions_expired, pg_max_connections, pg_total_connections,
        pg_active_connections, pg_idle_connections, pg_idle_in_tx,
        pg_usage_percent, created_at
      FROM campaign_health_snapshots
      ORDER BY created_at DESC, id DESC
      LIMIT ${safeLimit}
    `);
    return extractRows(res).map(mapSnapshotRow);
  } catch {
    return [];
  }
}

export async function captureCampaignHealthSnapshot(params: {
  label?: string;
  phase?: SnapshotPhase;
  source?: 'auto' | 'manual';
  userId?: number | null;
  now?: Date;
  campaign?: CampaignWindowInfo;
}): Promise<CampaignHealthSnapshotRecord | null> {
  await ensureCampaignHealthSnapshotsTable();
  const health = await collectDbSessionsHealth(params.now, params.campaign);
  const phase: SnapshotPhase = params.phase ?? health.campaign.recommendedPhase;
  const source: 'auto' | 'manual' = params.source ?? 'manual';

  const defaultLabel =
    phase === 'before'
      ? `Avant campagne${health.campaign.year ? ` (${health.campaign.year})` : ''}`
      : phase === 'after'
        ? `Après campagne${health.campaign.year ? ` (${health.campaign.year})` : ''}`
        : phase === 'during'
          ? `Pendant campagne${health.campaign.year ? ` (${health.campaign.year})` : ''}`
          : `Instantané manuel`;

  const label = (params.label || '').trim().slice(0, 120) || defaultLabel;
  const metricsJson = JSON.stringify(health);
  const useAutoConflictGuard = source === 'auto' && health.campaign.id != null;
  const onConflictClause = useAutoConflictGuard
    ? sql`ON CONFLICT (campaign_id, phase) WHERE source = 'auto' AND campaign_id IS NOT NULL DO NOTHING`
    : sql``;

  const inserted = await db.execute(sql`
    INSERT INTO campaign_health_snapshots (
      label, phase, source, campaign_id, campaign_year,
      campaign_start_date, campaign_end_date, created_by_user_id,
      active_sessions_total, active_sessions_active, active_sessions_inactive,
      active_sessions_purgable_30d, http_sessions_total, http_sessions_active,
      http_sessions_expired, pg_max_connections, pg_total_connections,
      pg_active_connections, pg_idle_connections, pg_idle_in_tx,
      pg_usage_percent, metrics_json
    ) VALUES (
      ${label},
      ${phase},
      ${source},
      ${health.campaign.id},
      ${health.campaign.year},
      ${health.campaign.startDate},
      ${health.campaign.endDate},
      ${params.userId ?? null},
      ${health.activeSessions.total},
      ${health.activeSessions.active},
      ${health.activeSessions.inactive},
      ${health.activeSessions.purgable30d},
      ${health.httpSessions.total},
      ${health.httpSessions.active},
      ${health.httpSessions.expired},
      ${health.postgres.maxConnections},
      ${health.postgres.totalConnections},
      ${health.postgres.activeConnections},
      ${health.postgres.idleConnections},
      ${health.postgres.idleInTransaction},
      ${health.postgres.usagePercent},
      ${metricsJson}::jsonb
    )
    ${onConflictClause}
    RETURNING
      id, label, phase, source, campaign_id, campaign_year,
      campaign_start_date, campaign_end_date, created_by_user_id,
      active_sessions_total, active_sessions_active, active_sessions_inactive,
      active_sessions_purgable_30d, http_sessions_total, http_sessions_active,
      http_sessions_expired, pg_max_connections, pg_total_connections,
      pg_active_connections, pg_idle_connections, pg_idle_in_tx,
      pg_usage_percent, created_at
  `);

  const row = extractRows(inserted)[0];
  return row ? mapSnapshotRow(row) : null;
}

export async function previewSessionsCleanup(): Promise<CleanupDryRunResult> {
  let httpSessionsToDelete = 0;
  let activeSessionsToDelete = 0;

  try {
    const httpRes = await db.execute(sql`
      SELECT COUNT(*)::int AS count FROM session WHERE expire <= NOW()
    `);
    httpSessionsToDelete = toInt(extractRows(httpRes)[0]?.count);
  } catch {
    httpSessionsToDelete = 0;
  }

  try {
    const activeRes = await db.execute(sql`
      SELECT COUNT(*)::int AS count
      FROM active_sessions
      WHERE is_active = FALSE
        AND last_activity < NOW() - INTERVAL '30 days'
    `);
    activeSessionsToDelete = toInt(extractRows(activeRes)[0]?.count);
  } catch {
    activeSessionsToDelete = 0;
  }

  return {
    checkedAt: new Date().toISOString(),
    httpSessionsToDelete,
    activeSessionsToDelete,
    totalToDelete: httpSessionsToDelete + activeSessionsToDelete,
    ruleDescription: {
      httpSessions: 'DELETE FROM session WHERE expire <= NOW()',
      activeSessions:
        "DELETE FROM active_sessions WHERE is_active = FALSE AND last_activity < NOW() - INTERVAL '30 days'",
    },
  };
}

export async function executeSessionsCleanup(): Promise<CleanupExecutionResult> {
  const before = await previewSessionsCleanup();

  const runDeletes = async (executor: { execute: typeof db.execute }) => {
    let deletedHttp = 0;
    let deletedActive = 0;

    try {
      const httpDel = await executor.execute(sql`
        WITH deleted AS (
          DELETE FROM session WHERE expire <= NOW() RETURNING 1
        )
        SELECT COUNT(*)::int AS count FROM deleted
      `);
      deletedHttp = toInt(extractRows(httpDel)[0]?.count);
    } catch {
      deletedHttp = 0;
    }

    try {
      const activeDel = await executor.execute(sql`
        WITH deleted AS (
          DELETE FROM active_sessions
          WHERE is_active = FALSE
            AND last_activity < NOW() - INTERVAL '30 days'
          RETURNING 1
        )
        SELECT COUNT(*)::int AS count FROM deleted
      `);
      deletedActive = toInt(extractRows(activeDel)[0]?.count);
    } catch {
      deletedActive = 0;
    }

    return { deletedHttp, deletedActive };
  };

  const { deletedHttp, deletedActive } =
    typeof (db as any).transaction === 'function'
      ? await (db as any).transaction(async (tx: any) => runDeletes(tx))
      : await runDeletes(db);

  const after = await previewSessionsCleanup();

  return {
    executedAt: new Date().toISOString(),
    deleted: {
      httpSessions: deletedHttp,
      activeSessions: deletedActive,
      total: deletedHttp + deletedActive,
    },
    before,
    after,
  };
}

export async function expireInactiveActiveSessions(now: Date = new Date()): Promise<number> {
  try {
    const maxAgeMs = getSessionMaxAgeMs();
    const cutoffIso = new Date(now.getTime() - maxAgeMs).toISOString();
    const res = await db.execute(sql`
      UPDATE active_sessions
      SET is_active = FALSE,
          blocked_reason = 'expired_inactivity'
      WHERE is_active = TRUE
        AND last_activity < ${cutoffIso}::timestamptz
        AND COALESCE(user_agent, '') !~* '(ChasseAPK|AlerteAPK|CitesAPK|ReboisementAPK|[A-Za-z0-9_-]APK\\y|SN-Chasse-Desktop|SYSCODI-Desktop|-Desktop\\y|Electron/)'
      RETURNING user_id, session_token
    `);
    const rows = extractRows(res);
    for (const row of rows) {
      const uid = toInt(row.user_id);
      const sid = typeof row.session_token === 'string' ? row.session_token : null;
      if (uid > 0 && sid) {
        try {
          await revokeUserActiveSession(uid, sid, { strictSidMatch: true });
        } catch {
          // Ne pas interrompre le lot si un utilisateur n'existe plus
        }
      }
    }
    return rows.length;
  } catch {
    return 0;
  }
}

export async function purgeStaleInactiveActiveSessions(): Promise<number> {
  try {
    const res = await db.execute(sql`
      WITH deleted AS (
        DELETE FROM active_sessions
        WHERE is_active = FALSE
          AND last_activity < NOW() - INTERVAL '30 days'
        RETURNING 1
      )
      SELECT COUNT(*)::int AS count FROM deleted
    `);
    return toInt(extractRows(res)[0]?.count);
  } catch {
    return 0;
  }
}

export interface AutoSnapshotCaptureSummary {
  beforeCampaignIds: number[];
  afterCampaignIds: number[];
}

export async function maybeCaptureAutoCampaignSnapshots(
  now: Date = new Date()
): Promise<AutoSnapshotCaptureSummary> {
  const summary: AutoSnapshotCaptureSummary = {
    beforeCampaignIds: [],
    afterCampaignIds: [],
  };

  try {
    await ensureCampaignHealthSnapshotsTable();
    const todayYmd = now.toISOString().slice(0, 10);

    // 1. Fenêtre "before" : J-1 à J+1 autour de start_date (campagnes actives et cohérentes)
    try {
      const beforeCandidatesRes = await db.execute(sql`
        SELECT hc.id, hc.start_date, hc.end_date, hc.year, hc.is_active
        FROM hunting_campaigns hc
        WHERE hc.is_active = TRUE
          AND hc.start_date IS NOT NULL
          AND hc.end_date IS NOT NULL
          AND hc.start_date <= hc.end_date
          AND hc.end_date >= ${todayYmd}::date
          AND hc.start_date BETWEEN (${todayYmd}::date - INTERVAL '1 day') AND (${todayYmd}::date + INTERVAL '1 day')
          AND NOT EXISTS (
            SELECT 1
            FROM campaign_health_snapshots s
            WHERE s.campaign_id = hc.id
              AND s.phase = 'before'
              AND s.source = 'auto'
          )
        ORDER BY hc.start_date ASC, hc.id DESC
        LIMIT 3
      `);

      for (const row of extractRows(beforeCandidatesRes)) {
        try {
          const targetCampaign = resolveCampaignWindowStatus(row, now);
          if (
            !targetCampaign.id ||
            targetCampaign.id <= 0 ||
            !targetCampaign.startDate ||
            !targetCampaign.endDate ||
            targetCampaign.startDate > targetCampaign.endDate
          ) {
            continue;
          }
          const daysUntilStart = targetCampaign.daysUntilStart;
          if (daysUntilStart === null || daysUntilStart < -1 || daysUntilStart > 1) continue;

          const created = await captureCampaignHealthSnapshot({
            label: `Auto - Ouverture campagne ${targetCampaign.year ?? ''}`.trim(),
            phase: 'before',
            source: 'auto',
            userId: null,
            now,
            campaign: targetCampaign,
          });
          if (created) {
            summary.beforeCampaignIds.push(targetCampaign.id);
          }
        } catch (rowErr) {
          console.warn('[SessionHealth] Campagne before ignorée (données/capture en erreur):', rowErr);
        }
      }
    } catch (beforeErr) {
      console.warn('[SessionHealth] Requête before ignorée:', beforeErr);
    }

    // 2. Fenêtre "after" : campagnes récemment clôturées sans snapshot "after" (indépendamment de la campagne prioritaire)
    try {
      const afterCandidatesRes = await db.execute(sql`
        SELECT hc.id, hc.start_date, hc.end_date, hc.year, hc.is_active
        FROM hunting_campaigns hc
        WHERE hc.start_date IS NOT NULL
          AND hc.end_date IS NOT NULL
          AND hc.start_date <= hc.end_date
          AND hc.end_date < ${todayYmd}::date
          AND hc.end_date >= (${todayYmd}::date - INTERVAL '30 days')
          AND NOT EXISTS (
            SELECT 1
            FROM campaign_health_snapshots s
            WHERE s.campaign_id = hc.id
              AND s.phase = 'after'
              AND s.source = 'auto'
          )
        ORDER BY hc.end_date DESC, hc.id DESC
        LIMIT 5
      `);

      for (const row of extractRows(afterCandidatesRes)) {
        try {
          const targetCampaign = resolveCampaignWindowStatus(row, now);
          if (
            !targetCampaign.id ||
            targetCampaign.id <= 0 ||
            !targetCampaign.startDate ||
            !targetCampaign.endDate ||
            targetCampaign.startDate > targetCampaign.endDate
          ) {
            continue;
          }
          if (todayYmd <= targetCampaign.endDate) continue;

          const created = await captureCampaignHealthSnapshot({
            label: `Auto - Fermeture campagne ${targetCampaign.year ?? ''}`.trim(),
            phase: 'after',
            source: 'auto',
            userId: null,
            now,
            campaign: targetCampaign,
          });
          if (created) {
            summary.afterCampaignIds.push(targetCampaign.id);
          }
        } catch (rowErr) {
          console.warn('[SessionHealth] Campagne after ignorée (données/capture en erreur):', rowErr);
        }
      }
    } catch (afterErr) {
      console.warn('[SessionHealth] Requête after ignorée:', afterErr);
    }

    return summary;
  } catch {
    return summary;
  }
}

export async function maybeCaptureAutoCampaignSnapshot(now: Date = new Date()): Promise<SnapshotPhase | null> {
  const res = await maybeCaptureAutoCampaignSnapshots(now);
  if (res.beforeCampaignIds.length > 0) return 'before';
  if (res.afterCampaignIds.length > 0) return 'after';
  return null;
}
