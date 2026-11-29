import express from 'express';
import { PassThrough } from 'node:stream';
import jwt from 'jsonwebtoken';
import { jest } from '@jest/globals';

// État mocké en mémoire pour simuler les comptes utilisateurs et leurs domaines en base
const mockUserDomains = new Map<number, Array<{ domain: string; active: boolean; role?: string }>>();
const mockSuperAdmins = new Set<number>();

await jest.unstable_mockModule('../db.js', () => ({
  db: {
    execute: jest.fn(async () => []),
    select: jest.fn(() => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => [],
          }),
          limit: async () => [],
        }),
      }),
    })),
  },
  pg: {
    query: jest.fn(async () => ({ rows: [] })),
  },
}));

await jest.unstable_mockModule('../storage.js', () => ({
  storage: {
    isSuperAdmin: jest.fn(async (userId: number) => mockSuperAdmins.has(userId)),
    getUserDomainsByUserId: jest.fn(async (userId: number) => mockUserDomains.get(userId) ?? []),
    getUser: jest.fn(async (userId: number) => ({ id: userId, role: 'agent' })),
    getHunterByIdNumber: jest.fn(async () => null),
    getAllPermits: jest.fn(async () => []),
    getAllHunters: jest.fn(async () => []),
    createMessage: jest.fn(async (m: any) => ({ id: 1, ...m })),
  },
}));

const { getJwtSecret, getSessionSecret } = await import('../lib/securitySecrets.js');
const { isAuthenticated } = await import('../routes/middlewares/auth.middleware.js');
const { checkDomain } = await import('../routes/middlewares/domain.middleware.js');
const huntersRoutes = (await import('../routes/hunters.routes.js')).default;
const permitsRoutes = (await import('../routes/permits.routes.js')).default;
const infractionsRoutes = (await import('../routes/infractions.routes.js')).default;
const alertsRoutes = (await import('../routes/alerts.routes.js')).default;
const syncRoutes = (await import('../routes/sync.routes.js')).default;
const hunterAttachmentsRoutes = (await import('../routes/hunterAttachments.routes.js')).default;

function buildTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/hunters', huntersRoutes);
  app.use('/api/permits', permitsRoutes);
  app.use('/api/infractions', infractionsRoutes);
  app.use('/api/alerts', alertsRoutes);
  app.use('/api/sync', syncRoutes);
  app.use('/api', hunterAttachmentsRoutes);

  // Route représentative du domaine REBOISEMENT protégée comme reboisement.routes.ts
  app.get('/api/reboisement/reports', isAuthenticated, checkDomain('REBOISEMENT'), (_req, res) => {
    res.json({ ok: true, domain: 'REBOISEMENT' });
  });

  // Route représentative du domaine CHASSE
  app.get('/api/chasse/ping', isAuthenticated, checkDomain('CHASSE'), (_req, res) => {
    res.json({ ok: true, domain: 'CHASSE' });
  });

  return app;
}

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
    rawBody?: Buffer;
  }
): Promise<{ status: number; body: any }> {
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
    if (opts.rawBody) {
      bodyBuffer = opts.rawBody;
    } else if (opts.jsonBody !== undefined) {
      bodyBuffer = Buffer.from(JSON.stringify(opts.jsonBody), 'utf8');
      if (!req.headers['content-type']) req.headers['content-type'] = 'application/json';
    }
    if (bodyBuffer) {
      req.headers['content-length'] = String(bodyBuffer.length);
    }

    const chunks: Buffer[] = [];
    const resHeaders: Record<string, any> = {};
    const res: any = new PassThrough();
    res.statusCode = 200;
    res.headersSent = false;
    res.locals = {};
    res.setHeader = (k: string, v: any) => {
      resHeaders[k.toLowerCase()] = v;
    };
    res.getHeader = (k: string) => resHeaders[k.toLowerCase()];
    res.removeHeader = (k: string) => {
      delete resHeaders[k.toLowerCase()];
    };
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
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {}
      resolve({ status: res.statusCode, body: parsed });
      return res;
    };

    try {
      (app as any)(req, res, (err: any) => {
        if (err) reject(err);
        else resolve({ status: res.statusCode || 404, body: null });
      });
      setImmediate(() => {
        if (bodyBuffer) req.push(bodyBuffer);
        req.push(null);
      });
    } catch (err) {
      reject(err);
    }
  });
}

