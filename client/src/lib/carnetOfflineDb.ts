/**
 * Couche IndexedDB Offline-First dédiée au Carnet de prélèvements (Lot 2).
 * Utilise DatabaseManager.getDB() sur `permis-chasse-offline-db` (schéma v7) :
 * - `carnet_cache` : permis, référentiel espèces léger, quotas, prélèvements (TTL 7 jours)
 * - `harvest_outbox` : file d'attente 2 étapes (UPLOAD_HARVEST_PHOTO -> CREATE_HARVEST_REPORT)
 * - `harvest_photos` : Blobs compressés en attente + cache vignettes borné à 50 Mo (LRU)
 */

import { DatabaseManager } from './pwaUtils';
import {
  CARNET_OFFLINE_TTL_MS,
  THUMB_CACHE_MAX_BYTES,
  evaluateStorageQuota,
  mergeDeltaActivityLists,
  selectLruEvictions,
  type HarvestOutboxItem,
  type StorageQuotaReport,
} from '../../../shared/carnetOfflineHelpers';

const STORE_CARNET_CACHE = 'carnet_cache';
const STORE_HARVEST_OUTBOX = 'harvest_outbox';
const STORE_HARVEST_PHOTOS = 'harvest_photos';

export const CARNET_OFFLINE_EVENT = 'carnet-offline-updated';

export interface CarnetSnapshot {
  key: string; // `carnet:${userId}`
  userId: number;
  role: 'hunter' | 'hunting-guide';
  hunterId: number | null;
  guideId: number | null;
  associatedHunters?: any[];
  permits: any[];
  permitsByHunter?: Record<number, any[]>;
  permitCategories: any[];
  species: any[];
  speciesVersion: string | null;
  taxes: any[];
  activities: any[];
  totalActivitiesCount?: number;
  quotasSummary?: any;
  nextCursor: string | null;
  hasMore: boolean;
  lastSyncAt: string | null;
  bootstrapEtag?: string | null;
  syncEtag?: string | null;
  updatedAt: number;
}

export type HarvestPhotoKind = 'outbox_pending' | 'thumb_cache';

export interface HarvestPhotoRecord {
  id: string;
  clientId: string | null;
  kind: HarvestPhotoKind;
  url: string | null;
  blob: Blob;
  mime: string;
  sizeBytes: number;
  sha256: string | null;
  createdAt: number;
  lastAccessedAt: number;
}

function notifyCarnetOfflineChange(detail?: Record<string, any>) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CARNET_OFFLINE_EVENT, { detail }));
  }
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await DatabaseManager.getDB();
  if (!db.objectStoreNames.contains(storeName)) {
    throw new Error(`IndexedDB store "${storeName}" introuvable (migration v7 requise)`);
  }
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction([storeName], mode);
    const store = tx.objectStore(storeName);
    const req = operation(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error(`Erreur IDB sur ${storeName}`));
  });
}

async function clearStore(storeName: string): Promise<void> {
  const db = await DatabaseManager.getDB();
  if (!db.objectStoreNames.contains(storeName)) return;
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction([storeName], 'readwrite');
    const req = tx.objectStore(storeName).clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error(`Erreur purge IDB ${storeName}`));
  });
}

// ---------- Snapshot Carnet (7 jours hors-ligne) ----------

export function getCarnetSnapshotKey(userId: number): string {
  return `carnet:${userId}`;
}

export async function getCarnetSnapshot(userId: number): Promise<CarnetSnapshot | null> {
  if (!userId) return null;
  try {
    const record = await withStore<CarnetSnapshot | undefined>(
      STORE_CARNET_CACHE,
      'readonly',
      (store) => store.get(getCarnetSnapshotKey(userId))
    );
    return record || null;
  } catch (err) {
    console.warn('[carnetOfflineDb] Lecture snapshot impossible:', err);
    return null;
  }
}

