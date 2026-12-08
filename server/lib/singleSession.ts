import crypto from 'node:crypto';
import { pg } from '../db.js';
import {
  PROTECTED_CANONICAL_ROUTES,
  type SessionRouteMap,
} from '../../shared/opaqueRoutes.js';
import { getRedisClient, isRedisConfigured } from './redisClient.js';

export const SESSION_REPLACED_CODE = 'SESSION_REPLACED';
export const SESSION_REVOKED_CODE = 'SESSION_REVOKED';

export const SESSION_REPLACED_MESSAGE =
  "Vous avez été déconnecté car votre compte vient d'être ouvert sur un autre appareil ou navigateur.";
export const SESSION_REVOKED_MESSAGE =
  'Votre session a été fermée ou révoquée. Veuillez vous reconnecter.';

const MAX_CACHE_ENTRIES = 20_000;
const REDIS_ACTIVE_SID_PREFIX = 'scodi:active_sid:';
const REDIS_ROUTE_MAP_PREFIX = 'scodi:route_map:';
const REDIS_NULL_SENTINEL = '__NULL__';
const ACTIVE_SESSION_REDIS_TTL_SEC = 30 * 24 * 3600;

function redisActiveSidKey(userId: number): string {
  return `${REDIS_ACTIVE_SID_PREFIX}${userId}`;
}

function redisRouteMapKey(sid: string): string {
  return `${REDIS_ROUTE_MAP_PREFIX}${sid}`;
}

async function writeActiveSidToRedis(userId: number, value: string | null): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;
  try {
    await redis.call(
      'SET',
      redisActiveSidKey(userId),
      value === null ? REDIS_NULL_SENTINEL : value,
      'EX',
      String(ACTIVE_SESSION_REDIS_TTL_SEC)
    );
  } catch {
    // PostgreSQL reste la source de vérité en cas de micro-coupure Redis
  }
}

async function readActiveSidFromRedis(userId: number): Promise<{ hit: boolean; value: string | null }> {
  const redis = getRedisClient();
  if (!redis) return { hit: false, value: null };
  try {
    const raw = await redis.call('GET', redisActiveSidKey(userId));
    if (raw === null || raw === undefined) return { hit: false, value: null };
    const str = String(raw);
    return { hit: true, value: str === REDIS_NULL_SENTINEL ? null : str };
  } catch {
    return { hit: false, value: null };
  }
}

async function writeRouteMapToRedis(sid: string, routeMap: SessionRouteMap): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;
  try {
    await redis.call(
      'SET',
      redisRouteMapKey(sid),
      JSON.stringify(routeMap),
      'EX',
      String(ACTIVE_SESSION_REDIS_TTL_SEC)
    );
  } catch {
    // ignore
  }
}

async function readRouteMapFromRedis(sid: string): Promise<SessionRouteMap | null> {
  const redis = getRedisClient();
  if (!redis) return null;
  try {
    const raw = await redis.call('GET', redisRouteMapKey(sid));
    if (typeof raw !== 'string' || !raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as SessionRouteMap)
      : null;
  } catch {
    return null;
  }
}

async function deleteRouteMapFromRedis(sid: string): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;
  try {
    await redis.call('DEL', redisRouteMapKey(sid));
  } catch {
    // ignore
  }
}

/**
 * Cache mémoire des sessions actives par userId :
 * - absent de la Map => pas encore chargé depuis PostgreSQL
 * - `null` => aucune session suivie en base (pré-déploiement / test)
 * - `'revoked:...'` => session explicitement révoquée (logout / admin)
 * - `<uuid>` => identifiant unique de la session courante autorisée
 */
const activeSessionCache = new Map<number, string | null>();
const activeRouteMapCache = new Map<string, SessionRouteMap>();
let columnEnsured = false;
let ensureColumnPromise: Promise<void> | null = null;

function setCacheEntry(userId: number, value: string | null): void {
  if (!Number.isInteger(userId) || userId <= 0) return;
  if (activeSessionCache.size >= MAX_CACHE_ENTRIES && !activeSessionCache.has(userId)) {
    const oldestKey = activeSessionCache.keys().next().value;
    if (oldestKey !== undefined) activeSessionCache.delete(oldestKey);
  }
  activeSessionCache.set(userId, value);
}

export function generateSessionRouteMap(): SessionRouteMap {
  const map: SessionRouteMap = {};
  for (const route of PROTECTED_CANONICAL_ROUTES) {
    map[route] = crypto.randomUUID();
  }
  return map;
}

