/**
 * Compression & redimensionnement photo côté client (Web + Capacitor WebView).
 * Cible validée : 1280 px max (côté le plus long), WebP avec repli JPEG, qualité 0.75.
 * Encodage unique via canvas.toBlob + aperçu léger via URL.createObjectURL (aucun double toDataURL).
 */

export interface CompressedPhotoResult {
  file: File;
  previewUrl: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  sizeBytes: number;
  mime: string;
}

export interface CompressPhotoOptions {
  maxDimension?: number;
  quality?: number;
  filenameBase?: string;
}

export interface VideoFrameSource {
  videoWidth: number;
  videoHeight: number;
}

export interface Canvas2DLike {
  width: number;
  height: number;
  getContext: (contextId: '2d') => {
    imageSmoothingEnabled?: boolean;
    imageSmoothingQuality?: string;
    drawImage: (image: any, dx: number, dy: number, dw: number, dh: number) => void;
  } | null;
  toBlob: (cb: (blob: Blob | null) => void, type?: string, quality?: number) => void;
}

export function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension = 1280
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(srcWidth || 1));
  const safeH = Math.max(1, Math.round(srcHeight || 1));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxDimension) {
    return { width: safeW, height: safeH };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

function canvasToBlobAsync(
  canvas: Canvas2DLike,
  mime: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

export async function compressVideoFrameToPhoto(
  video: VideoFrameSource,
  canvas: Canvas2DLike,
  options: CompressPhotoOptions = {}
): Promise<CompressedPhotoResult | null> {
  const maxDimension = options.maxDimension ?? 1280;
  const quality = options.quality ?? 0.75;
  const filenameBase = options.filenameBase ?? 'capture';

  const originalWidth = video.videoWidth || 1280;
  const originalHeight = video.videoHeight || 720;
  const { width, height } = computeScaledDimensions(originalWidth, originalHeight, maxDimension);

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, 0, 0, width, height);

  // Préférer WebP (meilleur taux compression sur Android WebView & navigateurs modernes),
  // avec repli automatique en JPEG 0.75 si le navigateur renvoie PNG/null pour WebP.
  let blob = await canvasToBlobAsync(canvas, 'image/webp', quality);
  let mime = 'image/webp';
  let ext = 'webp';

  if (!blob || blob.type !== 'image/webp') {
    blob = await canvasToBlobAsync(canvas, 'image/jpeg', quality);
    mime = 'image/jpeg';
    ext = 'jpg';
  }

  if (!blob) return null;

  const file = new File([blob], `${filenameBase}.${ext}`, {
    type: blob.type || mime,
    lastModified: Date.now(),
  });
  const previewUrl = URL.createObjectURL(blob);

  return {
    file,
    previewUrl,
    width,
    height,
    originalWidth,
    originalHeight,
    sizeBytes: blob.size,
    mime: file.type,
  };
}
