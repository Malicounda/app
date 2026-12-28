/**
 * Logique pure du module Carnet Offline-First (partagée Web/APK + tests Jest).
 * - Autonomie hors-ligne : 7 jours
 * - Alerte quota stockage : 80 %
 * - Plafond cache vignettes : 50 Mo (LRU)
 * - Backoff exponentiel outbox : 2s, 4s, 8s ... max 5 min avec jitter ±20%
 */

export const CARNET_OFFLINE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 jours
export const STORAGE_QUOTA_WARNING_RATIO = 0.8; // Alerte à 80 %
export const THUMB_CACHE_MAX_BYTES = 50 * 1024 * 1024; // 50 Mo max

export const OUTBOX_BACKOFF_BASE_MS = 2_000;
export const OUTBOX_BACKOFF_MAX_MS = 5 * 60 * 1000; // 5 minutes max

export type HarvestSyncStatus =
  | 'pending'
  | 'uploading_photo'
  | 'sending_report'
  | 'synced'
  | 'conflict'
  | 'error';

export interface HarvestOutboxItem {
  clientId: string; // UUID v4 utilisé comme X-Idempotency-Key
  userId: number;
  role: 'hunter' | 'hunting-guide';
  hunterId: number | null;
  guideId: number | null;
  status: HarvestSyncStatus;
  payload: Record<string, any>;
  photoId: string | null;
  photoName: string | null;
  photoMime: string | null;
  photoSizeBytes: number;
  photoSha256: string | null;
  photoStorageKey: string | null;
  uploadedChunks: number[];
  uploadProgress: number; // 0..100
  attempts: number;
  nextRetryAt: number | null;
  lastError: string | null;
  conflictCode: number | null; // 409 | 422
  serverActivityId: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface StorageQuotaReport {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  usageRatio: number;
  usagePercent: number;
  isWarning: boolean; // >= 80%
  isCritical: boolean; // >= 95%
}

export function evaluateStorageQuota(
  usageBytes?: number | null,
  quotaBytes?: number | null
): StorageQuotaReport {
  const usage = Math.max(0, Number(usageBytes || 0));
  const quota = Math.max(0, Number(quotaBytes || 0));
  if (!Number.isFinite(quota) || quota <= 0) {
    return {
      supported: false,
      usageBytes: usage,
      quotaBytes: 0,
      usageRatio: 0,
      usagePercent: 0,
      isWarning: false,
      isCritical: false,
    };
  }
  const ratio = Math.min(1, usage / quota);
  return {
    supported: true,
    usageBytes: usage,
    quotaBytes: quota,
    usageRatio: ratio,
    usagePercent: Math.round(ratio * 100),
    isWarning: ratio >= STORAGE_QUOTA_WARNING_RATIO,
    isCritical: ratio >= 0.95,
  };
}

/**
 * Calcule le délai de retry en backoff exponentiel (2s, 4s, 8s ... max 5 min) avec jitter ±20 %.
 */
export function computeBackoffDelayMs(
  attempt: number,
  randomFn: () => number = Math.random
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const exp = Math.min(OUTBOX_BACKOFF_MAX_MS, OUTBOX_BACKOFF_BASE_MS * Math.pow(2, safeAttempt - 1));
  const jitterFactor = 0.8 + randomFn() * 0.4; // [0.8, 1.2]
  return Math.min(OUTBOX_BACKOFF_MAX_MS, Math.round(exp * jitterFactor));
}

export interface LruThumbEntry {
  id: string;
  sizeBytes: number;
  lastAccessedAt: number;
}

/** Retourne les IDs des vignettes les plus anciennes à purger pour rester <= maxBytes. */
export function selectLruEvictions(
  entries: LruThumbEntry[],
  maxBytes: number = THUMB_CACHE_MAX_BYTES
): string[] {
  let total = entries.reduce((sum, e) => sum + Math.max(0, Number(e.sizeBytes || 0)), 0);
  if (total <= maxBytes) return [];

  const sortedOldestFirst = [...entries].sort(
    (a, b) => Number(a.lastAccessedAt || 0) - Number(b.lastAccessedAt || 0)
  );
  const toDelete: string[] = [];
  for (const item of sortedOldestFirst) {
    if (total <= maxBytes) break;
    toDelete.push(item.id);
    total -= Math.max(0, Number(item.sizeBytes || 0));
  }
  return toDelete;
}

/**
 * Fusionne les prélèvements serveur avec les tâches locales en attente/conflit de l'outbox,
 * sans doublon et en conservant les éléments locaux non confirmés en tête de liste.
 */
export function mergeActivitiesWithOutbox(
  serverActivities: any[],
  outboxItems: HarvestOutboxItem[]
): any[] {
  const serverList = Array.isArray(serverActivities) ? serverActivities : [];
  const syncedServerIds = new Set<number>();
  for (const act of serverList) {
    const idNum = Number(act?.id);
    if (Number.isFinite(idNum) && idNum > 0) syncedServerIds.add(idNum);
  }

  const optimisticEntries = (Array.isArray(outboxItems) ? outboxItems : [])
    .filter((item) => {
      if (item.status === 'synced') {
        // Si le serveur a déjà renvoyé l'activité, ne pas la dupliquer
        if (item.serverActivityId && syncedServerIds.has(item.serverActivityId)) {
          return false;
        }
      }
      return item.status !== 'synced';
    })
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((item) => {
      const p = item.payload || {};
      const coordsStr = String(p.coordinates || '');
      const [latStr, lonStr] = coordsStr.split(',');
      const lat = latStr ? Number.parseFloat(latStr.trim()) : null;
      const lon = lonStr ? Number.parseFloat(lonStr.trim()) : null;
      return {
        id: `local:${item.clientId}`,
        clientId: item.clientId,
        isOptimistic: true,
        syncStatus: item.status,
        uploadProgress: item.uploadProgress,
        syncError: item.lastError,
        conflictCode: item.conflictCode,
        localPhotoId: item.photoId,
        source_type: item.guideId ? 'guide_declaration' : 'direct_declaration',
        hunter_id: item.hunterId,
        permit_number: p.permitNumber || '',
        species_id: p.speciesId || 'custom',
        species_name: p.nom_espece || (p.speciesId === 'custom' ? 'Espèce non listée' : 'Espèce déclarée'),
        scientific_name: p.nom_scientifique || null,
        sex: p.sex || 'Inconnu',
        quantity: Number(p.quantity || 1),
        location: p.location || (coordsStr ? `GPS: ${coordsStr}` : ''),
        lat: Number.isFinite(lat as number) ? lat : null,
        lon: Number.isFinite(lon as number) ? lon : null,
        hunting_date: p.date || new Date(item.createdAt).toISOString(),
        created_at: p.date || new Date(item.createdAt).toISOString(),
        photo_data: Boolean(item.photoId),
        status: item.status === 'conflict' ? 'conflict' : 'pending',
        is_validated_activity: false,
        is_guide_declaration: Boolean(item.guideId),
      };
    });

  return [...optimisticEntries, ...serverList];
}

export interface ActivityCursorPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
}

