/**
 * Primitives pures d'intégrité et de découpage binaire pour les photos de prélèvements
 * (partagées client Web/APK + tests Jest).
 * - Si taille <= 500 Ko : 1 seul chunk (envoi direct rapide)
 * - Si taille > 500 Ko  : découpage en morceaux de 500 Ko avec SHA-256 par morceau et reprise exacte
 */

export const HARVEST_DIRECT_UPLOAD_THRESHOLD_BYTES = 500 * 1024; // 500 Ko
export const HARVEST_CHUNK_SIZE_BYTES = 500 * 1024; // 500 Ko

export interface PhotoChunkSlice {
  chunkIndex: number;
  totalChunks: number;
  start: number;
  end: number;
  bytes: Uint8Array;
}

/** Calcule le SHA-256 hexadécimal (Web Crypto API, disponible navigateur + Node 22). */
export async function computeSha256Hex(data: ArrayBuffer | Uint8Array | Blob): Promise<string> {
  let buf: ArrayBuffer;
  if (data instanceof ArrayBuffer) {
    buf = data;
  } else if (data instanceof Uint8Array) {
    buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  } else {
    buf = await data.arrayBuffer();
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Découpe un binaire photo en 1 morceau (<= 500 Ko) ou N morceaux de 500 Ko. */
export function splitPhotoIntoChunks(
  bytes: Uint8Array,
  chunkSize: number = HARVEST_CHUNK_SIZE_BYTES
): PhotoChunkSlice[] {
  const safeChunkSize = Math.max(1024, chunkSize);
  const totalSize = bytes.byteLength;
  if (totalSize === 0) return [];

  if (totalSize <= HARVEST_DIRECT_UPLOAD_THRESHOLD_BYTES) {
    return [
      {
        chunkIndex: 0,
        totalChunks: 1,
        start: 0,
        end: totalSize,
        bytes: bytes.subarray(0, totalSize),
      },
    ];
  }

  const totalChunks = Math.ceil(totalSize / safeChunkSize);
  const slices: PhotoChunkSlice[] = [];
  for (let i = 0; i < totalChunks; i++) {
    const start = i * safeChunkSize;
    const end = Math.min(start + safeChunkSize, totalSize);
    slices.push({
      chunkIndex: i,
      totalChunks,
      start,
      end,
      bytes: bytes.subarray(start, end),
    });
  }
  return slices;
}

/** Détermine si une URL/requête est gérée par une outbox dédiée (ne jamais passer par FormData->JSON.stringify). */
export function isOutboxManagedRequest(url: string, headers?: HeadersInit): boolean {
  if (headers) {
    try {
      const h = new Headers(headers);
      if (h.get('X-Outbox-Managed') === '1' || h.get('x-outbox-managed') === '1') {
        return true;
      }
    } catch {}
  }
  const normalized = String(url || '').toLowerCase();
  return (
    normalized.includes('/api/hunting-reports') ||
    normalized.includes('/api/v1/hunting-reports') ||
    normalized.includes('/api/attachments/chunk') ||
    normalized.includes('/api/v1/attachments/chunk')
  );
}
