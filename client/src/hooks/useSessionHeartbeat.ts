import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { afterLogoutClearAll, apiRequest } from "@/lib/queryClient";
import { resolveApiUrl } from "@/utils/environment";
import { getLoginRoute, resolveLogoutRedirectRoute } from "@/utils/getLoginRoute";
import { clearOpaqueRouteMap } from "@/lib/opaqueRouter";
import {
  clearOfflineUnlockVerifier,
  hasValidOfflineUnlockVerifier,
  isOfflineSessionUnlockSupported,
  saveOfflineUnlockVerifier,
  verifyOfflineUnlockSecret,
} from "@/lib/offlineSessionUnlock";
import { removePreference } from "@/utils/preferences";
import { useCallback, useEffect, useRef, useState } from "react";

// ── Configuration ─────────────────────────────────────────────────
const DEFAULT_INACTIVITY_TIMEOUT_MS = 4 * 60 * 1000; // 4 minutes par défaut avant verrouillage
const MIN_INACTIVITY_TIMEOUT_MS     = 30 * 1000;     // 30 secondes minimum
const MAX_INACTIVITY_TIMEOUT_MS     = 120 * 60 * 1000; // 120 minutes maximum
const COUNTDOWN_MS                  = 30 * 1000;     // 30 secondes de compte à rebours max avant verrouillage
const HEARTBEAT_INTERVAL_MS         = 60 * 1000;     // Heartbeat toutes les 60 secondes

// ── États du verrouillage ─────────────────────────────────────────
export type LockState = "active" | "countdown" | "locked" | "expired";

const LOCK_STORAGE_KEY          = "scodi_session_lock_state";
const LOCK_USER_STORAGE_KEY     = "scodi_session_lock_user_id";
const LAST_ACTIVITY_STORAGE_KEY = "scodi_last_activity_at";
const INACTIVITY_LOCK_MS_KEY    = "scodi_inactivity_lock_ms";

function clampInactivityMs(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_INACTIVITY_TIMEOUT_MS;
  return Math.min(MAX_INACTIVITY_TIMEOUT_MS, Math.max(MIN_INACTIVITY_TIMEOUT_MS, Math.round(n)));
}

function readCachedInactivityTimeoutMs(): number {
  if (typeof window === "undefined") return DEFAULT_INACTIVITY_TIMEOUT_MS;
  try {
    const raw = localStorage.getItem(INACTIVITY_LOCK_MS_KEY);
    if (!raw) return DEFAULT_INACTIVITY_TIMEOUT_MS;
    return clampInactivityMs(raw);
  } catch {
    return DEFAULT_INACTIVITY_TIMEOUT_MS;
  }
}

function writeCachedInactivityTimeoutMs(ms: number): number {
  const clamped = clampInactivityMs(ms);
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(INACTIVITY_LOCK_MS_KEY, String(clamped));
    } catch {
      // ignore
    }
  }
  return clamped;
}

function readPersistedLockState(
  disableLock: boolean,
  inactivityTimeoutMs: number,
  currentUserId?: number | string | null
): LockState {
  if (typeof window === "undefined") return "active";
  try {
    // Isolation stricte entre comptes : un verrouillage issu d'un autre utilisateur ne s'applique jamais
    const storedUid = localStorage.getItem(LOCK_USER_STORAGE_KEY);
    const activeUid = currentUserId != null ? String(currentUserId) : "";
    if (storedUid && activeUid && storedUid !== activeUid) {
      localStorage.removeItem(LOCK_STORAGE_KEY);
      localStorage.removeItem(LAST_ACTIVITY_STORAGE_KEY);
      localStorage.setItem(LOCK_USER_STORAGE_KEY, activeUid);
      return "active";
    }
    const persisted = localStorage.getItem(LOCK_STORAGE_KEY);
    if (persisted === "expired") return "expired";
    if (!disableLock && persisted === "locked") return "locked";
    const lastRaw = localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY);
    if (!disableLock && lastRaw) {
      const lastTs = Number(lastRaw);
      if (Number.isFinite(lastTs) && lastTs > 0 && Date.now() - lastTs >= inactivityTimeoutMs) {
        localStorage.setItem(LOCK_STORAGE_KEY, "locked");
        if (activeUid) localStorage.setItem(LOCK_USER_STORAGE_KEY, activeUid);
        return "locked";
      }
    }
  } catch {
    // ignore
  }
  return "active";
}

