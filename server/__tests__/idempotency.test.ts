import express, { Router } from 'express';
import { PassThrough } from 'node:stream';
import jwt from 'jsonwebtoken';
import { jest } from '@jest/globals';
import type { IdempotencyRecord, IdempotencyStore } from '../routes/middlewares/idempotency.middleware.js';

await jest.unstable_mockModule('../db.js', () => ({
  db: { execute: jest.fn(async () => []) },
  pg: { query: jest.fn(async () => ({ rows: [] })) },
}));

const { getJwtSecret } = await import('../lib/securitySecrets.js');
const { createIdempotencyMiddleware, IDEMPOTENCY_TTL_MS } = await import(
  '../routes/middlewares/idempotency.middleware.js'
);

/**
 * Store en mémoire reproduisant fidèlement les contraintes atomiques SQL :
 * - index unique (userId, method, path, idempotencyKey)
 * - bail renouvelable (leaseExpiresAt)
 * - fencing token (lockToken) vérifié sur renewLease, tryTakeOverExpiredLease, markCompleted et releaseLock
 */
class InMemoryIdempotencyStore implements IdempotencyStore {
  public records: IdempotencyRecord[] = [];
  public renewCalls = 0;
  public markCompletedCalls = 0;
  public releaseLockCalls = 0;
  public failRenew = false;
  public failMarkCompleted = false;
  private seq = 1;

  private keyOf(userId: number, method: string, path: string, key: string) {
    return `${userId}::${method}::${path}::${key}`;
  }

  async purgeExpiredByScope(userId: number, method: string, path: string, key: string): Promise<void> {
    const now = Date.now();
    const target = this.keyOf(userId, method, path, key);
    this.records = this.records.filter(
      (r) =>
        !(
          this.keyOf(r.userId, r.method, r.path, r.idempotencyKey) === target &&
          r.expiresAt.getTime() <= now &&
          (r.status === 'completed' || r.leaseExpiresAt.getTime() <= now)
        )
    );
  }

  async tryAcquireLock(params: {
    userId: number;
    method: string;
    path: string;
    key: string;
    requestHash: string;
    lockToken: string;
    leaseMs: number;
    ttlMs: number;
  }): Promise<IdempotencyRecord | null> {
    const target = this.keyOf(params.userId, params.method, params.path, params.key);
    const exists = this.records.some(
      (r) => this.keyOf(r.userId, r.method, r.path, r.idempotencyKey) === target
    );
    if (exists) return null;

    const now = new Date();
    const rec: IdempotencyRecord = {
      id: this.seq++,
      userId: params.userId,
      idempotencyKey: params.key,
      method: params.method,
      path: params.path,
      requestHash: params.requestHash,
      status: 'processing',
      lockToken: params.lockToken,
      leaseExpiresAt: new Date(now.getTime() + params.leaseMs),
      statusCode: null,
      responseBody: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + params.ttlMs),
    };
    this.records.push(rec);
    return { ...rec };
  }

  async tryTakeOverExpiredLease(params: {
    id: number;
    previousLockToken: string | null;
    newLockToken: string;
    requestHash: string;
    leaseMs: number;
    ttlMs: number;
  }): Promise<IdempotencyRecord | null> {
    const now = Date.now();
    const rec = this.records.find(
      (r) =>
        r.id === params.id &&
        r.status === 'processing' &&
        r.leaseExpiresAt.getTime() <= now &&
        r.requestHash === params.requestHash &&
        (params.previousLockToken === null || r.lockToken === params.previousLockToken)
    );
    if (!rec) return null;

    rec.lockToken = params.newLockToken;
    rec.leaseExpiresAt = new Date(now + params.leaseMs);
    rec.expiresAt = new Date(now + params.ttlMs);
    rec.updatedAt = new Date(now);
    return { ...rec };
  }

  async renewLease(id: number, lockToken: string, leaseMs: number): Promise<boolean> {
    this.renewCalls++;
    if (this.failRenew) {
      throw new Error('Simulated renewLease DB failure');
    }
    const rec = this.records.find(
      (r) => r.id === id && r.lockToken === lockToken && r.status === 'processing'
    );
    if (!rec) return false;
    rec.leaseExpiresAt = new Date(Date.now() + leaseMs);
    rec.updatedAt = new Date();
    return true;
  }

  async findByScope(userId: number, method: string, path: string, key: string): Promise<IdempotencyRecord | null> {
    const target = this.keyOf(userId, method, path, key);
    const rec = this.records.find((r) => this.keyOf(r.userId, r.method, r.path, r.idempotencyKey) === target);
    return rec ? { ...rec } : null;
  }

  async markCompleted(id: number, lockToken: string, statusCode: number, responseBody: any): Promise<boolean> {
    this.markCompletedCalls++;
    if (this.failMarkCompleted) {
      throw new Error('Simulated markCompleted DB failure');
    }
    const rec = this.records.find(
      (r) => r.id === id && r.lockToken === lockToken && r.status === 'processing'
    );
    if (!rec) return false;
    rec.status = 'completed';
    rec.statusCode = statusCode;
    rec.responseBody = responseBody;
    rec.updatedAt = new Date();
    return true;
  }

  async releaseLock(id: number, lockToken: string): Promise<boolean> {
    this.releaseLockCalls++;
    const idx = this.records.findIndex(
      (r) => r.id === id && r.lockToken === lockToken && r.status === 'processing'
    );
    if (idx === -1) return false;
    this.records.splice(idx, 1);
    return true;
  }

  async purgeAllExpired(): Promise<number> {
    const now = Date.now();
    const before = this.records.length;
    this.records = this.records.filter(
      (r) => !(r.expiresAt.getTime() <= now && (r.status === 'completed' || r.leaseExpiresAt.getTime() <= now))
    );
    return before - this.records.length;
  }
}

