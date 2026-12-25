import express from 'express';
import { PassThrough } from 'node:stream';
import { jest } from '@jest/globals';

await jest.unstable_mockModule('../config.js', () => ({
  getDatabaseUrl: () => 'postgresql://localhost:5432/test',
  loadDatabaseConfig: () => ({}),
  getConfigFilePath: () => 'db-config.json',
}));

await jest.unstable_mockModule('../db.js', () => ({
  db: {
    insert: jest.fn(() => ({ values: jest.fn(async () => []) })),
    delete: jest.fn(() => ({ where: () => ({ returning: async () => [] }) })),
  },
  pg: {
    query: jest.fn(async () => ({ rows: [] })),
  },
}));

const {
  createApiTelemetryCollector,
  normalizeTelemetryPath,
  extractSafeErrorCode,
} = await import('../routes/middlewares/apiTelemetry.middleware.js');

import type {
  ApiTelemetryStore,
  TelemetryEventRecord,
} from '../routes/middlewares/apiTelemetry.middleware.js';

async function inject(
  app: express.Express,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
  }
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const reqStream = new PassThrough();
    const resStream = new PassThrough();

    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.headers ?? {})) {
      headers[k.toLowerCase()] = v;
    }

    const payload = opts.body ? JSON.stringify(opts.body) : '';
    if (payload && !headers['content-type']) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(Buffer.byteLength(payload));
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
        // non-JSON response
      }
      resolve({ status: res.statusCode, body: parsed });
      return res;
    };

    app(req, res, (err: any) => {
      if (err) reject(err);
    });

    if (payload) reqStream.push(payload);
    reqStream.push(null);
  });
}

function createMemoryStore(overrides: Partial<ApiTelemetryStore> = {}): ApiTelemetryStore & {
  batches: TelemetryEventRecord[][];
  purgeCutoffs: string[];
} {
  const batches: TelemetryEventRecord[][] = [];
  const purgeCutoffs: string[] = [];
  return {
    batches,
    purgeCutoffs,
    insertBatch:
      overrides.insertBatch ??
      (async (events) => {
        batches.push(events);
      }),
    purgeOlderThan:
      overrides.purgeOlderThan ??
      (async (cutoffIso) => {
        purgeCutoffs.push(cutoffIso);
        return 5;
      }),
  };
}