export function isCarnetSnapshotFresh(
  snapshot: CarnetSnapshot | null,
  ttlMs: number = CARNET_OFFLINE_TTL_MS
): boolean {
  if (!snapshot || !snapshot.updatedAt) return false;
  return Date.now() - snapshot.updatedAt <= ttlMs;
}

export async function saveCarnetSnapshot(
  snapshot: Omit<CarnetSnapshot, 'key' | 'updatedAt'> & { updatedAt?: number }
): Promise<CarnetSnapshot> {
  const entry: CarnetSnapshot = {
    ...snapshot,
    key: getCarnetSnapshotKey(snapshot.userId),
    updatedAt: snapshot.updatedAt ?? Date.now(),
  };
  await withStore(STORE_CARNET_CACHE, 'readwrite', (store) => store.put(entry));
  notifyCarnetOfflineChange({ scope: 'snapshot', userId: snapshot.userId });
  return entry;
}

/**
 * Inscrit immédiatement dans `carnet_cache` la ligne confirmée par le serveur après envoi
 * réussi de l'outbox, pour éviter toute disparition transitoire dans "Mes Prélèvements".
 */
export async function upsertSnapshotActivityAfterSync(
  item: HarvestOutboxItem,
  serverResult: { id: number | null; activityNumber?: string | null; createdAt?: string | null }
): Promise<void> {
  if (!serverResult?.id || !item.userId) return;
  try {
    const p = item.payload || {};
    const isGuideDecl = Boolean(item.guideId);
    const sourceType = isGuideDecl ? 'guide_declaration' : 'direct_declaration';
    const isValidated = !isGuideDecl;
    const status = isGuideDecl ? 'pending' : 'approved';
    const coordsStr = typeof p.coordinates === 'string' ? p.coordinates : '';
    const [rawLat, rawLon] = coordsStr ? coordsStr.split(',').map((s: string) => parseFloat(s.trim())) : [NaN, NaN];
    const hasPhoto = Boolean(item.photoId || item.photoStorageKey);

    if (hasPhoto && item.photoId) {
      const localRec = await getHarvestPhoto(item.photoId);
      if (localRec?.blob) {
        const photoUrl = `/api/hunting-activities/${serverResult.id}/photo?source_type=${encodeURIComponent(
          sourceType
        )}&status=${encodeURIComponent(status)}&is_validated=${isValidated ? 'true' : 'false'}`;
        await saveThumbCachePhoto({
          id: `thumb:${photoUrl}`,
          url: photoUrl,
          blob: localRec.blob,
          mime: localRec.mime || item.photoMime || 'image/webp',
        }).catch(() => {});
      }
    }

    const existingSnap = await getCarnetSnapshot(item.userId);
    if (!existingSnap) return;

    const syncedRow = {
      id: Number(serverResult.id),
      source_id: Number(serverResult.id),
      source_type: sourceType,
      hunter_id: item.hunterId,
      guide_id: item.guideId ?? undefined,
      permit_number: p.permitNumber || '',
      species_id: p.speciesId || 'custom',
      species_name: p.nom_espece || (p.speciesId === 'custom' ? 'Espèce déclarée' : 'Espèce déclarée'),
      scientific_name: p.nom_scientifique || null,
      sex: p.sex || 'Inconnu',
      quantity: Number(p.quantity || 1),
      location: p.location || (coordsStr ? `GPS: ${coordsStr}` : ''),
      lat: Number.isFinite(rawLat) ? rawLat : null,
      lon: Number.isFinite(rawLon) ? rawLon : null,
      hunting_date: serverResult.createdAt || p.date || new Date(item.createdAt).toISOString(),
      created_at: serverResult.createdAt || p.date || new Date(item.createdAt).toISOString(),
      photo_data: hasPhoto,
      photo_mime: item.photoMime || null,
      photo_name: item.photoName || null,
      activity_number: serverResult.activityNumber || null,
      status,
      is_validated_activity: isValidated,
      is_guide_declaration: isGuideDecl,
    };

    const merged = mergeDeltaActivityLists(existingSnap.activities || [], [syncedRow]);
    await saveCarnetSnapshot({
      ...existingSnap,
      activities: merged,
    });
  } catch (err) {
    console.warn('[carnetOfflineDb] upsertSnapshotActivityAfterSync ignoré:', err);
  }
}

