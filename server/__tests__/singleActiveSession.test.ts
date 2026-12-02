import express from 'express';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import jwt from 'jsonwebtoken';
import { jest } from '@jest/globals';

// État simulé PostgreSQL en mémoire
const userActiveSessionMap = new Map<number, string | null>();
const activeSessionsRows: Array<{
  id: number;
  user_id: number;
  session_token: string;
  is_active: boolean;
  blocked_reason: string | null;
}> = [];
const expressSessionRows = new Map<string, { userId: number; sid: string }>();

const mockPgQuery = jest.fn(async (sqlText: string, params: any[] = []) => {
  const q = String(sqlText || '').replace(/\s+/g, ' ').trim();
  if (/^ALTER TABLE users ADD COLUMN IF NOT EXISTS active_session_id/i.test(q)) {
    return { rows: [] };
  }
  if (/^SELECT active_session_id FROM users WHERE id = \$1/i.test(q)) {
    const uid = Number(params[0]);
    if (!userActiveSessionMap.has(uid)) return { rows: [] };
    return { rows: [{ active_session_id: userActiveSessionMap.get(uid) ?? null }] };
  }
  if (/^UPDATE users SET active_session_id = \$1 WHERE id = \$2 AND \(active_session_id IS NULL OR active_session_id = \$3\)/i.test(q)) {
    const newVal = String(params[0]);
    const uid = Number(params[1]);
    const expectedCaller = String(params[2]);
    const current = userActiveSessionMap.get(uid) ?? null;
    if (current === null || current === expectedCaller) {
      userActiveSessionMap.set(uid, newVal);
      return { rows: [{ active_session_id: newVal }] };
    }
    return { rows: [] };
  }
  if (/^UPDATE users SET active_session_id = \$1 WHERE id = \$2$/i.test(q)) {
    const newVal = String(params[0]);
    const uid = Number(params[1]);
    userActiveSessionMap.set(uid, newVal);
    return { rows: [{ active_session_id: newVal }] };
  }
  if (/^UPDATE active_sessions/i.test(q) && /replaced_by_new_login/i.test(q)) {
    const uid = Number(params[0]);
    const keepSid = String(params[1]);
    for (const row of activeSessionsRows) {
      if (row.user_id === uid && row.is_active && row.session_token !== keepSid) {
        row.is_active = false;
        row.blocked_reason = 'replaced_by_new_login';
      }
    }
    return { rows: [] };
  }
  if (/^DELETE FROM session/i.test(q)) {
    const uidStr = String(params[0]);
    const keepSid = String(params[1]);
    for (const [key, row] of expressSessionRows.entries()) {
      if (String(row.userId) === uidStr && row.sid !== keepSid) {
        expressSessionRows.delete(key);
      }
    }
    return { rows: [] };
  }
  return { rows: [] };
});

await jest.unstable_mockModule('../db.js', () => ({
  db: {
    execute: jest.fn(async () => []),
    select: jest.fn(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [],
        }),
      }),
    })),
  },
  pg: {
    query: mockPgQuery,
  },
}));

await jest.unstable_mockModule('../storage.js', () => ({
  storage: {
    isSuperAdmin: jest.fn(async () => false),
    getUser: jest.fn(async (id: number) => ({ id, role: 'agent', username: `agent_${id}` })),
    createHistory: jest.fn(async () => ({})),
  },
}));

const { getJwtSecret } = await import('../lib/securitySecrets.js');
const { isAuthenticated } = await import('../routes/middlewares/auth.middleware.js');
const {
  activateSingleUserSession,
  clearActiveSessionCache,
  revokeUserActiveSession,
  verifyActiveSessionForUser,
  SESSION_REPLACED_CODE,
  SESSION_REVOKED_CODE,
} = await import('../lib/singleSession.js');
const {
  bindSocketHandlers,
  createSocketAuthMiddleware,
  disconnectReplacedUserSockets,
} = await import('../lib/socketAuth.js');
const { logout } = await import('../controllers/auth.controller.js');

