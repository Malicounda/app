import express from 'express';
import { PassThrough } from 'node:stream';
import jwt from 'jsonwebtoken';
import { jest } from '@jest/globals';

const superAdminUserIds = new Set<number>([1]);
let executeMode: 'empty' | 'populated' | 'error' = 'empty';

await jest.unstable_mockModule('../config.js', () => ({
  getDatabaseUrl: () => 'postgresql://secret_user:secret_pass@localhost:5432/scodi',
  loadDatabaseConfig: () => ({}),
  getConfigFilePath: () => 'db-config.json',
}));

await jest.unstable_mockModule('../db.js', () => ({
  db: {
    execute: jest.fn(async (queryObj: any) => {
      if (executeMode === 'error') {
        throw new Error('PG_FATAL: connection to postgres://secret_user:secret_pass failed');
      }
      if (executeMode === 'empty') {
        return [];
      }

      const text = JSON.stringify(queryObj ?? {});
      if (text.includes('SELECT 1 AS ok')) return [{ ok: 1 }];
      if (text.includes('PERCENTILE_CONT') && text.includes('total_requests')) {
        return [
          {
            total_requests: 120,
            error_4xx: 6,
            error_5xx: 2,
            conflict_409: 3,
            avg_duration_ms: '14.50',
            p50_duration_ms: '10.00',
            p95_duration_ms: '48.20',
          },
        ];
      }
      if (text.includes('GROUP BY api_version')) {
        return [
          { api_version: 'v1', count: 95 },
          { api_version: 'legacy', count: 25 },
        ];
      }
      if (text.includes('GROUP BY status_code')) {
        return [
          { status_code: 200, count: 112 },
          { status_code: 409, count: 3 },
        ];
      }
      if (text.includes('FROM idempotency_keys') && text.includes('processing')) {
        return [{ total: 4, processing: 1, completed: 3, expired: 0 }];
      }
      if (text.includes('FROM idempotency_keys')) {
        return [
          {
            id: 11,
            user_id: 2,
            method: 'POST',
            path: '/api/v1/permits',
            status: 'completed',
            status_code: 201,
            created_at: '2026-11-29T08:00:00Z',
            updated_at: '2026-11-29T08:00:01Z',
            expires_at: '2026-12-02T08:00:00Z',
          },
        ];
      }
      if (text.includes('FROM client_mutations') && text.includes('total_mutations')) {
        return [{ total_mutations: 2 }];
      }
      if (text.includes('FROM client_mutations')) {
        return [
          {
            id: 5,
            device_id: 'raw-android-device-secret-uuid',
            entity: 'alert',
            action: 'create',
            user_id: 4,
            created_at: '2026-11-29T07:00:00Z',
            applied_at: '2026-11-29T07:01:00Z',
          },
        ];
      }
      return [];
    }),
    insert: jest.fn(() => ({ values: jest.fn(async () => []) })),
    delete: jest.fn(() => ({ where: () => ({ returning: async () => [] }) })),
  },
  pg: {
    query: jest.fn(async () => ({ rows: [] })),
  },
}));

await jest.unstable_mockModule('../storage.js', () => ({
  DatabaseStorage: class {},
  storage: {
    isSuperAdmin: jest.fn(async (userId: number) => superAdminUserIds.has(userId)),
    getUserDomainsByUserId: jest.fn(async () => []),
    getUser: jest.fn(async (userId: number) => ({
      id: userId,
      role: userId === 1 ? 'superadmin' : userId === 2 ? 'admin' : 'agent',
      isSuperAdmin: superAdminUserIds.has(userId),
    })),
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

function makeToken(payload: { id: number; role: string; isSuperAdmin?: boolean }) {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '1h' });
}

async function inject(
  app: express.Express,
  opts: { method: string; url: string; headers?: Record<string, string> }
): Promise<{ status: number; headers: Record<string, any>; body: any }> {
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
    res.writeHead = (code: number, hdrs?: Record<string, any>) => {
      res.statusCode = code;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          headerMap[k.toLowerCase()] = v;
        }
      }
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
      let parsed: any = raw;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        // raw YAML or text
      }
      resolve({ status: res.statusCode, headers: headerMap, body: parsed });
      return res;
    };

    app(req, res, (err: any) => {
      if (err) reject(err);
    });
    reqStream.push(null);
  });
}

const ENDPOINTS = [
  '/overview',
  '/endpoints',
  '/auth-domains',
  '/idempotency',
  '/conflicts',
  '/sync',
  '/events',
  '/openapi',
  '/performance',
  '/db-sessions-health',
];

