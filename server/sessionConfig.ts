/** Durée de session cookie + JWT (ms). Surcharge via SESSION_MAX_AGE_MS dans .env ou réglage SuperAdmin en base */
export const DEFAULT_SESSION_MS = 30 * 24 * 60 * 60 * 1000; // 30 jours
export const MIN_SESSION_MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000; // 365 jours

/** Intervalle de purge automatique de la table HTTP `session` (ms). */
export const DEFAULT_PRUNE_INTERVAL_MS = 60 * 60 * 1000; // 60 minutes
export const MIN_PRUNE_INTERVAL_MS = 60 * 1000; // 1 minute
export const MAX_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 heures

/** Durée d'inactivité avant verrouillage automatique de session côté client (ms). */
export const DEFAULT_INACTIVITY_LOCK_MS = 4 * 60 * 1000; // 4 minutes
export const MIN_INACTIVITY_LOCK_MS = 30 * 1000; // 30 secondes
export const MAX_INACTIVITY_LOCK_MS = 24 * 60 * 60 * 1000; // 24 heures

let runtimeSessionMaxAgeMs: number | null = null;
let runtimePruneIntervalMs: number | null = null;
let runtimeInactivityLockMs: number | null = null;
const pruneIntervalListeners = new Set<(intervalMs: number) => void>();

export function clampSessionMaxAgeMs(rawMs: number): number {
  if (!Number.isFinite(rawMs) || rawMs <= 0) return DEFAULT_SESSION_MS;
  return Math.min(MAX_SESSION_MAX_AGE_MS, Math.max(MIN_SESSION_MAX_AGE_MS, Math.round(rawMs)));
}

export function clampPruneIntervalMs(rawMs: number): number {
  if (!Number.isFinite(rawMs) || rawMs <= 0) return DEFAULT_PRUNE_INTERVAL_MS;
  return Math.min(MAX_PRUNE_INTERVAL_MS, Math.max(MIN_PRUNE_INTERVAL_MS, Math.round(rawMs)));
}

export function clampInactivityLockMs(rawMs: number): number {
  if (!Number.isFinite(rawMs) || rawMs <= 0) return DEFAULT_INACTIVITY_LOCK_MS;
  return Math.min(MAX_INACTIVITY_LOCK_MS, Math.max(MIN_INACTIVITY_LOCK_MS, Math.round(rawMs)));
}

export function getEnvDefaultSessionMaxAgeMs(): number {
  const raw = process.env.SESSION_MAX_AGE_MS;
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return clampSessionMaxAgeMs(n);
  }
  return DEFAULT_SESSION_MS;
}

export function getEnvDefaultPruneIntervalMs(): number {
  const raw = process.env.SESSION_PRUNE_INTERVAL_MS;
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return clampPruneIntervalMs(n);
  }
  return DEFAULT_PRUNE_INTERVAL_MS;
}

export function getEnvDefaultInactivityLockMs(): number {
  const raw = process.env.SESSION_INACTIVITY_LOCK_MS;
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return clampInactivityLockMs(n);
  }
  return DEFAULT_INACTIVITY_LOCK_MS;
}

export function getSessionMaxAgeMs(): number {
  return runtimeSessionMaxAgeMs ?? getEnvDefaultSessionMaxAgeMs();
}

export function getSessionPruneIntervalMs(): number {
  return runtimePruneIntervalMs ?? getEnvDefaultPruneIntervalMs();
}

export function getSessionInactivityLockMs(): number {
  return runtimeInactivityLockMs ?? getEnvDefaultInactivityLockMs();
}

/** Durée pour jwt.sign expiresIn (secondes) */
export function getJwtExpiresInSeconds(): number {
  return Math.floor(getSessionMaxAgeMs() / 1000);
}

export function setRuntimeSessionPolicy(policy: {
  maxAgeMs?: number | null;
  pruneIntervalMs?: number | null;
  inactivityLockMs?: number | null;
}): { maxAgeMs: number; pruneIntervalMs: number; inactivityLockMs: number } {
  if (policy.maxAgeMs !== undefined) {
    runtimeSessionMaxAgeMs =
      policy.maxAgeMs === null ? null : clampSessionMaxAgeMs(policy.maxAgeMs);
  }
  if (policy.pruneIntervalMs !== undefined) {
    const nextPrune =
      policy.pruneIntervalMs === null ? null : clampPruneIntervalMs(policy.pruneIntervalMs);
    const changed = nextPrune !== runtimePruneIntervalMs;
    runtimePruneIntervalMs = nextPrune;
    if (changed) {
      const effective = getSessionPruneIntervalMs();
      for (const listener of pruneIntervalListeners) {
        try {
          listener(effective);
        } catch {
          // ignore listener error
        }
      }
    }
  }
  if (policy.inactivityLockMs !== undefined) {
    runtimeInactivityLockMs =
      policy.inactivityLockMs === null ? null : clampInactivityLockMs(policy.inactivityLockMs);
  }
  return {
    maxAgeMs: getSessionMaxAgeMs(),
    pruneIntervalMs: getSessionPruneIntervalMs(),
    inactivityLockMs: getSessionInactivityLockMs(),
  };
}

export function registerPruneIntervalListener(listener: (intervalMs: number) => void): () => void {
  pruneIntervalListeners.add(listener);
  return () => {
    pruneIntervalListeners.delete(listener);
  };
}

export function resetRuntimeSessionPolicyForTests(): void {
  runtimeSessionMaxAgeMs = null;
  runtimePruneIntervalMs = null;
  runtimeInactivityLockMs = null;
}
