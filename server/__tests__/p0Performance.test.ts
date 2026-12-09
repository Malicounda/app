import express from 'express';
import { PassThrough } from 'node:stream';
import jwt from 'jsonwebtoken';
import bcryptjs from 'bcryptjs';
import { jest } from '@jest/globals';

const mockUserDomains = new Map<number, Array<{ domain: string; active: boolean; role?: string }>>();
const mockSuperAdmins = new Set<number>();

const mockDbExecute = jest.fn(async (_q?: any) => [] as any[]);
const mockDbSelect = jest.fn(() => ({
  from: () => ({
    where: () => ({
      orderBy: () => ({
        limit: async () => [],
      }),
      limit: async () => [],
    }),
  }),
}));
const mockPgQuery = jest.fn(async (_sql: string, _params?: any[]) => ({ rows: [] as any[] }));

const mockIsSuperAdmin = jest.fn(async (userId: number) => mockSuperAdmins.has(userId));
const mockGetUserDomainsByUserId = jest.fn(
  async (userId: number, _opts?: { skipSuperAdminCheck?: boolean }) => mockUserDomains.get(userId) ?? []
);
const mockGetMessagesBySender = jest.fn(async () => [] as any[]);
const mockGetMessagesByRecipient = jest.fn(async () => [] as any[]);
const mockGetGroupMessagesBySender = jest.fn(async () => [] as any[]);
const mockGetMessagesByParent = jest.fn(async () => [] as any[]);
const mockGetMessagesByParentIds = jest.fn(async () => [] as any[]);
const mockGetGroupReadsWithUsers = jest.fn(async () => [] as any[]);
const mockGetGroupReadsWithUsersByMessageIds = jest.fn(async () => [] as any[]);
const mockResolveAdministrativeAreas = jest.fn(async (_lat: number, _lon: number) => ({
  region: 'Dakar',
  departement: 'Dakar',
  arrondissement: 'Plateau',
  commune: 'Plateau',
  localite: 'Centre',
}));

await jest.unstable_mockModule('../db.js', () => ({
  db: {
    execute: mockDbExecute,
    select: mockDbSelect,
  },
  pg: {
    query: mockPgQuery,
  },
  sqlClient: jest.fn(async () => []),
}));

await jest.unstable_mockModule('../storage.js', () => ({
  storage: {
    isSuperAdmin: mockIsSuperAdmin,
    getUserDomainsByUserId: mockGetUserDomainsByUserId,
    getUser: jest.fn(async (userId: number) => ({ id: userId, role: 'agent' })),
    getAllHunters: jest.fn(async () => []),
    getAllPermits: jest.fn(async () => []),
    getMessagesBySender: mockGetMessagesBySender,
    getMessagesByRecipient: mockGetMessagesByRecipient,
    getGroupMessagesBySender: mockGetGroupMessagesBySender,
    getMessagesByParent: mockGetMessagesByParent,
    getMessagesByParentIds: mockGetMessagesByParentIds,
    getGroupReadsWithUsers: mockGetGroupReadsWithUsers,
    getGroupReadsWithUsersByMessageIds: mockGetGroupReadsWithUsersByMessageIds,
    createMessage: jest.fn(async (m: any) => ({ id: 1, ...m })),
  },
}));

await jest.unstable_mockModule('../services/messaging.service.js', () => ({
  MessagingService: {
    getAuthorizedContext: jest.fn(async () => null),
  },
  DomainResolver: {
    resolve: jest.fn(async () => ({ status: 'RESOLVED', domaineId: null })),
  },
}));

await jest.unstable_mockModule('../lib/messagingParticipants.js', () => ({
  buildParticipantMap: jest.fn(async (ids: number[]) => {
    const m = new Map<number, any>();
    for (const id of ids) {
      m.set(id, { id, firstName: `User${id}`, lastName: 'Test', role: 'agent' });
    }
    return m;
  }),
  isExternalHunterOrGuideViewer: () => false,
}));

await jest.unstable_mockModule('../lib/resolveAdminAreas.js', () => ({
  resolveAdministrativeAreas: mockResolveAdministrativeAreas,
}));

