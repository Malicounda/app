import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { resolveApiUrl } from '@/utils/environment';
import {
  CARNET_OFFLINE_EVENT,
  checkStorageQuota,
  getCarnetSnapshot,
  isCarnetSnapshotFresh,
  listOutboxItems,
  saveCarnetSnapshot,
  type CarnetSnapshot,
} from '@/lib/carnetOfflineDb';
import {
  CARNET_OFFLINE_TTL_MS,
  assignDenseSequenceNumbers,
  mergeActivitiesWithOutbox,
  mergeDeltaActivityLists,
  type HarvestOutboxItem,
  type StorageQuotaReport,
} from '../../../shared/carnetOfflineHelpers';

function readAuthToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem('token') || sessionStorage.getItem('token') || '';
  } catch {
    return '';
  }
}

async function fetchJsonWithEtag(
  endpoint: string,
  etag?: string | null
): Promise<{ status: number; etag: string | null; data: any | null }> {
  const token = readAuthToken();
  const headers: Record<string, string> = {
    'X-Requested-With': 'fetch',
    Accept: 'application/json',
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (etag) headers['If-None-Match'] = etag;

  const response = await fetch(resolveApiUrl(endpoint), {
    method: 'GET',
    headers,
    credentials: 'include',
  });

  if (response.status === 401) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('sessionExpired'));
    }
    return { status: 401, etag: null, data: null };
  }

  const nextEtag = response.headers.get('etag');
  if (response.status === 304) {
    return { status: 304, etag: nextEtag || etag || null, data: null };
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const data = await response.json();
  return { status: response.status, etag: nextEtag, data };
}