export function backfillSessionRouteMap(
  existing: SessionRouteMap | null | undefined
): { routeMap: SessionRouteMap; changed: boolean } {
  const map: SessionRouteMap = existing ? { ...existing } : {};
  let changed = false;
  for (const route of PROTECTED_CANONICAL_ROUTES) {
    if (!map[route]) {
      map[route] = crypto.randomUUID();
      changed = true;
    }
  }
  return { routeMap: map, changed };
}

export function setCachedSessionRouteMap(
  sid: string | null | undefined,
  routeMap: SessionRouteMap | null | undefined
): void {
  if (!sid || !routeMap) return;
  if (activeRouteMapCache.size >= MAX_CACHE_ENTRIES && !activeRouteMapCache.has(sid)) {
    const oldestKey = activeRouteMapCache.keys().next().value;
    if (oldestKey !== undefined) activeRouteMapCache.delete(oldestKey);
  }
  activeRouteMapCache.set(sid, routeMap);
}

export function deleteCachedSessionRouteMap(sid: string | null | undefined): void {
  if (!sid) return;
  activeRouteMapCache.delete(sid);
}

export async function getSessionRouteMap(
  sid: string | null | undefined
): Promise<SessionRouteMap | null> {
  if (!sid) return null;
  const cached = activeRouteMapCache.get(sid);
  if (cached) {
    const { routeMap: filled, changed } = backfillSessionRouteMap(cached);
    if (changed) {
      setCachedSessionRouteMap(sid, filled);
      void writeRouteMapToRedis(sid, filled);
      try {
        await pg.query(
          'UPDATE active_sessions SET route_map = $2::jsonb WHERE session_token = $1',
          [sid, JSON.stringify(filled)]
        );
      } catch {}
    }
    return filled;
  }

  // En multi-instances, lire la routeMap partagée depuis Redis avant de solliciter PostgreSQL
  const fromRedis = await readRouteMapFromRedis(sid);
  if (fromRedis) {
    const { routeMap: filled, changed } = backfillSessionRouteMap(fromRedis);
    setCachedSessionRouteMap(sid, filled);
    if (changed) {
      void writeRouteMapToRedis(sid, filled);
    }
    return filled;
  }

  try {
    const res = await pg.query(
      'SELECT route_map FROM active_sessions WHERE session_token = $1 AND is_active = true LIMIT 1',
      [sid]
    );
    const raw = res?.rows?.[0]?.route_map;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const { routeMap: filled, changed } = backfillSessionRouteMap(raw as SessionRouteMap);
      setCachedSessionRouteMap(sid, filled);
      void writeRouteMapToRedis(sid, filled);
      if (changed) {
        try {
          await pg.query(
            'UPDATE active_sessions SET route_map = $2::jsonb WHERE session_token = $1',
            [sid, JSON.stringify(filled)]
          );
        } catch {}
      }
      return filled;
    }
  } catch {
    // ignore if column or table unavailable
  }
  return null;
}

export function getCachedActiveSessionId(userId: number): string | null | undefined {
  return activeSessionCache.get(userId);
}

export function hasCachedActiveSession(userId: number): boolean {
  return activeSessionCache.has(userId);
}

export function setCachedActiveSessionId(userId: number, sid: string | null): void {
  setCacheEntry(userId, sid);
}

export function clearActiveSessionCache(): void {
  activeSessionCache.clear();
  activeRouteMapCache.clear();
  columnEnsured = false;
  ensureColumnPromise = null;
}

/**
 * Ajoute les colonnes `users.active_session_id` et `active_sessions.route_map` de façon idempotente
 * sans bloquer si la base est mockée ou inaccessible en tests unitaires.
 */
export async function ensureUsersActiveSessionColumn(): Promise<void> {
  if (columnEnsured) return;
  if (ensureColumnPromise) return ensureColumnPromise;

  ensureColumnPromise = (async () => {
    try {
      await pg.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS active_session_id text');
      await pg.query('ALTER TABLE active_sessions ADD COLUMN IF NOT EXISTS route_map jsonb');
      columnEnsured = true;
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn('[SingleSession] Impossible de vérifier/ajouter colonnes session:', err);
      }
    } finally {
      ensureColumnPromise = null;
    }
  })();

  return ensureColumnPromise;
}