const { getJwtSecret } = await import('../lib/securitySecrets.js');
const { isAuthenticated } = await import('../routes/middlewares/auth.middleware.js');
const { checkDomain, invalidateUserDomainsCache } = await import('../routes/middlewares/domain.middleware.js');
const { parsePaginationParams } = await import('../lib/pagination.js');
const { shouldCompressInNode } = await import('../lib/productionConfig.js');
const { hashPassword, comparePassword, getPasswordHashProviderName } = await import('../lib/passwordHash.js');
const { CustomPGStore } = await import('../utils/sessionStore.js');
const permitsRoutes = (await import('../routes/permits.routes.js')).default;
const messagesRoutes = (await import('../routes/messages.routes.js')).default;
const alertsRoutes = (await import('../routes/alerts.routes.js')).default;
const syncRoutes = (await import('../routes/sync.routes.js')).default;

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/permits', permitsRoutes);
  app.use('/api/messages', messagesRoutes);
  app.use('/api/alerts', alertsRoutes);
  app.use('/api/sync', syncRoutes);
  app.get('/api/reboisement/ping', isAuthenticated, checkDomain('REBOISEMENT'), (_req, res) => {
    res.json({ ok: true });
  });
  return app;
}

function signToken(payload: { id: number; role: string; isSuperAdmin?: boolean; region?: string }) {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '1h' });
}

