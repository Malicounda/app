/**
 * Enregistrement optimiste (< 200 ms, zéro appel réseau bloquant) d'un prélèvement.
 * Stocke la photo compressée dans `harvest_photos` et la tâche dans `harvest_outbox`.
 * Ne détruit ni la photo ni la saisie tant que le serveur n'a pas confirmé.
 */

import { generateUUID } from './pwaUtils';
import {
  buildPendingPhotoId,
  putOutboxItem,
  savePendingHarvestPhoto,
} from './carnetOfflineDb';
import { computeSha256Hex } from '../../../shared/harvestPhotoTransfer';
import type { HarvestOutboxItem } from '../../../shared/carnetOfflineHelpers';

type FlushScheduler = () => void;
let registeredFlushScheduler: FlushScheduler | null = null;

export function registerOutboxFlushScheduler(fn: FlushScheduler | null) {
  registeredFlushScheduler = fn;
}

export function triggerOutboxFlushAsync() {
  if (registeredFlushScheduler) {
    setTimeout(() => {
      try {
        registeredFlushScheduler?.();
      } catch (err) {
        console.warn('[carnetOutboxEnqueue] Flush asynchrone échoué:', err);
      }
    }, 0);
  }
}

export async function enqueueHarvestOptimistic(params: {
  userId: number;
  role: 'hunter' | 'hunting-guide';
  hunterId: number | null;
  guideId: number | null;
  payload: Record<string, any>;
  photoFile: File | Blob | null;
}): Promise<{ item: HarvestOutboxItem; durationMs: number }> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const clientId = generateUUID();
  const now = Date.now();

  let photoId: string | null = null;
  let photoSha256: string | null = null;
  let photoName: string | null = null;
  let photoMime: string | null = null;
  let photoSizeBytes = 0;

  if (params.photoFile) {
    const bytes = new Uint8Array(await params.photoFile.arrayBuffer());
    photoSha256 = await computeSha256Hex(bytes);
    photoMime = params.photoFile.type || 'image/webp';
    photoName =
      'name' in params.photoFile && typeof params.photoFile.name === 'string' && params.photoFile.name
        ? params.photoFile.name
        : `harvest-${clientId}.${photoMime.includes('png') ? 'png' : photoMime.includes('jpeg') ? 'jpg' : 'webp'}`;
    photoSizeBytes = params.photoFile.size;

    const storedPhoto = await savePendingHarvestPhoto({
      clientId,
      blob: params.photoFile,
      mime: photoMime,
      sha256: photoSha256,
    });
    photoId = storedPhoto.id;
  }

  const item: HarvestOutboxItem = {
    clientId,
    userId: params.userId,
    role: params.role,
    hunterId: params.hunterId,
    guideId: params.guideId,
    status: 'pending',
    payload: {
      ...params.payload,
      clientId,
      date: params.payload?.date || new Date(now).toISOString(),
    },
    photoId: photoId || (params.photoFile ? buildPendingPhotoId(clientId) : null),
    photoName,
    photoMime,
    photoSizeBytes,
    photoSha256,
    photoStorageKey: null,
    uploadedChunks: [],
    uploadProgress: 0,
    attempts: 0,
    nextRetryAt: null,
    lastError: null,
    conflictCode: null,
    serverActivityId: null,
    createdAt: now,
    updatedAt: now,
  };

  await putOutboxItem(item);
  triggerOutboxFlushAsync();

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    item,
    durationMs: Math.round((t1 - t0) * 10) / 10,
  };
}
