/**
 * Worker Outbox 2 étapes pour le Carnet de prélèvements (Lot 2 - Étape 5) :
 *   1. UPLOAD_HARVEST_PHOTO -> POST /api/attachments/chunk (1 morceau direct si <= 500 Ko, reprise au morceau exact)
 *   2. CREATE_HARVEST_REPORT -> POST /api/hunting-reports (JSON + X-Idempotency-Key = clientId)
 * Concurrence stricte = 1 photo à la fois, backoff exponentiel 2s..5min ±20% jitter,
 * pause propre sur 401, état Conflit non destructif sur 409/422.
 */

import {
  deleteHarvestPhoto,
  getHarvestPhoto,
  listOutboxItems,
  updateOutboxItem,
  upsertSnapshotActivityAfterSync,
} from './carnetOfflineDb';
import { registerOutboxFlushScheduler } from './carnetOutboxEnqueue';
import { resolveApiUrl } from '@/utils/environment';
import {
  HARVEST_CHUNK_SIZE_BYTES,
  computeSha256Hex,
  splitPhotoIntoChunks,
} from '../../../shared/harvestPhotoTransfer';
import {
  computeBackoffDelayMs,
  type HarvestOutboxItem,
} from '../../../shared/carnetOfflineHelpers';

export interface OutboxWorkerState {
  isRunning: boolean;
  authPaused: boolean;
  activeClientId: string | null;
  lastFlushAt: number | null;
}

let workerState: OutboxWorkerState = {
  isRunning: false,
  authPaused: false,
  activeClientId: null,
  lastFlushAt: null,
};

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;
const listeners = new Set<(state: OutboxWorkerState) => void>();

function notifyWorkerListeners() {
  for (const fn of listeners) {
    try {
      fn({ ...workerState });
    } catch {}
  }
}

export function getOutboxWorkerState(): OutboxWorkerState {
  return { ...workerState };
}

export function subscribeOutboxWorkerState(
  fn: (state: OutboxWorkerState) => void
): () => void {
  listeners.add(fn);
  fn({ ...workerState });
  return () => listeners.delete(fn);
}

function readAuthToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem('token') || sessionStorage.getItem('token') || '';
  } catch {
    return '';
  }
}

function buildHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = readAuthToken();
  return {
    'X-Requested-With': 'fetch',
    'X-Outbox-Managed': '1',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

const DEFAULT_FETCH_TIMEOUT_MS = 25_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw Object.assign(new Error('Délai réseau dépassé - nouvelle tentative automatique'), {
        httpStatus: 0,
      });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function makeUploadId(clientId: string): string {
  const clean = clientId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  return `harvest_${clean}`;
}

async function fetchUploadedChunkStatus(uploadId: string): Promise<{
  finalized: boolean;
  key?: string;
  uploadedChunks: number[];
}> {
  const res = await fetchWithTimeout(
    resolveApiUrl(`/api/attachments/chunk/status?uploadId=${encodeURIComponent(uploadId)}`),
    {
      method: 'GET',
      headers: buildHeaders(),
      credentials: 'include',
    },
    10_000
  );
  if (res.status === 401) {
    throw Object.assign(new Error('Session expirée'), { httpStatus: 401 });
  }
  if (!res.ok) {
    return { finalized: false, uploadedChunks: [] };
  }
  const data = await res.json();
  return {
    finalized: Boolean(data?.finalized),
    key: typeof data?.key === 'string' ? data.key : undefined,
    uploadedChunks: Array.isArray(data?.uploadedChunks) ? data.uploadedChunks : [],
  };
}

async function runStage1UploadPhoto(item: HarvestOutboxItem): Promise<string | null> {
  if (!item.photoId) return null;
  if (item.photoStorageKey) return item.photoStorageKey;

  const photoRec = await getHarvestPhoto(item.photoId);
  if (!photoRec?.blob) {
    throw Object.assign(new Error('Photo locale introuvable dans IndexedDB'), { httpStatus: 422 });
  }

  const bytes = new Uint8Array(await photoRec.blob.arrayBuffer());
  const slices = splitPhotoIntoChunks(bytes, HARVEST_CHUNK_SIZE_BYTES);
  const uploadId = makeUploadId(item.clientId);

  await updateOutboxItem(item.clientId, {
    status: 'uploading_photo',
    uploadProgress: Math.max(5, item.uploadProgress || 0),
    lastError: null,
  });

  // Vérifier les morceaux déjà validés côté serveur en cas de reprise après coupure
  let serverUploaded = new Set<number>(item.uploadedChunks || []);
  if (slices.length > 1 || item.attempts > 0 || serverUploaded.size > 0) {
    try {
      const status = await fetchUploadedChunkStatus(uploadId);
      if (status.finalized && status.key) {
        await updateOutboxItem(item.clientId, {
          photoStorageKey: status.key,
          uploadedChunks: slices.map((s) => s.chunkIndex),
          uploadProgress: 80,
        });
        return status.key;
      }
      serverUploaded = new Set(status.uploadedChunks);
    } catch (err: any) {
      if (err?.httpStatus === 401) throw err;
    }
  }

  let finalKey: string | null = null;
  for (const slice of slices) {
    const isLast = slice.chunkIndex === slice.totalChunks - 1;
    // Note: si c'est le dernier morceau, on l'envoie pour finaliser l'assemblage même s'il faut
    // vérifier qu'il a déjà été fusionné (géré ci-dessus par status.finalized).
    if (!isLast && serverUploaded.has(slice.chunkIndex)) {
      continue;
    }

    const chunkHash = await computeSha256Hex(slice.bytes);
    const fd = new FormData();
    fd.append('uploadId', uploadId);
    fd.append('chunkIndex', String(slice.chunkIndex));
    fd.append('totalChunks', String(slice.totalChunks));
    fd.append('chunkHash', chunkHash);
    fd.append(
      'chunk',
      new Blob([slice.bytes.buffer as ArrayBuffer], { type: item.photoMime || 'image/webp' }),
      item.photoName || `${uploadId}.webp`
    );

    const res = await fetchWithTimeout(resolveApiUrl('/api/attachments/chunk'), {
      method: 'POST',
      headers: buildHeaders(),
      body: fd,
      credentials: 'include',
    });

    if (res.status === 401) {
      throw Object.assign(new Error('Session expirée pendant envoi photo'), { httpStatus: 401 });
    }
    if (res.status === 409 || res.status === 422 || res.status === 400) {
      const errBody = await res.json().catch(() => ({}));
      throw Object.assign(new Error(errBody?.message || errBody?.error || `HTTP ${res.status}`), {
        httpStatus: res.status,
      });
    }
    if (!res.ok) {
      throw Object.assign(new Error(`Échec chunk ${slice.chunkIndex + 1}/${slice.totalChunks} (HTTP ${res.status})`), {
        httpStatus: res.status,
      });
    }

    const resJson = await res.json().catch(() => ({}));
    serverUploaded.add(slice.chunkIndex);
    const pct = Math.min(80, Math.round(((slice.chunkIndex + 1) / slice.totalChunks) * 80));
    await updateOutboxItem(item.clientId, {
      uploadedChunks: Array.from(serverUploaded).sort((a, b) => a - b),
      uploadProgress: pct,
    });

    if (resJson?.key) {
      finalKey = String(resJson.key);
    }
  }

  if (!finalKey) {
    finalKey = uploadId;
  }

  await updateOutboxItem(item.clientId, {
    photoStorageKey: finalKey,
    uploadProgress: 85,
  });
  return finalKey;
}

async function runStage2CreateReport(
  item: HarvestOutboxItem,
  photoStorageKey: string | null
): Promise<{ id: number | null; activityNumber: string | null; createdAt: string | null }> {
  await updateOutboxItem(item.clientId, {
    status: 'sending_report',
    uploadProgress: 90,
    lastError: null,
  });

  const bodyPayload = {
    ...item.payload,
    ...(photoStorageKey
      ? {
          photoStorageKey,
          photoName: item.photoName,
          photoMime: item.photoMime,
          photoSha256: item.photoSha256,
        }
      : {}),
  };

  const res = await fetchWithTimeout(resolveApiUrl('/api/hunting-reports'), {
    method: 'POST',
    headers: buildHeaders({
      'Content-Type': 'application/json',
      'X-Idempotency-Key': item.clientId,
    }),
    body: JSON.stringify(bodyPayload),
    credentials: 'include',
  });

  if (res.status === 401) {
    throw Object.assign(new Error('Session expirée'), { httpStatus: 401 });
  }

  const data = await res.json().catch(() => ({}));
  if (res.status === 400 || res.status === 409 || res.status === 422) {
    throw Object.assign(new Error(data?.error || data?.message || `Conflit (${res.status})`), {
      httpStatus: res.status,
    });
  }
  if (!res.ok) {
    throw Object.assign(new Error(data?.error || data?.message || `Erreur serveur (${res.status})`), {
      httpStatus: res.status,
    });
  }

  return {
    id: data?.id ? Number(data.id) : null,
    activityNumber: typeof data?.activityNumber === 'string' ? data.activityNumber : null,
    createdAt: typeof data?.created_at === 'string' ? data.created_at : null,
  };
}

function scheduleNextRetry(items: HarvestOutboxItem[]) {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (workerState.authPaused) return;
  const now = Date.now();
  const nextAt = items
    .filter((i) => i.status === 'pending' && i.nextRetryAt && i.nextRetryAt > now)
    .reduce<number | null>((min, i) => (min === null || (i.nextRetryAt as number) < min ? (i.nextRetryAt as number) : min), null);

  if (nextAt !== null) {
    const delay = Math.max(500, nextAt - now);
    retryTimer = setTimeout(() => {
      void flushHarvestOutbox(false);
    }, delay);
  }
}

export async function flushHarvestOutbox(forceManual: boolean = false): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  if (workerState.isRunning) return;
  if (workerState.authPaused && !forceManual) return;
  if (forceManual) {
    workerState.authPaused = false;
  }

  workerState = {
    ...workerState,
    isRunning: true,
    activeClientId: null,
  };
  notifyWorkerListeners();

  try {
    const now = Date.now();
    const queue = (await listOutboxItems()).filter((item) => {
      if (item.status === 'synced' || item.status === 'conflict') return false;
      if (!forceManual && item.nextRetryAt && item.nextRetryAt > now) return false;
      return true;
    });

    for (const current of queue) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) break;
      if (workerState.authPaused) break;

      workerState = { ...workerState, activeClientId: current.clientId };
      notifyWorkerListeners();

      try {
        const photoStorageKey = await runStage1UploadPhoto(current);
        const serverResult = await runStage2CreateReport(current, photoStorageKey);
        const serverId = serverResult.id;

        await upsertSnapshotActivityAfterSync(current, serverResult);

        await updateOutboxItem(current.clientId, {
          status: 'synced',
          uploadProgress: 100,
          serverActivityId: serverId,
          nextRetryAt: null,
          conflictCode: null,
          lastError: null,
        });

        // Purge automatique de la photo haute résolution locale APRÈS confirmation serveur
        if (current.photoId) {
          await deleteHarvestPhoto(current.photoId);
        }

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('carnet-synced-item', { detail: { clientId: current.clientId, serverId } }));
        }
      } catch (err: any) {
        const status = Number(err?.httpStatus || 0);
        const errMessage = String(err?.message || 'Erreur réseau temporaire');
        const idleProgress = current.photoStorageKey ? 80 : 0;

        if (status === 401) {
          workerState.authPaused = true;
          await updateOutboxItem(current.clientId, {
            status: 'pending',
            uploadProgress: idleProgress,
            nextRetryAt: null,
            lastError: 'Authentification requise - reconnexion attendue',
          });
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('sessionExpired'));
          }
          break;
        }

        // Si la clé photo côté serveur a expiré/disparu, réinitialiser l'étape photo pour ré-upload propre
        if (
          (status === 400 || status === 404) &&
          current.photoStorageKey &&
          current.photoId &&
          /photo|chunk|introuvable|not found|expir/i.test(errMessage)
        ) {
          const nextAttempts = (current.attempts || 0) + 1;
          await updateOutboxItem(current.clientId, {
            status: 'pending',
            photoStorageKey: null,
            uploadedChunks: [],
            uploadProgress: 0,
            attempts: nextAttempts,
            nextRetryAt: Date.now() + computeBackoffDelayMs(nextAttempts),
            lastError: 'Photo à renvoyer - nouvelle tentative automatique',
          });
          continue;
        }

        if (status === 400 || status === 409 || status === 422) {
          // Conflit / validation métier : ne pas boucler à l'infini ni rester bloqué à 90 %
          await updateOutboxItem(current.clientId, {
            status: 'conflict',
            conflictCode: status,
            uploadProgress: 0,
            nextRetryAt: null,
            lastError: errMessage || 'Conflit métier à résoudre',
          });
          continue;
        }

        const nextAttempts = (current.attempts || 0) + 1;
        const delayMs = computeBackoffDelayMs(nextAttempts);
        await updateOutboxItem(current.clientId, {
          status: 'pending',
          uploadProgress: idleProgress,
          attempts: nextAttempts,
          nextRetryAt: Date.now() + delayMs,
          lastError: errMessage,
        });
      }
    }
  } finally {
    const remaining = await listOutboxItems().catch(() => []);
    workerState = {
      ...workerState,
      isRunning: false,
      activeClientId: null,
      lastFlushAt: Date.now(),
    };
    notifyWorkerListeners();
    scheduleNextRetry(remaining);
  }
}

