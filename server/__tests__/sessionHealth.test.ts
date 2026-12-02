import express from 'express';
import { PassThrough } from 'node:stream';
import jwt from 'jsonwebtoken';
import { jest } from '@jest/globals';

interface MockCampaignRow {
  id: number;
  year: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
}

let mockCampaigns: MockCampaignRow[] = [];
let mockActiveSessionForHeartbeat: any = null;
let mockExpiredActiveSessionRows: Array<{ user_id: number; session_token: string }> = [];
let mockForceCaptureFailureCampaignId: number | null = null;
const mockUserActiveSessions = new Map<number, string | null>();
const mockSystemSettings = new Map<string, string>();
const insertedSnapshots: Array<{
  id: number;
  label: string;
  phase: string;
  source: string;
  campaign_id: number | null;
  campaign_year: string | null;
  campaign_start_date: string | null;
  campaign_end_date: string | null;
  created_by_user_id: number | null;
  active_sessions_total: number;
  active_sessions_active: number;
  active_sessions_inactive: number;
  active_sessions_purgable_30d: number;
  http_sessions_total: number;
  http_sessions_active: number;
  http_sessions_expired: number;
  pg_max_connections: number;
  pg_total_connections: number;
  pg_active_connections: number;
  pg_idle_connections: number;
  pg_idle_in_tx: number;
  pg_usage_percent: string;
  created_at: string;
}> = [];
const executedSqlLog: string[] = [];

await jest.unstable_mockModule('../config.js', () => ({
  getDatabaseUrl: () => 'postgresql://user:pass@localhost:5432/scodi',
  loadDatabaseConfig: () => ({}),
  getConfigFilePath: () => 'db-config.json',
}));