describe('SCODI Lot 6B — API Centre de supervision (/superadmin/api-center)', () => {
  beforeEach(() => {
    executeMode = 'empty';
  });

  test('1. Anonyme reçoit 401 sur toutes les routes (v1 et legacy)', async () => {
    const app = buildApp();
    for (const ep of ENDPOINTS) {
      const resV1 = await inject(app, { method: 'GET', url: `/api/v1/superadmin/api-center${ep}` });
      const resLegacy = await inject(app, { method: 'GET', url: `/api/superadmin/api-center${ep}` });
      expect(resV1.status).toBe(401);
      expect(resLegacy.status).toBe(401);
    }
  });

  test('2. Utilisateur ordinaire, admin métier et faux X-Domain reçoivent toujours 403', async () => {
    const app = buildApp();
    const agentToken = makeToken({ id: 3, role: 'agent', isSuperAdmin: false });
    const adminToken = makeToken({ id: 2, role: 'admin', isSuperAdmin: true }); // claim falsifié dans JWT, DB dit false

    for (const ep of ['/overview', '/idempotency', '/conflicts', '/events']) {
      const rAgent = await inject(app, {
        method: 'GET',
        url: `/api/v1/superadmin/api-center${ep}`,
        headers: {
          authorization: `Bearer ${agentToken}`,
          'x-domain': 'SUPERADMIN',
        },
      });
      const rAdmin = await inject(app, {
        method: 'GET',
        url: `/api/v1/superadmin/api-center${ep}`,
        headers: {
          authorization: `Bearer ${adminToken}`,
          'x-domain': 'CHASSE',
        },
      });

      expect(rAgent.status).toBe(403);
      expect(rAdmin.status).toBe(403);
    }
  });

  test('3. Véritable Super Admin accède aux 9 endpoints sur /api/v1 et /api avec données vides', async () => {
    const app = buildApp();
    const superToken = makeToken({ id: 1, role: 'superadmin', isSuperAdmin: true });
    executeMode = 'empty';

    for (const ep of ENDPOINTS) {
      const resV1 = await inject(app, {
        method: 'GET',
        url: `/api/v1/superadmin/api-center${ep}`,
        headers: { authorization: `Bearer ${superToken}` },
      });
      const resLegacy = await inject(app, {
        method: 'GET',
        url: `/api/superadmin/api-center${ep}`,
        headers: { authorization: `Bearer ${superToken}` },
      });

      expect(resV1.status).toBe(200);
      expect(resV1.headers['x-api-version']).toBe('v1');
      expect(resLegacy.status).toBe(200);
      expect(resLegacy.headers['x-api-version']).toBe('legacy');
    }

    const overview = await inject(app, {
      method: 'GET',
      url: '/api/v1/superadmin/api-center/overview',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(overview.body.summary.totalRequests).toBe(0);
    expect(overview.body.byVersion).toEqual([]);
  });

  test('4. Aucun secret, token, hash ou identifiant brut exposé dans les réponses peuplées', async () => {
    const app = buildApp();
    const superToken = makeToken({ id: 1, role: 'superadmin', isSuperAdmin: true });
    executeMode = 'populated';

    for (const ep of ENDPOINTS) {
      const res = await inject(app, {
        method: 'GET',
        url: `/api/v1/superadmin/api-center${ep}`,
        headers: { authorization: `Bearer ${superToken}` },
      });
      expect(res.status).toBe(200);
      const serialized = JSON.stringify(res.body);

      expect(serialized).not.toContain('sessionToken');
      expect(serialized).not.toContain('idempotencyKey');
      expect(serialized).not.toContain('requestHash');
      expect(serialized).not.toContain('lockToken');
      expect(serialized).not.toContain('responseBody');
      expect(serialized).not.toContain('raw-android-device-secret-uuid');
      expect(serialized).not.toContain('secret_pass');
      expect(serialized).not.toContain(getJwtSecret());
    }
  });

  test('5. Gestion propre des erreurs SQL (500 JSON sans fuite d’identifiants)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const app = buildApp();
    const superToken = makeToken({ id: 1, role: 'superadmin', isSuperAdmin: true });
    executeMode = 'error';

    const res = await inject(app, {
      method: 'GET',
      url: '/api/v1/superadmin/api-center/conflicts',
      headers: { authorization: `Bearer ${superToken}` },
    });

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('API_CENTER_QUERY_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('secret_pass');
    expect(JSON.stringify(res.body)).not.toContain('PG_FATAL');
    errorSpy.mockRestore();
  });
});
