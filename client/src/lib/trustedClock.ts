/**
 * Horloge de confiance client (Web, Desktop Electron et APK Capacitor).
 *
 * Protège contre la modification manuelle de la date et de l'heure système :
 * 1. Plancher monotone (High-Water Mark) : mémorise la dernière heure serveur connue
 *    (`X-Server-Time` ou en-tête HTTP `Date`) qui ne peut jamais reculer.
 * 2. Horloge monotone de session (`performance.now()`) : détecte immédiatement tout
 *    saut d'horloge effectué pendant que l'application est ouverte.
 * 3. Cohérence avec le serveur (`lastOffsetMs`) et le timestamp du fix GPS satellite.
 */

import { getSystemMessage } from "./systemMessages";

const TRUSTED_CLOCK_STORAGE_KEY = "scodi_trusted_clock_v1";

/** Tolérance maximale autorisée entre l'appareil et la référence (15 minutes). */
export const MAX_ALLOWED_CLOCK_SKEW_MS = 15 * 60 * 1000;

/** Tolérance légère contre le recul mineur / dérive NTP normale (5 minutes). */
export const MAX_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000;

/** Durée pendant laquelle un décalage serveur mémorisé reste fiable pour le contrôle hors-ligne (7 jours). */
const OFFSET_VALIDITY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type ClockTamperReason =
  | "rolled_back"
  | "session_jump"
  | "offset_skew"
  | "gps_skew";

export interface ClockIntegrityResult {
  ok: boolean;
  reason?: ClockTamperReason;
  skewMinutes?: number;
  trustedNowMs: number;
  userMessage?: string;
}

interface StoredClockAnchor {
  lastServerTimeMs: number;
  lastOffsetMs: number;
  lastSyncedClientMs: number;
}

interface SessionClockAnchor {
  serverTimeMs: number;
  perfNowMs: number;
}

const DEFAULT_USER_MESSAGE =
  "Date et heure de votre appareil incorrectes. Veuillez activer la date et l'heure automatiques dans les paramètres de votre appareil, puis réessayer.";

function resolveClockTamperMessage(): string {
  try {
    const resolved = getSystemMessage("clock_tamper_error").body;
    return resolved && resolved.trim().length > 0 ? resolved : DEFAULT_USER_MESSAGE;
  } catch {
    return DEFAULT_USER_MESSAGE;
  }
}

let sessionAnchor: SessionClockAnchor | null = null;
let memoryStoredAnchor: StoredClockAnchor | null = null;

function readPerfNow(): number | null {
  try {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      const val = performance.now();
      return Number.isFinite(val) ? val : null;
    }
  } catch {
    // ignore
  }
  return null;
}

function readStoredAnchor(): StoredClockAnchor | null {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(TRUSTED_CLOCK_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          typeof parsed?.lastServerTimeMs === "number" &&
          Number.isFinite(parsed.lastServerTimeMs) &&
          parsed.lastServerTimeMs > 1_577_836_800_000 // > 2020-01-01
        ) {
          const anchor: StoredClockAnchor = {
            lastServerTimeMs: parsed.lastServerTimeMs,
            lastOffsetMs: Number.isFinite(parsed.lastOffsetMs) ? parsed.lastOffsetMs : 0,
            lastSyncedClientMs: Number.isFinite(parsed.lastSyncedClientMs)
              ? parsed.lastSyncedClientMs
              : parsed.lastServerTimeMs,
          };
          memoryStoredAnchor = anchor;
          return anchor;
        }
      }
    }
  } catch {
    // ignore
  }
  return memoryStoredAnchor;
}

