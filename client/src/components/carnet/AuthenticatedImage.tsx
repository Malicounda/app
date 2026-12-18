import { useEffect, useState, type MouseEventHandler } from 'react';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { getApiBaseUrl } from '@/utils/environment';
import {
  CARNET_OFFLINE_EVENT,
  deleteHarvestPhoto,
  getHarvestPhoto,
  saveThumbCachePhoto,
} from '@/lib/carnetOfflineDb';
import { stripTokenQueryParam } from '../../../../shared/carnetOfflineHelpers';

function resolveUploadsUrlForApp(rawPath: string): string {
  const s = rawPath.trim();
  if (/^https?:\/\//i.test(s) || s.startsWith('data:') || s.startsWith('blob:')) {
    return s;
  }
  const normalized = s.startsWith('/') ? s : `/${s}`;
  if (normalized.toLowerCase().startsWith('/uploads/')) {
    try {
      const apiBase = getApiBaseUrl();
      if (/^https?:\/\//i.test(apiBase)) {
        const u = new URL(apiBase);
        return `${u.protocol}//${u.host}${normalized}`;
      }
    } catch {
      // garder relatif sur Web même origine
    }
  }
  return s;
}

// Cache mémoire léger (100 entrées max) pour partage immédiat carte <-> modale sans re-téléchargement
const memoryObjectUrlCache = new Map<string, string>();
const MAX_MEMORY_THUMBS = 100;

if (typeof window !== 'undefined') {
  window.addEventListener(CARNET_OFFLINE_EVENT, (ev: Event) => {
    const detail = (ev as CustomEvent<{ scope?: string }>)?.detail;
    if (detail?.scope === 'wiped') {
      memoryObjectUrlCache.forEach((objUrl) => {
        try {
          URL.revokeObjectURL(objUrl);
        } catch {}
      });
      memoryObjectUrlCache.clear();
    }
  });
}

function rememberThumbObjectUrl(cacheKey: string, objUrl: string) {
  if (memoryObjectUrlCache.has(cacheKey)) return;
  if (memoryObjectUrlCache.size >= MAX_MEMORY_THUMBS) {
    const oldestKey = memoryObjectUrlCache.keys().next().value;
    if (oldestKey) {
      const oldUrl = memoryObjectUrlCache.get(oldestKey);
      memoryObjectUrlCache.delete(oldestKey);
      if (oldUrl) {
        try {
          URL.revokeObjectURL(oldUrl);
        } catch {}
      }
    }
  }
  memoryObjectUrlCache.set(cacheKey, objUrl);
}

interface AuthenticatedImageProps {
  src?: string | null;
  localPhotoId?: string | null;
  alt: string;
  className?: string;
  fallback?: React.ReactNode;
  loadingFallback?: React.ReactNode;
  onClick?: MouseEventHandler<HTMLImageElement>;
  onErrorFallback?: () => void;
}

/**
 * Affiche une image protégée sans jamais exposer `?token=<jwt>` dans l'URL :
 * - Utilise `Authorization: Bearer ...` via `authenticatedFetch`
 * - S'appuie sur le cache local IndexedDB (`harvest_photos`, plafonné à 50 Mo LRU)
 * - Partage le cache mémoire entre vignettes et modales détail
 */
async function isCorruptedS3PointerBlob(blob: Blob): Promise<boolean> {
  if (!blob || blob.size === 0) return true;
  if (blob.size > 1024) return false;
  try {
    const head = (await blob.slice(0, 16).text()).trim();
    return head.startsWith('s3://') || head.startsWith('\\x73333a2f2f') || head.startsWith('{"');
  } catch {
    return false;
  }
}

