import express from 'express';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import jwt from 'jsonwebtoken';
import bcryptjs from 'bcryptjs';
import { jest } from '@jest/globals';

// ── Dataset simulé de 250 alertes pour valider l'accès au-delà de 200 résultats ──
const ALL_250_NOTIFICATIONS = Array.from({ length: 250 }, (_, idx) => {
  const num = idx + 1;
  return {
    id: num,
    user_id: 42,
    alert_id: 1000 + num,
    message: `Notification #${num}`,
    type: 'alert',
    status: 'unread',
    is_read: false,
    created_at: new Date(Date.now() - idx * 60_000).toISOString(),
    alert_id_full: 1000 + num,
    title: `Alerte #${num}`,
    alert_message: `Description alerte #${num}`,
    nature: 'feu_brousse',
    region: 'Dakar',
    zone: '14.6928,-17.4467',
    lat: 14.6928,
    lon: -17.4467,
    departement: 'Dakar',
    commune: 'Plateau',
    arrondissement: 'Plateau',
    localite: 'Centre',
    sender_id: 7,
    alert_created_at: new Date(Date.now() - idx * 60_000).toISOString(),
    alert_updated_at: new Date(Date.now() - idx * 60_000).toISOString(),
    audio_path: null,
    image_path: null,
    sender_id_full: 7,
    username: 'agent7',
    first_name: 'Moussa',
    last_name: 'Diop',
    sender_phone: '770000000',
    role: 'agent',
    sender_region: 'Dakar',
    sender_departement: 'Dakar',
    sender_grade: 'Capitaine',
    sender_role_metier: 'IREF',
  };
});

const ALL_250_SENT_ALERTS = Array.from({ length: 250 }, (_, idx) => {
  const num = idx + 1;
  return {
    id: 2000 + num,
    title: `Envoyée #${num}`,
    message: `Alerte envoyée #${num}`,
    nature: 'braconnage',
    region: 'Thies',
    zone: '14.7886,-16.9260',
    lat: 14.7886,
    lon: -16.926,
    departement: 'Thies',
    commune: 'Thies Nord',
    arrondissement: 'Thies',
    localite: 'Thies',
    sender_id: 42,
    is_read: false,
    created_at: new Date(Date.now() - idx * 60_000).toISOString(),
    updated_at: new Date(Date.now() - idx * 60_000).toISOString(),
    audio_path: null,
    image_path: null,
    username: 'agent42',
    first_name: 'Awa',
    last_name: 'Ndiaye',
    role: 'agent',
    user_region: 'Thies',
    user_departement: 'Thies',
    grade: 'Lieutenant',
    role_metier_label: 'Chef de secteur',
  };
});

function extractLimitOffsetFromDrizzleSql(queryObj: any): { limit: number | null; offset: number } {
  const chunks: any[] = [];
  const walk = (node: any) => {
    if (!node) return;
    if (Array.isArray(node.queryChunks)) {
      for (const c of node.queryChunks) walk(c);
    } else if (Array.isArray(node.value)) {
      chunks.push(node.value.join(''));
    } else if (typeof node === 'number' || typeof node === 'string') {
      chunks.push(node);
    }
  };
  walk(queryObj);

  let limit: number | null = null;
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    const item = chunks[i];
    if (typeof item === 'string' && /\bLIMIT\b/i.test(item)) {
      const nextNum = chunks[i + 1];
      if (typeof nextNum === 'number') limit = nextNum;
    }
    if (typeof item === 'string' && /\bOFFSET\b/i.test(item)) {
      const nextNum = chunks[i + 1];
      if (typeof nextNum === 'number') offset = nextNum;
    }
  }
  return { limit, offset };
}

const mockPgQuery = jest.fn(async (_sql: string, _params?: any[]) => ({ rows: [] as any[] }));
const mockDbExecute = jest.fn(async (queryObj: any) => {
  const raw = JSON.stringify(queryObj ?? {});
  if (raw.includes('FROM notifications n') && raw.includes('LEFT JOIN alerts a')) {
    const { limit, offset } = extractLimitOffsetFromDrizzleSql(queryObj);
    return limit !== null
      ? ALL_250_NOTIFICATIONS.slice(offset, offset + limit)
      : ALL_250_NOTIFICATIONS.slice(offset);
  }
  if (raw.includes('FROM alerts a') && raw.includes('LEFT JOIN users u')) {
    const { limit, offset } = extractLimitOffsetFromDrizzleSql(queryObj);
    return limit !== null
      ? ALL_250_SENT_ALERTS.slice(offset, offset + limit)
      : ALL_250_SENT_ALERTS.slice(offset);
  }
  if (raw.includes('UPDATE active_sessions')) {
    return [];
  }
  return [];
});