function injectRequest(
  app: express.Express,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    sessionUser?: any;
  }
): Promise<{ status: number; body: any; headers: Record<string, any> }> {
  return new Promise((resolve, reject) => {
    const dummySocket: any = new PassThrough();
    dummySocket.remoteAddress = '127.0.0.1';
    dummySocket.destroy = () => dummySocket;
    const req: any = new PassThrough();
    req.method = opts.method.toUpperCase();
    req.url = opts.url;
    req.originalUrl = opts.url;
    req.headers = Object.fromEntries(
      Object.entries(opts.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
    );
    req.connection = dummySocket;
    req.socket = dummySocket;
    if (opts.sessionUser) {
      req.session = {
        user: opts.sessionUser,
        destroy: (cb: () => void) => cb(),
      };
    }

    const chunks: Buffer[] = [];
    const resHeaders: Record<string, any> = {};
    const res: any = new PassThrough();
    res.statusCode = 200;
    res.locals = {};
    res.setHeader = (k: string, v: any) => {
      resHeaders[k.toLowerCase()] = v;
    };
    res.getHeader = (k: string) => resHeaders[k.toLowerCase()];
    res.removeHeader = (k: string) => {
      delete resHeaders[k.toLowerCase()];
    };
    res.clearCookie = (name: string) => {
      resHeaders['x-cleared-cookie'] = name;
      return res;
    };
    res.writeHead = (code: number, headers?: Record<string, any>) => {
      res.statusCode = code;
      if (headers) {
        for (const [k, v] of Object.entries(headers)) resHeaders[k.toLowerCase()] = v;
      }
      return res;
    };
    res.write = (chunk: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk?: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const raw = Buffer.concat(chunks).toString('utf8');
      let parsed: any = raw;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {}
      resolve({ status: res.statusCode, body: parsed, headers: resHeaders });
      return res;
    };

    (app as any)(req, res, (err: any) => {
      if (err) reject(err);
      else resolve({ status: res.statusCode || 404, body: null, headers: resHeaders });
    });
    setImmediate(() => req.push(null));
  });
}

describe('Single Active Session (Option A — Dernier appareil connecté gagne)', () => {
  const app = express();
  app.get('/api/protected', isAuthenticated, (req, res) => {
    res.json({ ok: true, userId: (req.user as any)?.id, sid: (req.user as any)?.sid ?? null });
  });

  beforeEach(() => {
    clearActiveSessionCache();
    userActiveSessionMap.clear();
    activeSessionsRows.length = 0;
    expressSessionRows.clear();
    jest.clearAllMocks();
  });

  test('1. Connexion B expulse immédiatement la connexion A (JWT, Cookie, legacy sans sid, Socket.IO)', async () => {
    const uid = 101;
    const sidA = 'sid-device-A';
    const sidB = 'sid-device-B';

    const fakeIo: any = new EventEmitter();
    fakeIo.sockets = { sockets: new Map<string, any>() };
    const userSockets = new Map<number, string[]>();
    bindSocketHandlers(fakeIo, userSockets, { logger: () => {} });

    const makeSocket = (id: string, userId: number, sessionId: string | null) => {
      const sock: any = new EventEmitter();
      sock.id = id;
      sock.data = { userId, authSource: 'jwt', sessionId };
      sock.emitted = [] as Array<{ event: string; payload: any }>;
      sock.disconnected = false;
      sock.emit = (event: string, payload?: any) => {
        sock.emitted.push({ event, payload });
        return true;
      };
      sock.disconnect = () => {
        sock.disconnected = true;
      };
      fakeIo.sockets.sockets.set(id, sock);
      fakeIo.emit('connection', sock);
      return sock;
    };

    // Connexion sur appareil A
    activeSessionsRows.push({
      id: 1,
      user_id: uid,
      session_token: sidA,
      is_active: true,
      blocked_reason: null,
    });
    expressSessionRows.set('cookie-A', { userId: uid, sid: sidA });
    await activateSingleUserSession({ userId: uid, newSid: sidA });

    const sockA = makeSocket('sock-A', uid, sidA);
    const jwtA = jwt.sign({ id: uid, role: 'agent', sid: sidA }, getJwtSecret(), { expiresIn: '1h' });

    // Multi-onglets sur appareil A fonctionne sans blocage
    const okTab1 = await injectRequest(app, {
      method: 'GET',
      url: '/api/protected',
      headers: { Authorization: `Bearer ${jwtA}` },
    });
    expect(okTab1.status).toBe(200);
    const okCookieA = await injectRequest(app, {
      method: 'GET',
      url: '/api/protected',
      sessionUser: { id: uid, role: 'agent', sid: sidA },
    });
    expect(okCookieA.status).toBe(200);

    // Connexion sur appareil B -> ferme A, garde B
    activeSessionsRows.push({
      id: 2,
      user_id: uid,
      session_token: sidB,
      is_active: true,
      blocked_reason: null,
    });
    await activateSingleUserSession({ userId: uid, newSid: sidB });
    const kickedCount = disconnectReplacedUserSockets(fakeIo, userSockets, uid, sidB, {
      code: SESSION_REPLACED_CODE,
      reason: 'replaced_by_new_login',
      message: 'Session remplacée',
    });

    expect(kickedCount).toBe(1);
    expect(sockA.disconnected).toBe(true);
    expect(sockA.emitted).toContainEqual(
      expect.objectContaining({
        event: 'force_logout',
        payload: expect.objectContaining({ code: SESSION_REPLACED_CODE }),
      })
    );
    expect(activeSessionsRows[0].is_active).toBe(false);
    expect(activeSessionsRows[0].blocked_reason).toBe('replaced_by_new_login');
    expect(expressSessionRows.has('cookie-A')).toBe(false);

    // Appareil A bloqué en JWT, en cookie ET même avec un vieux token sans sid
    const rejectedJwtA = await injectRequest(app, {
      method: 'GET',
      url: '/api/protected',
      headers: { Authorization: `Bearer ${jwtA}` },
    });
    expect(rejectedJwtA.status).toBe(401);
    expect(rejectedJwtA.body.code).toBe(SESSION_REPLACED_CODE);

    const rejectedCookieA = await injectRequest(app, {
      method: 'GET',
      url: '/api/protected',
      sessionUser: { id: uid, role: 'agent', sid: sidA },
    });
    expect(rejectedCookieA.status).toBe(401);
    expect(rejectedCookieA.body.code).toBe(SESSION_REPLACED_CODE);
    expect(rejectedCookieA.headers['x-cleared-cookie']).toBe('connect.sid');

    const legacyTokenNoSid = jwt.sign({ id: uid, role: 'agent' }, getJwtSecret(), { expiresIn: '1h' });
    const rejectedLegacy = await injectRequest(app, {
      method: 'GET',
      url: '/api/protected',
      headers: { Authorization: `Bearer ${legacyTokenNoSid}` },
    });
    expect(rejectedLegacy.status).toBe(401);
    expect(rejectedLegacy.body.code).toBe(SESSION_REPLACED_CODE);

    // Handshake Socket.IO avec le token A révoqué est refusé
    const authMw = createSocketAuthMiddleware({ verifyActiveSession: true, logger: () => {} });
    const staleSocket: any = {
      id: 'sock-stale-A',
      handshake: { auth: { token: jwtA } },
      request: {},
      data: {},
    };
    const nextSpy = jest.fn();
    authMw(staleSocket, nextSpy);
    expect(nextSpy).toHaveBeenCalledWith(expect.objectContaining({ message: SESSION_REPLACED_CODE }));

    // Appareil B fonctionne parfaitement
    const jwtB = jwt.sign({ id: uid, role: 'agent', sid: sidB }, getJwtSecret(), { expiresIn: '1h' });
    const okB = await injectRequest(app, {
      method: 'GET',
      url: '/api/protected',
      headers: { Authorization: `Bearer ${jwtB}` },
    });
    expect(okB.status).toBe(200);
  });

  test("2. Race condition logout : le logout tardif de l'appareil A expulsé ne révoque PAS l'appareil B", async () => {
    const uid = 202;
    const sidA = 'sid-old-A';
    const sidB = 'sid-new-B';

    await activateSingleUserSession({ userId: uid, newSid: sidA });
    await activateSingleUserSession({ userId: uid, newSid: sidB });

    // Appareil A envoie tardivement POST /api/auth/logout avec son sidA expiré
    const reqFromA: any = {
      sessionID: 'express-A',
      session: {
        user: { id: uid, username: 'agent202', role: 'agent', sid: sidA },
        destroy: (cb: () => void) => cb(),
      },
      headers: {},
      body: { reason: 'session_expired' },
      socket: { remoteAddress: '127.0.0.1' },
      app: {},
    };
    const resFromA: any = {
      status: jest.fn(() => resFromA),
      clearCookie: jest.fn(),
      json: jest.fn(),
    };
    await logout(reqFromA, resFromA);

    // Appareil B DOIT rester valide !
    const checkB = await verifyActiveSessionForUser(uid, sidB);
    expect(checkB.valid).toBe(true);

    // Ensuite, lorsque B se déconnecte lui-même, B est bien révoqué (anti-rejeu JWT)
    const revoked = await revokeUserActiveSession(uid, sidB);
    expect(revoked).toBe(true);

    const checkBAfterLogout = await verifyActiveSessionForUser(uid, sidB);
    expect(checkBAfterLogout.valid).toBe(false);
    if (!checkBAfterLogout.valid) {
      expect(checkBAfterLogout.code).toBe(SESSION_REVOKED_CODE);
    }
  });
});
