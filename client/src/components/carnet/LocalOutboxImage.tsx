import { useEffect, useState } from 'react';
import { getHarvestPhoto } from '@/lib/carnetOfflineDb';

interface LocalOutboxImageProps {
  localPhotoId: string;
  alt: string;
  className?: string;
}

/** Affiche une photo stockée localement dans IndexedDB (`harvest_photos`) sans appel réseau. */
export function LocalOutboxImage({ localPhotoId, alt, className }: LocalOutboxImageProps) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    (async () => {
      const record = await getHarvestPhoto(localPhotoId);
      if (!active || !record?.blob) return;
      objectUrl = URL.createObjectURL(record.blob);
      setSrc(objectUrl);
    })();
    return () => {
      active = false;
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {}
      }
    };
  }, [localPhotoId]);

  if (!src) {
    return (
      <div className={className || 'w-24 h-24 rounded-md bg-amber-100 animate-pulse border border-amber-300'} />
    );
  }

  return <img src={src} alt={alt} className={className} decoding="async" />;
}
