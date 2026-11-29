import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import jwt from 'jsonwebtoken';
import { db } from '../../db.js';
import { getJwtSecret } from '../../lib/securitySecrets.js';

export const IDEMPOTENCY_TTL_HOURS = 72;
export const IDEMPOTENCY_TTL_MS = IDEMPOTENCY_TTL_HOURS * 60 * 60 * 1000;
export const DEFAULT_LEASE_MS = 15_000;
export const DEFAULT_RENEW_INTERVAL_MS = 5_000;
export const DEFAULT_CONCURRENT_WAIT_MS = 2_500;
export const DEFAULT_CONCURRENT_POLL_MS = 50;

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const EXCLUDED_PATH_PATTERNS: RegExp[] = [
  /^\/api\/attachments\/chunk(?:\/|$)/i,
  /^\/api\/shapefile\/upload(?:\/|$)/i,
  /^\/api\/auth\/login(?:\/|$)/i,
  /^\/api\/auth\/logout(?:\/|$)/i,
  /^\/api\/auth\/register(?:\/|$)/i,
];

// Paramètres techniques d'authentification exclus du hash métier de la requête
const EXCLUDED_QUERY_KEYS = new Set(['token']);

export interface IdempotencyRecord {
  id: number;
  userId: number;
  idempotencyKey: string;
  method: string;
  path: string;
  requestHash: string;
  status: 'processing' | 'completed';
  lockToken: string | null;
  leaseExpiresAt: Date;
  statusCode: number | null;
  responseBody: any;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
}

export interface IdempotencyStore {
  purgeExpiredByScope(userId: number, method: string, path: string, key: string): Promise<void>;
  tryAcquireLock(params: {
    userId: number;
    method: string;
    path: string;
    key: string;
    requestHash: string;
    lockToken: string;
    leaseMs: number;
    ttlMs: number;
  }): Promise<IdempotencyRecord | null>;
  tryTakeOverExpiredLease(params: {
    id: number;
    previousLockToken: string | null;
    newLockToken: string;
    requestHash: string;
    leaseMs: number;
    ttlMs: number;
  }): Promise<IdempotencyRecord | null>;
  renewLease(id: number, lockToken: string, leaseMs: number): Promise<boolean>;
  findByScope(userId: number, method: string, path: string, key: string): Promise<IdempotencyRecord | null>;
  markCompleted(id: number, lockToken: string, statusCode: number, responseBody: any): Promise<boolean>;
  releaseLock(id: number, lockToken: string): Promise<boolean>;
  purgeAllExpired(): Promise<number>;
}

export interface IdempotencyMiddlewareOptions {
  leaseMs?: number;
  renewIntervalMs?: number;
  concurrentWaitMs?: number;
  concurrentPollMs?: number;
  ttlMs?: number;
}

function mapDbRow(row: any): IdempotencyRecord {
  let body = row.response_body ?? null;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {}
  }
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    idempotencyKey: String(row.idempotency_key),
    method: String(row.method),
    path: String(row.path),
    requestHash: String(row.request_hash),
    status: row.status === 'completed' ? 'completed' : 'processing',
    lockToken: row.lock_token ? String(row.lock_token) : null,
    leaseExpiresAt: new Date(row.lease_expires_at ?? row.updated_at ?? Date.now()),
    statusCode: row.status_code !== null && row.status_code !== undefined ? Number(row.status_code) : null,
    responseBody: body,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    expiresAt: new Date(row.expires_at),
  };
}