function signToken(id: number) {
  return jwt.sign({ id, role: 'agent' }, getJwtSecret(), { expiresIn: '1h' });
}

async function inject(
  app: express.Express,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    jsonBody?: any;
    rawBody?: Buffer;
    abortEarly?: boolean;
  }
): Promise<{ status: number; headers: Record<string, any>; body: any }> {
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

    let bodyBuffer: Buffer | null = opts.rawBody ?? null;
    if (!bodyBuffer && opts.jsonBody !== undefined) {
      bodyBuffer = Buffer.from(JSON.stringify(opts.jsonBody), 'utf8');
      if (!req.headers['content-type']) req.headers['content-type'] = 'application/json';
    }
    if (bodyBuffer) req.headers['content-length'] = String(bodyBuffer.length);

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
      res.emit('finish');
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
        if (opts.abortEarly) {
          setTimeout(() => {
            res.emit('close');
            resolve({ status: 499, headers: resHeaders, body: null });
          }, 25);
        }
      });
    } catch (e) {
      reject(e);
    }
  });
}

describe('SCODI Lot 2 - Middleware global d’idempotence (X-Idempotency-Key, TTL 72h, Bail & Fencing)', () => {
  let store: InMemoryIdempotencyStore;
  let execCount: number;
  let chunkCount: number;
  let app: express.Express;

  beforeEach(() => {
    store = new InMemoryIdempotencyStore();
    execCount = 0;
    chunkCount = 0;

    app = express();
    app.use(express.json());

    const apiRouter = Router();
    apiRouter.use(
      createIdempotencyMiddleware(store, {
        leaseMs: 180,
        renewIntervalMs: 45,
        concurrentWaitMs: 600,
        concurrentPollMs: 25,
      })
    );

    apiRouter.post('/permits', (req, res) => {
      execCount++;
      res.status(201).json({ id: execCount, hunterId: req.body?.hunterId ?? null, query: req.query });
    });

    apiRouter.post('/permits/:id/renew', (req, res) => {
      execCount++;
      res.status(200).json({ id: execCount, permitId: req.params.id, days: req.query.days });
    });

    apiRouter.post('/slow-op', async (_req, res) => {
      execCount++;
      const current = execCount;
      await new Promise((r) => setTimeout(r, 110));
      res.status(201).json({ id: current, ok: true });
    });

    apiRouter.post('/very-slow-op', async (_req, res) => {
      execCount++;
      const current = execCount;
      // Dépasse largement leaseMs (180ms) -> maintenu vivant par le renouvellement toutes les 45ms
      await new Promise((r) => setTimeout(r, 320));
      res.status(201).json({ id: current, slow: true });
    });

    apiRouter.post('/fail-op', (_req, res) => {
      execCount++;
      res.status(400).json({ message: 'Erreur métier simulée' });
    });

    apiRouter.post('/aborted-op', (_req, _res) => {
      execCount++;
    });

    apiRouter.delete('/no-content-op', (_req, res) => {
      execCount++;
      res.status(204).end();
    });

    apiRouter.post('/empty-200-op', (_req, res) => {
      execCount++;
      res.status(200).end();
    });

    apiRouter.post('/attachments/chunk', (_req, res) => {
      chunkCount++;
      res.status(200).json({ chunk: chunkCount });
    });

    app.use('/api/v1', apiRouter);
    app.use('/api', apiRouter);
  });

  test('1 & 2. Première requête exécutée + rejeu avec X-Idempotency-Replayed: true sans seconde exécution', async () => {
    const token = signToken(101);
    const key = 'idem-key-001';

    const first = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { hunterId: 42 },
    });
    expect(first.status).toBe(201);
    expect(first.body.id).toBe(1);
    expect(first.headers['x-idempotency-replayed']).toBeUndefined();
    expect(execCount).toBe(1);

    const replay = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { hunterId: 42 },
    });
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(1);
    expect(replay.headers['x-idempotency-replayed']).toBe('true');
    expect(execCount).toBe(1);
  });

  test('3. Même clé avec un payload différent -> HTTP 422', async () => {
    const token = signToken(101);
    const key = 'idem-key-diff';

    await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { hunterId: 42 },
    });

    const conflict = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { hunterId: 99 },
    });
    expect(conflict.status).toBe(422);
    expect(conflict.body.code).toBe('IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
    expect(execCount).toBe(1);
  });

  test('4. Deux utilisateurs avec la même clé -> isolation stricte', async () => {
    const tokenA = signToken(101);
    const tokenB = signToken(202);
    const sharedKey = 'shared-key-uuid';

    const resA = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${tokenA}`, 'X-Idempotency-Key': sharedKey },
      jsonBody: { hunterId: 1 },
    });
    const resB = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${tokenB}`, 'X-Idempotency-Key': sharedKey },
      jsonBody: { hunterId: 1 },
    });

    expect(resA.body.id).toBe(1);
    expect(resB.body.id).toBe(2);
    expect(execCount).toBe(2);
  });

  test('5. Deux requêtes simultanées avec la même clé -> une seule exécution métier', async () => {
    const token = signToken(101);
    const key = 'concurrent-key-1';

    const [r1, r2] = await Promise.all([
      inject(app, {
        method: 'POST',
        url: '/api/v1/slow-op',
        headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
        jsonBody: { step: 'create' },
      }),
      inject(app, {
        method: 'POST',
        url: '/api/v1/slow-op',
        headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
        jsonBody: { step: 'create' },
      }),
    ]);

    expect(execCount).toBe(1);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.headers['x-idempotency-replayed']).toBe('true');
  });

  test('6. Clé expirée (> 72h, sans cron) -> nouvelle exécution autorisée', async () => {
    const token = signToken(101);
    const key = 'expired-key-72h';

    const first = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { hunterId: 10 },
    });
    expect(first.body.id).toBe(1);
    const ttlDelta = store.records[0].expiresAt.getTime() - store.records[0].createdAt.getTime();
    expect(ttlDelta).toBeGreaterThanOrEqual(IDEMPOTENCY_TTL_MS - 5000);

    store.records[0].expiresAt = new Date(Date.now() - 1000);

    const second = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { hunterId: 10 },
    });
    expect(second.body.id).toBe(2);
    expect(execCount).toBe(2);
  });

  test('7. Absence d’en-tête X-Idempotency-Key -> fonctionnement legacy inchangé', async () => {
    const token = signToken(101);
    const r1 = await inject(app, {
      method: 'POST',
      url: '/api/permits',
      headers: { Authorization: `Bearer ${token}` },
      jsonBody: { hunterId: 5 },
    });
    const r2 = await inject(app, {
      method: 'POST',
      url: '/api/permits',
      headers: { Authorization: `Bearer ${token}` },
      jsonBody: { hunterId: 5 },
    });
    expect(r1.body.id).toBe(1);
    expect(r2.body.id).toBe(2);
  });

  test('8. Erreur métier (400) et interruption (close) -> verrou libéré pour réessai', async () => {
    const token = signToken(101);
    const fail1 = await inject(app, {
      method: 'POST',
      url: '/api/v1/fail-op',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'err-key-1' },
      jsonBody: { test: true },
    });
    expect(fail1.status).toBe(400);
    expect(store.records).toHaveLength(0);

    await inject(app, {
      method: 'POST',
      url: '/api/v1/aborted-op',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'abort-key-1' },
      jsonBody: { test: true },
      abortEarly: true,
    });
    expect(store.records).toHaveLength(0);
  });

  test('9. Routes /api et /api/v1 partagent la même clé sans double exécution', async () => {
    const token = signToken(101);
    const key = 'cross-version-key';

    await inject(app, {
      method: 'POST',
      url: '/api/permits',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { hunterId: 77 },
    });
    const v1 = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { hunterId: 77 },
    });
    expect(v1.headers['x-idempotency-replayed']).toBe('true');
    expect(execCount).toBe(1);
  });

  test('10. Routes multipart et /attachments/chunk exclues', async () => {
    const token = signToken(101);
    await inject(app, {
      method: 'POST',
      url: '/api/v1/attachments/chunk',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Idempotency-Key': 'chunk-1',
        'Content-Type': 'multipart/form-data; boundary=----Test',
      },
      rawBody: Buffer.from('a'),
    });
    await inject(app, {
      method: 'POST',
      url: '/api/v1/attachments/chunk',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Idempotency-Key': 'chunk-1',
        'Content-Type': 'multipart/form-data; boundary=----Test',
      },
      rawBody: Buffer.from('b'),
    });
    expect(chunkCount).toBe(2);
    expect(store.records).toHaveLength(0);
  });

  // ── Tests complémentaires obligatoires (Section F) ────────────────────────

  test('F1 & F2. Requête lente dépassant le bail initial -> renouvellement régulier du bail sans perte du verrou', async () => {
    const token = signToken(101);
    const key = 'slow-lease-renew-key';

    const pSlow = inject(app, {
      method: 'POST',
      url: '/api/v1/very-slow-op',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { work: 'heavy' },
    });

    // Une requête concurrente arrive après la durée initiale du bail (180ms) mais avant la fin (320ms)
    await new Promise((r) => setTimeout(r, 210));
    const pConcurrent = inject(app, {
      method: 'POST',
      url: '/api/v1/very-slow-op',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { work: 'heavy' },
    });

    const [resSlow, resConcurrent] = await Promise.all([pSlow, pConcurrent]);
    expect(execCount).toBe(1);
    expect(store.renewCalls).toBeGreaterThanOrEqual(2);
    expect(resSlow.status).toBe(201);
    expect(resConcurrent.status).toBe(201);
    expect(resConcurrent.headers['x-idempotency-replayed']).toBe('true');
  });

  test('F3 & F4. Fencing token : ancien propriétaire incapable de finaliser ou supprimer le verrou repris par un nouveau propriétaire', async () => {
    const oldToken = 'old-owner-token';
    const newToken = 'new-owner-token';
    const acquired = await store.tryAcquireLock({
      userId: 101,
      method: 'POST',
      path: '/api/permits',
      key: 'fence-key',
      requestHash: 'hash-1',
      lockToken: oldToken,
      leaseMs: 100,
      ttlMs: IDEMPOTENCY_TTL_MS,
    });
    expect(acquired).not.toBeNull();

    // Expirer le bail de l'ancien propriétaire et reprendre atomiquement pour un nouveau propriétaire
    store.records[0].leaseExpiresAt = new Date(Date.now() - 1000);
    const taken = await store.tryTakeOverExpiredLease({
      id: acquired!.id,
      previousLockToken: oldToken,
      newLockToken: newToken,
      requestHash: 'hash-1',
      leaseMs: 5000,
      ttlMs: IDEMPOTENCY_TTL_MS,
    });
    expect(taken).not.toBeNull();
    expect(taken!.lockToken).toBe(newToken);

    // L'ancien propriétaire tente de libérer ou finaliser -> refusé par fencing token
    const oldReleased = await store.releaseLock(acquired!.id, oldToken);
    expect(oldReleased).toBe(false);
    expect(store.records).toHaveLength(1);

    const oldCompleted = await store.markCompleted(acquired!.id, oldToken, 201, { stale: true });
    expect(oldCompleted).toBe(false);
    expect(store.records[0].status).toBe('processing');

    // Le nouveau propriétaire finalise légitimement
    const newCompleted = await store.markCompleted(acquired!.id, newToken, 201, { owner: 'new' });
    expect(newCompleted).toBe(true);
    expect(store.records[0].status).toBe('completed');
    expect(store.records[0].responseBody).toEqual({ owner: 'new' });
  });

  test('F5. Deux requêtes avec des query strings différentes (?days=30 vs ?days=90) et la même clé -> HTTP 422', async () => {
    const token = signToken(101);
    const key = 'query-diff-key';

    const r1 = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits/12/renew?days=30',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
    });
    expect(r1.status).toBe(200);
    expect(r1.body.days).toBe('30');

    const r2 = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits/12/renew?days=90',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
    });
    expect(r2.status).toBe(422);
    expect(r2.body.code).toBe('IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
    expect(execCount).toBe(1);
  });

  test('F6. Requêtes avec mêmes paramètres query et body dans un ordre différent -> replay correct', async () => {
    const token = signToken(101);
    const key = 'order-invariant-key';

    const r1 = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits?a=1&b=2',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { hunterId: 42, region: 'Thies' },
    });
    expect(r1.status).toBe(201);

    const r2 = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits?b=2&a=1',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
      jsonBody: { region: 'Thies', hunterId: 42 },
    });
    expect(r2.status).toBe(201);
    expect(r2.headers['x-idempotency-replayed']).toBe('true');
    expect(execCount).toBe(1);
  });

  test('F7. Échec du renouvellement du bail -> arrêt du timer et blocage de finalisation par leaseLost', async () => {
    const token = signToken(101);
    store.failRenew = true;

    const res = await inject(app, {
      method: 'POST',
      url: '/api/v1/slow-op',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'fail-renew-key' },
      jsonBody: { test: true },
    });

    expect(res.status).toBe(201);
    // renewLease a échoué au premier tick (~45ms) -> leaseLost=true -> markCompleted n'est pas appelé
    expect(store.renewCalls).toBe(1);
    expect(store.markCompletedCalls).toBe(0);
  });

  test('F8. Échec de markCompleted -> gestion propre sans crash et libération du verrou', async () => {
    const token = signToken(101);
    store.failMarkCompleted = true;

    const res = await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'fail-mark-key' },
      jsonBody: { hunterId: 15 },
    });

    expect(res.status).toBe(201);
    expect(store.markCompletedCalls).toBe(1);
    expect(store.releaseLockCalls).toBe(1);
    expect(store.records).toHaveLength(0);
  });

  test('F9. Réponse 204 et réponse 200 vide -> persistées et rejouées correctement', async () => {
    const token = signToken(101);

    const d1 = await inject(app, {
      method: 'DELETE',
      url: '/api/v1/no-content-op',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'del-204-key' },
    });
    expect(d1.status).toBe(204);

    const d2 = await inject(app, {
      method: 'DELETE',
      url: '/api/v1/no-content-op',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'del-204-key' },
    });
    expect(d2.status).toBe(204);
    expect(d2.headers['x-idempotency-replayed']).toBe('true');

    const e1 = await inject(app, {
      method: 'POST',
      url: '/api/v1/empty-200-op',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'empty-200-key' },
    });
    expect(e1.status).toBe(200);

    const e2 = await inject(app, {
      method: 'POST',
      url: '/api/v1/empty-200-op',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'empty-200-key' },
    });
    expect(e2.status).toBe(200);
    expect(e2.headers['x-idempotency-replayed']).toBe('true');
    expect(execCount).toBe(2);
  });

  test('F10. Nettoyage correct des timers après finish et close (aucun renewLease après terminaison)', async () => {
    const token = signToken(101);

    await inject(app, {
      method: 'POST',
      url: '/api/v1/permits',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'timer-finish-key' },
      jsonBody: { hunterId: 1 },
    });
    const renewsAfterFinish = store.renewCalls;
    await new Promise((r) => setTimeout(r, 120));
    expect(store.renewCalls).toBe(renewsAfterFinish);

    await inject(app, {
      method: 'POST',
      url: '/api/v1/aborted-op',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'timer-close-key' },
      jsonBody: { hunterId: 2 },
      abortEarly: true,
    });
    const renewsAfterClose = store.renewCalls;
    await new Promise((r) => setTimeout(r, 120));
    expect(store.renewCalls).toBe(renewsAfterClose);
  });
});