function writePersistedLockState(state: LockState, currentUserId?: number | string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (state === "locked" || state === "expired") {
      localStorage.setItem(LOCK_STORAGE_KEY, state);
      if (currentUserId != null) {
        localStorage.setItem(LOCK_USER_STORAGE_KEY, String(currentUserId));
      }
    } else if (state === "active") {
      localStorage.removeItem(LOCK_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

function writeLastActivity(ts: number): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(ts));
  } catch {
    // ignore
  }
}

export interface SessionHeartbeatState {
  lockState: LockState;
  countdownSeconds: number;      // Secondes restantes avant verrouillage
  inactivityTimeoutMs: number;   // Durée dynamique actuelle d'inactivité (ms)
  reauthenticate: (password: string) => Promise<{ ok: boolean; error?: string }>;
  forceLogout: () => Promise<void>;
}

/**
 * Hook qui gère le heartbeat de session + verrouillage d'écran dynamique.
 *
 * - La durée d'inactivité avant verrouillage (4 min par défaut) est pilotée dynamiquement
 *   depuis le Centre API SuperAdmin (Sessions et santé -> 1. Sessions applicatives)
 *   via /api/auth/session-config et /api/auth/heartbeat.
 * - L'état de verrouillage est strictement isolé par identifiant utilisateur.
 */
