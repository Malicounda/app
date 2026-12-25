import { isElectronDesktop } from "@/utils/environment";

const STORAGE_KEY = "scodi_desktop_unlock_verifier_v1";
const PBKDF2_ITERATIONS = 120_000;
const SALT_BYTE_LENGTH = 16;
const DERIVED_BITS = 256;
export const MAX_OFFLINE_UNLOCK_ATTEMPTS = 5;
export const OFFLINE_UNLOCK_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 jours max depuis la dernière auth serveur

interface StoredOfflineVerifier {
  v: 1;
  userId: string;
  saltHex: string;
  hashHex: string;
  updatedAt: number;
  failedAttempts: number;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function getWebCrypto(): Crypto | null {
  if (typeof globalThis === "undefined") return null;
  const c = globalThis.crypto;
  if (!c || !c.subtle || typeof c.getRandomValues !== "function") return null;
  return c;
}

async function deriveSecretHashBytes(
  cryptoApi: Crypto,
  secret: string,
  salt: Uint8Array
): Promise<Uint8Array> {
  const keyMaterial = await cryptoApi.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await cryptoApi.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: salt as unknown as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    DERIVED_BITS
  );
  return new Uint8Array(bits);
}

function readStoredVerifier(): StoredOfflineVerifier | null {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredOfflineVerifier>;
    if (
      parsed?.v !== 1 ||
      typeof parsed.userId !== "string" ||
      !parsed.userId ||
      typeof parsed.saltHex !== "string" ||
      typeof parsed.hashHex !== "string" ||
      typeof parsed.updatedAt !== "number" ||
      !Number.isFinite(parsed.updatedAt)
    ) {
      return null;
    }
    return {
      v: 1,
      userId: parsed.userId,
      saltHex: parsed.saltHex,
      hashHex: parsed.hashHex,
      updatedAt: parsed.updatedAt,
      failedAttempts:
        typeof parsed.failedAttempts === "number" && Number.isFinite(parsed.failedAttempts)
          ? Math.max(0, Math.floor(parsed.failedAttempts))
          : 0,
    };
  } catch {
    return null;
  }
}

function writeStoredVerifier(record: StoredOfflineVerifier): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Le déverrouillage hors-ligne de session verrouillée est activé spécifiquement
 * pour le logiciel Desktop Chasse (Electron) et requiert WebCrypto (PBKDF2-SHA256).
 */
export function isOfflineSessionUnlockSupported(): boolean {
  return isElectronDesktop() && Boolean(getWebCrypto());
}

/**
 * Supprime immédiatement l'empreinte locale (déconnexion, changement de compte, révocation serveur).
 */
export function clearOfflineUnlockVerifier(): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Enregistre une empreinte PBKDF2-SHA256 salée du secret de déverrouillage (jamais en clair),
 * strictement liée à `userId`.
 */
