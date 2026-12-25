import { NextFunction, Request, Response } from 'express';
import { lt } from 'drizzle-orm';
import { db } from '../../db.js';
import { apiTelemetryEvents } from '../../../shared/schema.js';

export type ApiVersionLabel = 'v1' | 'legacy';
export type AuthModeLabel = 'bearer' | 'cookie' | 'query' | 'none';
export type IdempotencyStatusLabel =
  | 'none'
  | 'miss'
  | 'replayed'
  | 'conflict_in_progress'
  | 'conflict_payload';

export interface TelemetryEventRecord {
  createdAt: string;
  apiVersion: ApiVersionLabel;
  method: string;
  pathPattern: string;
  statusCode: number;
  errorCode: string | null;
  durationMs: number;
  controlledDomain: string | null;
  xDomainHeader: string | null;
  authMode: AuthModeLabel;
  idempotencyStatus: IdempotencyStatusLabel;
  userId: number | null;
}

export interface ApiTelemetryStore {
  insertBatch(events: TelemetryEventRecord[]): Promise<void>;
  purgeOlderThan(cutoffIso: string): Promise<number>;
}

export interface ApiTelemetryOptions {
  store?: ApiTelemetryStore;
  maxBufferSize?: number;
  batchSize?: number;
  flushIntervalMs?: number;
  purgeIntervalMs?: number;
  retentionDays?: number;
  enableTimers?: boolean;
  /** Taux d'échantillonnage (0..1) pour les réponses 2xx rapides (<= fast2xxThresholdMs). Défaut: 1 (100 %). */
  fast2xxSampleRate?: number;
  /** Seuil en millisecondes en dessous duquel une réponse 2xx est considérée rapide. Défaut: 250 ms. */
  fast2xxThresholdMs?: number;
  /** Générateur pseudo-aléatoire injectable pour les tests unitaires. */
  randomFn?: () => number;
}

export interface ApiTelemetryStats {
  buffered: number;
  enqueued: number;
  flushed: number;
  dropped: number;
  sampledOut: number;
  failedFlushes: number;
  purged: number;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NUMERIC_ID_REGEX = /^\d+$/;
const LONG_HEX_REGEX = /^[0-9a-f]{24,}$/i;

export function normalizeTelemetryPath(rawPath: string): string {
  const withoutQuery = String(rawPath || '/').split('?')[0].split('#')[0];
  let cleaned = withoutQuery.replace(/\/{2,}/g, '/');

  if (cleaned === '/api/v1' || cleaned.startsWith('/api/v1/')) {
    cleaned = cleaned.slice('/api/v1'.length) || '/';
  } else if (cleaned === '/api' || cleaned.startsWith('/api/')) {
    cleaned = cleaned.slice('/api'.length) || '/';
  }

  if (!cleaned.startsWith('/')) {
    cleaned = `/${cleaned}`;
  }

  const segments = cleaned.split('/').map((segment) => {
    if (!segment) return segment;
    if (UUID_REGEX.test(segment)) return ':uuid';
    if (NUMERIC_ID_REGEX.test(segment)) return ':id';
    if (LONG_HEX_REGEX.test(segment)) return ':token';
    return segment;
  });

  let normalized = segments.join('/');
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized.slice(0, 200) || '/';
}

export function sanitizeHeaderLabel(value: unknown, maxLen = 64): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f\x7f]/g, '').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

export function detectAuthMode(req: Request): AuthModeLabel {
  const authHeader = req.headers?.authorization;
  if (typeof authHeader === 'string' && /^Bearer\s+\S+/i.test(authHeader)) {
    return 'bearer';
  }
  const queryToken = (req.query as Record<string, unknown> | undefined)?.token;
  if (typeof queryToken === 'string' && queryToken.trim().length > 0) {
    return 'query';
  }
  const cookieHeader = req.headers?.cookie;
  const sessionUserId = (req as any).session?.userId;
  if (sessionUserId || (typeof cookieHeader === 'string' && cookieHeader.includes('connect.sid='))) {
    return 'cookie';
  }
  return 'none';
}

export function extractSafeErrorCode(statusCode: number, body: unknown): string | null {
  if (statusCode < 400) return null;
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) {
    const rawCode = (body as Record<string, unknown>).code;
    if (typeof rawCode === 'string') {
      const sanitized = rawCode.replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 80);
      if (sanitized) return sanitized;
    }
  }
  if (statusCode === 409) return 'HTTP_409';
  return null;
}