export async function resolveActiveSessionId(userId: number): Promise<string | null> {
  if (!Number.isInteger(userId) || userId <= 0) return null;

  // En mode multi-instances (REDIS_URL actif), la source cache partagée est Redis (jamais le Map local seul)
  if (isRedisConfigured()) {
    const fromRedis = await readActiveSidFromRedis(userId);
    if (fromRedis.hit) {
      setCacheEntry(userId, fromRedis.value);
      return fromRedis.value;
    }
  } else if (activeSessionCache.has(userId)) {
    return activeSessionCache.get(userId) ?? null;
  }

  try {
    const res = await pg.query(
      'SELECT active_session_id FROM users WHERE id = $1 LIMIT 1',
      [userId]
    );
    const val = res?.rows?.[0]?.active_session_id ?? null;
    const normalized = typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
    setCacheEntry(userId, normalized);
    if (isRedisConfigured()) {
      await writeActiveSidToRedis(userId, normalized);
    }
    return normalized;
  } catch {
    return null;
  }
}

export type ActiveSessionCheckResult = {
  valid: boolean;
  code?: string;
  message?: string;
};

export function evaluateActiveSessionMatch(
  expectedActiveSessionId: string | null | undefined,
  requestSid: string | null | undefined
): ActiveSessionCheckResult {
  if (!expectedActiveSessionId) {
    return { valid: true };
  }

  if (expectedActiveSessionId.startsWith('revoked:')) {
    return {
      valid: false,
      code: SESSION_REVOKED_CODE,
      message: SESSION_REVOKED_MESSAGE,
    };
  }

  if (!requestSid || requestSid !== expectedActiveSessionId) {
    return {
      valid: false,
      code: SESSION_REPLACED_CODE,
      message: SESSION_REPLACED_MESSAGE,
    };
  }

  return { valid: true };
}

export async function verifyActiveSessionForUser(
  userId: number,
  requestSid: string | null | undefined
): Promise<ActiveSessionCheckResult> {
  if (!Number.isInteger(userId) || userId <= 0) {
    return { valid: true };
  }
  const activeSessionId = await resolveActiveSessionId(userId);
  return evaluateActiveSessionMatch(activeSessionId, requestSid);
}

/**
 * Évaluation synchrone uniquement depuis le cache mémoire (utile dans le middleware Socket.IO
 * sans imposer de latence async quand aucune session n'est suivie en cache).
 */
export function verifyActiveSessionSyncFromCache(
  userId: number,
  requestSid: string | null | undefined
): ActiveSessionCheckResult | null {
  if (!Number.isInteger(userId) || userId <= 0) return { valid: true };
  // En mode multi-instances Redis, forcer la vérification asynchrone via Redis partagé (~0.2ms)
  // pour ne jamais rejeter un utilisateur sur un cache mémoire local obsolète d'une autre instance.
  if (isRedisConfigured()) return null;
  if (!activeSessionCache.has(userId)) return null;
  return evaluateActiveSessionMatch(activeSessionCache.get(userId), requestSid);
}

/**
 * Active une nouvelle session unique pour `userId` (Option A : dernier connecté gagne).
 * - Enregistre `newSid` dans `users.active_session_id` et dans le cache mémoire.
 * - Ferme les anciennes entrées dans `active_sessions` et la table Express `session`.
 */
export async function activateSingleUserSession(params: {
  userId: number;
  newSid: string;
  routeMap?: SessionRouteMap | null;
  lastLogin?: Date | null;
}): Promise<void> {
  const { userId, newSid, routeMap, lastLogin } = params;
  await ensureUsersActiveSessionColumn();

  const previousSid = activeSessionCache.get(userId);
  if (previousSid && previousSid !== newSid) {
    activeRouteMapCache.delete(previousSid);
    void deleteRouteMapFromRedis(previousSid);
  }
  setCacheEntry(userId, newSid);
  if (routeMap) {
    setCachedSessionRouteMap(newSid, routeMap);
  }

  // Synchroniser immédiatement Redis en parallèle avant les écritures PostgreSQL
  // afin que les instances API 2 et API 3 reconnaissent `newSid` dès la milliseconde suivante.
  const redisConfigured = isRedisConfigured();
  if (redisConfigured) {
    await Promise.all([
      writeActiveSidToRedis(userId, newSid),
      routeMap ? writeRouteMapToRedis(newSid, routeMap) : Promise.resolve(),
    ]);
  }

  // Exécuter les mises à jour PostgreSQL en parallèle :
  // - 1 seul UPDATE atomique sur `users` (active_session_id + last_login si fourni -> zéro conflit de verrou ligne)
  // - Ne pas scanner la table PG `session` quand les sessions Express résident dans Redis.
  const updateUsersPromise = lastLogin
    ? pg
        .query('UPDATE users SET active_session_id = $1, last_login = $2 WHERE id = $3', [
          newSid,
          lastLogin,
          userId,
        ])
        .catch((err) => {
          console.error('[SingleSession] Erreur mise à jour users.active_session_id/last_login:', err);
        })
    : pg
        .query('UPDATE users SET active_session_id = $1 WHERE id = $2', [newSid, userId])
        .catch((err) => {
          console.error('[SingleSession] Erreur mise à jour users.active_session_id:', err);
        });

  const pgTasks: Promise<unknown>[] = [
    updateUsersPromise,
    pg
      .query(
        `UPDATE active_sessions
         SET is_active = false,
             blocked_reason = 'replaced_by_new_login',
             last_activity = NOW()
         WHERE user_id = $1
           AND is_active = true
           AND session_token <> $2`,
        [userId, newSid]
      )
      .catch((err) => {
        console.warn('[SingleSession] Erreur fermeture anciennes active_sessions:', err);
      }),
  ];

  if (!redisConfigured) {
    pgTasks.push(
      pg
        .query(
          `DELETE FROM session
           WHERE (sess::jsonb -> 'user' ->> 'id') = $1
             AND COALESCE(sess::jsonb -> 'user' ->> 'sid', sid) <> $2`,
          [String(userId), newSid]
        )
        .catch(() => {
          // Table `session` peut ne pas exister encore (premier démarrage ou tests)
        })
    );
  }

  await Promise.all(pgTasks);
}