// ---------- Outbox prélèvements ----------

export async function listOutboxItems(userId?: number): Promise<HarvestOutboxItem[]> {
  try {
    const all = await withStore<HarvestOutboxItem[]>(
      STORE_HARVEST_OUTBOX,
      'readonly',
      (store) => store.getAll()
    );
    const list = Array.isArray(all) ? all : [];
    const filtered = typeof userId === 'number' ? list.filter((i) => i.userId === userId) : list;
    return filtered.sort((a, b) => a.createdAt - b.createdAt);
  } catch (err) {
    console.warn('[carnetOfflineDb] Lecture outbox impossible:', err);
    return [];
  }
}

export async function getOutboxItem(clientId: string): Promise<HarvestOutboxItem | null> {
  try {
    const item = await withStore<HarvestOutboxItem | undefined>(
      STORE_HARVEST_OUTBOX,
      'readonly',
      (store) => store.get(clientId)
    );
    return item || null;
  } catch {
    return null;
  }
}

export async function putOutboxItem(item: HarvestOutboxItem): Promise<void> {
  await withStore(STORE_HARVEST_OUTBOX, 'readwrite', (store) => store.put(item));
  notifyCarnetOfflineChange({ scope: 'outbox', clientId: item.clientId, status: item.status });
}

export async function updateOutboxItem(
  clientId: string,
  patch: Partial<HarvestOutboxItem>
): Promise<HarvestOutboxItem | null> {
  const existing = await getOutboxItem(clientId);
  if (!existing) return null;
  const updated: HarvestOutboxItem = {
    ...existing,
    ...patch,
    updatedAt: Date.now(),
  };
  await putOutboxItem(updated);
  return updated;
}

export async function deleteOutboxItem(clientId: string, alsoDeletePhoto = true): Promise<void> {
  const existing = await getOutboxItem(clientId);
  await withStore(STORE_HARVEST_OUTBOX, 'readwrite', (store) => store.delete(clientId));
  if (alsoDeletePhoto && existing?.photoId) {
    await deleteHarvestPhoto(existing.photoId).catch(() => {});
  }
  notifyCarnetOfflineChange({ scope: 'outbox_deleted', clientId });
}

export async function getPendingHarvestCount(userId?: number): Promise<number> {
  const items = await listOutboxItems(userId);
  return items.filter((item) => item.status !== 'synced').length;
}

// ---------- Stockage photos locales + cache vignettes LRU 50 Mo ----------

export function buildPendingPhotoId(clientId: string): string {
  return `outbox:${clientId}`;
}

export async function savePendingHarvestPhoto(params: {
  clientId: string;
  blob: Blob;
  mime: string;
  sha256: string | null;
}): Promise<HarvestPhotoRecord> {
  const now = Date.now();
  const record: HarvestPhotoRecord = {
    id: buildPendingPhotoId(params.clientId),
    clientId: params.clientId,
    kind: 'outbox_pending',
    url: null,
    blob: params.blob,
    mime: params.mime || params.blob.type || 'image/webp',
    sizeBytes: params.blob.size,
    sha256: params.sha256,
    createdAt: now,
    lastAccessedAt: now,
  };
  await withStore(STORE_HARVEST_PHOTOS, 'readwrite', (store) => store.put(record));
  return record;
}