export function detectIdempotencyStatus(
  req: Request,
  res: Response,
  errorCode: string | null
): IdempotencyStatusLabel {
  const replayedHeader = res.getHeader('X-Idempotency-Replayed');
  if (String(replayedHeader ?? '').toLowerCase() === 'true') {
    return 'replayed';
  }
  if (errorCode === 'IDEMPOTENCY_CONCURRENT_IN_PROGRESS') {
    return 'conflict_in_progress';
  }
  if (errorCode === 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD') {
    return 'conflict_payload';
  }
  const rawKey = req.headers?.['x-idempotency-key'];
  if (typeof rawKey === 'string' && rawKey.trim().length > 0) {
    return 'miss';
  }
  return 'none';
}

export function createDrizzleTelemetryStore(): ApiTelemetryStore {
  return {
    async insertBatch(events: TelemetryEventRecord[]): Promise<void> {
      if (events.length === 0) return;
      await db.insert(apiTelemetryEvents).values(events);
    },
    async purgeOlderThan(cutoffIso: string): Promise<number> {
      const deleted = await db
        .delete(apiTelemetryEvents)
        .where(lt(apiTelemetryEvents.createdAt, cutoffIso))
        .returning({ id: apiTelemetryEvents.id });
      return deleted.length;
    },
  };
}

function resolveFast2xxSampleRate(explicit?: number): number {
  const candidate =
    typeof explicit === 'number'
      ? explicit
      : process.env.API_TELEMETRY_FAST_2XX_SAMPLE_RATE !== undefined
        ? Number(process.env.API_TELEMETRY_FAST_2XX_SAMPLE_RATE)
        : 1;
  if (!Number.isFinite(candidate)) return 1;
  return Math.max(0, Math.min(1, candidate));
}

function resolveFast2xxThresholdMs(explicit?: number): number {
  const candidate =
    typeof explicit === 'number'
      ? explicit
      : process.env.API_TELEMETRY_FAST_2XX_THRESHOLD_MS !== undefined
        ? Number(process.env.API_TELEMETRY_FAST_2XX_THRESHOLD_MS)
        : 250;
  if (!Number.isFinite(candidate) || candidate < 0) return 250;
  return candidate;
}