export class PgIdempotencyStore implements IdempotencyStore {
  async purgeExpiredByScope(userId: number, method: string, path: string, key: string): Promise<void> {
    await db.execute(sql`
      DELETE FROM idempotency_keys
      WHERE user_id = ${userId}
        AND method = ${method}
        AND path = ${path}
        AND idempotency_key = ${key}
        AND expires_at <= NOW()
        AND (status = 'completed' OR lease_expires_at <= NOW())
    ` as any);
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
    const leaseSeconds = Math.max(1, Math.ceil(params.leaseMs / 1000));
    const ttlSeconds = Math.max(1, Math.ceil(params.ttlMs / 1000));
    const rows: any[] = await db.execute(sql`
      INSERT INTO idempotency_keys (
        user_id, idempotency_key, method, path, request_hash,
        status, lock_token, lease_expires_at, expires_at
      )
      VALUES (
        ${params.userId},
        ${params.key},
        ${params.method},
        ${params.path},
        ${params.requestHash},
        'processing',
        ${params.lockToken},
        NOW() + (${leaseSeconds} * INTERVAL '1 second'),
        NOW() + (${ttlSeconds} * INTERVAL '1 second')
      )
      ON CONFLICT (user_id, method, path, idempotency_key)
      DO NOTHING
      RETURNING *
    ` as any);

    const row = Array.isArray(rows) ? rows[0] : (rows as any)?.rows?.[0];
    return row ? mapDbRow(row) : null;
  }

  async tryTakeOverExpiredLease(params: {
    id: number;
    previousLockToken: string | null;
    newLockToken: string;
    requestHash: string;
    leaseMs: number;
    ttlMs: number;
  }): Promise<IdempotencyRecord | null> {
    const leaseSeconds = Math.max(1, Math.ceil(params.leaseMs / 1000));
    const ttlSeconds = Math.max(1, Math.ceil(params.ttlMs / 1000));
    const rows: any[] = await db.execute(sql`
      UPDATE idempotency_keys
      SET lock_token = ${params.newLockToken},
          lease_expires_at = NOW() + (${leaseSeconds} * INTERVAL '1 second'),
          expires_at = NOW() + (${ttlSeconds} * INTERVAL '1 second'),
          updated_at = NOW()
      WHERE id = ${params.id}
        AND status = 'processing'
        AND lease_expires_at <= NOW()
        AND request_hash = ${params.requestHash}
        AND (${params.previousLockToken}::varchar IS NULL OR lock_token = ${params.previousLockToken})
      RETURNING *
    ` as any);

    const row = Array.isArray(rows) ? rows[0] : (rows as any)?.rows?.[0];
    return row ? mapDbRow(row) : null;
  }

  async renewLease(id: number, lockToken: string, leaseMs: number): Promise<boolean> {
    const leaseSeconds = Math.max(1, Math.ceil(leaseMs / 1000));
    const rows: any[] = await db.execute(sql`
      UPDATE idempotency_keys
      SET lease_expires_at = NOW() + (${leaseSeconds} * INTERVAL '1 second'),
          updated_at = NOW()
      WHERE id = ${id}
        AND lock_token = ${lockToken}
        AND status = 'processing'
      RETURNING id
    ` as any);

    const row = Array.isArray(rows) ? rows[0] : (rows as any)?.rows?.[0];
    return Boolean(row);
  }

  async findByScope(userId: number, method: string, path: string, key: string): Promise<IdempotencyRecord | null> {
    const rows: any[] = await db.execute(sql`
      SELECT *,
        (expires_at <= NOW()) AS is_expired,
        (lease_expires_at <= NOW()) AS is_lease_expired
      FROM idempotency_keys
      WHERE user_id = ${userId}
        AND method = ${method}
        AND path = ${path}
        AND idempotency_key = ${key}
      LIMIT 1
    ` as any);

    const row = Array.isArray(rows) ? rows[0] : (rows as any)?.rows?.[0];
    if (!row) return null;
    const mapped = mapDbRow(row);
    if (row.is_expired === true) {
      mapped.expiresAt = new Date(0);
    }
    if (row.is_lease_expired === true) {
      mapped.leaseExpiresAt = new Date(0);
    }
    return mapped;
  }

  async markCompleted(id: number, lockToken: string, statusCode: number, responseBody: any): Promise<boolean> {
    const serialized = responseBody === undefined ? null : JSON.stringify(responseBody);
    const rows: any[] = await db.execute(sql`
      UPDATE idempotency_keys
      SET status = 'completed',
          status_code = ${statusCode},
          response_body = ${serialized}::jsonb,
          updated_at = NOW()
      WHERE id = ${id}
        AND lock_token = ${lockToken}
        AND status = 'processing'
      RETURNING id
    ` as any);

    const row = Array.isArray(rows) ? rows[0] : (rows as any)?.rows?.[0];
    return Boolean(row);
  }

