import express from 'express';
import { PassThrough } from 'node:stream';
import jwt from 'jsonwebtoken';
import { jest } from '@jest/globals';

const mockUserDomains = new Map<number, Array<{ domain: string; active: boolean; role?: string }>>();

await jest.unstable_mockModule('../config.js', () => ({
  getDatabaseUrl: () => 'postgresql://localhost:5432/test',
  loadDatabaseConfig: () => ({}),
  getConfigFilePath: () => 'db-config.json',
}));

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
  DatabaseStorage: class {},
  storage: {
    isSuperAdmin: jest.fn(async () => false),
    getUserDomainsByUserId: jest.fn(async (userId: number) => mockUserDomains.get(userId) ?? []),
    getUser: jest.fn(async (userId: number) => ({ id: userId, role: 'agent' })),
    getHunterByIdNumber: jest.fn(async () => null),
    getAllPermits: jest.fn(async () => []),
  },
}));

const { getJwtSecret } = await import('../lib/securitySecrets.js');
const registerRoutes = (await import('../routes/index.js')).default;

function buildApp() {
  const app = express();
  app.use(express.json());
  registerRoutes(app);
  return app;
}

function signToken(payload: { id: number; role: string }) {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '1h' });
}

async function inject(
  app: express.Express,
  method: string,
  url: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: Record<string, any>; body: any }> {
  return new Promise((resolve, reject) => {
    const dummySocket: any = new PassThrough();
    dummySocket.remoteAddress = '127.0.0.1';
    dummySocket.destroy = () => dummySocket;
    const req: any = new PassThrough();
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    req.connection = dummySocket;
    req.socket = dummySocket;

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
    res.writeHead = (code: number, h?: Record<string, any>) => {
      res.statusCode = code;
      if (h) for (const [k, v] of Object.entries(h)) resHeaders[k.toLowerCase()] = v;
      return res;
    };
    res.write = (c: any) => {
      if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      return true;
    };
    res.end = (c?: any) => {
      if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: any = raw;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {}
      resolve({ status: res.statusCode, headers: resHeaders, body });
      return res;
    };

    try {
      (app as any)(req, res, (err: any) => {
        if (err) reject(err);
        else resolve({ status: res.statusCode || 404, headers: resHeaders, body: null });
      });
      setImmediate(() => req.push(null));
    } catch (e) {
      reject(e);
    }
  });
}

describe('SCODI Lot 1 — Compatibilité /api/v1 et routes historiques /api/*', () => {
  const app = buildApp();

  beforeEach(() => {
    mockUserDomains.clear();
    mockUserDomains.set(10, [{ domain: 'CHASSE', active: true, role: 'agent' }]);
    mockUserDomains.set(30, [{ domain: 'REBOISEMENT', active: true, role: 'agent' }]);
  });

  test('1. /api/health et /api/v1/health répondent 200 avec le header X-API-Version', async () => {
    const legacy = await inject(app, 'GET', '/api/health');
    expect(legacy.status).toBe(200);
    expect(legacy.body.status).toBe('ok');
    expect(legacy.headers['x-api-version']).toBe('legacy');

    const v1 = await inject(app, 'GET', '/api/v1/health');
    expect(v1.status).toBe(200);
    expect(v1.body.status).toBe('ok');
    expect(v1.headers['x-api-version']).toBe('v1');
  });

  test('2. Exception publique /hunters/check-id/:id préservée sur /api et /api/v1', async () => {
    const legacy = await inject(app, 'GET', '/api/hunters/check-id/CNI-1');
    const v1 = await inject(app, 'GET', '/api/v1/hunters/check-id/CNI-1');
    expect(legacy.status).toBe(200);
    expect(v1.status).toBe(200);
    expect(v1.body.exists).toBe(false);
  });

  test('3. Routes privées sans authentification renvoient 401 sur /api et /api/v1', async () => {
    const legacy = await inject(app, 'GET', '/api/permits');
    const v1 = await inject(app, 'GET', '/api/v1/permits');
    expect(legacy.status).toBe(401);
    expect(v1.status).toBe(401);
  });

  test('4. Contrôle multi-domaines préservé sur /api et /api/v1 (403 hors domaine)', async () => {
    const tokenReboisement = signToken({ id: 30, role: 'agent' });
    const legacy = await inject(app, 'GET', '/api/permits', {
      Authorization: `Bearer ${tokenReboisement}`,
    });
    const v1 = await inject(app, 'GET', '/api/v1/permits', {
      Authorization: `Bearer ${tokenReboisement}`,
    });
    expect(legacy.status).toBe(403);
    expect(v1.status).toBe(403);

    const tokenChasse = signToken({ id: 10, role: 'agent' });
    const v1Reboisement = await inject(app, 'GET', '/api/v1/reboisement/reports', {
      Authorization: `Bearer ${tokenChasse}`,
    });
    expect(v1Reboisement.status).toBe(403);
  });

  test('5. Routes inconnues renvoient 401 sans auth et 404 JSON avec auth sur /api et /api/v1', async () => {
    const legacyNoAuth = await inject(app, 'GET', '/api/route-inexistante');
    const v1NoAuth = await inject(app, 'GET', '/api/v1/route-inexistante');
    expect(legacyNoAuth.status).toBe(401);
    expect(v1NoAuth.status).toBe(401);

    const tokenChasse = signToken({ id: 10, role: 'agent' });
    const legacy = await inject(app, 'GET', '/api/route-inexistante', {
      Authorization: `Bearer ${tokenChasse}`,
    });
    const v1 = await inject(app, 'GET', '/api/v1/route-inexistante', {
      Authorization: `Bearer ${tokenChasse}`,
    });
    expect(legacy.status).toBe(404);
    expect(v1.status).toBe(404);
  });
});
