import { jest } from '@jest/globals';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import session from 'express-session';

// Isoler complètement la suite unitaire de toute connexion PostgreSQL locale
jest.unstable_mockModule('../db.js', () => ({
  db: { execute: jest.fn(async () => []) },
  pg: { query: jest.fn(async () => ({ rows: [] })) },
  sqlClient: { end: jest.fn(async () => {}) },
}));

const {
  _setRedisClientForTest,
  acquireDistributedLock,
  checkDistributedRateLimit,
  createSessionStore,
  pingRedis,
} = await import('../lib/redisClient.js');
const {
  _setS3ClientForTest,
  extractS3Key,
  formatS3Pointer,
  isS3Pointer,
  resolveStoredBinary,
  storeBinaryMedia,
} = await import('../lib/objectStorage.js');
const {
  bindSocketHandlers,
  disconnectReplacedUserSockets,
  getUserSocketRoom,
  SOCKET_CONTROL_CHANNEL,
} = await import('../lib/socketAuth.js');
const { emitSocketEventToUser } = await import('../lib/socketEvents.js');
const {
  _setBackgroundQueueForTest,
  enqueueBackgroundJob,
} = await import('../lib/jobQueue.js');
const { processBackgroundJob } = await import('../lib/jobProcessor.js');
const {
  activateSingleUserSession,
  clearActiveSessionCache,
  setCachedActiveSessionId,
  verifyActiveSessionForUser,
  verifyActiveSessionSyncFromCache,
} = await import('../lib/singleSession.js');
const {
  _resetMetricsForTest,
  computePercentile,
  handleMetricsRequest,
  isMetricsRequestAuthorized,
  metricsMiddleware,
  renderPrometheusMetrics,
} = await import('../lib/metrics.js');

/**
 * Simulateur Redis in-memory fidèle (atomicité Lua, SET NX PX, PUBLISH)
 * permettant de valider localement la pile multi-instances sans dépendre de Docker.
 */
function createInMemoryRedisMock() {
  const kv = new Map<string, { value: string; expiresAt: number }>();
  const counters = new Map<string, { count: number; expiresAt: number }>();
  const published: Array<{ channel: string; payload: string }> = [];

  const isExpired = (exp: number) => exp > 0 && Date.now() >= exp;

  return {
    status: 'ready',
    published,
    ping: async () => 'PONG',
    call: async (cmd: string, ...args: any[]) => {
      const upper = cmd.toUpperCase();
      if (upper === 'PUBLISH') {
        published.push({ channel: String(args[0]), payload: String(args[1]) });
        return 1;
      }
      if (upper === 'GET') {
        const cur = kv.get(String(args[0]));
        if (!cur || isExpired(cur.expiresAt)) return null;
        return cur.value;
      }
      if (upper === 'SET') {
        const key = String(args[0]);
        const value = String(args[1]);
        const exIdx = args.findIndex((a) => String(a).toUpperCase() === 'EX');
        const ttlMs = exIdx !== -1 ? Number(args[exIdx + 1]) * 1000 : 0;
        kv.set(key, { value, expiresAt: ttlMs > 0 ? Date.now() + ttlMs : 0 });
        return 'OK';
      }
      if (upper === 'DEL') {
        kv.delete(String(args[0]));
        return 1;
      }
      return 'OK';
    },
    set: async (key: string, value: string, ...args: any[]) => {
      const upper = args.map((a) => String(a).toUpperCase());
      const hasNx = upper.includes('NX');
      const pxIdx = upper.indexOf('PX');
      const ttlMs = pxIdx !== -1 ? Number(args[pxIdx + 1]) : 0;
      const existing = kv.get(key);
      if (existing && !isExpired(existing.expiresAt)) {
        if (hasNx) return null;
      }
      kv.set(key, { value, expiresAt: ttlMs > 0 ? Date.now() + ttlMs : 0 });
      return 'OK';
    },
    eval: async (script: string, _numKeys: number, key: string, arg1: string) => {
      if (script.includes("redis.call('INCR'")) {
        const windowMs = Number(arg1);
        const now = Date.now();
        const cur = counters.get(key);
        if (!cur || now >= cur.expiresAt) {
          counters.set(key, { count: 1, expiresAt: now + windowMs });
          return [1, windowMs];
        }
        cur.count += 1;
        return [cur.count, Math.max(0, cur.expiresAt - now)];
      }
      if (script.includes("redis.call('DEL'")) {
        const cur = kv.get(key);
        if (cur && cur.value === arg1) {
          kv.delete(key);
          return 1;
        }
        return 0;
      }
      return 0;
    },
  };
}