export function createApiTelemetryCollector(options: ApiTelemetryOptions = {}) {
  const store = options.store ?? createDrizzleTelemetryStore();
  const maxBufferSize = Math.max(10, options.maxBufferSize ?? 1000);
  const batchSize = Math.max(1, Math.min(maxBufferSize, options.batchSize ?? 100));
  const flushIntervalMs = Math.max(50, options.flushIntervalMs ?? 5_000);
  const purgeIntervalMs = Math.max(1_000, options.purgeIntervalMs ?? 6 * 60 * 60 * 1000);
  const retentionDays = Math.max(1, options.retentionDays ?? 30);
  const enableTimers = options.enableTimers ?? process.env.NODE_ENV !== 'test';
  const fast2xxSampleRate = resolveFast2xxSampleRate(options.fast2xxSampleRate);
  const fast2xxThresholdMs = resolveFast2xxThresholdMs(options.fast2xxThresholdMs);
  const randomFn = options.randomFn ?? Math.random;

  const buffer: TelemetryEventRecord[] = [];
  let flushing = false;
  let flushTimer: NodeJS.Timeout | null = null;
  let purgeTimer: NodeJS.Timeout | null = null;

  const stats: ApiTelemetryStats = {
    buffered: 0,
    enqueued: 0,
    flushed: 0,
    dropped: 0,
    sampledOut: 0,
    failedFlushes: 0,
    purged: 0,
  };

  function enqueue(event: TelemetryEventRecord): void {
    if (buffer.length >= maxBufferSize) {
      buffer.shift();
      stats.dropped += 1;
    }
    buffer.push(event);
    stats.enqueued += 1;
    stats.buffered = buffer.length;

    if (buffer.length >= batchSize && !flushing) {
      queueMicrotask(() => {
        void flush();
      });
    }
  }

  async function flush(): Promise<number> {
    if (flushing || buffer.length === 0) return 0;
    flushing = true;
    let totalFlushed = 0;

    try {
      while (buffer.length > 0) {
        const batch = buffer.splice(0, batchSize);
        stats.buffered = buffer.length;
        try {
          await store.insertBatch(batch);
          stats.flushed += batch.length;
          totalFlushed += batch.length;
        } catch (err) {
          stats.failedFlushes += 1;
          console.warn('[apiTelemetry] Échec insertion batch PostgreSQL (événements ignorés):', err);
          break;
        }
      }
    } finally {
      flushing = false;
      stats.buffered = buffer.length;
    }

    return totalFlushed;
  }

  async function purgeOldEvents(days = retentionDays): Promise<number> {
    const cutoff = new Date(Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000).toISOString();
    try {
      const removed = await store.purgeOlderThan(cutoff);
      stats.purged += removed;
      return removed;
    } catch (err) {
      console.warn('[apiTelemetry] Échec purge des événements anciens:', err);
      return 0;
    }
  }

  function startTimers(): void {
    if (!enableTimers || flushTimer) return;
    flushTimer = setInterval(() => {
      void flush();
    }, flushIntervalMs);
    flushTimer.unref?.();

    purgeTimer = setInterval(() => {
      void purgeOldEvents();
    }, purgeIntervalMs);
    purgeTimer.unref?.();
  }

  function stop(): void {
    if (flushTimer) {
      clearInterval(flushTimer);
      flushTimer = null;
    }
    if (purgeTimer) {
      clearInterval(purgeTimer);
      purgeTimer = null;
    }
  }

  function getStats(): ApiTelemetryStats {
    return { ...stats, buffered: buffer.length };
  }

  function getBufferSnapshot(): readonly TelemetryEventRecord[] {
    return [...buffer];
  }

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    const startNs = process.hrtime.bigint();
    let capturedErrorCode: string | null = null;
    const originalJson = res.json.bind(res);

    res.json = ((body: unknown) => {
      const code = extractSafeErrorCode(res.statusCode, body);
      if (code) capturedErrorCode = code;
      return originalJson(body);
    }) as Response['json'];

    res.on('finish', () => {
      const durationMs = Math.max(0, Math.round(Number(process.hrtime.bigint() - startNs) / 1_000_000));
      const versionHeader = String(res.getHeader('X-API-Version') ?? '').toLowerCase();
      const rawUrl = req.originalUrl || req.url || '/';
      const apiVersion: ApiVersionLabel =
        versionHeader === 'v1' || rawUrl.startsWith('/api/v1') ? 'v1' : 'legacy';

      const finalErrorCode =
        capturedErrorCode ??
        (typeof res.locals?.apiErrorCode === 'string'
          ? res.locals.apiErrorCode.replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 80) || null
          : res.statusCode === 409
            ? 'HTTP_409'
            : null);

      const isFast2xx =
        res.statusCode >= 200 &&
        res.statusCode < 300 &&
        !finalErrorCode &&
        durationMs <= fast2xxThresholdMs;
      if (isFast2xx && fast2xxSampleRate < 1 && randomFn() >= fast2xxSampleRate) {
        stats.sampledOut += 1;
        return;
      }

      const userObj = (req as any).user;
      const rawUserId = userObj?.id ?? (req as any).session?.userId;
      const userId = typeof rawUserId === 'number' && Number.isInteger(rawUserId) ? rawUserId : null;

      // X-Domain est enregistré uniquement comme contexte informatif, jamais comme autorisation.
      const xDomainHeader = sanitizeHeaderLabel(req.headers?.['x-domain']);
      const controlledDomain = sanitizeHeaderLabel(
        (req as any).controlledDomain ?? userObj?.domain ?? null
      );

      enqueue({
        createdAt: new Date().toISOString(),
        apiVersion,
        method: String(req.method || 'GET').toUpperCase().slice(0, 10),
        pathPattern: normalizeTelemetryPath(rawUrl),
        statusCode: res.statusCode,
        errorCode: finalErrorCode,
        durationMs,
        controlledDomain,
        xDomainHeader,
        authMode: detectAuthMode(req),
        idempotencyStatus: detectIdempotencyStatus(req, res, finalErrorCode),
        userId,
      });
    });

    next();
  };

  startTimers();

  return {
    middleware,
    enqueue,
    flush,
    purgeOldEvents,
    stop,
    getStats,
    getBufferSnapshot,
  };
}

export const defaultTelemetryCollector = createApiTelemetryCollector();
export const apiTelemetryMiddleware = defaultTelemetryCollector.middleware;