  async releaseLock(id: number, lockToken: string): Promise<boolean> {
    const rows: any[] = await db.execute(sql`
      DELETE FROM idempotency_keys
      WHERE id = ${id}
        AND lock_token = ${lockToken}
        AND status = 'processing'
      RETURNING id
    ` as any);

    const row = Array.isArray(rows) ? rows[0] : (rows as any)?.rows?.[0];
    return Boolean(row);
  }

  async purgeAllExpired(): Promise<number> {
    const rows: any[] = await db.execute(sql`
      DELETE FROM idempotency_keys
      WHERE expires_at <= NOW()
        AND (status = 'completed' OR lease_expires_at <= NOW())
      RETURNING id
    ` as any);
    return Array.isArray(rows) ? rows.length : Number((rows as any)?.rowCount || 0);
  }
}

export function normalizeCanonicalApiPath(req: Request): string {
  const full = `${req.baseUrl || ''}${req.path || ''}` || req.originalUrl.split('?')[0] || '/';
  let normalized = full.replace(/\/+$/, '') || '/';
  if (normalized === '/api/v1') {
    normalized = '/api';
  } else if (normalized.startsWith('/api/v1/')) {
    normalized = `/api/${normalized.slice(8)}`;
  }
  return normalized;
}

export function normalizeQueryParams(rawQuery: unknown): Record<string, unknown> {
  if (!rawQuery || typeof rawQuery !== 'object') return {};
  const queryObj = rawQuery as Record<string, unknown>;
  const normalized: Record<string, unknown> = {};
  const keys = Object.keys(queryObj)
    .filter((k) => !EXCLUDED_QUERY_KEYS.has(k.toLowerCase()))
    .sort();

  for (const k of keys) {
    const val = queryObj[k];
    if (Array.isArray(val)) {
      normalized[k] = val.map((v) => String(v));
    } else if (val !== undefined) {
      normalized[k] = val;
    }
  }
  return normalized;
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function computeRequestHash(body: unknown, query: unknown = {}): string {
  const canonical = stableStringify({
    body: body ?? null,
    query: normalizeQueryParams(query),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function isExcludedRequest(req: Request, canonicalPath: string): boolean {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (contentType.includes('multipart/form-data')) {
    return true;
  }
  return EXCLUDED_PATH_PATTERNS.some((pattern) => pattern.test(canonicalPath));
}

function resolveAuthenticatedUserId(req: Request): number | null {
  const sessionUser = (req.session as any)?.user;
  const directUser = (req as any).user || sessionUser;
  if (directUser?.id && Number.isFinite(Number(directUser.id)) && Number(directUser.id) > 0) {
    return Number(directUser.id);
  }

  const authHeader = req.headers['authorization'];
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  } else if (req.query && typeof req.query.token === 'string') {
    token = req.query.token;
  }

  if (!token) return null;

  try {
    const decoded: any = jwt.verify(token, getJwtSecret());
    if (decoded?.id && Number.isFinite(Number(decoded.id)) && Number(decoded.id) > 0) {
      (req as any).user = decoded;
      return Number(decoded.id);
    }
  } catch {
    // Laisser isAuthenticated du routeur gérer l'erreur 401
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseBodyForStorage(body: any): any {
  if (body === undefined || body === null) return null;
  if (Buffer.isBuffer(body)) return null;
  if (typeof body === 'string') {
    if (body === '') return null;
    try {
      return JSON.parse(body);
    } catch {
      return body;
    }
  }
  return body;
}

export function createIdempotencyMiddleware(
  store: IdempotencyStore = new PgIdempotencyStore(),
  options: IdempotencyMiddlewareOptions = {}
) {
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  const renewIntervalMs = options.renewIntervalMs ?? DEFAULT_RENEW_INTERVAL_MS;
  const concurrentWaitMs = options.concurrentWaitMs ?? DEFAULT_CONCURRENT_WAIT_MS;
  const concurrentPollMs = options.concurrentPollMs ?? DEFAULT_CONCURRENT_POLL_MS;
  const ttlMs = options.ttlMs ?? IDEMPOTENCY_TTL_MS;

  return async (req: Request, res: Response, next: NextFunction) => {
    const method = req.method.toUpperCase();
    if (!MUTATING_METHODS.has(method)) {
      return next();
    }

    const rawKey = req.headers['x-idempotency-key'];
    const idempotencyKey = (Array.isArray(rawKey) ? rawKey[0] : rawKey || '').trim();
    if (!idempotencyKey) {
      return next();
    }
    if (idempotencyKey.length > 255) {
      return res.status(400).json({ message: 'En-tête X-Idempotency-Key trop long (max 255 caractères).' });
    }

    const canonicalPath = normalizeCanonicalApiPath(req);
    if (isExcludedRequest(req, canonicalPath)) {
      return next();
    }

    const userId = resolveAuthenticatedUserId(req);
    if (!userId) {
      return next();
    }

    const requestHash = computeRequestHash(req.body, req.query);

    try {
      // Purge atomique si la clé précédente a dépassé les 72h (et n'a plus de bail actif)
      await store.purgeExpiredByScope(userId, method, canonicalPath, idempotencyKey);

      let lockToken = crypto.randomUUID();
      let lock = await store.tryAcquireLock({
        userId,
        method,
        path: canonicalPath,
        key: idempotencyKey,
        requestHash,
        lockToken,
        leaseMs,
        ttlMs,
      });

      // Gestion des collisions et de la concurrence
      if (!lock) {
        const deadline = Date.now() + concurrentWaitMs;
        while (true) {
          const existing = await store.findByScope(userId, method, canonicalPath, idempotencyKey);

          if (!existing) {
            lockToken = crypto.randomUUID();
            lock = await store.tryAcquireLock({
              userId,
              method,
              path: canonicalPath,
              key: idempotencyKey,
              requestHash,
              lockToken,
              leaseMs,
              ttlMs,
            });
            if (lock) break;
            if (Date.now() >= deadline) {
              res.setHeader('Retry-After', '1');
              return res.status(409).json({
                code: 'IDEMPOTENCY_CONCURRENT_IN_PROGRESS',
                message: 'Une requête identique est déjà en cours de traitement.',
              });
            }
            await sleep(concurrentPollMs);
            continue;
          }

          if (existing.expiresAt.getTime() <= Date.now() && (existing.status === 'completed' || existing.leaseExpiresAt.getTime() <= Date.now())) {
            await store.purgeExpiredByScope(userId, method, canonicalPath, idempotencyKey);
            lockToken = crypto.randomUUID();
            lock = await store.tryAcquireLock({
              userId,
              method,
              path: canonicalPath,
              key: idempotencyKey,
              requestHash,
              lockToken,
              leaseMs,
              ttlMs,
            });
            if (lock) break;
            if (Date.now() >= deadline) {
              res.setHeader('Retry-After', '1');
              return res.status(409).json({
                code: 'IDEMPOTENCY_CONCURRENT_IN_PROGRESS',
                message: 'Une requête identique est déjà en cours de traitement.',
              });
            }
            await sleep(concurrentPollMs);
            continue;
          }

          if (existing.requestHash !== requestHash) {
            return res.status(422).json({
              code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
              message: 'La clé X-Idempotency-Key a déjà été utilisée avec un contenu différent.',
            });
          }

          if (existing.status === 'completed') {
            res.setHeader('X-Idempotency-Replayed', 'true');
            const code = existing.statusCode ?? 200;
            if (existing.responseBody === null || existing.responseBody === undefined) {
              return res.status(code).end();
            }
            return res.status(code).json(existing.responseBody);
          }

          // État 'processing' : reprise atomique et conditionnelle uniquement si le bail est expiré
          if (existing.leaseExpiresAt.getTime() <= Date.now()) {
            const newToken = crypto.randomUUID();
            const taken = await store.tryTakeOverExpiredLease({
              id: existing.id,
              previousLockToken: existing.lockToken,
              newLockToken: newToken,
              requestHash,
              leaseMs,
              ttlMs,
            });
            if (taken) {
              lock = taken;
              lockToken = newToken;
              break;
            }
          }

          if (Date.now() >= deadline) {
            res.setHeader('Retry-After', '1');
            return res.status(409).json({
              code: 'IDEMPOTENCY_CONCURRENT_IN_PROGRESS',
              message: 'Une requête identique est déjà en cours de traitement.',
            });
          }

          await sleep(concurrentPollMs);
        }
      }

      // Détenteur du verrou : démarrer le renouvellement périodique du bail
      const lockId = lock.id;
      let finalized = false;
      let leaseLost = false;
      let renewInFlight = false;

      const leaseTimer = setInterval(() => {
        if (finalized || leaseLost || renewInFlight) return;
        renewInFlight = true;
        store
          .renewLease(lockId, lockToken, leaseMs)
          .then((renewed) => {
            if (!renewed) {
              leaseLost = true;
              stopLeaseTimer();
              console.warn(`[idempotency] Bail perdu pendant l'exécution pour lockId=${lockId}`);
            }
          })
          .catch((err) => {
            leaseLost = true;
            stopLeaseTimer();
            console.warn(`[idempotency] Échec renouvellement du bail pour lockId=${lockId}:`, err);
          })
          .finally(() => {
            renewInFlight = false;
          });
      }, renewIntervalMs);

      if (typeof leaseTimer.unref === 'function') {
        leaseTimer.unref();
      }

      function stopLeaseTimer() {
        clearInterval(leaseTimer);
      }

      const origJson = res.json.bind(res);
      const origSend = res.send.bind(res);
      const origEnd = res.end.bind(res);

      async function finalizeBeforeSend(statusCode: number, bodyForStore: any, sendNow: () => void) {
        try {
          if (statusCode >= 200 && statusCode < 300) {
            if (!leaseLost) {
              try {
                const persisted = await store.markCompleted(lockId, lockToken, statusCode, bodyForStore);
                if (!persisted) {
                  leaseLost = true;
                  console.warn(`[idempotency] Finalisation refusée (fencing token invalide ou bail perdu) pour lockId=${lockId}`);
                }
              } catch (err) {
                console.error(`[idempotency] Échec persistance markCompleted pour lockId=${lockId}:`, err);
                await store.releaseLock(lockId, lockToken).catch(() => {});
              }
            }
          } else {
            await store.releaseLock(lockId, lockToken).catch((err) => {
              console.warn(`[idempotency] Échec libération verrou après erreur HTTP ${statusCode}:`, err);
            });
          }
        } finally {
          sendNow();
        }
      }

      (res as any).json = (body: any) => {
        if (finalized) return origJson(body);
        finalized = true;
        stopLeaseTimer();
        const code = res.statusCode || 200;
        void finalizeBeforeSend(code, parseBodyForStorage(body), () => {
          origJson(body);
        });
        return res;
      };

      (res as any).send = (body: any) => {
        if (finalized) return origSend(body);
        finalized = true;
        stopLeaseTimer();
        const code = res.statusCode || 200;
        void finalizeBeforeSend(code, parseBodyForStorage(body), () => {
          origSend(body);
        });
        return res;
      };

      (res as any).end = (chunk?: any, ...args: any[]) => {
        if (finalized) return origEnd(chunk, ...args);
        finalized = true;
        stopLeaseTimer();
        const code = res.statusCode || 200;
        void finalizeBeforeSend(code, parseBodyForStorage(chunk), () => {
          origEnd(chunk, ...args);
        });
        return res;
      };

      res.on('finish', () => {
        stopLeaseTimer();
      });

      res.on('close', () => {
        stopLeaseTimer();
        if (!finalized && !res.writableEnded) {
          finalized = true;
          store.releaseLock(lockId, lockToken).catch((err) => {
            console.warn('[idempotency] Échec libération verrou après interruption:', err);
          });
        }
      });

      return next();
    } catch (err) {
      console.error('[idempotency] Erreur interne du middleware:', err);
      return next(err);
    }
  };
}

export const idempotencyMiddleware = createIdempotencyMiddleware();
