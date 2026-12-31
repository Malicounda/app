import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { resolveApiUrl } from '@/utils/environment';

const ATTACHMENT_CACHE_NAME = 'scodi-msg-attachments-v1';
const MAX_CACHED_ATTACHMENTS = 180;

// Cache en mémoire des blob: URLs actifs (persiste toute la session SPA)
const memoryBlobUrlCache = new Map<string, string>();
// Promesses de téléchargement en cours pour éviter tout double appel réseau simultané
const inFlightDownloads = new Map<string, Promise<string>>();

/** URL API authentifiée pour télécharger / prévisualiser une pièce jointe message. */
export function buildMessageAttachmentUrl(
  messageId: number,
  options?: { isGroup?: boolean; download?: boolean }
): string {
  const segment = options?.isGroup
    ? `/api/messages/group/${messageId}/attachment`
    : `/api/messages/${messageId}/attachment`;
  let url = resolveApiUrl(segment);
  if (options?.download) {
    url += url.includes('?') ? '&download=1' : '?download=1';
  }
  return url;
}

/** Clé canonique stable pour le cache persistant (indépendante du domaine et du paramètre ?download=1). */
export function normalizeAttachmentCacheKey(url: string): string {
  try {
    const parsed = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'https://syscodi.org');
    return `https://scodi-attachment-cache.local${parsed.pathname}`;
  } catch {
    const cleanPath = String(url || '').split('?')[0].trim();
    return `https://scodi-attachment-cache.local${cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`}`;
  }
}

function isCacheStorageAvailable(): boolean {
  return typeof window !== 'undefined' && 'caches' in window && typeof window.caches?.open === 'function';
}

async function readBlobFromPersistentCache(cacheKey: string): Promise<Blob | null> {
  if (!isCacheStorageAvailable()) return null;
  try {
    const cache = await window.caches.open(ATTACHMENT_CACHE_NAME);
    const match = await cache.match(cacheKey);
    if (!match) return null;
    const blob = await match.blob();
    if (!blob || blob.size === 0) return null;
    return blob;
  } catch {
    return null;
  }
}

async function writeBlobToPersistentCache(cacheKey: string, blob: Blob, contentType?: string): Promise<void> {
  if (!isCacheStorageAvailable() || !blob || blob.size === 0) return;
  try {
    const cache = await window.caches.open(ATTACHMENT_CACHE_NAME);
    const headers = new Headers();
    headers.set('Content-Type', contentType || blob.type || 'application/octet-stream');
    headers.set('X-Scodi-Cached-At', String(Date.now()));
    await cache.put(cacheKey, new Response(blob, { status: 200, headers }));

    // Purger les entrées les plus anciennes au-delà du plafond pour préserver le stockage mobile
    const keys = await cache.keys();
    if (keys.length > MAX_CACHED_ATTACHMENTS) {
      const overflow = keys.length - MAX_CACHED_ATTACHMENTS;
      for (let i = 0; i < overflow; i += 1) {
        await cache.delete(keys[i]);
      }
    }
  } catch {
    // Quota plein ou stockage privé : le cache mémoire reste opérationnel
  }
}

/** Vérification synchrone instantanée du cache mémoire (0 ms). */
export function peekCachedMessageAttachmentUrl(url: string): string | null {
  if (!url) return null;
  return memoryBlobUrlCache.get(normalizeAttachmentCacheKey(url)) ?? null;
}

/**
 * Lit une pièce jointe déjà téléchargée depuis le cache mémoire ou le Cache Storage persistant
 * sans effectuer aucune requête réseau.
 */
export async function getCachedMessageAttachmentUrl(url: string): Promise<string | null> {
  if (!url) return null;
  const cacheKey = normalizeAttachmentCacheKey(url);
  const existing = memoryBlobUrlCache.get(cacheKey);
  if (existing) return existing;

  const blob = await readBlobFromPersistentCache(cacheKey);
  if (!blob) return null;

  const objectUrl = URL.createObjectURL(blob);
  memoryBlobUrlCache.set(cacheKey, objectUrl);
  return objectUrl;
}

/** Pré-enregistre un fichier/photo dans le cache persistant (ex. juste après envoi par l'utilisateur). */
export async function precacheMessageAttachmentBlob(url: string, blob: Blob): Promise<string | null> {
  if (!url || !blob || blob.size === 0) return null;
  const cacheKey = normalizeAttachmentCacheKey(url);
  const existing = memoryBlobUrlCache.get(cacheKey);
  const objectUrl = existing || URL.createObjectURL(blob);
  memoryBlobUrlCache.set(cacheKey, objectUrl);
  await writeBlobToPersistentCache(cacheKey, blob, blob.type);
  return objectUrl;
}

/**
 * Télécharge une pièce jointe authentifiée (avec suivi de progression si disponible),
 * la stocke dans le cache persistant local et retourne son blob: URL.
 * Si déjà en cache local, retourne immédiatement sans aucun appel réseau.
 */
export async function fetchAndCacheMessageAttachmentUrl(
  url: string,
  onProgress?: (progress: number | null) => void
): Promise<string> {
  if (!url) throw new Error('Adresse de pièce jointe invalide.');
  const cacheKey = normalizeAttachmentCacheKey(url);

  const cachedUrl = await getCachedMessageAttachmentUrl(url);
  if (cachedUrl) {
    onProgress?.(100);
    return cachedUrl;
  }

  const running = inFlightDownloads.get(cacheKey);
  if (running) {
    return running;
  }

  const task = (async () => {
    const res = await authenticatedFetch(url);
    if (!res.ok) {
      let msg = 'Impossible de charger la pièce jointe.';
      try {
        const j = await res.json();
        msg = j?.message || msg;
      } catch {
        try {
          const t = await res.text();
          if (t && t.length < 240) msg = t;
        } catch {
          // ignore
        }
      }
      throw new Error(msg);
    }

    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    const contentLengthHeader = res.headers.get('content-length');
    const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;

    let blob: Blob;
    if (res.body && typeof res.body.getReader === 'function' && totalBytes > 0 && onProgress) {
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;
      onProgress(5);
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          const pct = Math.min(99, Math.max(5, Math.round((received / totalBytes) * 100)));
          onProgress(pct);
        }
      }
      blob = new Blob(chunks, { type: contentType });
    } else {
      onProgress?.(null);
      blob = await res.blob();
    }

    if (!blob || blob.size === 0) {
      throw new Error('Fichier vide');
    }

    await writeBlobToPersistentCache(cacheKey, blob, contentType);
    const objectUrl = URL.createObjectURL(blob);
    memoryBlobUrlCache.set(cacheKey, objectUrl);
    onProgress?.(100);
    return objectUrl;
  })();

  inFlightDownloads.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlightDownloads.delete(cacheKey);
  }
}

export function isNativeApkRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const isCapacitor = Boolean((window as any).Capacitor?.isNativePlatform?.());
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isCustomApk = /AlerteAPK|ChasseAPK|CitesAPK|ReboisementAPK/i.test(ua);
  return isCapacitor || isCustomApk;
}

/**
 * Ouvre un fichier déjà en cache local (PDF / document) directement via le partage/lecteur natif
 * sur APK ou un nouvel onglet sur Web/Desktop, sans re-télécharger depuis le serveur.
 */
export async function openCachedMessageAttachment(params: {
  url: string;
  filename?: string | null;
  mime?: string | null;
}): Promise<'opened' | 'shared'> {
  const { url, filename, mime } = params;
  const safeName = (filename || 'document.pdf').trim() || 'document.pdf';
  const cacheKey = normalizeAttachmentCacheKey(url);

  let blob = await readBlobFromPersistentCache(cacheKey);
  if (!blob) {
    await fetchAndCacheMessageAttachmentUrl(url);
    blob = await readBlobFromPersistentCache(cacheKey);
  }
  if (!blob || blob.size === 0) {
    throw new Error('Document introuvable en cache local.');
  }

  const effectiveMime = mime || blob.type || 'application/pdf';
  if (isNativeApkRuntime() && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const file = new File([blob], safeName, { type: effectiveMime });
    if (!navigator.canShare || navigator.canShare({ files: [file] })) {
      await navigator.share({ title: safeName, files: [file] });
      return 'shared';
    }
  }

  const objectUrl = peekCachedMessageAttachmentUrl(url) || URL.createObjectURL(blob);
  const win = window.open(objectUrl, '_blank', 'noopener,noreferrer');
  if (!win) {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  return 'opened';
}

/**
 * Enregistre / télécharge une pièce jointe message sur téléphone (APK), Web et Desktop
 * sans jamais exposer de JWT dans l'URL :
 * - APK : partage/enregistrement direct depuis le cache local si customUrl ou repli, sinon jeton opaque 120s
 * - Web / Desktop : téléchargement blob authentifié (réutilise le cache local si déjà présent)
 */
export async function downloadMessageAttachment(params: {
  messageId: number;
  isGroup?: boolean;
  customUrl?: string | null;
  filename?: string | null;
  mime?: string | null;
}): Promise<'downloaded' | 'shared'> {
  const { messageId, isGroup = false, customUrl, filename, mime } = params;
  const safeName = (filename || 'fichier').trim() || 'fichier';
  const resolvedCustomUrl = customUrl ? resolveApiUrl(customUrl) : null;
  const resolvedDownloadUrl = resolvedCustomUrl
    ? resolvedCustomUrl + (resolvedCustomUrl.includes('?') ? '&download=1' : '?download=1')
    : buildMessageAttachmentUrl(messageId, { isGroup, download: true });

  if (isNativeApkRuntime()) {
    // 1. Si route classique /api/messages : jeton opaque serveur 120s -> DownloadManager Android
    if (!resolvedCustomUrl) {
      try {
        const ticketRes = await authenticatedFetch('/api/messages/attachment-ticket', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messageId, isGroup }),
        });
        if (ticketRes.ok) {
          const data = (await ticketRes.json()) as { ticketUrl?: string };
          if (data?.ticketUrl) {
            const fullUrl = resolveApiUrl(data.ticketUrl);
            const opened = window.open(fullUrl, '_system', 'noopener,noreferrer');
            if (!opened) {
              const a = document.createElement('a');
              a.href = fullUrl;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              a.style.display = 'none';
              document.body.appendChild(a);
              a.click();
              a.remove();
            }
            return 'downloaded';
          }
        }
      } catch {
        // Repli vers partage natif ci-dessous
      }
    }

    // 2. Partage / enregistrement natif Android directement depuis le cache local (zéro re-téléchargement)
    const cacheKey = normalizeAttachmentCacheKey(resolvedDownloadUrl);
    let blob = await readBlobFromPersistentCache(cacheKey);
    if (!blob) {
      const res = await authenticatedFetch(resolvedDownloadUrl);
      if (!res.ok) throw new Error('Téléchargement impossible.');
      blob = await res.blob();
      await writeBlobToPersistentCache(cacheKey, blob, mime || blob.type);
    }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const file = new File([blob], safeName, { type: mime || blob.type || 'application/octet-stream' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ title: safeName, files: [file] });
        return 'shared';
      }
    }
    throw new Error('Enregistrement impossible sur cet appareil.');
  }

  // Web / Desktop Electron (réutilise le cache persistant si disponible)
  const cacheKey = normalizeAttachmentCacheKey(resolvedDownloadUrl);
  let blob = await readBlobFromPersistentCache(cacheKey);
  if (!blob) {
    const res = await authenticatedFetch(resolvedDownloadUrl);
    if (!res.ok) throw new Error('Téléchargement impossible.');
    blob = await res.blob();
    await writeBlobToPersistentCache(cacheKey, blob, mime || blob.type);
  }
  const blobUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = safeName;
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  }
  return 'downloaded';
}