export async function saveOfflineUnlockVerifier(
  userId: number | string | null | undefined,
  secret: string,
  options?: { forceEnableForTest?: boolean }
): Promise<boolean> {
  if (!options?.forceEnableForTest && !isOfflineSessionUnlockSupported()) return false;
  const cryptoApi = getWebCrypto();
  if (!cryptoApi) return false;
  const normalizedUid = userId != null ? String(userId).trim() : "";
  if (!normalizedUid || !secret) return false;

  try {
    const salt = new Uint8Array(SALT_BYTE_LENGTH);
    cryptoApi.getRandomValues(salt);
    const hashBytes = await deriveSecretHashBytes(cryptoApi, secret, salt);
    writeStoredVerifier({
      v: 1,
      userId: normalizedUid,
      saltHex: bytesToHex(salt),
      hashHex: bytesToHex(hashBytes),
      updatedAt: Date.now(),
      failedAttempts: 0,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Indique si un vérificateur hors-ligne valide et non expiré existe pour l'utilisateur courant.
 */
export function hasValidOfflineUnlockVerifier(
  userId: number | string | null | undefined,
  options?: { forceEnableForTest?: boolean; now?: number }
): boolean {
  if (!options?.forceEnableForTest && !isOfflineSessionUnlockSupported()) return false;
  const normalizedUid = userId != null ? String(userId).trim() : "";
  if (!normalizedUid) return false;

  const stored = readStoredVerifier();
  if (!stored || stored.userId !== normalizedUid) return false;
  const now = options?.now ?? Date.now();
  if (now - stored.updatedAt > OFFLINE_UNLOCK_TTL_MS) return false;
  if (stored.failedAttempts >= MAX_OFFLINE_UNLOCK_ATTEMPTS) return false;
  return true;
}

/**
 * Vérifie localement le mot de passe saisi contre l'empreinte PBKDF2 salée de l'utilisateur courant.
 * Applique un plafond de 5 tentatives hors-ligne et une durée de validité de 7 jours.
 */
export async function verifyOfflineUnlockSecret(
  userId: number | string | null | undefined,
  secret: string,
  options?: { forceEnableForTest?: boolean; now?: number }
): Promise<{ ok: boolean; error?: string; exhausted?: boolean }> {
  if (!options?.forceEnableForTest && !isOfflineSessionUnlockSupported()) {
    return {
      ok: false,
      error: "Impossible de joindre le serveur. Vérifiez votre connexion.",
    };
  }
  const cryptoApi = getWebCrypto();
  const normalizedUid = userId != null ? String(userId).trim() : "";
  if (!cryptoApi || !normalizedUid) {
    return {
      ok: false,
      error: "Impossible de vérifier la session hors-ligne. Reconnectez-vous à Internet.",
    };
  }

  const stored = readStoredVerifier();
  if (!stored || stored.userId !== normalizedUid) {
    return {
      ok: false,
      error:
        "Déverrouillage hors-ligne indisponible pour ce compte : une connexion en ligne initiale est requise.",
    };
  }

  const now = options?.now ?? Date.now();
  if (now - stored.updatedAt > OFFLINE_UNLOCK_TTL_MS) {
    return {
      ok: false,
      error:
        "Validité hors-ligne dépassée (7 jours). Reconnectez-vous à Internet pour vérifier votre session.",
    };
  }

  if (stored.failedAttempts >= MAX_OFFLINE_UNLOCK_ATTEMPTS) {
    return {
      ok: false,
      exhausted: true,
      error:
        "Trop de tentatives hors-ligne (5/5). Reconnectez-vous à Internet pour déverrouiller votre session.",
    };
  }

  const salt = hexToBytes(stored.saltHex);
  const expectedHash = hexToBytes(stored.hashHex);
  if (!salt || !expectedHash) {
    clearOfflineUnlockVerifier();
    return {
      ok: false,
      error: "Vérificateur local invalide. Reconnectez-vous à Internet.",
    };
  }

  try {
    const candidateHash = await deriveSecretHashBytes(cryptoApi, secret, salt);
    if (timingSafeEqualBytes(candidateHash, expectedHash)) {
      if (stored.failedAttempts > 0) {
        writeStoredVerifier({ ...stored, failedAttempts: 0 });
      }
      return { ok: true };
    }

    const nextAttempts = stored.failedAttempts + 1;
    writeStoredVerifier({ ...stored, failedAttempts: nextAttempts });
    const remaining = Math.max(0, MAX_OFFLINE_UNLOCK_ATTEMPTS - nextAttempts);
    if (remaining === 0) {
      return {
        ok: false,
        exhausted: true,
        error:
          "Mot de passe incorrect. Limite hors-ligne atteinte (5/5) : reconnectez-vous à Internet pour continuer.",
      };
    }
    return {
      ok: false,
      error: `Mot de passe incorrect (mode hors-ligne - ${remaining} tentative(s) restante(s)).`,
    };
  } catch {
    return {
      ok: false,
      error: "Erreur lors de la vérification locale. Reconnectez-vous à Internet.",
    };
  }
}
