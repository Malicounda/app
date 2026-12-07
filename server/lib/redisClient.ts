import crypto from 'crypto';
import { Redis, type RedisOptions } from 'ioredis';
import { RedisStore as ConnectRedisStore } from 'connect-redis';
import { RedisStore as RateLimitRedisStore } from 'rate-limit-redis';
import type session from 'express-session';
import { log } from '../utils/logger.js';

export interface DistributedRateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  resetAtMs: number;
  backend: 'redis' | 'memory';
}

export interface DistributedLockHandle {
  acquired: boolean;
  backend: 'redis' | 'local';
  release: () => Promise<void>;
}

export interface RedisHealthStatus {
  configured: boolean;
  ok: boolean;
  status: 'ok' | 'disabled' | 'degraded';
  latencyMs?: number;
  error?: string;
}

type MinimalRedisLike = {
  status?: string;
  ping: () => Promise<string>;
  call: (...args: any[]) => Promise<any>;
  eval: (...args: any[]) => Promise<any>;
  set: (...args: any[]) => Promise<any>;
  get?: (...args: any[]) => Promise<any>;
  del?: (...args: any[]) => Promise<any>;
  quit?: () => Promise<any>;
  disconnect?: () => void;
};

let primaryClient: Redis | null = null;
let testOverrideClient: MinimalRedisLike | null = null;
const trackedClients = new Set<Redis>();
const localRateFallbackBuckets = new Map<string, { windowStart: number; count: number }>();
const MAX_LOCAL_RATE_BUCKETS = 20_000;

let lastErrorLogAt = 0;

function logRedisErrorThrottled(context: string, err: unknown): void {
  const now = Date.now();
  if (now - lastErrorLogAt < 10_000) return;
  lastErrorLogAt = now;
  const msg = err instanceof Error ? err.message : String(err);
  log(`[Redis:${context}] ${msg}`, 'redis');
}

export function getRedisUrl(): string | null {
  const raw = process.env.REDIS_URL?.trim();
  return raw && raw.length > 0 ? raw : null;
}

export function isRedisConfigured(): boolean {
  return Boolean(testOverrideClient || getRedisUrl());
}

export function buildRedisOptions(
  url: string,
  extra: Partial<RedisOptions> = {}
): RedisOptions {
  const isTls = url.startsWith('rediss://');
  return {
    enableReadyCheck: true,
    maxRetriesPerRequest: 2,
    connectTimeout: 5_000,
    lazyConnect: false,
    retryStrategy: (times: number) => Math.min(times * 250, 3_000),
    ...(isTls ? { tls: {} } : {}),
    ...extra,
  };
}

/**
 * Crée une connexion Redis dédiée (pour Socket.IO pub/sub ou BullMQ).
 * Retourne null si REDIS_URL n'est pas configuré.
 */
export function createRedisConnection(
  label = 'aux',
  extra: Partial<RedisOptions> = {}
): Redis | null {
  const url = getRedisUrl();
  if (!url) return null;

  const client = new Redis(url, buildRedisOptions(url, extra));
  trackedClients.add(client);

  client.on('ready', () => {
    log(`✅ [Redis:${label}] connexion prête`, 'redis');
  });
  client.on('error', (err) => {
    logRedisErrorThrottled(label, err);
  });
  client.on('end', () => {
    trackedClients.delete(client);
  });

  return client;
}

/**
 * Client Redis partagé principal (sessions, rate-limit, verrous distribués).
 * Retourne null si REDIS_URL n'est pas défini.
 */
export function getRedisClient(): MinimalRedisLike | null {
  if (testOverrideClient) return testOverrideClient;
  const url = getRedisUrl();
  if (!url) return null;

  if (!primaryClient) {
    primaryClient = createRedisConnection('primary');
  }
  return primaryClient;
}

export function isRedisReady(): boolean {
  const client = getRedisClient();
  if (!client) return false;
  return client.status === 'ready';
}