export function resumeOutboxAfterAuth() {
  workerState.authPaused = false;
  notifyWorkerListeners();
  void flushHarvestOutbox(true);
}

/** Initialise les déclencheurs automatiques (online, retour au premier plan, Capacitor App optionnel). */
export function startHarvestOutboxWorker(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  registerOutboxFlushScheduler(() => {
    void flushHarvestOutbox(false);
  });

  window.addEventListener('online', () => {
    void flushHarvestOutbox(false);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void flushHarvestOutbox(false);
    }
  });

  window.addEventListener('carnet-auth-resumed', () => {
    resumeOutboxAfterAuth();
  });

  // Support optionnel Capacitor App sans plugin natif obligatoire (100 % compatible OTA)
  try {
    const Capacitor = (window as any)?.Capacitor;
    if (Capacitor?.isPluginAvailable?.('App') && Capacitor?.Plugins?.App?.addListener) {
      Capacitor.Plugins.App.addListener('appStateChange', (state: { isActive?: boolean }) => {
        if (state?.isActive) {
          void flushHarvestOutbox(false);
        }
      });
    }
  } catch {}

  // Récupérer les tâches éventuellement interrompues en plein envoi (onglet/app fermé) puis flush
  void (async () => {
    try {
      const staleItems = await listOutboxItems();
      for (const item of staleItems) {
        if (item.status === 'uploading_photo' || item.status === 'sending_report') {
          await updateOutboxItem(item.clientId, {
            status: 'pending',
            uploadProgress: item.photoStorageKey ? 80 : 0,
            nextRetryAt: null,
          });
        }
      }
    } catch {}
    if (navigator.onLine) {
      setTimeout(() => {
        void flushHarvestOutbox(false);
      }, 1000);
    }
  })();
}