export function useSessionHeartbeat(
  isAuthenticated: boolean,
  disableLock: boolean = false,
  currentUserId?: number | string | null
): SessionHeartbeatState {
  const [inactivityTimeoutMs, setInactivityTimeoutMs] = useState<number>(() =>
    readCachedInactivityTimeoutMs()
  );
  const inactivityTimeoutRef = useRef<number>(inactivityTimeoutMs);
  const currentUserIdRef = useRef<number | string | null | undefined>(currentUserId);

  const [lockState, setLockState] = useState<LockState>(() =>
    isAuthenticated ? readPersistedLockState(disableLock, readCachedInactivityTimeoutMs(), currentUserId) : "active"
  );
  const [countdownSeconds, setCountdownSeconds] = useState(0);

  const lastActivityRef = useRef((() => {
    if (typeof window !== "undefined") {
      const saved = Number(localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY) || 0);
      if (Number.isFinite(saved) && saved > 0) return saved;
    }
    return Date.now();
  })());
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isActiveRef         = useRef(isAuthenticated);
  const lockStateRef        = useRef<LockState>(lockState);
  const disableLockRef      = useRef(disableLock);
  const isForceLoggingOutRef = useRef(false);

  const applyDynamicInactivityTimeout = useCallback((rawMs: unknown) => {
    const n = Number(rawMs);
    if (!Number.isFinite(n) || n <= 0) return;
    const clamped = writeCachedInactivityTimeoutMs(n);
    if (clamped !== inactivityTimeoutRef.current) {
      inactivityTimeoutRef.current = clamped;
      setInactivityTimeoutMs(clamped);
    }
  }, []);

  useEffect(() => {
    inactivityTimeoutRef.current = inactivityTimeoutMs;
  }, [inactivityTimeoutMs]);

  useEffect(() => {
    const prevUid = currentUserIdRef.current;
    currentUserIdRef.current = currentUserId;
    if (currentUserId != null) {
      try {
        const storedUid = localStorage.getItem(LOCK_USER_STORAGE_KEY);
        if (storedUid && storedUid !== String(currentUserId)) {
          localStorage.removeItem(LOCK_STORAGE_KEY);
          localStorage.removeItem(LAST_ACTIVITY_STORAGE_KEY);
          const now = Date.now();
          lastActivityRef.current = now;
          writeLastActivity(now);
          setLockState("active");
          setCountdownSeconds(0);
        }
        localStorage.setItem(LOCK_USER_STORAGE_KEY, String(currentUserId));
      } catch {
        // ignore
      }
    } else if (prevUid != null && !isAuthenticated) {
      try {
        localStorage.removeItem(LOCK_STORAGE_KEY);
        localStorage.removeItem(LOCK_USER_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  }, [currentUserId, isAuthenticated]);

  useEffect(() => {
    lockStateRef.current = lockState;
    if (lockState === "locked" || lockState === "expired") {
      writePersistedLockState(lockState, currentUserIdRef.current);
    }
  }, [lockState]);

  useEffect(() => {
    disableLockRef.current = disableLock;
  }, [disableLock]);

  // Charger et synchroniser dynamiquement la durée d'inactivité depuis le serveur (sans redémarrage)
  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    const fetchConfig = async () => {
      try {
        const res = await authenticatedFetch("/api/auth/session-config", {
          method: "GET",
          cache: "no-store",
        });
        if (res.status === 401) {
          if (!cancelled && (typeof navigator === "undefined" || navigator.onLine !== false)) {
            clearOfflineUnlockVerifier();
            setLockState("expired");
            setCountdownSeconds(0);
          }
          return;
        }
        if (!res.ok) return;
        const cfg = (await res.json()) as { inactivityLockMs?: number };
        if (!cancelled && cfg?.inactivityLockMs) {
          applyDynamicInactivityTimeout(cfg.inactivityLockMs);
        }
      } catch {
        // conserver la valeur en cache
      }
    };
    void fetchConfig();

    // Synchronisation périodique légère (20s) indépendante de l'activité pour appliquer immédiatement
    // toute modification effectuée par le Super Administrateur dans un autre navigateur/onglet.
    const configPollTimer = setInterval(() => {
      void fetchConfig();
    }, 20_000);

    const onPolicyUpdated = (e: Event) => {
      const nextMs = (e as CustomEvent).detail;
      applyDynamicInactivityTimeout(nextMs);
    };
    const onFocus = () => {
      void fetchConfig();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchConfig();
      }
    };
    const onGlobalSessionExpired = () => {
      if (!cancelled && (typeof navigator === "undefined" || navigator.onLine !== false)) {
        clearOfflineUnlockVerifier();
        setLockState("expired");
        setCountdownSeconds(0);
      }
    };
    window.addEventListener("scodi:inactivity-lock-updated", onPolicyUpdated);
    window.addEventListener("sessionExpired", onGlobalSessionExpired);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      clearInterval(configPollTimer);
      window.removeEventListener("scodi:inactivity-lock-updated", onPolicyUpdated);
      window.removeEventListener("sessionExpired", onGlobalSessionExpired);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isAuthenticated, applyDynamicInactivityTimeout]);

  // Garder le ref synchronisé et préserver un verrouillage déjà persistant lors d'un rechargement (F5)
  useEffect(() => {
    isActiveRef.current = isAuthenticated;
    if (isAuthenticated) {
      const persisted = readPersistedLockState(
        disableLock,
        inactivityTimeoutRef.current,
        currentUserIdRef.current
      );
      if (persisted === "locked" || persisted === "expired") {
        setLockState(persisted);
        setCountdownSeconds(0);
      } else {
        const now = Date.now();
        lastActivityRef.current = now;
        writeLastActivity(now);
        setLockState("active");
        setCountdownSeconds(0);
      }
    }
  }, [isAuthenticated, disableLock, currentUserId]);

  // Synchroniser le verrouillage et la durée dynamique entre onglets (en respectant l'isolation utilisateur)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === INACTIVITY_LOCK_MS_KEY && e.newValue) {
        applyDynamicInactivityTimeout(e.newValue);
        return;
      }
      if (e.key !== LOCK_STORAGE_KEY) return;
      const storedUid = localStorage.getItem(LOCK_USER_STORAGE_KEY);
      const activeUid = currentUserIdRef.current != null ? String(currentUserIdRef.current) : "";
      if (storedUid && activeUid && storedUid !== activeUid) return;

      if (e.newValue === "expired") setLockState("expired");
      else if (e.newValue === "locked" && !disableLockRef.current) setLockState("locked");
      else if (!e.newValue) {
        const now = Date.now();
        lastActivityRef.current = now;
        setLockState("active");
        setCountdownSeconds(0);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [applyDynamicInactivityTimeout]);

  // ── Re-authentification (déverrouillage avec timeout sécurisé + repli hors-ligne Desktop Chasse) ──
  const reauthenticate = useCallback(async (password: string): Promise<{ ok: boolean; error?: string }> => {
    const completeUnlock = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      writeLastActivity(now);
      writePersistedLockState("active");
      setLockState("active");
    };

    const tryOfflineDesktopUnlock = async (): Promise<{ ok: boolean; error?: string } | null> => {
      if (!isOfflineSessionUnlockSupported() || currentUserIdRef.current == null) return null;
      const offlineRes = await verifyOfflineUnlockSecret(currentUserIdRef.current, password);
      if (offlineRes.ok) {
        completeUnlock();
        return { ok: true };
      }
      return offlineRes;
    };

    // Si hors-ligne confirmé sur Desktop Chasse, vérifier immédiatement via l'empreinte locale PBKDF2
    if (
      typeof navigator !== "undefined" &&
      navigator.onLine === false &&
      isOfflineSessionUnlockSupported() &&
      currentUserIdRef.current != null
    ) {
      const offlineRes = await tryOfflineDesktopUnlock();
      if (offlineRes) return offlineRes;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await authenticatedFetch("/api/auth/verify-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
        signal: controller.signal,
      });

      let body: any = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }

      if (res.ok) {
        completeUnlock();
        // Rafraîchir l'empreinte PBKDF2 locale sur Desktop Chasse après validation serveur réussie
        if (isOfflineSessionUnlockSupported() && currentUserIdRef.current != null && password.trim()) {
          void saveOfflineUnlockVerifier(currentUserIdRef.current, password);
        }
        return { ok: true };
      }

      const msg = String(body?.message || body?.error || "");
      if (res.status === 401) {
        if (body?.code === "SESSION_REPLACED" || body?.code === "SESSION_REVOKED") {
          clearOfflineUnlockVerifier();
          setLockState("expired");
          return {
            ok: false,
            error:
              msg ||
              "Votre compte vient d'être connecté sur un autre appareil. Veuillez vous reconnecter.",
          };
        }
        if (msg.toLowerCase().includes("incorrect")) {
          return { ok: false, error: "Mot de passe incorrect. Veuillez réessayer." };
        }
        clearOfflineUnlockVerifier();
        setLockState("expired");
        return {
          ok: false,
          error: "Session expirée côté serveur. Cliquez sur « Se déconnecter » puis reconnectez-vous.",
        };
      }
      if (res.status === 403) {
        clearOfflineUnlockVerifier();
        return { ok: false, error: "Accès refusé. Veuillez vous reconnecter." };
      }
      return {
        ok: false,
        error: msg || "Impossible de vérifier le mot de passe. Réessayez.",
      };
    } catch (err: any) {
      // Perte réseau réelle ou délai dépassé : basculer sur le vérificateur PBKDF2 local (Desktop Chasse uniquement)
      if (
        isOfflineSessionUnlockSupported() &&
        currentUserIdRef.current != null &&
        hasValidOfflineUnlockVerifier(currentUserIdRef.current)
      ) {
        const offlineRes = await tryOfflineDesktopUnlock();
        if (offlineRes) return offlineRes;
      }

      if (err?.name === "AbortError") {
        return { ok: false, error: "Délai dépassé : le serveur ne répond pas. Vérifiez que le backend est actif." };
      }
      return {
        ok: false,
        error: "Impossible de joindre le serveur. Vérifiez votre connexion.",
      };
    } finally {
      window.clearTimeout(timeoutId);
    }
  }, []);

  // ── Déconnexion forcée ──────────────────────────────────────────
  const forceLogout = useCallback(async () => {
    if (isForceLoggingOutRef.current) return;
    isForceLoggingOutRef.current = true;

    // 1. Résoudre la route exacte de redirection (ex: page login de l'unique domaine visible)
    //    AVANT de vider le cache React Query, pendant que l'overlay opaque reste affiché.
    const targetRoute = await resolveLogoutRedirectRoute().catch(() => getLoginRoute());

    // 2. Fermer la session serveur via fetch direct (sans passer par apiRequest)
    //    afin d'éviter tout événement sessionExpired ou popup apiRefusal si le token a déjà expiré.
    const controller = new AbortController();
    const timerId = window.setTimeout(() => controller.abort(), 2000);
    try {
      let token: string | null = null;
      try {
        token = localStorage.getItem("token") || sessionStorage.getItem("token");
      } catch {
        token = null;
      }
      await fetch(resolveApiUrl("/api/auth/logout"), {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          reason: lockStateRef.current === "expired" ? "session_expired" : "inactivity",
        }),
        signal: controller.signal,
      });
    } catch (e) {
      if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
    } finally {
      window.clearTimeout(timerId);
    }

    // 3. Nettoyer la session locale sans toucher à lockState (évite tout flash des données sous-jacentes)
    try {
      clearOfflineUnlockVerifier();
      localStorage.removeItem("token");
      localStorage.removeItem("scodi_session");
      localStorage.removeItem("userRole");
      localStorage.removeItem("userRegion");
      localStorage.removeItem(LOCK_STORAGE_KEY);
      localStorage.removeItem(LOCK_USER_STORAGE_KEY);
      localStorage.removeItem(LAST_ACTIVITY_STORAGE_KEY);
      sessionStorage.removeItem("token");
    } catch (e) {
      if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
    }
    try {
      try {
        if (typeof window !== "undefined") {
          window.history.replaceState(null, "", targetRoute);
        }
      } catch {}
      await Promise.all([
        clearOpaqueRouteMap(),
        removePreference("token"),
        removePreference("scodi_session"),
        removePreference("userRole"),
        removePreference("userRegion"),
      ]);
      await afterLogoutClearAll();
    } catch (e) {
      if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
    }

    // 4. Garder l'overlay verrouillé opaque jusqu'à la fin de la redirection vers la page exacte
    window.location.replace(targetRoute);
  }, []);

  // ── Envoi du heartbeat (uniquement si l'utilisateur est réellement actif et en ligne) ──
  const sendHeartbeat = useCallback(async (forceInitial = false) => {
    if (!isActiveRef.current) return;
    if (lockStateRef.current === "locked" || lockStateRef.current === "expired") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const elapsedSinceActivity = Date.now() - lastActivityRef.current;
    if (!forceInitial && !disableLockRef.current && elapsedSinceActivity >= HEARTBEAT_INTERVAL_MS + 15_000) {
      // Ne pas maintenir artificiellement la session ni mettre à jour last_activity si l'utilisateur est inactif
      return;
    }
    try {
      const res = await apiRequest<{ active: boolean; expiresAt?: number; inactivityLockMs?: number }>({
        url: "/api/auth/heartbeat",
        method: "GET",
        silent: true,
      });
      if (res?.inactivityLockMs) {
        applyDynamicInactivityTimeout(res.inactivityLockMs);
      }
      if (res && typeof res === "object" && "active" in res && res.active === false) {
        // Session serveur explicitement expirée (ne jamais expirer sur réponse vide/hors-ligne)
        clearOfflineUnlockVerifier();
        setLockState("expired");
      }
    } catch (err: any) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', err);
      if (err?.status === 401) {
        clearOfflineUnlockVerifier();
        setLockState("expired");
       }
    }
  }, [applyDynamicInactivityTimeout]);

  // ── Détection d'activité utilisateur ────────────────────────────
  const onActivity = useCallback(() => {
    if (lockStateRef.current === "locked" || lockStateRef.current === "expired") return;
    const now = Date.now();
    lastActivityRef.current = now;
    writeLastActivity(now);
    // Si on était en countdown, annuler immédiatement
    if (lockStateRef.current === "countdown") {
      setLockState("active");
      setCountdownSeconds(0);
    }
  }, []);

  // ── Heartbeat interval ──────────────────────────────────────────
  useEffect(() => {
    if (!isAuthenticated) {
      if (!isForceLoggingOutRef.current) {
        setLockState("active");
      }
      return;
    }

    // Envoyer le heartbeat périodiquement (seulement si activité récente)
    heartbeatTimerRef.current = setInterval(() => {
      sendHeartbeat(false);
    }, HEARTBEAT_INTERVAL_MS);

    // Premier heartbeat immédiat à la connexion
    sendHeartbeat(true);

    // Re-valider immédiatement auprès du serveur dès que la connexion Internet revient
    const handleOnline = () => {
      void sendHeartbeat(true);
    };
    window.addEventListener("online", handleOnline);

    return () => {
      if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
      window.removeEventListener("online", handleOnline);
    };
  }, [isAuthenticated, sendHeartbeat]);

  // ── Vérification d'inactivité + countdown (durée dynamique) ────
  useEffect(() => {
    if (!isAuthenticated || lockState === "locked" || lockState === "expired" || disableLock) return;

    const checkInterval = setInterval(() => {
      const timeoutMs = inactivityTimeoutRef.current;
      const countdownWindowMs = Math.min(COUNTDOWN_MS, Math.max(10_000, Math.floor(timeoutMs / 3)));
      const warningBeforeMs = Math.max(0, timeoutMs - countdownWindowMs);
      const elapsed = Date.now() - lastActivityRef.current;

      if (elapsed >= timeoutMs) {
        // Verrouiller
        setLockState("locked");
        setCountdownSeconds(0);
      } else if (elapsed >= warningBeforeMs) {
        // Démarrer le countdown
        const remaining = Math.max(1, Math.ceil((timeoutMs - elapsed) / 1000));
        setLockState("countdown");
        setCountdownSeconds(remaining);
      } else {
        setLockState("active");
        setCountdownSeconds(0);
      }
    }, 1000);

    return () => clearInterval(checkInterval);
  }, [isAuthenticated, lockState, disableLock, inactivityTimeoutMs]);

  // ── Écouteurs d'activité (mouse, keyboard, touch, scroll) ──────
  useEffect(() => {
    if (!isAuthenticated || lockState === "locked" || lockState === "expired") return;

    const events = ["mousedown", "keydown", "touchstart", "scroll", "mousemove"] as const;
    const handler = () => onActivity();

    // Throttle leading-edge pour mousemove/scroll : réagit instantanément (annule le countdown sans délai)
    let lastThrottledRun = 0;
    const throttledHandler = () => {
      const now = Date.now();
      if (lockStateRef.current === "countdown" || now - lastThrottledRun >= 3000) {
        lastThrottledRun = now;
        handler();
      }
    };

    for (const evt of events) {
      if (evt === "mousemove" || evt === "scroll") {
        window.addEventListener(evt, throttledHandler, { passive: true });
      } else {
        window.addEventListener(evt, handler, { passive: true });
      }
    }

    return () => {
      for (const evt of events) {
        if (evt === "mousemove" || evt === "scroll") {
          window.removeEventListener(evt, throttledHandler);
        } else {
          window.removeEventListener(evt, handler);
        }
      }
    };
  }, [isAuthenticated, lockState, onActivity]);

  return { lockState, countdownSeconds, inactivityTimeoutMs, reauthenticate, forceLogout };
}