export function AuthenticatedImage({
  src,
  localPhotoId,
  alt,
  className,
  fallback = null,
  loadingFallback,
  onClick,
  onErrorFallback,
}: AuthenticatedImageProps) {
  const cleanSrc = stripTokenQueryParam(src);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!localPhotoId && cleanSrc.startsWith('data:')) return cleanSrc;
    const key = localPhotoId || (cleanSrc ? `thumb:${cleanSrc}` : '');
    return key ? memoryObjectUrlCache.get(key) || null : null;
  });
  const [failed, setFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let active = true;
    setFailed(false);

    if (localPhotoId) {
      const cachedMem = memoryObjectUrlCache.get(localPhotoId);
      if (cachedMem) {
        setResolvedUrl(cachedMem);
        return;
      }
      (async () => {
        const rec = await getHarvestPhoto(localPhotoId);
        if (!active || !rec?.blob) {
          if (active) setFailed(true);
          return;
        }
        const objUrl = URL.createObjectURL(rec.blob);
        rememberThumbObjectUrl(localPhotoId, objUrl);
        setResolvedUrl(objUrl);
      })();
      return () => {
        active = false;
      };
    }

    if (!cleanSrc) {
      setResolvedUrl(null);
      return;
    }

    if (cleanSrc.startsWith('data:') || cleanSrc.startsWith('blob:')) {
      setResolvedUrl(cleanSrc);
      return;
    }

    // URL publique statique hors /api/ (ex: /images/..., /uploads/...)
    if (!cleanSrc.includes('/api/')) {
      setResolvedUrl(resolveUploadsUrlForApp(cleanSrc));
      return;
    }

    const thumbId = `thumb:${cleanSrc}`;
    const memHit = retryTick === 0 ? memoryObjectUrlCache.get(thumbId) : undefined;
    if (memHit) {
      setResolvedUrl(memHit);
      return;
    }

    (async () => {
      try {
        // 1. Lecture instantanée depuis cache IndexedDB borné 50 Mo LRU (fonctionne aussi hors-ligne)
        if (retryTick === 0) {
          const cached = await getHarvestPhoto(thumbId);
          if (cached?.blob && active) {
            if (await isCorruptedS3PointerBlob(cached.blob)) {
              void deleteHarvestPhoto(thumbId).catch(() => {});
            } else {
              const objUrl = URL.createObjectURL(cached.blob);
              rememberThumbObjectUrl(thumbId, objUrl);
              setResolvedUrl(objUrl);
              return;
            }
          }
        }

        // 2. Fetch sécurisé avec header Authorization: Bearer (zéro JWT dans URL)
        const res = await authenticatedFetch(cleanSrc, {
          method: 'GET',
          ...(retryTick > 0 ? { cache: 'reload' as RequestCache } : {}),
        });
        if (!res.ok) {
          if (active) {
            setFailed(true);
            onErrorFallback?.();
          }
          return;
        }
        const blob = await res.blob();
        if (!active || !blob || blob.size === 0 || (await isCorruptedS3PointerBlob(blob))) {
          if (active) {
            setFailed(true);
            onErrorFallback?.();
          }
          return;
        }

        const objUrl = URL.createObjectURL(blob);
        memoryObjectUrlCache.set(thumbId, objUrl);
        if (active) setResolvedUrl(objUrl);

        void saveThumbCachePhoto({
          id: thumbId,
          url: cleanSrc,
          blob,
          mime: blob.type || 'image/jpeg',
        }).catch(() => {});
      } catch {
        if (active) {
          setFailed(true);
          onErrorFallback?.();
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [cleanSrc, localPhotoId, retryTick]);

  if (failed) {
    return <>{fallback}</>;
  }

  if (!resolvedUrl) {
    if (localPhotoId || cleanSrc) {
      return <>{loadingFallback !== undefined ? loadingFallback : fallback}</>;
    }
    return <>{fallback}</>;
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      className={className}
      decoding="async"
      loading="lazy"
      onClick={onClick}
      onError={() => {
        if (!localPhotoId && cleanSrc && retryTick === 0) {
          const thumbId = `thumb:${cleanSrc}`;
          memoryObjectUrlCache.delete(thumbId);
          void deleteHarvestPhoto(thumbId).catch(() => {});
          setResolvedUrl(null);
          setRetryTick(1);
          return;
        }
        setFailed(true);
        onErrorFallback?.();
      }}
    />
  );
}