/**
 * Révoque la session active d'un utilisateur lors d'un logout explicite ou d'une suppression admin,
 * sans jamais écraser une session plus récente déjà ouverte par un autre appareil.
 * Avec `strictSidMatch: true` (expiration par inactivité), exige un `callerSid` non vide et
 * une égalité stricte `active_session_id = $3` en base (ne touche jamais `NULL` ni un sid plus récent).
 */
export async function revokeUserActiveSession(
  userId: number,
  callerSid?: string | null,
  options: { strictSidMatch?: boolean } = {}
): Promise<boolean> {
  if (!Number.isInteger(userId) || userId <= 0) return false;
  const strictSidMatch = options.strictSidMatch === true;
  const normalizedCallerSid =
    typeof callerSid === 'string' && callerSid.trim().length > 0 ? callerSid.trim() : null;

  if (strictSidMatch && !normalizedCallerSid) {
    return false;
  }

  await ensureUsersActiveSessionColumn();

  const revokedMarker = `revoked:${crypto.randomUUID()}`;
  const cached = activeSessionCache.get(userId);

  // En mode mono-instance uniquement : si on sait en cache qu'une session PLUS RÉCENTE est présente, ne rien écraser.
  // En mode Redis multi-instances, PostgreSQL (UPDATE conditionnel atomique) fait foi.
  if (!isRedisConfigured() && normalizedCallerSid && cached !== undefined) {
    if (cached && !cached.startsWith('revoked:') && cached !== normalizedCallerSid) {
      return false;
    }
    if (strictSidMatch && cached !== normalizedCallerSid) {
      return false;
    }
  }

  try {
    if (normalizedCallerSid) {
      const updateSql = strictSidMatch
        ? `UPDATE users
           SET active_session_id = $1
           WHERE id = $2
             AND active_session_id = $3
           RETURNING active_session_id`
        : `UPDATE users
           SET active_session_id = $1
           WHERE id = $2
             AND (active_session_id IS NULL OR active_session_id = $3)
           RETURNING active_session_id`;

      const res = await pg.query(updateSql, [revokedMarker, userId, normalizedCallerSid]);
      if (res?.rows && res.rows.length > 0) {
        setCacheEntry(userId, revokedMarker);
        activeRouteMapCache.delete(normalizedCallerSid);
        await writeActiveSidToRedis(userId, revokedMarker);
        await deleteRouteMapFromRedis(normalizedCallerSid);
        return true;
      }
      // Vérifier ce qu'il y a en base si 0 ligne modifiée
      const check = await pg.query('SELECT active_session_id FROM users WHERE id = $1 LIMIT 1', [userId]);
      const dbVal = check?.rows?.[0]?.active_session_id ?? null;
      if (dbVal !== undefined) {
        setCacheEntry(userId, dbVal);
        await writeActiveSidToRedis(userId, dbVal);
      }
      return false;
    }

    await pg.query('UPDATE users SET active_session_id = $1 WHERE id = $2', [revokedMarker, userId]);
    setCacheEntry(userId, revokedMarker);
    await writeActiveSidToRedis(userId, revokedMarker);
    return true;
  } catch {
    if (strictSidMatch) {
      return false;
    }
    // Fallback en tests unitaires sans colonne réelle : mettre à jour le cache si cohérent
    if (!normalizedCallerSid || !cached || cached === normalizedCallerSid) {
      setCacheEntry(userId, revokedMarker);
      return true;
    }
    return false;
  }
}