describe('SCODI Lot 6A - Télémétrie API (apiTelemetryMiddleware)', () => {
  test('1. Normalisation des chemins (IDs numériques, UUIDs, tokens hex, query string, /api/v1 vs /api)', () => {
    expect(normalizeTelemetryPath('/api/v1/hunters/42?token=secret-jwt')).toBe('/hunters/:id');
    expect(normalizeTelemetryPath('/api/permits/109/suspend')).toBe('/permits/:id/suspend');
    expect(
      normalizeTelemetryPath('/api/v1/attachments/550e8400-e29b-41d4-a716-446655440000/download')
    ).toBe('/attachments/:uuid/download');
    expect(
      normalizeTelemetryPath('/api/v1/tokens/abcdef0123456789abcdef0123456789')
    ).toBe('/tokens/:token');
    expect(normalizeTelemetryPath('/api/v1/health')).toBe('/health');
    expect(normalizeTelemetryPath('/api/health')).toBe('/health');
  });

  test('2. Anonymisation stricte et absence de fuite de secrets (tokens, cookies, passwords, Authorization, X-Idempotency-Key, bodies)', async () => {
    const store = createMemoryStore();
    const collector = createApiTelemetryCollector({ store, enableTimers: false, batchSize: 10 });

    const app = express();
    app.use(express.json());
    app.use('/api/v1', (_req, res, next) => {
      res.setHeader('X-API-Version', 'v1');
      next();
    }, collector.middleware);
    app.post('/api/v1/auth/login', (req, res) => {
      (req as any).controlledDomain = 'CHASSE';
      res.status(200).json({ token: 'secret-response-jwt', user: { id: 7 } });
    });

    await inject(app, {
      method: 'POST',
      url: '/api/v1/auth/login?token=secret-query-jwt',
      headers: {
        authorization: 'Bearer super-secret-jwt-value',
        cookie: 'connect.sid=s%3Asuper-secret-session-id',
        'x-idempotency-key': 'raw-idempotency-secret-key-999',
        'x-domain': 'REBOISEMENT',
      },
      body: {
        username: 'agent1',
        password: 'MySecretPassword123!',
      },
    });

    await collector.flush();
    expect(store.batches).toHaveLength(1);
    const event = store.batches[0][0];
    const serialized = JSON.stringify(event);

    expect(event.apiVersion).toBe('v1');
    expect(event.method).toBe('POST');
    expect(event.pathPattern).toBe('/auth/login');
    expect(event.statusCode).toBe(200);
    expect(event.authMode).toBe('bearer');
    expect(event.idempotencyStatus).toBe('miss');
    expect(event.controlledDomain).toBe('CHASSE');
    expect(event.xDomainHeader).toBe('REBOISEMENT');

    expect(serialized).not.toContain('super-secret-jwt-value');
    expect(serialized).not.toContain('secret-query-jwt');
    expect(serialized).not.toContain('secret-response-jwt');
    expect(serialized).not.toContain('super-secret-session-id');
    expect(serialized).not.toContain('raw-idempotency-secret-key-999');
    expect(serialized).not.toContain('MySecretPassword123!');
  });

  test('3. Distinction des codes HTTP 409 (VERSION_CONFLICT vs IDEMPOTENCY_CONCURRENT_IN_PROGRESS vs HTTP_409)', async () => {
    const store = createMemoryStore();
    const collector = createApiTelemetryCollector({ store, enableTimers: false, batchSize: 10 });

    const app = express();
    app.use(express.json());
    app.use('/api/v1', collector.middleware);
    app.put('/api/v1/hunters/:id', (_req, res) => {
      res.status(409).json({
        code: 'VERSION_CONFLICT',
        message: 'Conflit de version',
        serverRecord: { id: 1, phone: '770000000' },
      });
    });
    app.post('/api/v1/permits', (_req, res) => {
      res.status(409).json({
        code: 'IDEMPOTENCY_CONCURRENT_IN_PROGRESS',
        message: 'Traitement concurrent en cours',
      });
    });
    app.patch('/api/v1/other', (_req, res) => {
      res.status(409).json({ message: 'Conflit générique' });
    });

    await inject(app, { method: 'PUT', url: '/api/v1/hunters/55' });
    await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { 'x-idempotency-key': 'idem-key-1' },
    });
    await inject(app, { method: 'PATCH', url: '/api/v1/other' });

    await collector.flush();
    const events = store.batches[0];
    expect(events).toHaveLength(3);
    expect(events[0].errorCode).toBe('VERSION_CONFLICT');
    expect(JSON.stringify(events[0])).not.toContain('770000000');
    expect(events[1].errorCode).toBe('IDEMPOTENCY_CONCURRENT_IN_PROGRESS');
    expect(events[1].idempotencyStatus).toBe('conflict_in_progress');
    expect(events[2].errorCode).toBe('HTTP_409');
    expect(extractSafeErrorCode(200, { code: 'IGNORED' })).toBeNull();
  });

  test('4. Gestion du buffer plein (éviction FIFO bornée sans erreur)', () => {
    const store = createMemoryStore();
    const collector = createApiTelemetryCollector({
      store,
      enableTimers: false,
      maxBufferSize: 10,
      batchSize: 10,
    });

    for (let i = 1; i <= 15; i += 1) {
      collector.enqueue({
        createdAt: new Date().toISOString(),
        apiVersion: 'v1',
        method: 'GET',
        pathPattern: `/items/${i}`,
        statusCode: 200,
        errorCode: null,
        durationMs: 1,
        controlledDomain: null,
        xDomainHeader: null,
        authMode: 'none',
        idempotencyStatus: 'none',
        userId: null,
      });
    }

    const stats = collector.getStats();
    const snapshot = collector.getBufferSnapshot();
    expect(snapshot.length).toBeLessThanOrEqual(10);
    expect(stats.dropped).toBeGreaterThanOrEqual(5);
    expect(stats.enqueued).toBe(15);
  });

  test('5. Flush par lots (batchSize respecté et buffer vidé)', async () => {
    const store = createMemoryStore();
    const collector = createApiTelemetryCollector({
      store,
      enableTimers: false,
      maxBufferSize: 50,
      batchSize: 3,
    });

    for (let i = 0; i < 7; i += 1) {
      collector.enqueue({
        createdAt: new Date().toISOString(),
        apiVersion: 'legacy',
        method: 'GET',
        pathPattern: '/health',
        statusCode: 200,
        errorCode: null,
        durationMs: 2,
        controlledDomain: null,
        xDomainHeader: null,
        authMode: 'none',
        idempotencyStatus: 'none',
        userId: null,
      });
    }

    // Attendre les éventuels microtask flushes puis flusher le reliquat
    await new Promise((r) => setTimeout(r, 10));
    await collector.flush();

    const totalInserted = store.batches.reduce((acc, b) => acc + b.length, 0);
    expect(totalInserted).toBe(7);
    expect(store.batches.every((b) => b.length <= 3)).toBe(true);
    expect(collector.getStats().buffered).toBe(0);
    expect(collector.getStats().flushed).toBe(7);
  });

  test('6. Échec d’insertion PostgreSQL géré sans crash ni blocage des réponses HTTP', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const store = createMemoryStore({
      insertBatch: async () => {
        throw new Error('PG_CONNECTION_REFUSED');
      },
    });
    const collector = createApiTelemetryCollector({
      store,
      enableTimers: false,
      batchSize: 1,
    });

    const app = express();
    app.use('/api/v1', collector.middleware);
    app.get('/api/v1/health', (_req, res) => {
      res.status(200).json({ status: 'ok' });
    });

    const res = await inject(app, { method: 'GET', url: '/api/v1/health' });
    await new Promise((r) => setTimeout(r, 10));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(collector.getStats().failedFlushes).toBeGreaterThanOrEqual(1);
    warnSpy.mockRestore();
  });

  test('7. Réponse HTTP non bloquée même si l’insertion SQL est lente', async () => {
    let resolveSlowInsert!: () => void;
    const slowInsertPromise = new Promise<void>((resolve) => {
      resolveSlowInsert = resolve;
    });

    const store = createMemoryStore({
      insertBatch: async () => {
        await slowInsertPromise;
      },
    });
    const collector = createApiTelemetryCollector({
      store,
      enableTimers: false,
      batchSize: 1,
    });

    const app = express();
    app.use('/api/v1', collector.middleware);
    app.get('/api/v1/fast', (_req, res) => {
      res.status(200).json({ fast: true });
    });

    const startedAt = Date.now();
    const res = await inject(app, { method: 'GET', url: '/api/v1/fast' });
    const elapsedMs = Date.now() - startedAt;

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ fast: true });
    expect(elapsedMs).toBeLessThan(200);

    resolveSlowInsert();
    await new Promise((r) => setTimeout(r, 10));
  });

  test('8. Purge des événements anciens (rétention configurable et tolérance aux pannes)', async () => {
    const store = createMemoryStore();
    const collector = createApiTelemetryCollector({
      store,
      enableTimers: false,
      retentionDays: 14,
    });

    const removed = await collector.purgeOldEvents(14);
    expect(removed).toBe(5);
    expect(store.purgeCutoffs).toHaveLength(1);
    const cutoffMs = Date.parse(store.purgeCutoffs[0]);
    const approx14DaysMs = 14 * 24 * 60 * 60 * 1000;
    expect(Math.abs(Date.now() - cutoffMs - approx14DaysMs)).toBeLessThan(5_000);

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const failingCollector = createApiTelemetryCollector({
      store: createMemoryStore({
        purgeOlderThan: async () => {
          throw new Error('PG_TIMEOUT');
        },
      }),
      enableTimers: false,
    });
    expect(await failingCollector.purgeOldEvents(30)).toBe(0);
    warnSpy.mockRestore();
  });

  test('9. Échantillonnage configurable des réponses 2xx rapides sans perte sur 4xx/5xx', async () => {
    const store = createMemoryStore();
    const rolls = [0.05, 0.75, 0.2, 0.9];
    let rollIndex = 0;
    const collector = createApiTelemetryCollector({
      store,
      enableTimers: false,
      batchSize: 20,
      fast2xxSampleRate: 0.25,
      fast2xxThresholdMs: 500,
      randomFn: () => rolls[rollIndex++ % rolls.length],
    });

    const app = express();
    app.use('/api/v1', collector.middleware);
    app.get('/api/v1/ok', (_req, res) => res.status(200).json({ ok: true }));
    app.get('/api/v1/err', (_req, res) => res.status(500).json({ code: 'INTERNAL_ERR' }));

    await inject(app, { method: 'GET', url: '/api/v1/ok' }); // 0.05 < 0.25 -> gardé
    await inject(app, { method: 'GET', url: '/api/v1/ok' }); // 0.75 >= 0.25 -> échantillonné hors buffer
    await inject(app, { method: 'GET', url: '/api/v1/ok' }); // 0.20 < 0.25 -> gardé
    await inject(app, { method: 'GET', url: '/api/v1/ok' }); // 0.90 >= 0.25 -> échantillonné hors buffer
    await inject(app, { method: 'GET', url: '/api/v1/err' }); // 500 -> toujours conservé

    await collector.flush();
    const events = store.batches.flat();
    expect(events).toHaveLength(3);
    expect(events.filter((e) => e.statusCode === 500)).toHaveLength(1);
    expect(collector.getStats().sampledOut).toBe(2);
  });
});