export async function pingRedis(timeoutMs = 1_500): Promise<RedisHealthStatus> {
  const client = getRedisClient();
  if (!client) {
    return { configured: false, ok: true, status: 'disabled' };
  }

  const startedAt = Date.now();
  try {
    const res = await Promise.race([
      client.ping(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Redis ping timeout')), timeoutMs)
      ),
    ]);
    const ok = String(res).toUpperCase() === 'PONG';
    return {
      configured: true,
      ok,
      status: ok ? 'ok' : 'degraded',
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      status: 'degraded',
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Construit le store de session Express :
 * - RedisStore (connect-redis v8 ESM) si REDIS_URL est configuré
 * - sinon le fallbackStore (CustomPGStore ou MemoryStore)
 */
export function createSessionStore(
  fallbackStore: session.Store
): { store: session.Store; type: 'redis' | 'fallback' } {
  const client = getRedisClient();
  if (!client) {
    return { store: fallbackStore, type: 'fallback' };
  }

  const store = new ConnectRedisStore({
    client: client as any,
    prefix: 'scodi:sess:',
  });
  return { store, type: 'redis' };
}

/**
 * Construit le store partagé pour express-rate-limit quand Redis est actif.
 * Retourne undefined sinon (express-rate-limit utilise son MemoryStore par défaut).
 */
export function createExpressRateLimitStore(prefix: string): RateLimitRedisStore | undefined {
  const client = getRedisClient();
  if (!client) return undefined;

  return new RateLimitRedisStore({
    prefix: `scodi:rl:${prefix}:`,
    sendCommand: (...args: string[]) => (client as any).call(...args),
  });
}

// Script Lua atomique : INCR + PEXPIRE uniquement sur le premier appel de la fenêtre
const FIXED_WINDOW_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return {current, ttl}
`;

// Script Lua atomique de libération de verrou (ne supprime que si le token correspond)
const RELEASE_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
else
  return 0
end
`;

function checkMemoryRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number,
  buckets: Map<string, { windowStart: number; count: number }>
): DistributedRateLimitResult {
  const now = Date.now();
  if (buckets.size >= MAX_LOCAL_RATE_BUCKETS && !buckets.has(bucketKey)) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey !== undefined) buckets.delete(oldestKey);
  }
  const bucket = buckets.get(bucketKey);
  if (!bucket || now - bucket.windowStart >= windowMs) {
    buckets.set(bucketKey, { windowStart: now, count: 1 });
    return {
      allowed: 1 <= maxRequests,
      count: 1,
      limit: maxRequests,
      resetAtMs: now + windowMs,
      backend: 'memory',
    };
  }
  bucket.count += 1;
  return {
    allowed: bucket.count <= maxRequests,
    count: bucket.count,
    limit: maxRequests,
    resetAtMs: bucket.windowStart + windowMs,
    backend: 'memory',
  };
}

/**
 * Limiteur de débit distribué (Redis atomique avec fallback mémoire résilient).
 * Utilisé notamment pour les quotas par clé de l'API Partenaire en multi-instances.
 */
export async function checkDistributedRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowSeconds = 60,
  fallbackMap: Map<string, { windowStart: number; count: number }> = localRateFallbackBuckets
): Promise<DistributedRateLimitResult> {
  const windowMs = Math.max(1_000, windowSeconds * 1_000);
  const client = getRedisClient();

  if (client) {
    try {
      const redisKey = `scodi:rl:custom:${bucketKey}`;
      const res = (await client.eval(FIXED_WINDOW_LUA, 1, redisKey, String(windowMs))) as [
        number | string,
        number | string,
      ];
      const count = Number(res?.[0] ?? 1);
      const ttl = Math.max(0, Number(res?.[1] ?? windowMs));
      return {
        allowed: count <= maxRequests,
        count,
        limit: maxRequests,
        resetAtMs: Date.now() + ttl,
        backend: 'redis',
      };
    } catch (err) {
      logRedisErrorThrottled('rateLimit', err);
    }
  }

  return checkMemoryRateLimit(bucketKey, maxRequests, windowMs, fallbackMap);
}

/**
 * Verrou distribué léger (SET NX PX) pour éviter qu'un cron s'exécute
 * simultanément sur les 3 instances Express.
 * En mode mono-instance (sans Redis), retourne acquired=true.
 */
export async function acquireDistributedLock(
  lockName: string,
  ttlMs = 120_000
): Promise<DistributedLockHandle> {
  const client = getRedisClient();
  if (!client) {
    return {
      acquired: true,
      backend: 'local',
      release: async () => {},
    };
  }

  const key = `scodi:lock:${lockName}`;
  const token = `${process.pid}:${crypto.randomBytes(8).toString('hex')}`;
  try {
    const res = await client.set(key, token, 'PX', Math.max(1_000, ttlMs), 'NX');
    const acquired = res === 'OK';
    return {
      acquired,
      backend: 'redis',
      release: async () => {
        if (!acquired) return;
        try {
          await client.eval(RELEASE_LOCK_LUA, 1, key, token);
        } catch {
          // expiration TTL assurera le nettoyage
        }
      },
    };
  } catch (err) {
    logRedisErrorThrottled('lock', err);
    return {
      acquired: false,
      backend: 'redis',
      release: async () => {},
    };
  }
}

export async function closeRedisConnections(): Promise<void> {
  const clients = Array.from(trackedClients);
  trackedClients.clear();
  primaryClient = null;

  await Promise.allSettled(
    clients.map(async (c) => {
      try {
        await c.quit();
      } catch {
        try {
          c.disconnect();
        } catch {
          // ignore
        }
      }
    })
  );
}

/** Hook strictement réservé aux tests automatisés. */
export function _setRedisClientForTest(mock: MinimalRedisLike | null): void {
  testOverrideClient = mock;
  localRateFallbackBuckets.clear();
}