export function getCarnetActivityKey(row: Record<string, any> | null | undefined): string {
  const src = String(row?.source_type || row?.sourceType || row?.recordSource || 'item');
  const id = row?.id ?? row?.source_id ?? row?.sourceId ?? '';
  return `${src}:${id}`;
}

export function parseCarnetTimestampMs(raw: unknown): number {
  if (raw == null || raw === '') return 0;
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  const str = String(raw).trim();
  if (!str) return 0;
  const ms = new Date(str).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Horodatage chronologique canonique d'un prélèvement :
 * privilégie toujours la date réelle du prélèvement (`hunting_date` / `huntingDate` / `date`),
 * avec repli sur `created_at` / `createdAt`.
 */
export function getCarnetCanonicalTimestampMs(row: Record<string, any> | null | undefined): number {
  const primary = parseCarnetTimestampMs(
    row?.hunting_date ?? row?.huntingDate ?? row?.date
  );
  if (primary > 0) return primary;
  return parseCarnetTimestampMs(row?.created_at ?? row?.createdAt);
}

/**
 * Horodatage secondaire déterministe (création) pour départager deux prélèvements
 * portant exactement la même date de chasse.
 */
export function getCarnetSecondaryTimestampMs(row: Record<string, any> | null | undefined): number {
  const created = parseCarnetTimestampMs(row?.created_at ?? row?.createdAt);
  if (created > 0) return created;
  return getCarnetCanonicalTimestampMs(row);
}

export function getCarnetNumericId(row: Record<string, any> | null | undefined): number {
  const raw = row?.numericId ?? row?.id ?? row?.source_id ?? row?.sourceId ?? 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Comparateur canonique unique (Web, Desktop, APK, API Carnet, Tableau Admin) :
 * 1. Date réelle du prélèvement (`hunting_date` / `date`) décroissante
 * 2. Date de création (`created_at`) décroissante
 * 3. Identifiant numérique (`id`) décroissant
 * 4. Type de source décroissant (ordre total garanti)
 */
export function compareCarnetActivitiesDesc(
  a: Record<string, any> | null | undefined,
  b: Record<string, any> | null | undefined
): number {
  const diffPrimary = getCarnetCanonicalTimestampMs(b) - getCarnetCanonicalTimestampMs(a);
  if (diffPrimary !== 0) return diffPrimary;

  const diffSecondary = getCarnetSecondaryTimestampMs(b) - getCarnetSecondaryTimestampMs(a);
  if (diffSecondary !== 0) return diffSecondary;

  const diffId = getCarnetNumericId(b) - getCarnetNumericId(a);
  if (diffId !== 0) return diffId;

  const srcA = String(a?.source_type || a?.sourceType || a?.recordSource || '');
  const srcB = String(b?.source_type || b?.sourceType || b?.recordSource || '');
  if (srcA === srcB) return 0;
  return srcB > srcA ? 1 : -1;
}

/**
 * Trie canoniquement les prélèvements et attribue une numérotation dense sans trou ni doublon :
 * `1` = plus ancien prélèvement, `N` = plus récent prélèvement.
 */
export function assignDenseSequenceNumbers<T extends Record<string, any>>(
  rawItems: T[]
): T[] {
  const sorted = [...(Array.isArray(rawItems) ? rawItems : [])].sort(compareCarnetActivitiesDesc);
  const totalCount = sorted.length;
  return sorted.map((row, idx) => ({
    ...row,
    sequence_number: totalCount - idx,
  })) as T[];
}

export function encodeActivityCursor(
  timestampMs: number,
  id: number,
  secondaryTsMs?: number
): string {
  if (typeof secondaryTsMs === 'number' && Number.isFinite(secondaryTsMs)) {
    return `${timestampMs}|${id}|${secondaryTsMs}`;
  }
  return `${timestampMs}|${id}`;
}

export function parseActivityCursor(
  cursor?: string | null
): { timestampMs: number; id: number; secondaryTsMs?: number } | null {
  if (!cursor || typeof cursor !== 'string') return null;
  const parts = cursor.trim().split('|');
  if (parts.length !== 2 && parts.length !== 3) return null;
  const ts = Number(parts[0]);
  const id = Number(parts[1]);
  if (!Number.isFinite(ts) || !Number.isFinite(id)) return null;
  if (parts.length === 3) {
    const sec = Number(parts[2]);
    if (!Number.isFinite(sec)) return null;
    return { timestampMs: ts, id, secondaryTsMs: sec };
  }
  return { timestampMs: ts, id };
}

/**
 * Trie canoniquement (hunting_date DESC, created_at DESC, id DESC) et applique une pagination par curseur stable
 * avec numérotation dense 1..N sans trou.
 */
export function applyCursorPagination<T extends Record<string, any>>(
  rawItems: T[],
  limit: number = 20,
  cursor?: string | null
): ActivityCursorPage<T> {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit || 20)));
  const numbered = assignDenseSequenceNumbers(rawItems);
  const totalCount = numbered.length;

  const parsedCursor = parseActivityCursor(cursor);
  const afterCursor = parsedCursor
    ? numbered.filter((row) => {
        const ts = getCarnetCanonicalTimestampMs(row);
        const id = getCarnetNumericId(row);
        if (ts !== parsedCursor.timestampMs) return ts < parsedCursor.timestampMs;
        if (parsedCursor.secondaryTsMs !== undefined) {
          const sec = getCarnetSecondaryTimestampMs(row);
          if (sec !== parsedCursor.secondaryTsMs) return sec < parsedCursor.secondaryTsMs;
        }
        return id < parsedCursor.id;
      })
    : numbered;

  const hasMore = afterCursor.length > safeLimit;
  const items = afterCursor.slice(0, safeLimit);
  const last = items.length > 0 ? items[items.length - 1] : null;
  const nextCursor =
    hasMore && last
      ? encodeActivityCursor(
          getCarnetCanonicalTimestampMs(last),
          getCarnetNumericId(last),
          getCarnetSecondaryTimestampMs(last)
        )
      : null;

  return { items, nextCursor, hasMore, totalCount };
}

