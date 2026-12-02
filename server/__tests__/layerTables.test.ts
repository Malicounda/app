import express from 'express';
import { PassThrough } from 'node:stream';
import jwt from 'jsonwebtoken';
import { jest } from '@jest/globals';

const executeMock = jest.fn<any>();
const transactionMock = jest.fn<any>(async (fn: any) => fn({ execute: executeMock }));

await jest.unstable_mockModule('../config.js', () => ({
  getDatabaseUrl: () => 'postgresql://localhost:5432/test',
  loadDatabaseConfig: () => ({}),
  getConfigFilePath: () => 'db-config.json',
}));

await jest.unstable_mockModule('../db.js', () => ({
  db: {
    execute: executeMock,
    transaction: transactionMock,
  },
  pg: {
    query: jest.fn(async () => ({ rows: [] })),
  },
}));

await jest.unstable_mockModule('../lib/singleSession.js', () => ({
  verifyActiveSessionForUser: jest.fn(async () => ({ valid: true })),
}));

const isSuperAdminMock = jest.fn<any>(async () => true);

await jest.unstable_mockModule('../storage.js', () => ({
  DatabaseStorage: class {},
  storage: {
    isSuperAdmin: isSuperAdminMock,
    getUser: jest.fn(async (id: number) => ({ id, role: 'admin' })),
    getUserDomainsByUserId: jest.fn(async () => []),
  },
}));

const { getJwtSecret } = await import('../lib/securitySecrets.js');
const layerTablesRoutes = (await import('../routes/layerTables.routes.js')).default;

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/settings/layer-tables', layerTablesRoutes);
  return app;
}

function signToken(payload: { id: number; role: string; isSuperAdmin?: boolean }) {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '1h' });
}

async function inject(
  app: express.Express,
  method: string,
  url: string,
  headers: Record<string, string> = {},
  jsonBody?: any
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const dummySocket: any = new PassThrough();
    dummySocket.remoteAddress = '127.0.0.1';
    dummySocket.destroy = () => dummySocket;
    const req: any = new PassThrough();
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    const bodyBuf = jsonBody !== undefined ? Buffer.from(JSON.stringify(jsonBody), 'utf8') : null;
    req.headers = Object.fromEntries(
      Object.entries({
        ...(bodyBuf ? { 'content-type': 'application/json', 'content-length': String(bodyBuf.length) } : {}),
        ...headers,
      }).map(([k, v]) => [k.toLowerCase(), v])
    );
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
        body = JSON.parse(raw);
      } catch {}
      resolve({ status: res.statusCode, body });
    };
    res.on('error', reject);

    (app as any)(req, res, (err: any) => {
      if (err) reject(err);
      else resolve({ status: res.statusCode || 404, body: null });
    });
    setImmediate(() => {
      if (bodyBuf) req.push(bodyBuf);
      req.push(null);
    });
  });
}

const SAMPLE_COLS = [
  { column_name: 'id', data_type: 'integer', udt_name: 'int4', is_nullable: 'NO', character_maximum_length: null },
  { column_name: 'code', data_type: 'character varying', udt_name: 'varchar', is_nullable: 'YES', character_maximum_length: 20 },
  { column_name: 'nom', data_type: 'character varying', udt_name: 'varchar', is_nullable: 'NO', character_maximum_length: 255 },
  { column_name: 'geom', data_type: 'USER-DEFINED', udt_name: 'geometry', is_nullable: 'YES', character_maximum_length: null },
];

describe('Layer Tables SuperAdmin API', () => {
  beforeEach(() => {
    executeMock.mockReset();
    transactionMock.mockClear();
    isSuperAdminMock.mockResolvedValue(true);
  });

  test('rejects non-superadmin users with 403', async () => {
    isSuperAdminMock.mockResolvedValueOnce(false);
    const app = buildApp();
    const token = signToken({ id: 10, role: 'admin', isSuperAdmin: false });
    const res = await inject(app, 'GET', '/api/settings/layer-tables/regions', {
      authorization: `Bearer ${token}`,
    });
    expect(res.status).toBe(403);
  });

  test('rejects non-whitelisted tables with 400', async () => {
    const app = buildApp();
    const token = signToken({ id: 1, role: 'admin', isSuperAdmin: true });
    const res = await inject(app, 'GET', '/api/settings/layer-tables/users', {
      authorization: `Bearer ${token}`,
    });
    expect(res.status).toBe(400);
    expect(res.body?.ok).toBe(false);
  });

  test('loads table columns and rows for regions', async () => {
    executeMock
      .mockResolvedValueOnce(SAMPLE_COLS)
      .mockResolvedValueOnce([{ column_name: 'id' }])
      .mockResolvedValueOnce([{ cnt: 2 }])
      .mockResolvedValueOnce([
        { id: 1, code: 'DK', nom: 'Dakar', geom: 'MultiPolygon (SRID 32628, 120 pts)' },
        { id: 2, code: 'TH', nom: 'Thiès', geom: 'MultiPolygon (SRID 32628, 95 pts)' },
      ]);

    const app = buildApp();
    const token = signToken({ id: 1, role: 'admin', isSuperAdmin: true });
    const res = await inject(app, 'GET', '/api/settings/layer-tables/regions', {
      authorization: `Bearer ${token}`,
    });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.primaryKey).toBe('id');
    expect(res.body.totalCount).toBe(2);
    expect(res.body.columns).toHaveLength(4);
    expect(res.body.columns.find((c: any) => c.name === 'geom')?.isGeometry).toBe(true);
    expect(res.body.columns.find((c: any) => c.name === 'geom')?.editable).toBe(false);
    expect(res.body.rows).toHaveLength(2);
  });

  test('rejects empty value on NOT NULL column during PATCH', async () => {
    executeMock
      .mockResolvedValueOnce(SAMPLE_COLS)
      .mockResolvedValueOnce([{ column_name: 'id' }]);

    const app = buildApp();
    const token = signToken({ id: 1, role: 'admin', isSuperAdmin: true });
    const res = await inject(
      app,
      'PATCH',
      '/api/settings/layer-tables/regions/rows/1',
      { authorization: `Bearer ${token}` },
      { updates: { nom: '' } }
    );

    expect(res.status).toBe(400);
    expect(res.body.ok).toBe(false);
  });

  test('truncates table inside a transaction', async () => {
    executeMock
      .mockResolvedValueOnce([{ column_name: 'region_id' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ cnt: 14 }])
      .mockResolvedValueOnce([]);

    const app = buildApp();
    const token = signToken({ id: 1, role: 'admin', isSuperAdmin: true });
    const res = await inject(
      app,
      'POST',
      '/api/settings/layer-tables/regions/truncate',
      { authorization: `Bearer ${token}` },
      { restartIdentity: true, detachReferences: true }
    );

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.deletedCount).toBe(14);
    expect(transactionMock).toHaveBeenCalledTimes(1);
  });
});