export async function getHarvestPhoto(id: string): Promise<HarvestPhotoRecord | null> {
  try {
    const rec = await withStore<HarvestPhotoRecord | undefined>(
      STORE_HARVEST_PHOTOS,
      'readonly',
      (store) => store.get(id)
    );
    if (!rec) return null;
    if (rec.kind === 'thumb_cache') {
      // Mettre à jour lastAccessedAt sans bloquer la lecture
      const touched: HarvestPhotoRecord = { ...rec, lastAccessedAt: Date.now() };
      void withStore(STORE_HARVEST_PHOTOS, 'readwrite', (store) => store.put(touched)).catch(() => {});
    }
    return rec;
  } catch {
    return null;
  }
}

export async function deleteHarvestPhoto(id: string): Promise<void> {
  try {
    await withStore(STORE_HARVEST_PHOTOS, 'readwrite', (store) => store.delete(id));
  } catch (err) {
    console.warn('[carnetOfflineDb] Suppression photo impossible:', err);
  }
}

export async function saveThumbCachePhoto(params: {
  id: string;
  url: string;
  blob: Blob;
  mime: string;
}): Promise<void> {
  const now = Date.now();
  const record: HarvestPhotoRecord = {
    id: params.id,
    clientId: null,
    kind: 'thumb_cache',
    url: params.url,
    blob: params.blob,
    mime: params.mime || params.blob.type || 'image/jpeg',
    sizeBytes: params.blob.size,
    sha256: null,
    createdAt: now,
    lastAccessedAt: now,
  };
  await withStore(STORE_HARVEST_PHOTOS, 'readwrite', (store) => store.put(record));
  await enforceThumbCacheCap(THUMB_CACHE_MAX_BYTES);
}

export async function enforceThumbCacheCap(
  maxBytes: number = THUMB_CACHE_MAX_BYTES
): Promise<number> {
  try {
    const all = await withStore<HarvestPhotoRecord[]>(
      STORE_HARVEST_PHOTOS,
      'readonly',
      (store) => store.getAll()
    );
    const thumbs = (all || []).filter((p) => p.kind === 'thumb_cache');
    const toDelete = selectLruEvictions(
      thumbs.map((t) => ({
        id: t.id,
        sizeBytes: t.sizeBytes || (t.blob?.size ?? 0),
        lastAccessedAt: t.lastAccessedAt || t.createdAt || 0,
      })),
      maxBytes
    );
    for (const id of toDelete) {
      await deleteHarvestPhoto(id);
    }
    return toDelete.length;
  } catch (err) {
    console.warn('[carnetOfflineDb] Purge LRU vignettes échouée:', err);
    return 0;
  }
}

// ---------- Surveillance quota stockage (alerte 80 %) ----------

export async function checkStorageQuota(): Promise<StorageQuotaReport> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return evaluateStorageQuota(0, 0);
    }
    const { usage, quota } = await navigator.storage.estimate();
    return evaluateStorageQuota(usage, quota);
  } catch {
    return evaluateStorageQuota(0, 0);
  }
}

// ---------- Nettoyage sécurité au logout / changement de compte ----------

export async function wipeCarnetOfflineData(): Promise<void> {
  await Promise.all([
    clearStore(STORE_CARNET_CACHE),
    clearStore(STORE_HARVEST_OUTBOX),
    clearStore(STORE_HARVEST_PHOTOS),
  ]);

  // Nettoyer aussi les éventuelles réponses sensibles /api/attachments ou /api/carnet du Cache API
  if (typeof caches !== 'undefined') {
    try {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        for (const req of requests) {
          const url = req.url || '';
          if (
            url.includes('/api/attachments') ||
            url.includes('/api/carnet') ||
            url.includes('/api/hunting-reports') ||
            url.includes('/api/hunting-activities') ||
            url.includes('/api/messages')
          ) {
            await cache.delete(req);
          }
        }
      }
    } catch (err) {
      console.warn('[carnetOfflineDb] Purge Cache API partielle:', err);
    }
  }

  notifyCarnetOfflineChange({ scope: 'wiped' });
}