/**
 * Simulateur S3 (compatible PutObject / GetObject / HeadObject / DeleteObject)
 */
function createInMemoryS3Mock() {
  const objects = new Map<string, { body: Buffer; contentType: string; metadata?: Record<string, string> }>();
  return {
    objects,
    send: async (cmd: any) => {
      const name = cmd?.constructor?.name || '';
      const input = cmd?.input || {};
      if (name === 'PutObjectCommand') {
        const buf = Buffer.isBuffer(input.Body) ? input.Body : Buffer.from(input.Body || '');
        objects.set(input.Key, {
          body: buf,
          contentType: input.ContentType || 'application/octet-stream',
          metadata: input.Metadata,
        });
        return { ETag: '"mock-etag"' };
      }
      if (name === 'GetObjectCommand') {
        const found = objects.get(input.Key);
        if (!found) {
          const err: any = new Error('NoSuchKey');
          err.name = 'NoSuchKey';
          throw err;
        }
        return {
          Body: {
            transformToByteArray: async () => new Uint8Array(found.body),
          },
          ContentType: found.contentType,
          ContentLength: found.body.length,
        };
      }
      if (name === 'HeadObjectCommand') {
        const found = objects.get(input.Key);
        if (!found) {
          const err: any = new Error('NotFound');
          err.name = 'NotFound';
          throw err;
        }
        return { ContentLength: found.body.length, ContentType: found.contentType };
      }
      if (name === 'DeleteObjectCommand') {
        objects.delete(input.Key);
        return {};
      }
      throw new Error(`Unsupported mock S3 command: ${name}`);
    },
  };
}

afterEach(() => {
  _setRedisClientForTest(null);
  _setS3ClientForTest(null);
  _setBackgroundQueueForTest(null);
  _resetMetricsForTest();
  delete process.env.METRICS_TOKEN;
});