export interface MergeDeltaActivityOptions {
  /** Clés actives renvoyées par le serveur (`${source_type}:${id}`) : toute clé absente est purgée. */
  liveKeys?: string[] | null;
  /** Table d'override des `sequence_number` denses (1..N) calculés côté serveur. */
  sequenceOverrides?: Record<string, number> | null;
  /** Si true (liste complète chargée sans pagination restante), réattribue une numérotation dense 1..N. */
  renumberAll?: boolean;
}

/**
 * Fusionne une liste d'activités existante avec des deltas ou une nouvelle page curseur,
 * sans doublon, en purgeant les entrées supprimées/converties et en préservant une numérotation continue.
 */
export function mergeDeltaActivityLists<T extends Record<string, any>>(
  existing: T[],
  incoming: T[],
  options?: MergeDeltaActivityOptions
): T[] {
  const byKey = new Map<string, T>();
  const liveSet =
    Array.isArray(options?.liveKeys) ? new Set(options.liveKeys) : null;
  const overrides = options?.sequenceOverrides || null;

  for (const item of existing || []) {
    const key = getCarnetActivityKey(item);
    if (liveSet && !liveSet.has(key)) continue;
    byKey.set(key, item);
  }
  for (const item of incoming || []) {
    const key = getCarnetActivityKey(item);
    if (liveSet && !liveSet.has(key)) continue;
    const prev = byKey.get(key);
    if (prev && item && prev.sequence_number != null && item.sequence_number == null) {
      byKey.set(key, { ...item, sequence_number: prev.sequence_number });
    } else {
      byKey.set(key, item);
    }
  }

  const merged = Array.from(byKey.values()).sort(compareCarnetActivitiesDesc);

  if (options?.renumberAll) {
    const total = merged.length;
    return merged.map((item, idx) => ({
      ...item,
      sequence_number: total - idx,
    })) as T[];
  }

  if (overrides) {
    return merged.map((item) => {
      const key = getCarnetActivityKey(item);
      const nextSeq = overrides[key];
      if (typeof nextSeq === 'number' && nextSeq > 0) {
        return { ...item, sequence_number: nextSeq };
      }
      return item;
    }) as T[];
  }

  return merged;
}

