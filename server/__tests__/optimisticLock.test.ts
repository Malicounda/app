import express from 'express';
import { PassThrough } from 'node:stream';
import jwt from 'jsonwebtoken';
import { jest } from '@jest/globals';

let mockHunter = {
  id: 1,
  firstName: 'Amadou',
  lastName: 'Diallo',
  dateOfBirth: '1990-01-01',
  idNumber: 'CNI-001',
  address: 'Thies',
  experience: 5,
  profession: 'Agriculteur',
  category: 'resident',
  isActive: true,
  isMinor: false,
  version: 2,
};

let mockPermit = {
  id: 10,
  permitNumber: 'P-2026-001',
  hunterId: 1,
  status: 'active',
  createdBy: 1,
  version: 3,
};

let mockReport = {
  id: 50,
  region: 'thies',
  level: 'departement',
  status: 'soumis',
  version: 4,
};

let mockMessage = {
  id: 80,
  senderId: 1,
  recipientId: 2,
  content: 'Message initial',
  createdAt: new Date(),
  version: 5,
};

await jest.unstable_mockModule('../db.js', () => ({
  db: {
    execute: jest.fn(async () => [{ ...mockPermit }]),
    query: {
      permits: {
        findFirst: jest.fn(async () => ({ ...mockPermit })),
      },
    },
    select: jest.fn(() => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            if ((globalThis as any).__testSelectMode === 'message_newer') return [];
            if ((globalThis as any).__testSelectMode === 'message_latest') return [{ ...mockMessage }];
            if ((globalThis as any).__testSelectMode === 'message_initial') {
              (globalThis as any).__testSelectMode = 'message_newer';
              return [{ ...mockMessage }];
            }
            return [{ ...mockPermit }];
          },
        }),
      }),
    })),
    update: jest.fn(() => ({
      set: (data: any) => ({
        where: (_where: any) => ({
          returning: async () => {
            if ((globalThis as any).__testUpdateTarget === 'message') {
              const expected = (globalThis as any).__testMessageExpectedVersion;
              if (expected !== undefined && expected !== null && expected !== mockMessage.version) {
                (globalThis as any).__testSelectMode = 'message_latest';
                return [];
              }
              mockMessage = { ...mockMessage, content: data.content ?? mockMessage.content, version: mockMessage.version + 1 };
              return [{ ...mockMessage }];
            }

            const expected = (globalThis as any).__testPermitExpectedVersion;
            if (expected !== undefined && expected !== null && expected !== mockPermit.version) {
              return [];
            }
            mockPermit = { ...mockPermit, ...data, version: mockPermit.version + 1 };
            return [{ ...mockPermit }];
          },
        }),
      }),
    })),
  },
  pg: { query: jest.fn(async () => ({ rows: [] })) },
}));

await jest.unstable_mockModule('../storage.js', () => ({
  storage: {
    isSuperAdmin: jest.fn(async () => false),
    getUserDomainsByUserId: jest.fn(async () => [
      { domain: 'CHASSE', active: true, role: 'admin' },
      { domain: 'REBOISEMENT', active: true, role: 'admin' },
    ]),
    getUser: jest.fn(async () => ({ id: 1, role: 'admin' })),
    createHistory: jest.fn(async () => ({})),
    updateHunterWithVersion: jest.fn(async (id: number, data: any, expectedVersion: number | null) => {
      // Simuler un micro-délai asynchrone avant la vérification atomique en base
      await new Promise((r) => setTimeout(r, 15));
      if (id !== mockHunter.id) return { status: 'not_found' };
      if (expectedVersion !== null && expectedVersion !== mockHunter.version) {
        return { status: 'conflict', currentHunter: { ...mockHunter } };
      }
      mockHunter = { ...mockHunter, ...data, version: mockHunter.version + 1 };
      return { status: 'updated', hunter: { ...mockHunter } };
    }),
    activateHunterProfileWithVersion: jest.fn(async (id: number, expectedVersion: number | null) => {
      if (id !== mockHunter.id) return { status: 'not_found' };
      if (expectedVersion !== null && expectedVersion !== mockHunter.version) {
        return { status: 'conflict', currentHunter: { ...mockHunter } };
      }
      mockHunter = { ...mockHunter, isActive: true, version: mockHunter.version + 1 };
      return { status: 'updated', hunter: { ...mockHunter } };
    }),
    suspendHunterWithVersion: jest.fn(async (id: number, expectedVersion: number | null) => {
      if (id !== mockHunter.id) return { status: 'not_found' };
      if (expectedVersion !== null && expectedVersion !== mockHunter.version) {
        return { status: 'conflict', currentHunter: { ...mockHunter } };
      }
      mockHunter = { ...mockHunter, isActive: false, version: mockHunter.version + 1 };
      return { status: 'updated', hunter: { ...mockHunter } };
    }),
    getReforestationReportById: jest.fn(async (id: number) =>
      id === mockReport.id ? { ...mockReport } : undefined
    ),
    updateReforestationReportStatusWithVersion: jest.fn(
      async (id: number, status: string, expectedVersion: number | null) => {
        if (id !== mockReport.id) return { status: 'not_found' };
        if (expectedVersion !== null && expectedVersion !== mockReport.version) {
          return { status: 'conflict', currentReport: { ...mockReport } };
        }
        mockReport = { ...mockReport, status, version: mockReport.version + 1 };
        return { status: 'updated', report: { ...mockReport } };
      }
    ),
  },
}));