describe('SCODI Scale 5000+ - Phase 1 : Redis (Sessions, Rate-Limit distribué, Verrou Cron)', () => {
  test('1. createSessionStore bascule proprement entre RedisStore (connect-redis v8) et fallback PG/mémoire', () => {
    const fallback = new session.MemoryStore();

    // Sans REDIS_URL : fallback exact
    const withoutRedis = createSessionStore(fallback);
    expect(withoutRedis.type).toBe('fallback');
    expect(withoutRedis.store).toBe(fallback);

    // Avec Redis actif : connect-redis v8 ESM sans crash require()
    const mockRedis = createInMemoryRedisMock();
    _setRedisClientForTest(mockRedis);
    const withRedis = createSessionStore(fallback);
    expect(withRedis.type).toBe('redis');
    expect(withRedis.store).not.toBe(fallback);
  });

  test('2. checkDistributedRateLimit partage les quotas entre instances via Redis et bascule en mémoire si panne', async () => {
    const mockRedis = createInMemoryRedisMock();
    _setRedisClientForTest(mockRedis);

    const r1 = await checkDistributedRateLimit('partner:key:7', 2, 60);
    const r2 = await checkDistributedRateLimit('partner:key:7', 2, 60);
    const r3 = await checkDistributedRateLimit('partner:key:7', 2, 60);

    expect(r1).toMatchObject({ allowed: true, count: 1, backend: 'redis' });
    expect(r2).toMatchObject({ allowed: true, count: 2, backend: 'redis' });
    expect(r3).toMatchObject({ allowed: false, count: 3, backend: 'redis' });

    // Simulation panne Redis -> résilience fail-safe sur mémoire locale sans crash
    _setRedisClientForTest({
      status: 'reconnecting',
      ping: async () => {
        throw new Error('ECONNREFUSED');
      },
      call: async () => {
        throw new Error('ECONNREFUSED');
      },
      eval: async () => {
        throw new Error('ECONNREFUSED');
      },
      set: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    const degraded = await checkDistributedRateLimit('partner:key:99', 2, 60);
    expect(degraded).toMatchObject({ allowed: true, count: 1, backend: 'memory' });

    const health = await pingRedis(200);
    expect(health.configured).toBe(true);
    expect(health.ok).toBe(false);
    expect(health.status).toBe('degraded');
  });

  test('3. acquireDistributedLock garantit qu’une seule instance sur 3 exécute le cron 30 min', async () => {
    const mockRedis = createInMemoryRedisMock();
    _setRedisClientForTest(mockRedis);

    const [lock1, lock2, lock3] = await Promise.all([
      acquireDistributedLock('cron:maintenance-30m', 60_000),
      acquireDistributedLock('cron:maintenance-30m', 60_000),
      acquireDistributedLock('cron:maintenance-30m', 60_000),
    ]);

    const acquiredCount = [lock1, lock2, lock3].filter((l) => l.acquired).length;
    expect(acquiredCount).toBe(1);

    const winner = [lock1, lock2, lock3].find((l) => l.acquired)!;
    await winner.release();

    // Après libération, une nouvelle instance peut acquérir le verrou
    const nextLock = await acquireDistributedLock('cron:maintenance-30m', 60_000);
    expect(nextLock.acquired).toBe(true);
    await nextLock.release();
  });
});

describe('SCODI Scale 5000+ - Phase 2 : Socket.IO multi-instances (Rooms + bus contrôle Redis)', () => {
  test('4. bindSocketHandlers joint la room user:<id> et emitSocketEventToUser diffuse par room en mode distribué', () => {
    const joinedRooms: string[] = [];
    const emittedRooms: Array<{ room: string; event: string; payload: any }> = [];
    let onConnectionCb: ((socket: any) => void) | null = null;

    const fakeRealIo: any = {
      of: () => fakeRealIo,
      sockets: { sockets: new Map(), adapter: {} },
      on: (ev: string, cb: (s: any) => void) => {
        if (ev === 'connection') onConnectionCb = cb;
      },
      to: (room: string) => ({
        emit: (event: string, payload: any) => emittedRooms.push({ room, event, payload }),
      }),
    };

    const userSockets = new Map<number, string[]>();
    bindSocketHandlers(fakeRealIo, userSockets, { logger: () => {} });

    const fakeSocket: any = {
      id: 'sock-instance-1',
      data: { userId: 42, authSource: 'jwt', sessionId: 'sid-A' },
      join: (r: string) => joinedRooms.push(r),
      on: () => {},
      emit: () => {},
      disconnect: () => {},
    };
    fakeRealIo.sockets.sockets.set(fakeSocket.id, fakeSocket);
    onConnectionCb!(fakeSocket);

    expect(joinedRooms).toContain(getUserSocketRoom(42));

    // Même si l'instance 2 a un userSockets VIDE pour l'user 42, l'émission passe par la room user:42 !
    const instance2App = {
      io: fakeRealIo,
      userSockets: new Map<number, string[]>(),
      socketDistributed: true,
    };
    const sent = emitSocketEventToUser(instance2App, 42, 'carnet:updated', { action: 'approved' });
    expect(sent).toBeGreaterThanOrEqual(1);
    expect(emittedRooms).toEqual([
      { room: 'user:42', event: 'carnet:updated', payload: { action: 'approved' } },
    ]);
  });

  test('5. disconnectReplacedUserSockets publie le signal force_logout sur Redis pour expulser API 2 / API 3', () => {
    const mockRedis = createInMemoryRedisMock();
    _setRedisClientForTest(mockRedis);

    const fakeIo: any = { sockets: { sockets: new Map() } };
    disconnectReplacedUserSockets(fakeIo, new Map(), 88, 'sid-new', {
      code: 'SESSION_REPLACED',
      reason: 'new_login',
      message: 'Connecté sur un autre appareil',
    });

    expect(mockRedis.published).toHaveLength(1);
    expect(mockRedis.published[0].channel).toBe(SOCKET_CONTROL_CHANNEL);
    const msg = JSON.parse(mockRedis.published[0].payload);
    expect(msg).toMatchObject({
      type: 'force_logout_user',
      userId: 88,
      keepSessionId: 'sid-new',
    });
  });
});

describe('SCODI Scale 5000+ - Phase 3 : Stockage objet S3 en double lecture (zéro perte)', () => {
  test('6. storeBinaryMedia stocke sur S3 un pointeur compact s3://<key> et resolveStoredBinary lit S3 + legacy PG', async () => {
    const s3Mock = createInMemoryS3Mock();
    _setS3ClientForTest(s3Mock, 'scodi-prod-media');

    const samplePhoto = Buffer.from('FAKE_WEBP_HARVEST_PHOTO_BINARY_PAYLOAD_5000_HUNTERS');
    const expectedSha = crypto.createHash('sha256').update(samplePhoto).digest('hex');

    const stored = await storeBinaryMedia(samplePhoto, {
      namespace: 'harvests',
      mime: 'image/webp',
      originalName: 'capture.webp',
    });

    expect(stored.backend).toBe('s3');
    expect(isS3Pointer(stored.storedValue)).toBe(true);
    expect(stored.storedValue.length).toBeLessThan(120); // ~60 octets en PG au lieu de 300 Ko
    expect(stored.sha256).toBe(expectedSha);

    // Lecture depuis le pointeur S3 (chaîne, Buffer BYTEA PostgreSQL et chaîne hex \x...)
    const readFromS3 = await resolveStoredBinary(stored.storedValue);
    expect(readFromS3?.equals(samplePhoto)).toBe(true);

    const byteaBufferPointer = Buffer.from(stored.storedValue, 'utf8');
    expect(isS3Pointer(byteaBufferPointer)).toBe(true);
    const readFromByteaS3 = await resolveStoredBinary(byteaBufferPointer);
    expect(readFromByteaS3?.equals(samplePhoto)).toBe(true);

    const pgHexPointer = `\\x${byteaBufferPointer.toString('hex')}`;
    expect(isS3Pointer(pgHexPointer)).toBe(true);
    const readFromHexS3 = await resolveStoredBinary(pgHexPointer);
    expect(readFromHexS3?.equals(samplePhoto)).toBe(true);

    // Double lecture : ancienne photo base64 stockée dans PostgreSQL toujours lisible sans coupure
    const legacyBuffer = Buffer.from('LEGACY_JPEG_IN_POSTGRES_BYTEA');
    const readLegacy = await resolveStoredBinary(legacyBuffer.toString('base64'));
    expect(readLegacy?.equals(legacyBuffer)).toBe(true);

    // Vérification formatage pointeur
    expect(extractS3Key(formatS3Pointer('scodi/harvests/a.webp'))).toBe('scodi/harvests/a.webp');
  });

  test('7. Résilience S3 : si S3 échoue temporairement (hors mode strict), bascule en base64 inline sans perdre le prélèvement', async () => {
    _setS3ClientForTest({
      send: async () => {
        throw new Error('S3 upstream timeout');
      },
    });

    const sample = Buffer.from('CRITICAL_FIELD_DECLARATION_PHOTO');
    const res = await storeBinaryMedia(sample, { namespace: 'harvests', mime: 'image/webp' });
    expect(res.backend).toBe('pg_inline');
    const restored = await resolveStoredBinary(res.storedValue);
    expect(restored?.equals(sample)).toBe(true);
  });
});

describe('SCODI Scale 5000+ - Phase 4 : Workers BullMQ, Index SQL & Métriques Prometheus', () => {
  test('8. enqueueBackgroundJob reste non bloquant sans Redis et empile proprement avec BullMQ + audit S3 worker', async () => {
    // Sans Redis : retour propre sans erreur
    const noRedis = await enqueueBackgroundJob('maintenance:purge-expired', {
      triggeredBy: 'test',
      triggeredAt: Date.now(),
    });
    expect(noRedis).toEqual({ queued: false, reason: 'redis_disabled' });

    // Avec file BullMQ active
    const added: Array<{ name: string; data: any }> = [];
    _setBackgroundQueueForTest({
      add: async (name, data) => {
        added.push({ name, data });
        return { id: 'job-101' };
      },
      close: async () => {},
    });

    const queued = await enqueueBackgroundJob('media:audit-s3', {
      table: 'hunting_activities',
      recordId: 12,
      s3Key: 'scodi/harvests/test.webp',
      expectedSha256: 'abc123',
    });
    expect(queued).toEqual({ queued: true, jobId: 'job-101' });
    expect(added).toHaveLength(1);

    // Exécution réelle du processeur Worker sur audit S3 SHA-256
    const s3Mock = createInMemoryS3Mock();
    _setS3ClientForTest(s3Mock, 'scodi-prod-media');
    const payload = Buffer.from('AUDIT_ME_SHA256');
    const stored = await storeBinaryMedia(payload, { namespace: 'harvests', mime: 'image/webp' });

    const auditResult = await processBackgroundJob({
      id: 'job-audit-1',
      name: 'media:audit-s3',
      data: {
        table: 'hunting_activities',
        recordId: 12,
        s3Key: stored.key!,
        expectedSha256: stored.sha256,
      },
    });
    expect(auditResult).toMatchObject({ verified: true, key: stored.key });
  });

  test('9. Métriques /api/metrics : calcul p50/p95/p99, format Prometheus et contrôle d’accès strict', () => {
    expect(computePercentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 95)).toBe(100);
    expect(computePercentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 50)).toBe(50);

    // Sécurité par défaut : localhost autorisé, IP externe refusée
    expect(isMetricsRequestAuthorized({ headers: {}, ip: '127.0.0.1' } as any)).toBe(true);
    expect(isMetricsRequestAuthorized({ headers: {}, ip: '203.0.113.55' } as any)).toBe(false);

    // Avec METRICS_TOKEN explicite
    process.env.METRICS_TOKEN = 'secret-prom-token';
    expect(isMetricsRequestAuthorized({ headers: {}, ip: '127.0.0.1' } as any)).toBe(false);
    expect(
      isMetricsRequestAuthorized({
        headers: { authorization: 'Bearer secret-prom-token' },
        ip: '10.0.0.5',
      } as any)
    ).toBe(true);

    // Middleware + rendu Prometheus
    const finishHandlers: Array<() => void> = [];
    const req: any = { method: 'GET', path: '/api/health', headers: { authorization: 'Bearer secret-prom-token' }, query: {} };
    const res: any = {
      statusCode: 200,
      on: (ev: string, cb: () => void) => {
        if (ev === 'finish') finishHandlers.push(cb);
      },
      setHeader: () => {},
      status: () => res,
      send: (body: string) => {
        res.body = body;
      },
      json: (obj: any) => {
        res.body = obj;
      },
    };
    metricsMiddleware(req, res, () => {});
    finishHandlers.forEach((fn) => fn());

    const text = renderPrometheusMetrics({ io: { engine: { clientsCount: 1500 } } });
    expect(text).toContain('scodi_socketio_connections 1500');
    expect(text).toContain('scodi_http_requests_total{method="GET",status_class="2xx"} 1');
    expect(text).toContain('scodi_http_latency_rolling_ms{quantile="0.95"}');

    handleMetricsRequest(req, res);
    expect(String(res.body)).toContain('scodi_http_errors_5xx_total 0');
  });

  test('10. Artefacts infra Scale 5000+ (SQL CONCURRENTLY + rollback, PgBouncer, Nginx LB, systemd multi-instances) présents et cohérents', () => {
    const root = process.cwd();
    const sqlUp = fs.readFileSync(path.join(root, 'deploy/sql/06_scale_5000_indexes.sql'), 'utf8');
    const sqlDown = fs.readFileSync(path.join(root, 'deploy/sql/06_scale_5000_indexes_rollback.sql'), 'utf8');
    const pgbouncer = fs.readFileSync(path.join(root, 'deploy/pgbouncer/pgbouncer.ini'), 'utf8');
    const nginx = fs.readFileSync(path.join(root, 'deploy/nginx/scodi-scale.conf.example'), 'utf8');
    const systemdApi = fs.readFileSync(path.join(root, 'deploy/systemd/scodi-api@.service'), 'utf8');
    const systemdWorker = fs.readFileSync(path.join(root, 'deploy/systemd/scodi-worker.service'), 'utf8');

    expect(sqlUp).toContain('CREATE INDEX CONCURRENTLY IF NOT EXISTS');
    expect(sqlDown).toContain('DROP INDEX CONCURRENTLY IF EXISTS');
    expect(pgbouncer).toContain('pool_mode = transaction');
    expect(nginx).toContain('upstream scodi_backend');
    expect(nginx).toContain('upstream scodi_socketio');
    expect(nginx).toContain('ip_hash');
    expect(systemdApi).toContain('LimitNOFILE=65535');
    expect(systemdWorker).toContain('dist/server/worker.js');
  });

  test('11. Régression multi-instances : un login sur API-2 est immédiatement valide sur API-1 et API-3 malgré un ancien sid en cache local', async () => {
    clearActiveSessionCache();
    const mockRedis = createInMemoryRedisMock();
    _setRedisClientForTest(mockRedis);

    // Simule API-1 ayant encore un ancien sid obsolète en mémoire locale
    setCachedActiveSessionId(5, 'old-sid-before-relogin');

    // L'utilisateur se reconnecte sur API-2 -> écriture du nouveau sid dans Redis partagé
    await activateSingleUserSession({ userId: 5, newSid: 'new-sid-after-login' });

    // On remet volontairement le cache local d'API-1 à l'ancienne valeur pour simuler un processus séparé
    setCachedActiveSessionId(5, 'old-sid-before-relogin');

    // En mode Redis, le check synchrone retourne null pour forcer la lecture Redis partagée
    expect(verifyActiveSessionSyncFromCache(5, 'new-sid-after-login')).toBeNull();

    // API-1 accepte immédiatement la nouvelle session (zéro déconnexion 401 après 2s)
    const validNew = await verifyActiveSessionForUser(5, 'new-sid-after-login');
    expect(validNew).toEqual({ valid: true });

    // Et l'ancienne session reste bien bloquée partout (Option A session unique intacte)
    const rejectedOld = await verifyActiveSessionForUser(5, 'old-sid-before-relogin');
    expect(rejectedOld.valid).toBe(false);
    expect(rejectedOld.code).toBe('SESSION_REPLACED');
    clearActiveSessionCache();
  });
});
