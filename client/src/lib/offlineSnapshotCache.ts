/**
 * Cache snapshot synchrone léger (localStorage) isolé par compte (`userId`),
 * dédié à l'affichage instantané (< 10 ms) des écrans Accueil et Profil
 * en mode hors-ligne et au démarrage à froid sur APK / Desktop / Web.
 *
 * Règles de sécurité :
 * - Chaque clé est préfixée par `scodi_snap_v1:${userId}:` -> zéro fuite inter-comptes.
 * - Purgé intégralement par `clearAllOfflineSnapshots()` lors du logout ou changement de compte.
 * - Ne stocke jamais de token, mot de passe ou document officiel sensible (CNI/permis d'arme).
 */

const PREFIX = 'scodi_snap_v1:';
const MAX_ENTRY_CHARS = 180_000; // Garde-fou quota localStorage (~180 Ko max par entrée)

interface SnapshotEnvelope<T> {
  v: 1;
  ts: number;
  data: T;
}

function buildKey(userId: number | string | null | undefined, slot: string): string | null {
  if (userId === null || userId === undefined || userId === '') return null;
  const uid = String(userId).trim();
  if (!uid || !slot) return null;
  return `${PREFIX}${uid}:${slot}`;
}

export function readOfflineSnapshot<T>(
  userId: number | string | null | undefined,
  slot: string
): { data: T; updatedAt: number } | undefined {
  const key = buildKey(userId, slot);
  if (!key || typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as SnapshotEnvelope<T>;
    if (!parsed || parsed.v !== 1 || parsed.data === undefined) return undefined;
    return {
      data: parsed.data,
      updatedAt: Number.isFinite(parsed.ts) ? parsed.ts : 0,
    };
  } catch {
    return undefined;
  }
}

export function writeOfflineSnapshot<T>(
  userId: number | string | null | undefined,
  slot: string,
  data: T
): boolean {
  const key = buildKey(userId, slot);
  if (!key || typeof window === 'undefined') return false;
  if (data === undefined || data === null) return false;
  try {
    const serialized = JSON.stringify({
      v: 1,
      ts: Date.now(),
      data,
    } satisfies SnapshotEnvelope<T>);
    if (serialized.length > MAX_ENTRY_CHARS) return false;
    window.localStorage.setItem(key, serialized);
    return true;
  } catch {
    // Quota plein ou stockage indisponible : ignorer silencieusement
    return false;
  }
}

export function removeOfflineSnapshot(
  userId: number | string | null | undefined,
  slot: string
): void {
  const key = buildKey(userId, slot);
  if (!key || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function clearAllOfflineSnapshots(): void {
  if (typeof window === 'undefined') return;
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(PREFIX)) {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('blob-read-failed'));
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.readAsDataURL(blob);
  });
}