async function injectRequest(
  app: express.Express,
  opts: { method: string; url: string; headers?: Record<string, string>; jsonBody?: any }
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

describe('SYSCoDi Mission P0 - Corrections Performance, Anti-N+1 & Sécurité', () => {
  const app = buildApp();

  beforeEach(() => {
    jest.clearAllMocks();
    invalidateUserDomainsCache();
    mockUserDomains.clear();
    mockSuperAdmins.clear();
    mockUserDomains.set(10, [
      { domain: 'CHASSE', active: true, role: 'admin' },
      { domain: 'REBOISEMENT', active: true, role: 'agent' },
    ]);
    mockUserDomains.set(20, [{ domain: 'CHASSE', active: true, role: 'agent' }]);
  });

  test('1. Déduplication isSuperAdmin : 1 seul appel par requête (au lieu de 3) et sécurité intacte', async () => {
    const token = signToken({ id: 10, role: 'agent' });
    const res = await injectRequest(app, {
      method: 'GET',
      url: '/api/reboisement/ping',
      headers: { Authorization: `Bearer ${token}`, 'X-Domain': 'REBOISEMENT' },
    });

    expect(res.status).toBe(200);
    // Avant P0 : 3 appels (isAuthenticated + checkDomain + getUserDomainsByUserId). Après P0 : 1 seul.
    expect(mockIsSuperAdmin).toHaveBeenCalledTimes(1);
    expect(mockGetUserDomainsByUserId).toHaveBeenCalledTimes(1);
    expect(mockGetUserDomainsByUserId).toHaveBeenCalledWith(10, { skipSuperAdminCheck: true });

    // Révocation immédiate au tour suivant : l'invalidation du cache TTL reflète aussitôt la révocation
    mockUserDomains.set(10, [{ domain: 'CHASSE', active: true, role: 'agent' }]);
    invalidateUserDomainsCache(10);
    const revoked = await injectRequest(app, {
      method: 'GET',
      url: '/api/reboisement/ping',
      headers: { Authorization: `Bearer ${token}`, 'X-Domain': 'REBOISEMENT' },
    });
    expect(revoked.status).toBe(403);
  });

  test('2. Anti-N+1 GET /api/permits : 50 permis traités en O(1) requêtes SQL + pagination optionnelle', async () => {
    const fiftyPermits = Array.from({ length: 50 }, (_, i) => ({
      id: i + 1,
      permitNumber: `P-${1000 + i}`,
      hunterId: i + 100,
      issueDate: '2026-01-10',
      expiryDate: '2026-06-30',
      validityDays: 171,
      status: 'active',
      price: 25000,
      type: 'petite-chasse',
      categoryId: i % 2 === 0 ? 'petite-chasse-resident' : 'touriste-1-semaine',
    }));

    mockDbExecute.mockImplementation(async (q: any) => {
      const text = String(q?.queryChunks?.map((c: any) => c?.value?.join?.('') ?? '').join('') || '');
      if (text.includes('FROM permits p')) return fiftyPermits;
      if (text.includes('FROM permit_categories')) {
        return [
          { key: 'petite-chasse-resident', default_validity_days: 180, sous_categorie: null },
          { key: 'touriste-1-semaine', default_validity_days: 7, sous_categorie: '1-semaine' },
        ];
      }
      return [];
    });

    const token = signToken({ id: 10, role: 'admin' });
    const res = await injectRequest(app, {
      method: 'GET',
      url: '/api/permits?limit=50&offset=0',
      headers: { Authorization: `Bearer ${token}`, 'X-Domain': 'CHASSE' },
    });

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(50);
    expect(res.body[0].computedEffectiveValidityDays).toBe(180);
    expect(res.body[1].computedEffectiveValidityDays).toBe(7);
    expect(res.headers['x-pagination-limit']).toBe('50');
    expect(res.headers['x-pagination-offset']).toBe('0');
    // Avant P0 : 1 + 50*(2..4) = 101 à 201 requêtes db.execute/db.select. Après P0 : <= 4 requêtes total !
    expect(mockDbExecute.mock.calls.length + mockDbSelect.mock.calls.length).toBeLessThanOrEqual(5);
  });

  test('3. Anti-N+1 GET /api/messages/sent : 30 individuels + 10 groupes en 2 appels batch (au lieu de 40)', async () => {
    const sentIndividual = Array.from({ length: 30 }, (_, i) => ({
      id: i + 1,
      senderId: 20,
      recipientId: 100 + i,
      content: `Msg ${i + 1}`,
      isRead: i % 2 === 0,
      readAt: i % 2 === 0 ? '2026-12-01T10:00:00Z' : null,
    }));
    const sentGroup = Array.from({ length: 10 }, (_, i) => ({
      id: 500 + i,
      senderId: 20,
      content: `Group ${i + 1}`,
      targetRole: 'agent',
      targetRegion: 'Dakar',
    }));

    mockGetMessagesBySender.mockResolvedValueOnce(sentIndividual);
    mockGetGroupMessagesBySender.mockResolvedValueOnce(sentGroup);
    mockGetMessagesByParentIds.mockResolvedValueOnce([
      { id: 901, parentMessageId: 1, recipientId: 201, isRead: true, readAt: '2026-12-01T10:05:00Z' },
    ]);
    mockGetGroupReadsWithUsersByMessageIds.mockResolvedValueOnce([
      { messageId: 500, userId: 301, isRead: true, isDeleted: false, firstName: 'Awa', lastName: 'Diop', role: 'agent' },
    ]);

    const token = signToken({ id: 20, role: 'agent' });
    const res = await injectRequest(app, {
      method: 'GET',
      url: '/api/messages/sent?limit=30&offset=0',
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(40);
    expect(mockGetMessagesByParent).not.toHaveBeenCalled();
    expect(mockGetGroupReadsWithUsers).not.toHaveBeenCalled();
    expect(mockGetMessagesByParentIds).toHaveBeenCalledTimes(1);
    expect(mockGetGroupReadsWithUsersByMessageIds).toHaveBeenCalledTimes(1);
    expect(res.body[0].readers.length).toBe(2); // destinataire principal + enfant lu
    expect(res.body[30].readers.length).toBe(1); // groupe 500 lu par Awa Diop
    expect(res.headers['x-pagination-limit']).toBe('30');
  });

  test('4. Anti-N+1 Alertes : 0 appel PostGIS si zones stockées, et déduplication GPS si manquantes', async () => {
    const dbRows = [
      // 3 alertes déjà enrichies en base -> 0 appel PostGIS
      ...Array.from({ length: 3 }, (_, i) => ({
        id: i + 1,
        user_id: 20,
        alert_id: 10 + i,
        message: 'Alerte complète',
        type: 'alert',
        status: 'unread',
        is_read: false,
        created_at: '2026-12-01T09:00:00Z',
        alert_id_full: 10 + i,
        title: `Alerte ${i + 1}`,
        alert_message: 'Feu',
        nature: 'feu',
        region: 'Dakar',
        departement: 'Dakar',
        commune: 'Plateau',
        arrondissement: 'Plateau',
        localite: 'Centre',
        lat: 14.7167,
        lon: -17.4677,
        sender_id: 99,
      })),
      // 5 alertes sans zones admin partageant les mêmes coordonnées -> 1 seul appel PostGIS dédupliqué
      ...Array.from({ length: 5 }, (_, i) => ({
        id: 100 + i,
        user_id: 20,
        alert_id: 200 + i,
        message: 'Alerte GPS seule',
        type: 'alert',
        status: 'unread',
        is_read: false,
        created_at: '2026-12-01T09:00:00Z',
        alert_id_full: 200 + i,
        title: `GPS ${i + 1}`,
        alert_message: 'Braconnage',
        nature: 'braconnage',
        region: null,
        departement: null,
        commune: null,
        arrondissement: null,
        localite: null,
        lat: 14.7167,
        lon: -17.4677,
        sender_id: 99,
      })),
    ];

    mockDbExecute.mockResolvedValueOnce(dbRows);
    const token = signToken({ id: 20, role: 'agent' });
    const res = await injectRequest(app, {
      method: 'GET',
      url: '/api/alerts/received/20?limit=20&offset=0',
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(8);
    // Avant P0 : 8 appels PostGIS en parallèle. Après P0 : 1 seul appel dédupliqué !
    expect(mockResolveAdministrativeAreas).toHaveBeenCalledTimes(1);
    expect(res.headers['x-pagination-limit']).toBe('20');
  });

  test('5. CustomPGStore : throttling touch() (20 appels -> 1 SQL) + destroy() et pruneExpired() immédiats', async () => {
    const store = new CustomPGStore({
      touchThrottleMs: 60_000,
      enableBackgroundTasks: false,
    });
    const fakeSess: any = { cookie: { expires: new Date(Date.now() + 86400_000) } };

    for (let i = 0; i < 20; i++) {
      await new Promise<void>((resolve, reject) => {
        store.touch('sid-test-1', fakeSess, (err) => (err ? reject(err) : resolve()));
      });
    }
    expect(mockPgQuery).toHaveBeenCalledTimes(1);

    // destroy doit toujours supprimer immédiatement en base et purger l'entrée throttle
    await new Promise<void>((resolve, reject) => {
      store.destroy('sid-test-1', (err) => (err ? reject(err) : resolve()));
    });
    expect(mockPgQuery).toHaveBeenCalledTimes(2);
    expect(String(mockPgQuery.mock.calls[1][0])).toContain('DELETE FROM session');

    await store.pruneExpired();
    expect(mockPgQuery).toHaveBeenCalledTimes(3);
    expect(String(mockPgQuery.mock.calls[2][0])).toContain('expire <= CURRENT_TIMESTAMP');
    store.stop();
  });

  test('6. passwordHash : compatibilité croisée bcrypt natif <-> bcryptjs ($2a$/$2b$)', async () => {
    const provider = await getPasswordHashProviderName();
    expect(['bcrypt-native', 'bcryptjs-fallback']).toContain(provider);

    const legacyHash = await bcryptjs.hash('MotDePasseTest!2026', 10);
    expect(await comparePassword('MotDePasseTest!2026', legacyHash)).toBe(true);
    expect(await comparePassword('MauvaisMotDePasse', legacyHash)).toBe(false);

    const newHash = await hashPassword('MotDePasseTest!2026', 10);
    expect(await bcryptjs.compare('MotDePasseTest!2026', newHash)).toBe(true);
    expect(await comparePassword('MotDePasseTest!2026', newHash)).toBe(true);
  });

  test('7. Compression HTTP : évite la double compression en prod derrière Nginx', () => {
    expect(
      shouldCompressInNode({ 'x-forwarded-for': '203.0.113.10' }, { nodeEnv: 'production' })
    ).toBe(false);
    expect(
      shouldCompressInNode({}, { nodeEnv: 'production' })
    ).toBe(true);
    expect(
      shouldCompressInNode({}, { nodeEnv: 'production', disableAppCompression: 'true' })
    ).toBe(false);
    expect(
      shouldCompressInNode({ 'x-forwarded-for': '203.0.113.10' }, { nodeEnv: 'production', enableAppCompression: 'true' })
    ).toBe(true);
  });

  test('8. Validation pagination et borne maximale /api/sync/batch', async () => {
    expect(parsePaginationParams({}, { defaultLimit: null, maxLimit: 500 })).toEqual({
      limit: null,
      offset: 0,
      page: null,
      isPaginated: false,
    });
    expect(parsePaginationParams({ limit: '99999', offset: '-10' }, { maxLimit: 500 })).toEqual({
      limit: 500,
      offset: 0,
      page: null,
      isPaginated: true,
    });
    expect(parsePaginationParams({ page: '3', limit: '25' }, { maxLimit: 500 })).toEqual({
      limit: 25,
      offset: 50,
      page: 3,
      isPaginated: true,
    });

    const token = signToken({ id: 20, role: 'agent' });
    const oversizedItems = Array.from({ length: 101 }, (_, i) => ({
      mutationId: `m-${i}`,
      entity: 'alert',
      action: 'create',
      payload: {},
    }));
    const res = await injectRequest(app, {
      method: 'POST',
      url: '/api/sync/batch',
      headers: { Authorization: `Bearer ${token}` },
      jsonBody: { deviceId: 'dev-1', items: oversizedItems },
    });
    expect(res.status).toBe(400);
  });
});