/**
 * Résout la quantité finale d'un prélèvement :
 * - Ne plafonne JAMAIS une espèce non taxable (ou non listée) par un quota de taxes à 0.
 * - Plafonne une espèce taxable au crédit restant si celui-ci est fini et > 0.
 */
export function resolveHarvestQuantity(
  rawInput: string | number | null | undefined,
  isTaxable: boolean,
  remainingQuota?: number | null
): number {
  const parsed =
    typeof rawInput === 'number'
      ? Math.floor(rawInput)
      : Number.parseInt(String(rawInput ?? '').trim(), 10);
  const validNum = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;

  if (isTaxable && typeof remainingQuota === 'number' && Number.isFinite(remainingQuota) && remainingQuota >= 1) {
    return Math.max(1, Math.min(Math.floor(remainingQuota), validNum));
  }

  return Math.max(1, validNum);
}

/** Supprime tout paramètre `?token=` ou `&token=` d'une URL d'image pour ne jamais exposer de JWT dans les logs/historique. */
export function stripTokenQueryParam(rawUrl?: string | null): string {
  const input = String(rawUrl || '').trim();
  if (!input) return '';
  if (!input.includes('token=')) return input;
  const cleaned = input
    .replace(/([?&])token=[^&#]*/gi, '$1')
    .replace(/\?&+/, '?')
    .replace(/&&+/, '&')
    .replace(/[?&]$/, '');
  return cleaned;
}