await jest.unstable_mockModule('../db.js', () => ({
  db: {
    execute: mockDbExecute,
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
    getUserDomainsByUserId: jest.fn(async () => [
      { domain: 'ALERTE', active: true, role: 'agent' },
      { domain: 'CHASSE', active: true, role: 'agent' },
    ]),
    getUser: jest.fn(async (id: number) => ({ id, role: 'agent', username: `agent${id}` })),
    createHistory: jest.fn(async () => ({ id: 1 })),
  },
}));

await jest.unstable_mockModule('../lib/resolveAdminAreas.js', () => ({
  resolveAdministrativeAreas: jest.fn(async () => ({
    region: 'Dakar',
    departement: 'Dakar',
    arrondissement: 'Plateau',
    commune: 'Plateau',
    localite: 'Centre',
  })),
}));

const { getJwtSecret } = await import('../lib/securitySecrets.js');
const alertsRoutes = (await import('../routes/alerts.routes.js')).default;
const { heartbeat, logout } = await import('../controllers/auth.controller.js');
const { CustomPGStore } = await import('../utils/sessionStore.js');
const {
  hashPassword,
  comparePassword,
  getPasswordHashProviderName,
  __setNativeBcryptLoaderForTest,
} = await import('../lib/passwordHash.js');
const {
  extractSocketToken,
  onlyForSessionHandshake,
  createSocketAuthMiddleware,
  bindSocketHandlers,
  disconnectSessionSockets,
} = await import('../lib/socketAuth.js');

function signToken(payload: { id: number; role: string; isSuperAdmin?: boolean }) {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '1h' });
}

async function injectRequest(
  app: express.Express,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    jsonBody?: any;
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

    let bodyBuffer: Buffer | null = null;
    if (opts.jsonBody !== undefined) {
      bodyBuffer = Buffer.from(JSON.stringify(opts.jsonBody), 'utf8');
      if (!req.headers['content-type']) req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(bodyBuffer.length);
    }

    const chunks: Buffer[] = [];
    const resHeaders: Record<string, any> = {};
    const res: any = new PassThrough();
    res.statusCode = 200;
    res.headersSent = false;
    res.locals = {};
    res.setHeader = (k: string, v: any) => { resHeaders[k.toLowerCase()] = v; };
    res.getHeader = (k: string) => resHeaders[k.toLowerCase()];
    res.removeHeader = (k: string) => { delete resHeaders[k.toLowerCase()]; };
    res.clearCookie = (name: string) => { resHeaders['x-cleared-cookie'] = name; return res; };
    res.writeHead = (code: number, headers?: Record<string, any>) => {
      res.statusCode = code;
      if (headers) {
        for (const [k, v] of Object.entries(headers)) resHeaders[k.toLowerCase()] = v;
      }
      res.headersSent = true;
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
      try { parsed = raw ? JSON.parse(raw) : null; } catch {}
      resolve({ status: res.statusCode, body: parsed, headers: resHeaders });
      return res;
    };

    (app as any)(req, res, (err: any) => {
      if (err) reject(err);
      else resolve({ status: res.statusCode || 404, body: null, headers: resHeaders });
    });
    setImmediate(() => {
      if (bodyBuffer) req.push(bodyBuffer);
      req.push(null);
    });
  });
}