function writeStoredAnchor(anchor: StoredClockAnchor): void {
  memoryStoredAnchor = anchor;
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(TRUSTED_CLOCK_STORAGE_KEY, JSON.stringify(anchor));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Met à jour l'ancre d'horloge de confiance à partir d'un timestamp serveur authentifié (ms UTC).
 */
export function syncTrustedClockFromServerTimestamp(
  serverTimeMs: number,
  clientNowMs: number = Date.now()
): void {
  if (!Number.isFinite(serverTimeMs) || serverTimeMs < 1_577_836_800_000) return;

  const prev = readStoredAnchor();
  const highWaterMs = prev ? Math.max(prev.lastServerTimeMs, serverTimeMs) : serverTimeMs;
  const offsetMs = serverTimeMs - clientNowMs;

  writeStoredAnchor({
    lastServerTimeMs: highWaterMs,
    lastOffsetMs: offsetMs,
    lastSyncedClientMs: clientNowMs,
  });

  const perfNow = readPerfNow();
  if (perfNow !== null) {
    sessionAnchor = {
      serverTimeMs,
      perfNowMs: perfNow,
    };
  }
}

/**
 * Extrait l'heure serveur depuis les en-têtes HTTP (`X-Server-Time` prioritaire, sinon `Date`)
 * et met à jour automatiquement l'horloge de confiance.
 */
export function syncTrustedClockFromResponse(response: Response | null | undefined): void {
  if (!response || !response.headers) return;
  try {
    const rawHeader = response.headers.get("X-Server-Time") || response.headers.get("x-server-time");
    if (rawHeader) {
      const parsed = Number(rawHeader);
      if (Number.isFinite(parsed) && parsed > 1_577_836_800_000) {
        syncTrustedClockFromServerTimestamp(parsed);
        return;
      }
    }
    const dateHeader = response.headers.get("Date") || response.headers.get("date");
    if (dateHeader) {
      const parsed = Date.parse(dateHeader);
      if (Number.isFinite(parsed) && parsed > 1_577_836_800_000) {
        syncTrustedClockFromServerTimestamp(parsed);
      }
    }
  } catch {
    // non bloquant
  }
}

/**
 * Estime l'instant courant de confiance (ne peut jamais reculer sous la dernière heure serveur connue).
 */
export function getTrustedNowMs(clientNowMs: number = Date.now()): number {
  const stored = readStoredAnchor();
  const perfNow = readPerfNow();

  let estimated = clientNowMs;
  if (sessionAnchor && perfNow !== null && perfNow >= sessionAnchor.perfNowMs) {
    const sessionEstimate = sessionAnchor.serverTimeMs + (perfNow - sessionAnchor.perfNowMs);
    estimated = Math.max(estimated, sessionEstimate);
  }
  if (stored) {
    estimated = Math.max(estimated, stored.lastServerTimeMs);
  }
  return Math.round(estimated);
}

/**
 * Retourne la date du jour au format YYYY-MM-DD basée sur l'horloge de confiance (anti-recul).
 */
export function getTrustedNowIsoDate(clientNowMs: number = Date.now()): string {
  const d = new Date(getTrustedNowMs(clientNowMs));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Contrôle l'intégrité de l'horloge système de l'appareil avant une action critique
 * (déclaration de prélèvement, délivrance de permis hors-ligne).
 */
export function checkDeviceClockIntegrity(
  gpsFixTimestampMs?: number | null,
  clientNowMs: number = Date.now()
): ClockIntegrityResult {
  const stored = readStoredAnchor();
  const perfNow = readPerfNow();
  const trustedNowMs = getTrustedNowMs(clientNowMs);

  // 1. Recul explicite sous la dernière heure serveur jamais observée (High-Water Mark)
  if (stored && clientNowMs + MAX_ROLLBACK_TOLERANCE_MS < stored.lastServerTimeMs) {
    const skewMinutes = Math.round((stored.lastServerTimeMs - clientNowMs) / 60_000);
    return {
      ok: false,
      reason: "rolled_back",
      skewMinutes,
      trustedNowMs,
      userMessage: resolveClockTamperMessage(),
    };
  }

  // 2. Saut d'horloge pendant la session active (détecté via performance.now() monotone)
  if (sessionAnchor && perfNow !== null && perfNow >= sessionAnchor.perfNowMs) {
    const expectedNow = sessionAnchor.serverTimeMs + (perfNow - sessionAnchor.perfNowMs);
    const diffMs = Math.abs(clientNowMs - expectedNow);
    if (diffMs > MAX_ALLOWED_CLOCK_SKEW_MS) {
      return {
        ok: false,
        reason: "session_jump",
        skewMinutes: Math.round(diffMs / 60_000),
        trustedNowMs,
        userMessage: resolveClockTamperMessage(),
      };
    }
  }

  // 3. Décalage connu par rapport au serveur lors du dernier échange récent
  if (
    stored &&
    Math.abs(stored.lastOffsetMs) > MAX_ALLOWED_CLOCK_SKEW_MS &&
    Math.abs(clientNowMs - stored.lastSyncedClientMs) <= OFFSET_VALIDITY_WINDOW_MS
  ) {
    return {
      ok: false,
      reason: "offset_skew",
      skewMinutes: Math.round(Math.abs(stored.lastOffsetMs) / 60_000),
      trustedNowMs,
      userMessage: resolveClockTamperMessage(),
    };
  }

  // 4. Écart anormal entre l'horloge système et le timestamp du fix GPS satellite
  if (
    typeof gpsFixTimestampMs === "number" &&
    Number.isFinite(gpsFixTimestampMs) &&
    gpsFixTimestampMs > 1_577_836_800_000
  ) {
    const gpsDiffMs = Math.abs(clientNowMs - gpsFixTimestampMs);
    if (gpsDiffMs > MAX_ALLOWED_CLOCK_SKEW_MS) {
      return {
        ok: false,
        reason: "gps_skew",
        skewMinutes: Math.round(gpsDiffMs / 60_000),
        trustedNowMs,
        userMessage: resolveClockTamperMessage(),
      };
    }
  }

  return { ok: true, trustedNowMs };
}

/** Utilitaire pour réinitialiser l'état en mémoire (tests unitaires uniquement). */
export function __resetTrustedClockForTests(): void {
  sessionAnchor = null;
  memoryStoredAnchor = null;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(TRUSTED_CLOCK_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}