function extractSqlWithParams(queryObj: any): { text: string; params: any[] } {
  const parts: string[] = [];
  const params: any[] = [];
  const walk = (node: any) => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      parts.push(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (typeof node === 'object') {
      if (Array.isArray(node.value)) {
        walk(node.value);
        return;
      }
      if (Array.isArray(node.queryChunks)) {
        for (const chunk of node.queryChunks) {
          if (chunk && typeof chunk === 'object' && ('value' in chunk || 'queryChunks' in chunk)) {
            walk(chunk);
          } else {
            params.push(chunk);
            parts.push('?');
          }
        }
      }
    }
  };
  walk(queryObj);
  return { text: parts.join(' '), params };
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

const mockPgQueries: Array<{ text: string; params: any[] }> = [];

await jest.unstable_mockModule('../db.js', () => ({
  db: {
    execute: jest.fn(async (queryObj: any) => {
      const { text, params } = extractSqlWithParams(queryObj);
      executedSqlLog.push(text);

      // Requête getCurrentCampaignWindow
      if (text.includes('FROM hunting_campaigns') && text.includes('ORDER BY (CASE WHEN is_active')) {
        const sorted = [...mockCampaigns].sort((a, b) => {
          if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
          return b.id - a.id;
        });
        return sorted.slice(0, 1);
      }

      // Candidats "before" : J-1 à J+1 autour de start_date (avec garde SQL start_date <= end_date)
      if (text.includes('FROM hunting_campaigns hc') && text.includes("phase = 'before'")) {
        const todayYmd = String(params[0]);
        const minStart = addDaysYmd(todayYmd, -1);
        const maxStart = addDaysYmd(todayYmd, 1);
        return mockCampaigns.filter(
          (hc) =>
            hc.is_active &&
            Boolean(hc.start_date) &&
            Boolean(hc.end_date) &&
            hc.start_date <= hc.end_date &&
            hc.end_date >= todayYmd &&
            hc.start_date >= minStart &&
            hc.start_date <= maxStart &&
            !insertedSnapshots.some(
              (s) => s.campaign_id === hc.id && s.phase === 'before' && s.source === 'auto'
            )
        );
      }

      // Candidats "after" : campagnes récemment clôturées (jusqu'à 30 jours) sans snapshot after
      if (text.includes('FROM hunting_campaigns hc') && text.includes("phase = 'after'")) {
        const todayYmd = String(params[0]);
        const minEnd = addDaysYmd(todayYmd, -30);
        return mockCampaigns
          .filter(
            (hc) =>
              Boolean(hc.start_date) &&
              Boolean(hc.end_date) &&
              hc.start_date <= hc.end_date &&
              hc.end_date < todayYmd &&
              hc.end_date >= minEnd &&
              !insertedSnapshots.some(
                (s) => s.campaign_id === hc.id && s.phase === 'after' && s.source === 'auto'
              )
          )
          .sort((a, b) => b.end_date.localeCompare(a.end_date) || b.id - a.id);
      }

      // Heartbeat : lecture session_token dans active_sessions
      if (text.includes('SELECT is_active, blocked_reason, last_activity') && text.includes('FROM active_sessions')) {
        return mockActiveSessionForHeartbeat ? [mockActiveSessionForHeartbeat] : [];
      }

      // Expiration logique active_sessions -> RETURNING user_id, session_token
      if (text.includes('UPDATE active_sessions') && text.includes("blocked_reason = 'expired_inactivity'") && text.includes('RETURNING user_id, session_token')) {
        return mockExpiredActiveSessionRows;
      }

      if (text.includes('FROM active_sessions') && text.includes('purgable_30d')) {
        return [{ total: 140, active: 25, inactive: 115, stale_30d: 90, purgable_30d: 88 }];
      }
      if (text.includes('FROM active_sessions') && text.includes('COUNT(*)')) {
        return [{ count: 88 }];
      }
      if (text.includes('DELETE FROM active_sessions')) {
        return [{ count: 88 }];
      }
      if (text.includes('FROM session') && text.includes('expired')) {
        return [{ total: 42, active: 30, expired: 12 }];
      }
      if (text.includes('FROM session') && text.includes('COUNT(*)')) {
        return [{ count: 12 }];
      }
      if (text.includes('DELETE FROM session')) {
        return [{ count: 12 }];
      }
      if (text.includes('SHOW max_connections')) {
        return [{ max_connections: '100' }];
      }
      if (text.includes('GROUP BY COALESCE(state')) {
        return [
          { state: 'active', count: 4 },
          { state: 'idle', count: 72 },
          { state: 'idle in transaction', count: 1 },
        ];
      }
      if (text.includes("state = 'idle in transaction'") && text.includes('INTERVAL')) {
        return [
          {
            pid: 9912,
            username: 'scodi',
            application_name: 'scodi-api',
            state: 'idle in transaction',
            duration_seconds: 780,
            query_preview: 'BEGIN; UPDATE permits SET ...',
          },
        ];
      }
      if (text.includes('INSERT INTO campaign_health_snapshots')) {
        const [
          label,
          phase,
          source,
          campaignId,
          campaignYear,
          campaignStartDate,
          campaignEndDate,
          createdByUserId,
          activeTotal,
          activeActive,
          activeInactive,
          activePurgable30d,
          httpTotal,
          httpActive,
          httpExpired,
          pgMax,
          pgTotal,
          pgActive,
          pgIdle,
          pgIdleInTx,
          pgUsage,
        ] = params;

        // Simulation d'erreur SQL isolée sur une campagne spécifique
        if (mockForceCaptureFailureCampaignId !== null && campaignId === mockForceCaptureFailureCampaignId) {
          throw new Error('Simulated DB error for single campaign row');
        }

        // Simulation contrainte unique partielle uq_campaign_health_snapshots_auto_phase
        if (source === 'auto' && campaignId != null) {
          const dup = insertedSnapshots.find(
            (s) => s.campaign_id === campaignId && s.phase === phase && s.source === 'auto'
          );
          if (dup) {
            return [];
          }
        }

        const rec = {
          id: insertedSnapshots.length + 1,
          label: String(label),
          phase: String(phase),
          source: String(source),
          campaign_id: campaignId ?? null,
          campaign_year: campaignYear ?? null,
          campaign_start_date: campaignStartDate ?? null,
          campaign_end_date: campaignEndDate ?? null,
          created_by_user_id: createdByUserId ?? null,
          active_sessions_total: Number(activeTotal ?? 0),
          active_sessions_active: Number(activeActive ?? 0),
          active_sessions_inactive: Number(activeInactive ?? 0),
          active_sessions_purgable_30d: Number(activePurgable30d ?? 0),
          http_sessions_total: Number(httpTotal ?? 0),
          http_sessions_active: Number(httpActive ?? 0),
          http_sessions_expired: Number(httpExpired ?? 0),
          pg_max_connections: Number(pgMax ?? 0),
          pg_total_connections: Number(pgTotal ?? 0),
          pg_active_connections: Number(pgActive ?? 0),
          pg_idle_connections: Number(pgIdle ?? 0),
          pg_idle_in_tx: Number(pgIdleInTx ?? 0),
          pg_usage_percent: String(pgUsage ?? 0),
          created_at: '2026-12-02T06:00:00Z',
        };
        insertedSnapshots.push(rec);
        return [rec];
      }
      if (text.includes('FROM campaign_health_snapshots')) {
        return [...insertedSnapshots].reverse();
      }
      if (text.includes('FROM system_settings') && text.includes('session_max_age_ms')) {
        const rows: Array<{ setting_key: string; setting_value: string }> = [];
        for (const k of ['session_max_age_ms', 'session_prune_interval_ms']) {
          const v = mockSystemSettings.get(k);
          if (v !== undefined) rows.push({ setting_key: k, setting_value: v });
        }
        return rows;
      }
      if (text.includes('INSERT INTO system_settings')) {
        if (text.includes('session_max_age_ms')) {
          mockSystemSettings.set('session_max_age_ms', String(params[0]));
        } else if (text.includes('session_prune_interval_ms')) {
          mockSystemSettings.set('session_prune_interval_ms', String(params[0]));
        }
        return [];
      }
      return [];
    }),
  },
  pg: {
    query: jest.fn(async (text: string, params: any[] = []) => {
      mockPgQueries.push({ text, params });
      const normalized = text.replace(/\s+/g, ' ').trim();
      if (/^SELECT active_session_id FROM users WHERE id = \$1/i.test(normalized)) {
        const uid = Number(params[0]);
        if (!mockUserActiveSessions.has(uid)) return { rows: [] };
        return { rows: [{ active_session_id: mockUserActiveSessions.get(uid) ?? null }] };
      }
      if (/^UPDATE users SET active_session_id = \$1 WHERE id = \$2 AND active_session_id = \$3/i.test(normalized)) {
        const [newVal, uidRaw, expectedSid] = params;
        const uid = Number(uidRaw);
        const current = mockUserActiveSessions.get(uid) ?? null;
        if (current !== null && current === String(expectedSid)) {
          mockUserActiveSessions.set(uid, String(newVal));
          return { rows: [{ active_session_id: String(newVal) }] };
        }
        return { rows: [] };
      }
      if (/^UPDATE users SET active_session_id = \$1 WHERE id = \$2 AND \(active_session_id IS NULL OR active_session_id = \$3\)/i.test(normalized)) {
        const [newVal, uidRaw, expectedSid] = params;
        const uid = Number(uidRaw);
        const current = mockUserActiveSessions.get(uid) ?? null;
        if (current === null || current === String(expectedSid)) {
          mockUserActiveSessions.set(uid, String(newVal));
          return { rows: [{ active_session_id: String(newVal) }] };
        }
        return { rows: [] };
      }
      return { rows: [] };
    }),
  },
  sqlClient: {
    end: jest.fn(async () => {}),
  },
}));

await jest.unstable_mockModule('../storage.js', () => ({
  DatabaseStorage: class {},
  storage: {
    isSuperAdmin: jest.fn(async (userId: number) => userId === 1),
    getUserDomainsByUserId: jest.fn(async () => []),
    getUser: jest.fn(async (userId: number) => ({
      id: userId,
      role: userId === 1 ? 'superadmin' : 'agent',
      isSuperAdmin: userId === 1,
    })),
  },
}));

const { resolveDbPoolConfig } = await import('../lib/dbPoolConfig.js');
const {
  resolveCampaignWindowStatus,
  expireInactiveActiveSessions,
  maybeCaptureAutoCampaignSnapshots,
  captureCampaignHealthSnapshot,
  loadPersistedSessionPolicy,
  resetSessionHealthCacheForTests,
} = await import('../lib/sessionHealth.js');
const {
  getSessionMaxAgeMs,
  getSessionPruneIntervalMs,
  getJwtExpiresInSeconds,
} = await import('../sessionConfig.js');
const {
  revokeUserActiveSession,
  verifyActiveSessionForUser,
  clearActiveSessionCache,
} = await import('../lib/singleSession.js');
const { heartbeat } = await import('../controllers/auth.controller.js');
const { getJwtSecret } = await import('../lib/securitySecrets.js');
const registerRoutes = (await import('../routes/index.js')).default;

function buildApp() {
  const app = express();
  app.use(express.json());
  registerRoutes(app);
  return app;
}

function makeSuperToken() {
  return jwt.sign({ id: 1, role: 'superadmin', isSuperAdmin: true }, getJwtSecret(), {
    expiresIn: '1h',
  });
}

async function injectJson(
  app: express.Express,
  opts: { method: string; url: string; headers?: Record<string, string>; body?: any }
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const reqStream = new PassThrough();
    const resStream = new PassThrough();
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.headers ?? {})) {
      headers[k.toLowerCase()] = v;
    }
    const req: any = reqStream;
    req.method = opts.method;
    req.url = opts.url;
    req.originalUrl = opts.url;
    req.headers = headers;
    req.body = opts.body;
    req.connection = {};
    req.socket = {};

    const res: any = resStream;
    const chunks: Buffer[] = [];
    const headerMap: Record<string, any> = {};
    res.statusCode = 200;
    res.setHeader = (k: string, v: any) => {
      headerMap[k.toLowerCase()] = v;
    };
    res.getHeader = (k: string) => headerMap[k.toLowerCase()];
    res.removeHeader = (k: string) => {
      delete headerMap[k.toLowerCase()];
    };
    res.writeHead = (code: number) => {
      res.statusCode = code;
      return res;
    };
    res.write = (chunk: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    };
    res.end = (chunk?: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      res.emit('finish');
      const raw = Buffer.concat(chunks).toString('utf8');
      resolve({ status: res.statusCode, body: raw ? JSON.parse(raw) : null });
      return res;
    };

    app(req, res, (err: any) => {
      if (err) reject(err);
    });
    reqStream.push(null);
  });
}

function makeMockRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    clearedCookies: [] as string[],
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    clearCookie(name: string) {
      this.clearedCookies.push(name);
      return this;
    },
  };
  return res;
}

describe('Sessions & Santé DB — Prévention, Heartbeat et Snapshots Campagne', () => {
  beforeEach(() => {
    insertedSnapshots.length = 0;
    executedSqlLog.length = 0;
    mockPgQueries.length = 0;
    mockUserActiveSessions.clear();
    mockSystemSettings.clear();
    clearActiveSessionCache();
    mockForceCaptureFailureCampaignId = null;
    mockActiveSessionForHeartbeat = null;
    mockExpiredActiveSessionRows = [];
    mockCampaigns = [
      {
        id: 7,
        year: '2026-2027',
        start_date: '2026-12-10',
        end_date: '2027-04-30',
        is_active: true,
      },
    ];
    resetSessionHealthCacheForTests();
  });

  test('1. resolveDbPoolConfig borne correctement poolMax et timeouts', () => {
    const def = resolveDbPoolConfig({});
    expect(def.poolMax).toBe(10);
    expect(def.statementTimeoutMs).toBe(30_000);
    expect(def.idleInTransactionTimeoutMs).toBe(60_000);
    expect(def.startupTimeoutsEnabled).toBe(true);

    const clamped = resolveDbPoolConfig({
      DB_POOL_MAX: '500',
      DB_STATEMENT_TIMEOUT_MS: '100',
      DB_IDLE_IN_TX_TIMEOUT_MS: '9999999',
      DB_DISABLE_STARTUP_TIMEOUTS: 'true',
    });
    expect(clamped.poolMax).toBe(50);
    expect(clamped.statementTimeoutMs).toBe(5_000);
    expect(clamped.idleInTransactionTimeoutMs).toBe(600_000);
    expect(clamped.startupTimeoutsEnabled).toBe(false);
  });

  test('2. expireInactiveActiveSessions ne révoque que si sid correspond strictement (jamais une session plus récente ou NULL)', async () => {
    // uid=12 a déjà une session plus récente 'sid-new-12' en DB (cache froid !)
    mockUserActiveSessions.set(12, 'sid-new-12');
    // uid=15 a active_session_id = null (hérité) -> strictSidMatch ne doit PAS le révoquer
    mockUserActiveSessions.set(15, null);
    // uid=19 a exactement la vieille session 'sid-old-19' -> doit être révoquée
    mockUserActiveSessions.set(19, 'sid-old-19');

    mockExpiredActiveSessionRows = [
      { user_id: 12, session_token: 'sid-old-12' },
      { user_id: 15, session_token: 'sid-old-15' },
      { user_id: 19, session_token: 'sid-old-19' },
    ];

    const count = await expireInactiveActiveSessions(new Date('2026-12-02T10:00:00Z'));
    expect(count).toBe(3);

    // 1) La session plus récente de uid=12 est INTACTE en DB et en cache
    expect(mockUserActiveSessions.get(12)).toBe('sid-new-12');
    expect((await verifyActiveSessionForUser(12, 'sid-new-12')).valid).toBe(true);

    // 2) NULL pour uid=15 n'est PAS écrasé par 'revoked:...' en mode strictSidMatch
    expect(mockUserActiveSessions.get(15)).toBeNull();
    expect(await revokeUserActiveSession(15, '', { strictSidMatch: true })).toBe(false);

    // 3) La vieille session correspondante de uid=19 est bien révoquée
    expect(mockUserActiveSessions.get(19)).toMatch(/^revoked:/);
    const check19 = await verifyActiveSessionForUser(19, 'sid-old-19');
    expect(check19.valid).toBe(false);
  });

  test('3. heartbeat rejette 401 si session expirée/révoquée et ne réactive jamais active_sessions', async () => {
    // Cas A : sans session authentifiée
    const resUnauth = makeMockRes();
    await heartbeat({ session: {}, user: undefined } as any, resUnauth);
    expect(resUnauth.statusCode).toBe(401);

    // Cas B : active_sessions déjà marquée is_active = false (expired_inactivity)
    mockActiveSessionForHeartbeat = {
      is_active: false,
      blocked_reason: 'expired_inactivity',
      last_activity: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    };
    const touchSpy = jest.fn();
    const destroySpy = jest.fn((cb: any) => cb?.());
    const resExpiredFlag = makeMockRes();
    await heartbeat(
      {
        sessionID: 'sid-exp-1',
        session: { user: { id: 42, username: 'agent42', sid: 'sid-exp-1' }, touch: touchSpy, destroy: destroySpy },
        body: {},
      } as any,
      resExpiredFlag
    );
    expect(resExpiredFlag.statusCode).toBe(401);
    expect(resExpiredFlag.body.code).toBe('SESSION_EXPIRED');
    expect(touchSpy).not.toHaveBeenCalled();
    expect(resExpiredFlag.clearedCookies).toContain('connect.sid');

    // Cas C : active_sessions encore is_active = true mais last_activity > SESSION_MAX_AGE_MS
    mockUserActiveSessions.set(43, 'sid-stale-1');
    mockActiveSessionForHeartbeat = {
      is_active: true,
      blocked_reason: null,
      last_activity: new Date(Date.now() - 35 * 86_400_000).toISOString(),
    };
    const resStale = makeMockRes();
    await heartbeat(
      {
        sessionID: 'sid-stale-1',
        session: { user: { id: 43, username: 'agent43', sid: 'sid-stale-1' }, touch: touchSpy, destroy: destroySpy },
        body: {},
      } as any,
      resStale
    );
    expect(resStale.statusCode).toBe(401);
    expect(resStale.body.code).toBe('SESSION_EXPIRED');
    expect(touchSpy).not.toHaveBeenCalled();
    expect(mockUserActiveSessions.get(43)).toMatch(/^revoked:/);

    // Cas D : session valide et récente -> 200 et UPDATE contraint à is_active = true
    executedSqlLog.length = 0;
    mockActiveSessionForHeartbeat = {
      is_active: true,
      blocked_reason: null,
      last_activity: new Date().toISOString(),
    };
    const resValid = makeMockRes();
    await heartbeat(
      {
        sessionID: 'sid-ok-1',
        session: { user: { id: 44, username: 'agent44', sid: 'sid-ok-1' }, touch: touchSpy },
        body: {},
      } as any,
      resValid
    );
    expect(resValid.statusCode).toBe(200);
    expect(resValid.body.active).toBe(true);
    expect(touchSpy).toHaveBeenCalledTimes(1);
    const updateSql = executedSqlLog.find((q) => q.includes('SET last_activity = NOW()'));
    expect(updateSql).toContain('AND is_active = true');
  });

  test('4. Dates limites before (fenêtre J-1 à J+1 uniquement)', async () => {
    // J-2 avant 2026-12-10 => trop tôt, aucune capture before
    const jMinus2 = await maybeCaptureAutoCampaignSnapshots(new Date('2026-12-08T10:00:00Z'));
    expect(jMinus2.beforeCampaignIds).toEqual([]);
    expect(insertedSnapshots).toHaveLength(0);

    // J-1 avant 2026-12-10 => dans la fenêtre, capture before pour campagne 7
    const jMinus1 = await maybeCaptureAutoCampaignSnapshots(new Date('2026-12-09T10:00:00Z'));
    expect(jMinus1.beforeCampaignIds).toEqual([7]);
    expect(insertedSnapshots).toHaveLength(1);
    expect(insertedSnapshots[0].campaign_id).toBe(7);
    expect(insertedSnapshots[0].phase).toBe('before');

    // J+1 (déjà capturée) => idempotent, pas de doublon
    const jPlus1Dup = await maybeCaptureAutoCampaignSnapshots(new Date('2026-12-11T10:00:00Z'));
    expect(jPlus1Dup.beforeCampaignIds).toEqual([]);
    expect(insertedSnapshots).toHaveLength(1);

    // J+2 sans capture préalable => hors fenêtre before, ne capture pas tardivement
    insertedSnapshots.length = 0;
    const jPlus2 = await maybeCaptureAutoCampaignSnapshots(new Date('2026-12-12T10:00:00Z'));
    expect(jPlus2.beforeCampaignIds).toEqual([]);
    expect(insertedSnapshots).toHaveLength(0);
  });

  test('5. Changement rapide de campagne : after reste rattaché à la campagne clôturée même si une nouvelle campagne est déjà active', async () => {
    mockCampaigns = [
      {
        id: 7,
        year: '2026-2027',
        start_date: '2026-12-10',
        end_date: '2027-04-30',
        is_active: false, // clôturée et désactivée dès la bascule
      },
      {
        id: 8,
        year: '2027-2028',
        start_date: '2027-05-01',
        end_date: '2027-10-30',
        is_active: true, // nouvelle campagne immédiatement prioritaire !
      },
    ];

    // Le 2027-05-01 : campagne 8 est en J0 (before) ET campagne 7 vient de fermer hier (after)
    const res = await maybeCaptureAutoCampaignSnapshots(new Date('2027-05-01T10:00:00Z'));
    expect(res.beforeCampaignIds).toEqual([8]);
    expect(res.afterCampaignIds).toEqual([7]);
    expect(insertedSnapshots).toHaveLength(2);

    const before8 = insertedSnapshots.find((s) => s.phase === 'before');
    const after7 = insertedSnapshots.find((s) => s.phase === 'after');
    expect(before8?.campaign_id).toBe(8);
    expect(before8?.campaign_year).toBe('2027-2028');
    expect(after7?.campaign_id).toBe(7);
    expect(after7?.campaign_year).toBe('2026-2027');
    expect(after7?.campaign_end_date).toBe('2027-04-30');

    // Contrainte d'idempotence en base même en cas d'appel direct concurrent
    const dup = await captureCampaignHealthSnapshot({
      phase: 'after',
      source: 'auto',
      campaign: resolveCampaignWindowStatus(mockCampaigns[0], new Date('2027-05-01T10:00:00Z')),
      now: new Date('2027-05-01T10:05:00Z'),
    });
    expect(dup).toBeNull();
    expect(insertedSnapshots).toHaveLength(2);
  });

  test('6. Routes API Santé DB, Dry Run, Cleanup et Snapshots', async () => {
    const app = buildApp();
    const token = makeSuperToken();

    const healthRes = await injectJson(app, {
      method: 'GET',
      url: '/api/v1/superadmin/api-center/db-sessions-health',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.health.campaign.id).toBe(7);
    expect(healthRes.body.health.campaign.startDate).toBe('2026-12-10');
    expect(healthRes.body.health.postgres.alertLevel).toBe('critical');

    const dry = await injectJson(app, {
      method: 'POST',
      url: '/api/v1/superadmin/api-center/db-sessions-health/dry-run',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(dry.status).toBe(200);
    expect(dry.body.preview.totalToDelete).toBe(100);

    const rejected = await injectJson(app, {
      method: 'POST',
      url: '/api/v1/superadmin/api-center/db-sessions-health/cleanup',
      headers: { authorization: `Bearer ${token}` },
      body: { confirm: false },
    });
    expect(rejected.status).toBe(400);

    const executed = await injectJson(app, {
      method: 'POST',
      url: '/api/v1/superadmin/api-center/db-sessions-health/cleanup',
      headers: { authorization: `Bearer ${token}` },
      body: { confirm: true },
    });
    expect(executed.status).toBe(200);
    expect(executed.body.result.deleted.total).toBe(100);
  });

  test('7. Concurrence snapshots : deux appels parallèles ne créent aucun doublon', async () => {
    const targetDate = new Date('2026-12-10T08:00:00Z');
    const [r1, r2] = await Promise.all([
      maybeCaptureAutoCampaignSnapshots(targetDate),
      maybeCaptureAutoCampaignSnapshots(targetDate),
    ]);

    const totalCreatedIds = [...r1.beforeCampaignIds, ...r2.beforeCampaignIds];
    expect(totalCreatedIds).toEqual([7]);
    expect(insertedSnapshots).toHaveLength(1);
    expect(insertedSnapshots[0].campaign_id).toBe(7);
  });

  test('8. Données incohérentes sur une campagne ne bloquent ni les autres campagnes ni le cron', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // Dates inversées ou invalides -> status unconfigured sans NaN
      expect(
        resolveCampaignWindowStatus({
          id: 91,
          year: 'corrupt',
          start_date: '2027-06-01',
          end_date: '2026-12-01',
          is_active: true,
        }).status
      ).toBe('unconfigured');

      expect(
        resolveCampaignWindowStatus({
          id: 92,
          year: 'invalid-cal',
          start_date: '2026-02-30',
          end_date: '2027-04-30',
          is_active: true,
        }).status
      ).toBe('unconfigured');

      // Mix : une campagne corrompue + une campagne qui lève une erreur + une campagne valide
      mockCampaigns = [
        {
          id: 91,
          year: 'corrupt-dates',
          start_date: '2027-06-01',
          end_date: '2026-12-01',
          is_active: true,
        },
        {
          id: 93,
          year: 'failing-row',
          start_date: '2027-04-20',
          end_date: '2027-04-29',
          is_active: false,
        },
        {
          id: 94,
          year: '2026-2027-ok',
          start_date: '2026-12-10',
          end_date: '2027-04-30',
          is_active: false,
        },
      ];
      mockForceCaptureFailureCampaignId = 93;

      const res = await maybeCaptureAutoCampaignSnapshots(new Date('2027-05-01T10:00:00Z'));
      expect(res.afterCampaignIds).toEqual([94]);
      expect(insertedSnapshots).toHaveLength(1);
      expect(insertedSnapshots[0].campaign_id).toBe(94);
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('9. Politique cookie / purge dynamique : PUT /policy persiste en base et met à jour runtime sans redémarrage', async () => {
    const app = buildApp();
    const token = makeSuperToken();

    // Validation stricte si aucun paramètre valide
    const invalidRes = await injectJson(app, {
      method: 'PUT',
      url: '/api/v1/superadmin/api-center/db-sessions-health/policy',
      headers: { authorization: `Bearer ${token}` },
      body: { maxAgeDays: -5 },
    });
    expect(invalidRes.status).toBe(400);

    // Définition dynamique : 7 jours et purge toutes les 15 minutes
    const updateRes = await injectJson(app, {
      method: 'PUT',
      url: '/api/v1/superadmin/api-center/db-sessions-health/policy',
      headers: { authorization: `Bearer ${token}` },
      body: { maxAgeDays: 7, pruneIntervalMinutes: 15 },
    });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.policy.maxAgeMs).toBe(7 * 86_400_000);
    expect(updateRes.body.policy.pruneIntervalMs).toBe(15 * 60_000);
    expect(updateRes.body.health.httpSessions.maxAgeMs).toBe(7 * 86_400_000);
    expect(updateRes.body.health.httpSessions.pruneIntervalMs).toBe(15 * 60_000);
    expect(getSessionMaxAgeMs()).toBe(7 * 86_400_000);
    expect(getSessionPruneIntervalMs()).toBe(15 * 60_000);
    expect(getJwtExpiresInSeconds()).toBe(7 * 86_400);

    // Simuler un redémarrage (reset mémoire puis rechargement depuis system_settings)
    resetSessionHealthCacheForTests();
    expect(getSessionMaxAgeMs()).toBe(30 * 86_400_000);
    const loaded = await loadPersistedSessionPolicy(true);
    expect(loaded.maxAgeMs).toBe(7 * 86_400_000);
    expect(loaded.pruneIntervalMs).toBe(15 * 60_000);
    expect(getSessionMaxAgeMs()).toBe(7 * 86_400_000);
  });
});
