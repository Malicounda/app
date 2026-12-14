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
  /** Facteur de zoom numérique (>= 1) appliqué au recadrage centré lors de la capture */
  digitalZoom?: number;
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
    drawImage: (...args: any[]) => void;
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
  const digitalZoom =
    typeof options.digitalZoom === 'number' && Number.isFinite(options.digitalZoom) && options.digitalZoom > 1
      ? Math.min(options.digitalZoom, 8)
      : 1;

  const originalWidth = video.videoWidth || 1280;
  const originalHeight = video.videoHeight || 720;
  const srcWidth = digitalZoom > 1 ? Math.max(1, Math.round(originalWidth / digitalZoom)) : originalWidth;
  const srcHeight = digitalZoom > 1 ? Math.max(1, Math.round(originalHeight / digitalZoom)) : originalHeight;
  const srcX = digitalZoom > 1 ? Math.round((originalWidth - srcWidth) / 2) : 0;
  const srcY = digitalZoom > 1 ? Math.round((originalHeight - srcHeight) / 2) : 0;
  const { width, height } = computeScaledDimensions(srcWidth, srcHeight, maxDimension);

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (digitalZoom > 1) {
    ctx.drawImage(video, srcX, srcY, srcWidth, srcHeight, 0, 0, width, height);
  } else {
    ctx.drawImage(video, 0, 0, width, height);
  }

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

export interface LoadedImageSource {
  width: number;
  height: number;
  naturalWidth?: number;
  naturalHeight?: number;
}

export interface CompressImageFileOptions {
  maxDimension?: number;
  quality?: number;
  minBytesToCompress?: number;
  /** Pour tests unitaires ou environnements personnalisés */
  loadImage?: (file: File) => Promise<{ source: LoadedImageSource; release?: () => void }>;
  createCanvas?: () => Canvas2DLike | null;
}

const SKIP_IMAGE_MIMES = new Set(['image/svg+xml', 'image/gif']);

const IMAGE_EXTENSION_MIMES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  jfif: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  svg: 'image/svg+xml',
  gif: 'image/gif',
};

/**
 * Résout le type MIME réel d'un fichier uploadé, avec repli sur l'extension
 * lorsque le navigateur / WebView mobile renvoie un `file.type` vide ou générique.
 */
export function resolveImageMime(file: Pick<File, 'type' | 'name'> | null | undefined): string {
  if (!file) return '';
  const rawMime = String(file.type || '').toLowerCase().trim();
  if (rawMime && rawMime !== 'application/octet-stream') {
    return rawMime === 'image/jpg' || rawMime === 'image/pjpeg' ? 'image/jpeg' : rawMime;
  }
  const name = String(file.name || '').toLowerCase().trim();
  const match = /\.([a-z0-9]+)$/.exec(name);
  if (!match) return rawMime;
  return IMAGE_EXTENSION_MIMES[match[1]] || rawMime;
}

export function isImageUploadFile(file: Pick<File, 'type' | 'name'> | null | undefined): boolean {
  return resolveImageMime(file).startsWith('image/');
}

function replaceExtension(filename: string, ext: string): string {
  const base = (filename || 'image').trim();
  const stripped = base.replace(/\.[a-z0-9]+$/i, '');
  return `${stripped || 'image'}.${ext}`;
}

async function defaultLoadImage(
  file: File
): Promise<{ source: LoadedImageSource; release?: () => void }> {
  const objUrl = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => {
      resolve({
        source: img,
        release: () => {
          try {
            URL.revokeObjectURL(objUrl);
          } catch {}
        },
      });
    };
    img.onerror = () => {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {}
      reject(new Error('image-decode-failed'));
    };
    img.src = objUrl;
  });
}

function defaultCreateCanvas(): Canvas2DLike | null {
  if (typeof document === 'undefined') return null;
  return document.createElement('canvas');
}

/**
 * Convertit et redimensionne de manière sûre un fichier image uploadé vers WebP
 * (avec repli JPEG si le moteur ne supporte pas WebP, et conservation intacte
 * des PDF, SVG, GIF animés et fichiers déjà optimisés).
 */
export async function compressImageFileToWebp(
  file: File,
  options: CompressImageFileOptions = {}
): Promise<File> {
  if (!file) return file;
  const mimeLower = resolveImageMime(file);
  if (!mimeLower.startsWith('image/') || SKIP_IMAGE_MIMES.has(mimeLower)) {
    return file;
  }

  const minBytes = options.minBytesToCompress ?? 35 * 1024;
  if (file.size > 0 && file.size < minBytes) {
    return file;
  }

  const maxDimension = options.maxDimension ?? 1280;
  const quality = options.quality ?? 0.82;
  const createCanvas = options.createCanvas ?? defaultCreateCanvas;
  const canvas = createCanvas();
  if (!canvas) return file;

  let loaded: { source: LoadedImageSource; release?: () => void } | null = null;
  try {
    loaded = await (options.loadImage ? options.loadImage(file) : defaultLoadImage(file));
    const srcW = loaded.source.naturalWidth || loaded.source.width || 0;
    const srcH = loaded.source.naturalHeight || loaded.source.height || 0;
    if (srcW <= 0 || srcH <= 0) return file;

    const { width, height } = computeScaledDimensions(srcW, srcH, maxDimension);
    const needsResize = width < srcW || height < srcH;
    if (mimeLower === 'image/webp' && !needsResize && file.size <= 350 * 1024) {
      return file;
    }

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(loaded.source, 0, 0, width, height);

    let blob = await canvasToBlobAsync(canvas, 'image/webp', quality);
    let outMime = 'image/webp';
    let outExt = 'webp';

    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlobAsync(canvas, 'image/jpeg', quality);
      outMime = 'image/jpeg';
      outExt = 'jpg';
    }

    if (!blob || blob.size === 0 || blob.size >= file.size) {
      return file;
    }

    return new File([blob], replaceExtension(file.name, outExt), {
      type: blob.type || outMime,
      lastModified: file.lastModified || Date.now(),
    });
  } catch {
    return file;
  } finally {
    try {
      loaded?.release?.();
    } catch {}
  }
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read-failed'));
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.readAsDataURL(file);
  });
}

export async function compressImageFileToDataUrlWebp(
  file: File,
  options: CompressImageFileOptions = {}
): Promise<{ dataUrl: string; file: File; mime: string }> {
  const optimized = await compressImageFileToWebp(file, options);
  const dataUrl = await readFileAsDataUrl(optimized);
  return {
    dataUrl,
    file: optimized,
    mime: resolveImageMime(optimized) || optimized.type || file.type || 'image/webp',
  };
}

export async function compressImageFilesToWebp(
  files: File[],
  options: CompressImageFileOptions = {}
): Promise<File[]> {
  return Promise.all(
    files.map((file) =>
      isImageUploadFile(file) ? compressImageFileToWebp(file, options) : Promise.resolve(file)
    )
  );
}
