import { apiRequestBlob } from "@/lib/api";
import { useEffect, useState, type ReactNode, type SyntheticEvent } from "react";

const MAX_BLOB_CACHE = 100;
const blobUrlCache = new Map<string, string>();

function setCachedBlobUrl(key: string, url: string) {
  if (blobUrlCache.has(key)) {
    blobUrlCache.delete(key);
  } else if (blobUrlCache.size >= MAX_BLOB_CACHE) {
    const oldestKey = blobUrlCache.keys().next().value;
    if (oldestKey) {
      const oldestUrl = blobUrlCache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      blobUrlCache.delete(oldestKey);
    }
  }
  blobUrlCache.set(key, url);
}

interface AuthenticatedImageProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
  loading?: "lazy" | "eager";
  fallback?: ReactNode;
  onError?: () => void;
  onLoad?: (e: SyntheticEvent<HTMLImageElement>) => void;
}

/**
 * Affiche une image API protégée sur Web, Desktop Electron (scodi://app) et APK mobile
 * en passant par apiRequestBlob (Bearer JWT + cookies + resolveApiUrl).
 * Les URLs data: et blob: sont rendues directement sans requête réseau.
 */
export default function AuthenticatedImage({
  src,
  alt,
  className,
  loading = "lazy",
  fallback = null,
  onError,
  onLoad,
}: AuthenticatedImageProps) {
  const isDirect = Boolean(src && (src.startsWith("data:") || src.startsWith("blob:")));
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!src) return null;
    if (isDirect) return src;
    return blobUrlCache.get(src) || null;
  });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!src) {
      setResolvedUrl(null);
      return;
    }
    if (src.startsWith("data:") || src.startsWith("blob:")) {
      setResolvedUrl(src);
      return;
    }
    const cached = blobUrlCache.get(src);
    if (cached) {
      setResolvedUrl(cached);
      return;
    }

    let active = true;
    setResolvedUrl(null);

    apiRequestBlob(src, "GET").then((res) => {
      if (!active) return;
      if (res.ok && res.blob && res.blob.size > 0) {
        const existing = blobUrlCache.get(src);
        if (existing) {
          setResolvedUrl(existing);
          return;
        }
        const objectUrl = URL.createObjectURL(res.blob);
        setCachedBlobUrl(src, objectUrl);
        setResolvedUrl(objectUrl);
      } else {
        setFailed(true);
        onError?.();
      }
    });

    return () => {
      active = false;
    };
  }, [src]);

  if (!src || failed) {
    return <>{fallback}</>;
  }
  if (!resolvedUrl) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      loading={loading}
      className={className}
      onLoad={onLoad}
      onError={() => {
        if (src && !isDirect && blobUrlCache.has(src)) {
          const dead = blobUrlCache.get(src);
          if (dead) URL.revokeObjectURL(dead);
          blobUrlCache.delete(src);
        }
        setFailed(true);
        onError?.();
      }}
    />
  );
}