export function useCarnetOffline() {
  const { user } = useAuth();
  const userId = user?.id ? Number(user.id) : 0;
  const isCarnetRole = user?.role === 'hunter' || user?.role === 'hunting-guide';

  const [snapshot, setSnapshot] = useState<CarnetSnapshot | null>(null);
  const [outboxItems, setOutboxItems] = useState<HarvestOutboxItem[]>([]);
  const [quotaReport, setQuotaReport] = useState<StorageQuotaReport | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isBackgroundSyncing, setIsBackgroundSyncing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [openDurationMs, setOpenDurationMs] = useState<number | null>(null);
  const syncingRef = useRef(false);

  const reloadLocalState = useCallback(async () => {
    if (!userId || !isCarnetRole) return null;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const [localSnap, localOutbox, quota] = await Promise.all([
      getCarnetSnapshot(userId),
      listOutboxItems(userId),
      checkStorageQuota(),
    ]);
    setSnapshot(localSnap);
    setOutboxItems(localOutbox);
    setQuotaReport(quota);
    setIsHydrated(true);
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    setOpenDurationMs((prev) => (prev === null ? Math.round((t1 - t0) * 10) / 10 : prev));
    return localSnap;
  }, [userId, isCarnetRole]);

  const refreshCarnet = useCallback(
    async (forceBootstrap: boolean = false) => {
      if (!userId || !isCarnetRole) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (syncingRef.current) return;

      syncingRef.current = true;
      setIsBackgroundSyncing(true);
      try {
        const currentSnap = await getCarnetSnapshot(userId);
        const canDeltaSync =
          !forceBootstrap &&
          currentSnap &&
          isCarnetSnapshotFresh(currentSnap, CARNET_OFFLINE_TTL_MS) &&
          Boolean(currentSnap.lastSyncAt);

        if (canDeltaSync && currentSnap?.lastSyncAt) {
          const knownCountParam =
            typeof currentSnap.totalActivitiesCount === 'number'
              ? `&knownCount=${encodeURIComponent(String(currentSnap.totalActivitiesCount))}`
              : '';
          const res = await fetchJsonWithEtag(
            `/api/carnet/sync?since=${encodeURIComponent(currentSnap.lastSyncAt)}&limit=20${knownCountParam}`,
            currentSnap.syncEtag
          );

          if (res.data?.mode === 'bootstrap_required') {
            // Des suppressions dures ont été détectées côté serveur : recharger le snapshot complet léger
          } else if (res.status === 304 || (res.data && res.data.changed === false)) {
            const refreshed = await saveCarnetSnapshot({
              ...currentSnap,
              lastSyncAt: res.data?.serverTime || new Date().toISOString(),
              syncEtag: res.etag || currentSnap.syncEtag || null,
            });
            setSnapshot(refreshed);
            return;
          } else if (res.data && res.data.changed) {
            const liveKeys = Array.isArray(res.data.liveActivityKeys)
              ? res.data.liveActivityKeys
              : null;
            const sequenceOverrides =
              res.data.sequenceOverrides && typeof res.data.sequenceOverrides === 'object'
                ? res.data.sequenceOverrides
                : null;
            const serverTotal =
              typeof res.data.totalActivitiesCount === 'number'
                ? res.data.totalActivitiesCount
                : typeof res.data.activitiesCount === 'number'
                  ? res.data.activitiesCount
                  : currentSnap.totalActivitiesCount;
            const mergedActivities = mergeDeltaActivityLists(
              currentSnap.activities || [],
              Array.isArray(res.data.deltaActivities) ? res.data.deltaActivities : [],
              {
                liveKeys,
                sequenceOverrides,
                renumberAll:
                  typeof serverTotal === 'number' &&
                  serverTotal > 0 &&
                  !Boolean(res.data.hasMore) &&
                  (!liveKeys || liveKeys.length <= Math.max(20, (currentSnap.activities || []).length)),
              }
            );
            const nextTotal =
              typeof serverTotal === 'number' ? serverTotal : mergedActivities.length;
            const nextHasMore = mergedActivities.length < nextTotal;
            const updatedSnap = await saveCarnetSnapshot({
              ...currentSnap,
              activities: mergedActivities,
              totalActivitiesCount: nextTotal,
              hasMore: nextHasMore,
              nextCursor: nextHasMore ? (currentSnap.nextCursor ?? res.data.nextCursor ?? null) : null,
              permits: Array.isArray(res.data.permits) ? res.data.permits : currentSnap.permits,
              species: Array.isArray(res.data.species) ? res.data.species : currentSnap.species,
              speciesVersion: res.data.speciesVersion || currentSnap.speciesVersion,
              taxes: Array.isArray(res.data.deltaTaxes)
                ? mergeDeltaTaxes(currentSnap.taxes || [], res.data.deltaTaxes)
                : currentSnap.taxes,
              lastSyncAt: res.data.serverTime || new Date().toISOString(),
              syncEtag: res.etag || null,
            });
            setSnapshot(updatedSnap);
            return;
          }
        }

        // Bootstrap complet léger (?includePhotos=false inclus)
        const bootRes = await fetchJsonWithEtag(
          '/api/carnet/bootstrap?limit=20',
          forceBootstrap ? null : currentSnap?.bootstrapEtag
        );
        if (bootRes.status === 304 && currentSnap) {
          const touched = await saveCarnetSnapshot({
            ...currentSnap,
            bootstrapEtag: bootRes.etag || currentSnap.bootstrapEtag || null,
          });
          setSnapshot(touched);
          return;
        }
        if (bootRes.data) {
          const nextSnap = await saveCarnetSnapshot({
            userId,
            role: bootRes.data.role === 'hunting-guide' ? 'hunting-guide' : 'hunter',
            hunterId: bootRes.data.hunterId ?? null,
            guideId: bootRes.data.guideId ?? null,
            associatedHunters: Array.isArray(bootRes.data.associatedHunters)
              ? bootRes.data.associatedHunters
              : [],
            permits: Array.isArray(bootRes.data.permits) ? bootRes.data.permits : [],
            permitsByHunter: bootRes.data.permitsByHunter || {},
            permitCategories: Array.isArray(bootRes.data.permitCategories)
              ? bootRes.data.permitCategories
              : [],
            species: Array.isArray(bootRes.data.species) ? bootRes.data.species : [],
            speciesVersion: bootRes.data.speciesVersion ?? null,
            taxes: Array.isArray(bootRes.data.taxes) ? bootRes.data.taxes : [],
            activities: Array.isArray(bootRes.data.activities) ? bootRes.data.activities : [],
            totalActivitiesCount:
              typeof bootRes.data.totalActivitiesCount === 'number'
                ? bootRes.data.totalActivitiesCount
                : Array.isArray(bootRes.data.activities)
                  ? bootRes.data.activities.length
                  : 0,
            nextCursor: bootRes.data.nextCursor ?? null,
            hasMore: Boolean(bootRes.data.hasMore),
            lastSyncAt: bootRes.data.serverTime || new Date().toISOString(),
            bootstrapEtag: bootRes.etag || null,
            syncEtag: null,
          });
          setSnapshot(nextSnap);
        }
      } catch (err) {
        console.warn('[useCarnetOffline] Rafraîchissement arrière-plan ignoré:', err);
      } finally {
        syncingRef.current = false;
        setIsBackgroundSyncing(false);
        const quota = await checkStorageQuota();
        setQuotaReport(quota);
      }
    },
    [userId, isCarnetRole]
  );

  const loadMoreHistory = useCallback(async () => {
    if (!snapshot?.hasMore || !snapshot.nextCursor || isLoadingMore) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    setIsLoadingMore(true);
    try {
      const res = await fetchJsonWithEtag(
        `/api/carnet/sync?cursor=${encodeURIComponent(snapshot.nextCursor)}&limit=20`
      );
      if (res.data) {
        const merged = mergeDeltaActivityLists(
          snapshot.activities || [],
          Array.isArray(res.data.deltaActivities) ? res.data.deltaActivities : [],
          { renumberAll: !Boolean(res.data.hasMore) }
        );
        const updated = await saveCarnetSnapshot({
          ...snapshot,
          activities: merged,
          totalActivitiesCount:
            typeof res.data.totalActivitiesCount === 'number'
              ? res.data.totalActivitiesCount
              : Math.max(snapshot.totalActivitiesCount || 0, merged.length),
          nextCursor: res.data.nextCursor ?? null,
          hasMore: Boolean(res.data.hasMore),
        });
        setSnapshot(updated);
      }
    } catch (err) {
      console.warn('[useCarnetOffline] Chargement page curseur impossible:', err);
    } finally {
      setIsLoadingMore(false);
    }
  }, [snapshot, isLoadingMore]);

  useEffect(() => {
    if (!userId || !isCarnetRole) return;
    let cancelled = false;
    (async () => {
      await reloadLocalState();
      if (!cancelled) {
        void refreshCarnet(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, isCarnetRole, reloadLocalState, refreshCarnet]);

  useEffect(() => {
    if (!userId || !isCarnetRole || typeof window === 'undefined') return;
    const onOfflineEvent = () => {
      void reloadLocalState();
    };
    const onOnline = () => {
      void refreshCarnet(false);
    };
    const onSocketCarnetUpdated = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      // Sur suppression, modification ou validation (ex: photo changée), forcer un bootstrap complet
      // car le delta ?since= se base sur created_at qui reste inchangé lors d'une mise à jour.
      const forceFull =
        detail?.action === 'deleted' ||
        detail?.action === 'updated' ||
        detail?.action === 'approved' ||
        detail?.action === 'rejected';
      void refreshCarnet(forceFull);
    };
    const onManualRefresh = () => {
      void refreshCarnet(true);
    };
    window.addEventListener(CARNET_OFFLINE_EVENT, onOfflineEvent);
    window.addEventListener('online', onOnline);
    window.addEventListener('carnet-socket-updated', onSocketCarnetUpdated);
    window.addEventListener('carnet-synced-item', onSocketCarnetUpdated);
    window.addEventListener('scodi:manual-refresh', onManualRefresh);
    return () => {
      window.removeEventListener(CARNET_OFFLINE_EVENT, onOfflineEvent);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('carnet-socket-updated', onSocketCarnetUpdated);
      window.removeEventListener('carnet-synced-item', onSocketCarnetUpdated);
      window.removeEventListener('scodi:manual-refresh', onManualRefresh);
    };
  }, [userId, isCarnetRole, reloadLocalState, refreshCarnet]);

  const mergedActivities = useMemo(() => {
    const rawServer = snapshot?.activities || [];
    const normalized = snapshot?.hasMore
      ? rawServer
      : assignDenseSequenceNumbers(rawServer);
    return mergeActivitiesWithOutbox(normalized, outboxItems);
  }, [snapshot?.activities, snapshot?.hasMore, outboxItems]);

  const pendingItems = useMemo(
    () => outboxItems.filter((i) => i.status !== 'synced'),
    [outboxItems]
  );
  const conflictItems = useMemo(
    () => outboxItems.filter((i) => i.status === 'conflict'),
    [outboxItems]
  );

  return {
    snapshot,
    outboxItems,
    pendingItems,
    conflictItems,
    pendingCount: pendingItems.length,
    conflictCount: conflictItems.length,
    mergedActivities,
    totalActivitiesCount: Math.max(snapshot?.totalActivitiesCount || 0, (snapshot?.activities || []).length),
    quotaReport,
    isHydrated,
    isBackgroundSyncing,
    isLoadingMore,
    hasMore: Boolean(snapshot?.hasMore),
    openDurationMs,
    reloadLocalState,
    refreshCarnet,
    loadMoreHistory,
  };
}

function mergeDeltaTaxes(existing: any[], incoming: any[]): any[] {
  const byId = new Map<number, any>();
  for (const t of existing) {
    if (t?.id) byId.set(Number(t.id), t);
  }
  for (const t of incoming) {
    if (t?.id) byId.set(Number(t.id), t);
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b?.createdAt || 0).getTime() - new Date(a?.createdAt || 0).getTime()
  );
}