describe('SCODI — Sécurité Multi-Domaines, Routes et Pièces Jointes', () => {
  const app = buildTestApp();

  beforeEach(() => {
    mockUserDomains.clear();
    mockSuperAdmins.clear();

    // User 10 : Agent CHASSE uniquement
    mockUserDomains.set(10, [{ domain: 'CHASSE', active: true, role: 'agent' }]);

    // User 20 : Agent multi-domaines (CHASSE + REBOISEMENT) avec un seul compte
    mockUserDomains.set(20, [
      { domain: 'CHASSE', active: true, role: 'agent' },
      { domain: 'REBOISEMENT', active: true, role: 'agent' },
    ]);

    // User 30 : Agent REBOISEMENT uniquement
    mockUserDomains.set(30, [{ domain: 'REBOISEMENT', active: true, role: 'agent' }]);
  });

  test('1. Agent CHASSE uniquement -> accès à CHASSE autorisé', async () => {
    const token = signToken({ id: 10, role: 'agent' });
    const res = await injectRequest(app, {
      method: 'GET',
      url: '/api/chasse/ping',
      headers: { Authorization: `Bearer ${token}`, 'X-Domain': 'CHASSE' },
    });
    expect(res.status).toBe(200);
  });

  test('2 & 3. Agent multi-domaines (CHASSE + REBOISEMENT) -> accès aux deux domaines avec le même compte', async () => {
    const token = signToken({ id: 20, role: 'agent' });

    const resChasse = await injectRequest(app, {
      method: 'GET',
      url: '/api/chasse/ping',
      headers: { Authorization: `Bearer ${token}`, 'X-Domain': 'CHASSE' },
    });
    expect(resChasse.status).toBe(200);

    const resReboisement = await injectRequest(app, {
      method: 'GET',
      url: '/api/reboisement/reports',
      headers: { Authorization: `Bearer ${token}`, 'X-Domain': 'REBOISEMENT' },
    });
    expect(resReboisement.status).toBe(200);
  });

  test('4. Agent CHASSE uniquement -> tentative d’accès à REBOISEMENT refusée (403)', async () => {
    const token = signToken({ id: 10, role: 'agent' });
    const res = await injectRequest(app, {
      method: 'GET',
      url: '/api/reboisement/reports',
      headers: { Authorization: `Bearer ${token}`, 'X-Domain': 'REBOISEMENT' },
    });
    expect(res.status).toBe(403);
  });

  test('5. Agent multi-domaines -> falsification de X-Domain vers un domaine non attribué (ALERTE) refusée (403)', async () => {
    const token = signToken({ id: 20, role: 'agent' });
    const res = await injectRequest(app, {
      method: 'GET',
      url: '/api/alerts/map',
      headers: { Authorization: `Bearer ${token}`, 'X-Domain': 'ALERTE' },
    });
    expect(res.status).toBe(403);
  });

  test('6. Utilisateur non authentifié -> accès aux routes privées (permits, hunters, alerts, infractions, sync) refusé (401)', async () => {
    const endpoints = [
      '/api/permits',
      '/api/permits/debug/count',
      '/api/hunters',
      '/api/alerts/map',
      '/api/infractions/resolve-areas',
      '/api/infractions/test-resolve',
      '/api/infractions/codes/documents/1/file',
    ];
    for (const ep of endpoints) {
      const res = await injectRequest(app, { method: 'GET', url: ep });
      expect(res.status).toBe(401);
    }

    const syncRes = await injectRequest(app, {
      method: 'POST',
      url: '/api/sync/batch',
      jsonBody: { deviceId: 'dev-1', items: [] },
    });
    expect(syncRes.status).toBe(401);
  });

  test('7. Synchronisation /api/sync/batch -> refuse les items de domaines non autorisés (403)', async () => {
    const tokenReboisement = signToken({ id: 30, role: 'agent' });
    const res = await injectRequest(app, {
      method: 'POST',
      url: '/api/sync/batch',
      headers: { Authorization: `Bearer ${tokenReboisement}` },
      jsonBody: {
        deviceId: 'dev-reboisement-1',
        items: [
          {
            mutationId: 'mut-chasse-1',
            entity: 'hunting_report',
            action: 'create',
            payload: { location: 'Thies' },
          },
        ],
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0].ok).toBe(false);
    expect(res.body.results[0].statusCode).toBe(403);
  });

  test('8. Exception publique -> GET /api/hunters/check-id/:id accessible sans authentification', async () => {
    const res = await injectRequest(app, {
      method: 'GET',
      url: '/api/hunters/check-id/CNI-TEST-001',
    });
    expect(res.status).toBe(200);
    expect(res.body.exists).toBe(false);
  });

  test('9. Path Traversal uploadId -> POST /api/attachments/chunk rejette ../../evil (400)', async () => {
    const token = signToken({ id: 10, role: 'agent' });
    const boundary = '----ScodiTestBoundary';
    const parts = [
      `--${boundary}\r\nContent-Disposition: form-data; name="uploadId"\r\n\r\n../../evil\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="chunkIndex"\r\n\r\n0\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="totalChunks"\r\n\r\n1\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="chunkHash"\r\n\r\n${'0'.repeat(64)}\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="chunk"; filename="test.txt"\r\nContent-Type: text/plain\r\n\r\nhello\r\n`,
      `--${boundary}--\r\n`,
    ];
    const rawBody = Buffer.from(parts.join(''), 'utf8');

    const res = await injectRequest(app, {
      method: 'POST',
      url: '/api/attachments/chunk',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      rawBody,
    });
    expect(res.status).toBe(400);
  });

  test('10. Secrets en production -> getJwtSecret et getSessionSecret bloquent si absents en NODE_ENV=production', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevJwt = process.env.JWT_SECRET;
    const prevJwtToken = process.env.JWT_TOKEN;
    const prevSess = process.env.SESSION_SECRET;

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.JWT_SECRET;
      delete process.env.JWT_TOKEN;
      delete process.env.SESSION_SECRET;

      expect(() => getJwtSecret()).toThrow();
      expect(() => getSessionSecret()).toThrow();
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevJwt !== undefined) process.env.JWT_SECRET = prevJwt;
      if (prevJwtToken !== undefined) process.env.JWT_TOKEN = prevJwtToken;
      if (prevSess !== undefined) process.env.SESSION_SECRET = prevSess;
    }
  });
});
