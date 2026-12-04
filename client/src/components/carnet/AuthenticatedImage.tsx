import { useEffect, useState, type MouseEventHandler } from 'react';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import {
  CARNET_OFFLINE_EVENT,
  getHarvestPhoto,
  saveThumbCachePhoto,
} from '@/lib/carnetOfflineDb';
import { stripTokenQueryParam } from '../../../../shared/carnetOfflineHelpers';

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
  onClick?: MouseEventHandler<HTMLImageElement>;
  onErrorFallback?: () => void;
}

/**
 * Affiche une image protégée sans jamais exposer `?token=<jwt>` dans l'URL :
 * - Utilise `Authorization: Bearer ...` via `authenticatedFetch`
 * - S'appuie sur le cache local IndexedDB (`harvest_photos`, plafonné à 50 Mo LRU)
 * - Partage le cache mémoire entre vignettes et modales détail
 */
export function AuthenticatedImage({
  src,
  localPhotoId,
  alt,
  className,
  fallback = null,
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

    // URL publique statique hors /api/ (ex: /images/...)
    if (!cleanSrc.includes('/api/')) {
      setResolvedUrl(cleanSrc);
      return;
    }

    const thumbId = `thumb:${cleanSrc}`;
    const memHit = memoryObjectUrlCache.get(thumbId);
    if (memHit) {
      setResolvedUrl(memHit);
      return;
    }

    (async () => {
      try {
        // 1. Lecture instantanée depuis cache IndexedDB borné 50 Mo LRU (fonctionne aussi hors-ligne)
        const cached = await getHarvestPhoto(thumbId);
        if (cached?.blob && active) {
          const objUrl = URL.createObjectURL(cached.blob);
          rememberThumbObjectUrl(thumbId, objUrl);
          setResolvedUrl(objUrl);
          return;
        }

        // 2. Fetch sécurisé avec header Authorization: Bearer (zéro JWT dans URL)
        const res = await authenticatedFetch(cleanSrc, { method: 'GET' });
        if (!res.ok) {
          if (active) {
            setFailed(true);
            onErrorFallback?.();
          }
          return;
        }
        const blob = await res.blob();
        if (!active || !blob || blob.size === 0) {
          if (active) {
            setFailed(true);
            onErrorFallback?.();
          }
          return;
        }

        const objUrl = URL.createObjectURL(blob);
        rememberThumbObjectUrl(thumbId, objUrl);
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
  }, [cleanSrc, localPhotoId]);

  if (failed || !resolvedUrl) {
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
        setFailed(true);
        onErrorFallback?.();
      }}
    />
  );
}