describe('Contrôles obligatoires pré-P1 (Pagination > 200, Sessions PG, bcrypt fallback, Socket.IO)', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/alerts', alertsRoutes);
  app.use('/api/v1/alerts', alertsRoutes);

  beforeEach(() => {
    jest.clearAllMocks();
    __setNativeBcryptLoaderForTest(null);
  });

  afterEach(() => {
    __setNativeBcryptLoaderForTest(null);
    jest.restoreAllMocks();
  });

  // ── CONTRÔLE 1 : Pagination des alertes au-delà de 200 ──────────────────
  test('C1. Alertes reçues & envoyées : > 200 résultats accessibles sans ?limit= ET paginables au-delà de 200 (/api et /api/v1)', async () => {
    const token = signToken({ id: 42, role: 'agent' });

    // 1) Sans ?limit= (compatibilité Web + APK EF Alerte / SN Chasse) -> les 250 alertes reçues sont retournées
    const fullReceivedLegacy = await injectRequest(app, {
      method: 'GET',
      url: '/api/alerts/received/42',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(fullReceivedLegacy.status).toBe(200);
    expect(fullReceivedLegacy.body).toHaveLength(250);
    expect(fullReceivedLegacy.body[249].id).toBe(250);

    // Parité /api/v1
    const fullReceivedV1 = await injectRequest(app, {
      method: 'GET',
      url: '/api/v1/alerts/received/42',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(fullReceivedV1.status).toBe(200);
    expect(fullReceivedV1.body).toHaveLength(250);

    // 2) Pagination explicite page 1 (limit=100, offset=0) -> hasMore = true
    const page1 = await injectRequest(app, {
      method: 'GET',
      url: '/api/v1/alerts/received/42?limit=100&offset=0',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(page1.status).toBe(200);
    expect(page1.body).toHaveLength(100);
    expect(page1.headers['x-pagination-limit']).toBe('100');
    expect(page1.headers['x-pagination-offset']).toBe('0');
    expect(page1.headers['x-pagination-count']).toBe('100');
    expect(page1.headers['x-pagination-has-more']).toBe('true');

    // 3) Pagination au-delà de 200 (limit=100, offset=200) -> 50 dernières alertes, hasMore = false
    const page3 = await injectRequest(app, {
      method: 'GET',
      url: '/api/v1/alerts/received/42?limit=100&offset=200',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(page3.status).toBe(200);
    expect(page3.body).toHaveLength(50);
    expect(page3.body[0].id).toBe(201);
    expect(page3.body[49].id).toBe(250);
    expect(page3.headers['x-pagination-has-more']).toBe('false');

    // 4) Alertes envoyées : 250 accessibles sans ?limit=, et pagination au-delà de 200
    const fullSent = await injectRequest(app, {
      method: 'GET',
      url: '/api/alerts/sent/42',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(fullSent.status).toBe(200);
    expect(fullSent.body).toHaveLength(250);

    const sentBeyond200 = await injectRequest(app, {
      method: 'GET',
      url: '/api/v1/alerts/sent/42?limit=100&offset=200',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(sentBeyond200.status).toBe(200);
    expect(sentBeyond200.body).toHaveLength(50);
    expect(sentBeyond200.headers['x-pagination-has-more']).toBe('false');
  });

  // ── CONTRÔLE 2 : Sessions PostgreSQL (throttling adaptatif + heartbeat + purge + logout) ──
  test('C2. CustomPGStore : throttling adaptatif sur session courte (zéro expiration prématurée) + heartbeat + destroy', async () => {
    const store = new CustomPGStore({
      touchThrottleMs: 300_000, // 5 min nominal
      enableBackgroundTasks: false,
    });

    let fakeNow = 1_700_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    // Session courte de 4 secondes -> le throttle effectif doit être plafonné à 1000 ms (maxAge / 4)
    const shortSession: any = {
      cookie: {
        originalMaxAge: 4_000,
        expires: new Date(fakeNow + 4_000),
      },
    };

    const callTouch = () =>
      new Promise<void>((resolve, reject) => {
        store.touch('sid-short-1', shortSession, (err) => (err ? reject(err) : resolve()));
      });

    await callTouch(); // t=0 -> UPDATE #1
    expect(mockPgQuery).toHaveBeenCalledTimes(1);

    fakeNow += 500; // t=500ms (< 1000ms) -> throttlé
    await callTouch();
    expect(mockPgQuery).toHaveBeenCalledTimes(1);

    fakeNow += 600; // t=1100ms (>= 1000ms) -> DOIT renouveler en base !
    shortSession.cookie.expires = new Date(fakeNow + 4_000);
    await callTouch();
    expect(mockPgQuery).toHaveBeenCalledTimes(2);

    // Déconnexion immédiate : destroy() exécute DELETE immédiatement
    await new Promise<void>((resolve, reject) => {
      store.destroy('sid-short-1', (err) => (err ? reject(err) : resolve()));
    });
    expect(mockPgQuery).toHaveBeenCalledTimes(3);
    expect(String(mockPgQuery.mock.calls[2][0])).toContain('DELETE FROM session WHERE sid = $1');

    // Purge des sessions expirées
    await store.pruneExpired();
    expect(mockPgQuery).toHaveBeenCalledTimes(4);
    expect(String(mockPgQuery.mock.calls[3][0])).toContain('expire <= CURRENT_TIMESTAMP');
    store.stop();
  });

  test('C2b. Heartbeat : renouvelle lastHeartbeatAt et appelle req.session.touch() pour rafraîchir le cookie navigateur', async () => {
    let fakeNow = 1_700_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    const sessionTouch = jest.fn();
    const fakeSession: any = {
      user: { id: 42, username: 'agent42', role: 'agent' },
      touch: sessionTouch,
    };

    const req: any = {
      session: fakeSession,
      sessionID: 'sid-hb-1',
      user: fakeSession.user,
      body: {},
    };
    const jsonMock = jest.fn();
    const res: any = {
      status: jest.fn(() => res),
      json: jsonMock,
    };

    // 1er heartbeat -> doit marquer lastHeartbeatAt et appeler req.session.touch()
    await heartbeat(req, res);
    expect(sessionTouch).toHaveBeenCalledTimes(1);
    expect(fakeSession.lastHeartbeatAt).toBe(fakeNow);
    expect(jsonMock).toHaveBeenLastCalledWith(expect.objectContaining({ active: true }));

    // 2e heartbeat 60s plus tard (< 5 min) -> ne réécrit pas inutilement la session
    fakeNow += 60_000;
    await heartbeat(req, res);
    expect(sessionTouch).toHaveBeenCalledTimes(1);

    // 3e heartbeat 5 min plus tard -> renouvelle cookie + session DB
    fakeNow += 5 * 60 * 1000;
    await heartbeat(req, res);
    expect(sessionTouch).toHaveBeenCalledTimes(2);
    expect(fakeSession.lastHeartbeatAt).toBe(fakeNow);
  });

  // ── CONTRÔLE 3 : bcrypt natif + fallback bcryptjs explicite ──────────────
  test('C3. passwordHash : fonctionnement natif ET fallback bcryptjs vérifié avec hashes existants $2a$/$2b$', async () => {
    const secret = 'Syscodi!2026#Test';

    // 1) Mode natif (ou par défaut)
    const nativeProvider = await getPasswordHashProviderName();
    expect(['bcrypt-native', 'bcryptjs-fallback']).toContain(nativeProvider);
    const hashFromNative = await hashPassword(secret, 10);
    const hashFromBcryptJs = await bcryptjs.hash(secret, 10); // format $2a$ / $2b$

    expect(await comparePassword(secret, hashFromNative)).toBe(true);
    expect(await comparePassword(secret, hashFromBcryptJs)).toBe(true);
    expect(await comparePassword('wrong', hashFromNative)).toBe(false);

    // 2) Forcer une panne de chargement du binaire natif -> bascule automatique vers bcryptjs-fallback
    __setNativeBcryptLoaderForTest(async () => {
      throw new Error('ERR_DLOPEN_FAILED: simulated missing native prebuild');
    });

    expect(await getPasswordHashProviderName()).toBe('bcryptjs-fallback');
    // Un hash existant produit par bcrypt natif reste vérifiable en mode fallback
    expect(await comparePassword(secret, hashFromNative)).toBe(true);
    expect(await comparePassword('wrong', hashFromNative)).toBe(false);
    // Un hash existant bcryptjs reste vérifiable
    expect(await comparePassword(secret, hashFromBcryptJs)).toBe(true);
    // Un nouveau hash produit en fallback est compatible avec natif et bcryptjs
    const fallbackHash = await hashPassword(secret, 10);
    expect(await bcryptjs.compare(secret, fallbackHash)).toBe(true);
  });

  // ── CONTRÔLE 4 : Sécurité Socket.IO (auth handshake, anti-IDOR, plafond, révocation) ──
  test('C4. Socket.IO : rejette anonymes & JWT forgés, accepte JWT/session valides, bloque usurpation IDOR et révoque sur logout', () => {
    // 1) Extraction de token depuis auth.token, Authorization: Bearer et query.token
    expect(extractSocketToken({ auth: { token: 'abc' } })).toBe('abc');
    expect(extractSocketToken({ headers: { authorization: 'Bearer def' } })).toBe('def');
    expect(extractSocketToken({ query: { token: 'ghi' } })).toBe('ghi');
    expect(extractSocketToken({})).toBeNull();

    // 2) onlyForSessionHandshake : 0 appel DB pour polling et clients JWT sans cookie connect.sid
    const sessionMw = jest.fn((_req: any, _res: any, next: any) => next());
    const wrappedSessionMw = onlyForSessionHandshake(sessionMw as any);
    const nextSpy = jest.fn();

    wrappedSessionMw({ _query: {}, headers: {} } as any, {} as any, nextSpy); // mobile JWT sans cookie
    expect(sessionMw).toHaveBeenCalledTimes(0);

    wrappedSessionMw({ _query: { sid: 'poll-123' }, headers: { cookie: 'connect.sid=xyz' } } as any, {} as any, nextSpy); // paquet polling
    expect(sessionMw).toHaveBeenCalledTimes(0);

    wrappedSessionMw({ _query: {}, headers: { cookie: 'connect.sid=xyz' } } as any, {} as any, nextSpy); // handshake initial Web
    expect(sessionMw).toHaveBeenCalledTimes(1);

    // 3) Middleware d'authentification Socket.IO
    const authMw = createSocketAuthMiddleware({ logger: () => {} });

    // 3a. Anonyme -> rejeté
    const anonSocket: any = { id: 'sock-anon', handshake: {}, request: {}, data: {} };
    const anonNext = jest.fn();
    authMw(anonSocket, anonNext);
    expect(anonNext).toHaveBeenCalledWith(expect.any(Error));
    expect(anonSocket.data.userId).toBeUndefined();

    // 3b. JWT forgé sans session -> rejeté
    const forgedSocket: any = {
      id: 'sock-forged',
      handshake: { auth: { token: 'invalid.jwt.token' } },
      request: {},
      data: {},
    };
    const forgedNext = jest.fn();
    authMw(forgedSocket, forgedNext);
    expect(forgedNext).toHaveBeenCalledWith(expect.any(Error));

    // 3c. JWT valide -> accepté
    const validToken = signToken({ id: 42, role: 'agent' });
    const jwtSocket: any = {
      id: 'sock-jwt-42',
      handshake: { auth: { token: validToken } },
      request: {},
      data: {},
    };
    const jwtNext = jest.fn();
    authMw(jwtSocket, jwtNext);
    expect(jwtNext).toHaveBeenCalledWith();
    expect(jwtSocket.data.userId).toBe(42);
    expect(jwtSocket.data.authSource).toBe('jwt');

    // 3d. Session Express valide -> acceptée
    const sessionSocket: any = {
      id: 'sock-sess-77',
      handshake: {},
      request: { sessionID: 'sid-web-77', session: { user: { id: 77, role: 'agent' } } },
      data: {},
    };
    const sessNext = jest.fn();
    authMw(sessionSocket, sessNext);
    expect(sessNext).toHaveBeenCalledWith();
    expect(sessionSocket.data.userId).toBe(77);
    expect(sessionSocket.data.authSource).toBe('session');
    expect(sessionSocket.data.sessionId).toBe('sid-web-77');

    // 4) bindSocketHandlers : anti-IDOR, plafond par utilisateur, déconnexion et révocation session
    const fakeIo: any = new EventEmitter();
    fakeIo.sockets = { sockets: new Map<string, any>() };
    const userSockets = new Map<number, string[]>();
    bindSocketHandlers(fakeIo, userSockets, { maxSocketsPerUser: 2, logger: () => {} });

    const makeFakeSocket = (id: string, userId: number, sessionId: string | null = null) => {
      const sock: any = new EventEmitter();
      sock.id = id;
      sock.data = { userId, authSource: sessionId ? 'session' : 'jwt', sessionId };
      sock.emitted = [] as Array<{ event: string; payload: any }>;
      sock.disconnected = false;
      const origEmit = sock.emit.bind(sock);
      sock.triggerClientEvent = (event: string, ...args: any[]) => origEmit(event, ...args);
      sock.emit = (event: string, payload?: any) => {
        sock.emitted.push({ event, payload });
        return true;
      };
      sock.disconnect = () => {
        sock.disconnected = true;
      };
      fakeIo.sockets.sockets.set(id, sock);
      return sock;
    };

    const s1 = makeFakeSocket('s-1', 42);
    fakeIo.emit('connection', s1);
    expect(userSockets.get(42)).toEqual(['s-1']);

    // Tentative d'usurpation : user 42 tente de s'abonner aux notifications de user 1 (SuperAdmin)
    s1.triggerClientEvent('authenticate', 1);
    expect(userSockets.get(1)).toBeUndefined();
    expect(userSockets.get(42)).toEqual(['s-1']);
    expect(s1.emitted).toContainEqual(
      expect.objectContaining({
        event: 'auth_error',
        payload: expect.objectContaining({ code: 'SOCKET_USER_MISMATCH' }),
      })
    );

    // Authentification légitime de son propre ID (compatibilité client)
    s1.triggerClientEvent('authenticate', 42);
    expect(s1.emitted).toContainEqual({ event: 'authenticated', payload: { userId: 42 } });

    // Plafond maxSocketsPerUser=2 : une 3e connexion évince s-1
    const s2 = makeFakeSocket('s-2', 42);
    const s3 = makeFakeSocket('s-3', 42);
    fakeIo.emit('connection', s2);
    fakeIo.emit('connection', s3);
    expect(userSockets.get(42)).toEqual(['s-2', 's-3']);
    expect(s1.disconnected).toBe(true);

    // Déconnexion propre de s-2
    s2.triggerClientEvent('disconnect');
    expect(userSockets.get(42)).toEqual(['s-3']);

    // Révocation sur logout : seul le socket lié à la session révoquée est déconnecté
    const sWeb = makeFakeSocket('s-web', 77, 'sid-web-77');
    const sOtherDevice = makeFakeSocket('s-other', 77, 'sid-web-other');
    fakeIo.emit('connection', sWeb);
    fakeIo.emit('connection', sOtherDevice);
    expect(userSockets.get(77)).toEqual(['s-web', 's-other']);

    const revokedCount = disconnectSessionSockets(fakeIo, userSockets, 'sid-web-77');
    expect(revokedCount).toBe(1);
    expect(sWeb.disconnected).toBe(true);
    expect(sOtherDevice.disconnected).toBe(false);
    expect(userSockets.get(77)).toEqual(['s-other']);
  });

  test('C6. Logout détruit immédiatement la session et révoque le socket associé', async () => {
    const fakeIo: any = new EventEmitter();
    fakeIo.sockets = { sockets: new Map<string, any>() };
    const userSockets = new Map<number, string[]>();
    bindSocketHandlers(fakeIo, userSockets, { logger: () => {} });

    const sWeb: any = new EventEmitter();
    sWeb.id = 'sock-logout-1';
    sWeb.data = { userId: 99, authSource: 'session', sessionId: 'sid-logout-99' };
    sWeb.disconnected = false;
    sWeb.disconnect = () => { sWeb.disconnected = true; };
    fakeIo.sockets.sockets.set(sWeb.id, sWeb);
    fakeIo.emit('connection', sWeb);
    expect(userSockets.get(99)).toEqual(['sock-logout-1']);

    const destroyMock = jest.fn((cb: (err?: any) => void) => cb());
    const clearCookieMock = jest.fn();
    const jsonMock = jest.fn();
    const req: any = {
      sessionID: 'sid-logout-99',
      session: {
        user: { id: 99, username: 'agent99', role: 'agent' },
        destroy: destroyMock,
      },
      headers: {},
      body: { reason: 'manual' },
      socket: { remoteAddress: '127.0.0.1' },
      app: { io: fakeIo, userSockets },
    };
    const res: any = {
      status: jest.fn(() => res),
      clearCookie: clearCookieMock,
      json: jsonMock,
    };

    await logout(req, res);
    expect(destroyMock).toHaveBeenCalledTimes(1);
    expect(clearCookieMock).toHaveBeenCalledWith('connect.sid');
    expect(sWeb.disconnected).toBe(true);
    expect(userSockets.get(99)).toBeUndefined();
    expect(jsonMock).toHaveBeenCalledWith({ message: 'Déconnexion réussie' });
  });
});