const { getJwtSecret } = await import('../lib/securitySecrets.js');
const { extractExpectedVersion } = await import('../lib/optimisticLock.js');
const huntersRoutes = (await import('../routes/hunters.routes.js')).default;
const permitsRoutes = (await import('../routes/permits.routes.js')).default;
const reboisementRoutes = (await import('../routes/reboisement.routes.js')).default;
const messagesRoutes = (await import('../routes/messages.routes.js')).default;

function signAdminToken() {
  return jwt.sign({ id: 1, role: 'admin', region: 'thies' }, getJwtSecret(), { expiresIn: '1h' });
}

async function inject(
  app: express.Express,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    jsonBody?: any;
  }
): Promise<{ status: number; headers: Record<string, any>; body: any }> {
  return new Promise((resolve, reject) => {
    const dummySocket: any = new PassThrough();
    dummySocket.remoteAddress = '127.0.0.1';
    dummySocket.destroy = () => dummySocket;
    const req: any = new PassThrough();
    req.method = opts.method;
    req.url = opts.url;
    req.originalUrl = opts.url;
    req.headers = Object.fromEntries(
      Object.entries(opts.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
    );
    req.connection = dummySocket;
    req.socket = dummySocket;

    const bodyBuffer =
      opts.jsonBody !== undefined ? Buffer.from(JSON.stringify(opts.jsonBody), 'utf8') : null;
    if (bodyBuffer) {
      if (!req.headers['content-type']) req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(bodyBuffer.length);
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
      setImmediate(() => {
        if (bodyBuffer) req.push(bodyBuffer);
        req.push(null);
      });
    } catch (e) {
      reject(e);
    }
  });
}

describe('SCODI Lot 3 - Verrouillage optimiste, concurrence et conflits HTTP 409', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hunters', huntersRoutes);
  app.use('/api/v1/permits', permitsRoutes);
  app.use('/api/v1/reboisement', reboisementRoutes);
  app.use('/api/v1/messages', messagesRoutes);

  beforeEach(() => {
    mockHunter.version = 2;
    mockHunter.isActive = true;
    mockPermit.version = 3;
    mockPermit.status = 'active';
    mockReport.version = 4;
    mockMessage.version = 5;
    (globalThis as any).__testPermitExpectedVersion = undefined;
    (globalThis as any).__testUpdateTarget = undefined;
    (globalThis as any).__testMessageExpectedVersion = undefined;
    (globalThis as any).__testSelectMode = undefined;
  });

  test('1. Priorité explicite de extractExpectedVersion : If-Match > X-Resource-Version > body', () => {
    expect(
      extractExpectedVersion({
        headers: { 'if-match': 'W/"7"', 'x-resource-version': '5' },
        body: { expectedVersion: 3, version: 2 },
      } as any)
    ).toEqual({ ok: true, expectedVersion: 7, source: 'if-match' });

    expect(
      extractExpectedVersion({
        headers: { 'x-resource-version': '5' },
        body: { expectedVersion: 3 },
      } as any)
    ).toEqual({ ok: true, expectedVersion: 5, source: 'x-resource-version' });

    expect(
      extractExpectedVersion({
        headers: {},
        body: { expectedVersion: 3, version: 2 },
      } as any)
    ).toEqual({ ok: true, expectedVersion: 3, source: 'body' });

    expect(extractExpectedVersion({ headers: {}, body: {} } as any)).toEqual({
      ok: true,
      expectedVersion: null,
      source: null,
    });
  });

  test('2. Version invalide -> rejet HTTP 400 (INVALID_EXPECTED_VERSION)', async () => {
    const token = signAdminToken();
    const res = await inject(app, {
      method: 'PUT',
      url: '/api/v1/hunters/1',
      headers: { Authorization: `Bearer ${token}`, 'If-Match': '"abc"' },
      jsonBody: { address: 'Dakar' },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_EXPECTED_VERSION');
  });

  test('3. PUT /api/v1/hunters/:id avec bonne version -> 200 et ETag incrémenté', async () => {
    const token = signAdminToken();
    const res = await inject(app, {
      method: 'PUT',
      url: '/api/v1/hunters/1',
      headers: { Authorization: `Bearer ${token}`, 'If-Match': '"2"' },
      jsonBody: { address: 'Mbour' },
    });
    expect(res.status).toBe(200);
    expect(res.headers['etag']).toBe('"3"');
    expect(mockHunter.version).toBe(3);
  });

  test('4. Concurrence réelle (Promise.all) : deux PUT simultanés avec la même expectedVersion -> 1x 200, 1x 409, version +1', async () => {
    const token = signAdminToken();
    const [r1, r2] = await Promise.all([
      inject(app, {
        method: 'PUT',
        url: '/api/v1/hunters/1',
        headers: { Authorization: `Bearer ${token}`, 'If-Match': '"2"' },
        jsonBody: { address: 'Zone A' },
      }),
      inject(app, {
        method: 'PUT',
        url: '/api/v1/hunters/1',
        headers: { Authorization: `Bearer ${token}`, 'If-Match': '"2"' },
        jsonBody: { address: 'Zone B' },
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    expect(mockHunter.version).toBe(3);

    const conflictRes = r1.status === 409 ? r1 : r2;
    expect(conflictRes.body.code).toBe('VERSION_CONFLICT');
    expect(conflictRes.body.expectedVersion).toBe(2);
    expect(conflictRes.body.currentVersion).toBe(3);
    expect(conflictRes.body.serverRecord).toBeDefined();
    expect(conflictRes.headers['etag']).toBe('"3"');
  });

  test('5. PUT /api/v1/hunters/:id sans version (client legacy) -> 200 rétrocompatible', async () => {
    const token = signAdminToken();
    const res = await inject(app, {
      method: 'PUT',
      url: '/api/v1/hunters/1',
      headers: { Authorization: `Bearer ${token}` },
      jsonBody: { address: 'Kaolack' },
    });
    expect(res.status).toBe(200);
    expect(mockHunter.version).toBe(3);
  });

  test('6. PUT /api/v1/permits/:id avec version obsolète -> 409 et serverRecord camelCase homogène', async () => {
    const token = signAdminToken();
    (globalThis as any).__testPermitExpectedVersion = 1;
    const res = await inject(app, {
      method: 'PUT',
      url: '/api/v1/permits/10',
      headers: { Authorization: `Bearer ${token}`, 'X-Resource-Version': '1' },
      jsonBody: { status: 'suspended' },
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('VERSION_CONFLICT');
    expect(res.body.entity).toBe('permit');
    expect(res.body.currentVersion).toBe(3);
    expect(res.body.serverRecord.permitNumber).toBe('P-2026-001');
  });

  test('7. PATCH /api/v1/permits/:id/suspend -> contrôle optimiste 409', async () => {
    const token = signAdminToken();
    (globalThis as any).__testPermitExpectedVersion = 1;
    const res = await inject(app, {
      method: 'PATCH',
      url: '/api/v1/permits/10/suspend',
      headers: { Authorization: `Bearer ${token}`, 'If-Match': '"1"' },
      jsonBody: {},
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('VERSION_CONFLICT');
    expect(res.body.entity).toBe('permit');
    expect(res.body.currentVersion).toBe(3);
  });

  test('8. PUT /hunters/:id/activate et /hunters/:id/suspend -> contrôle optimiste 409', async () => {
    const token = signAdminToken();
    const resAct = await inject(app, {
      method: 'PUT',
      url: '/api/v1/hunters/1/activate',
      headers: { Authorization: `Bearer ${token}`, 'If-Match': '"1"' },
      jsonBody: {},
    });
    expect(resAct.status).toBe(409);
    expect(resAct.body.code).toBe('VERSION_CONFLICT');

    const resSusp = await inject(app, {
      method: 'PUT',
      url: '/api/v1/hunters/1/suspend',
      headers: { Authorization: `Bearer ${token}`, 'If-Match': '"1"' },
      jsonBody: {},
    });
    expect(resSusp.status).toBe(409);
    expect(resSusp.body.code).toBe('VERSION_CONFLICT');
  });

  test('9. PATCH /api/v1/reboisement/reports/:id/status -> contrôle optimiste 409', async () => {
    const token = signAdminToken();
    const res = await inject(app, {
      method: 'PATCH',
      url: '/api/v1/reboisement/reports/50/status',
      headers: { Authorization: `Bearer ${token}` },
      jsonBody: { status: 'valide', expectedVersion: 2 },
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('VERSION_CONFLICT');
    expect(res.body.entity).toBe('reforestation_report');
    expect(res.body.currentVersion).toBe(4);
  });

  test('10. PATCH /api/v1/messages/:id/content -> contrôle optimiste 409', async () => {
    const token = signAdminToken();
    (globalThis as any).__testUpdateTarget = 'message';
    (globalThis as any).__testSelectMode = 'message_initial';
    (globalThis as any).__testMessageExpectedVersion = 2;

    const res = await inject(app, {
      method: 'PATCH',
      url: '/api/v1/messages/80/content',
      headers: { Authorization: `Bearer ${token}`, 'If-Match': '"2"' },
      jsonBody: { content: 'Message modifié' },
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('VERSION_CONFLICT');
    expect(res.body.entity).toBe('message');
    expect(res.body.currentVersion).toBe(5);
  });
});
