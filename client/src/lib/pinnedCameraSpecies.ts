import { Preferences } from '@capacitor/preferences';
import { isCapacitorNative } from '@/utils/environment';
import { compressImageFileToDataUrlWebp } from '../../../shared/imageCompression';

export interface PinnedCameraSpecies {
  pinId: string;
  speciesId: string;
  name: string;
  scientificName?: string;
  category: 'water' | 'small' | 'large';
  photoDataUrl: string;
  photoMime: string;
  photoName: string;
  sourceActivityId?: string;
  sourcePhotoUrl?: string;
  createdAt: string;
}

const MAX_PINNED_SPECIES = 12;

export function getPinnedCameraSpeciesKey(userId: string | number | null | undefined): string {
  return `scodi_carnet_pinned_photo_species_v2:${userId ?? 'guest'}`;
}

function sanitizePinnedList(raw: unknown): PinnedCameraSpecies[] {
  if (!Array.isArray(raw)) return [];
  const clean: PinnedCameraSpecies[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const pinId = String(obj.pinId || '').trim();
    const name = String(obj.name || '').trim();
    const photoDataUrl = String(obj.photoDataUrl || '').trim();
    const cat = obj.category === 'water' || obj.category === 'large' ? obj.category : 'small';
    if (!pinId || !name || !photoDataUrl.startsWith('data:image/')) continue;
    clean.push({
      pinId,
      speciesId: String(obj.speciesId || 'custom'),
      name,
      scientificName: obj.scientificName ? String(obj.scientificName).trim() : undefined,
      category: cat,
      photoDataUrl,
      photoMime: String(obj.photoMime || 'image/webp'),
      photoName: String(obj.photoName || 'espece-epinglee.webp'),
      sourceActivityId: obj.sourceActivityId ? String(obj.sourceActivityId).trim() : undefined,
      sourcePhotoUrl: obj.sourcePhotoUrl ? String(obj.sourcePhotoUrl).trim() : undefined,
      createdAt: String(obj.createdAt || new Date().toISOString()),
    });
    if (clean.length >= MAX_PINNED_SPECIES) break;
  }
  return clean;
}

export function loadPinnedCameraSpeciesSync(userId: string | number | null | undefined): PinnedCameraSpecies[] {
  try {
    const raw = localStorage.getItem(getPinnedCameraSpeciesKey(userId));
    if (!raw) return [];
    return sanitizePinnedList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export async function loadPinnedCameraSpeciesAsync(
  userId: string | number | null | undefined
): Promise<PinnedCameraSpecies[]> {
  const local = loadPinnedCameraSpeciesSync(userId);
  if (!isCapacitorNative()) return local;
  try {
    const { value } = await Preferences.get({ key: getPinnedCameraSpeciesKey(userId) });
    if (!value) return local;
    const parsed = sanitizePinnedList(JSON.parse(value));
    try {
      localStorage.setItem(getPinnedCameraSpeciesKey(userId), JSON.stringify(parsed));
    } catch {}
    return parsed;
  } catch {
    return local;
  }
}

export async function persistPinnedCameraSpecies(
  userId: string | number | null | undefined,
  list: PinnedCameraSpecies[]
): Promise<void> {
  const key = getPinnedCameraSpeciesKey(userId);
  const trimmed = list.slice(0, MAX_PINNED_SPECIES);
  const serialized = JSON.stringify(trimmed);
  try {
    localStorage.setItem(key, serialized);
  } catch {
    // Si quota localStorage atteint, réduire progressivement aux plus récentes
    let reduced = trimmed.slice(0, Math.max(1, trimmed.length - 2));
    while (reduced.length > 0) {
      try {
        localStorage.setItem(key, JSON.stringify(reduced));
        break;
      } catch {
        reduced = reduced.slice(0, reduced.length - 1);
      }
    }
  }
  if (isCapacitorNative()) {
    try {
      await Preferences.set({ key, value: serialized });
    } catch {}
  }
}

export async function compressFileForPinnedSpecies(
  file: File
): Promise<{ dataUrl: string; mime: string; name: string }> {
  try {
    const res = await compressImageFileToDataUrlWebp(file, {
      maxDimension: 640,
      quality: 0.72,
    });
    if (res?.dataUrl) {
      return {
        dataUrl: res.dataUrl,
        mime: res.mime || 'image/webp',
        name: res.file?.name || 'espece-epinglee.webp',
      };
    }
  } catch {}
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Lecture photo impossible'));
    reader.readAsDataURL(file);
  });
  return {
    dataUrl,
    mime: file.type || 'image/webp',
    name: file.name || 'espece-epinglee.webp',
  };
}

export function dataUrlToFile(dataUrl: string, filename = 'espece-epinglee.webp', fallbackMime = 'image/webp'): File {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0]?.match(/data:([^;]+);base64/i);
  const mime = mimeMatch?.[1] || fallbackMime;
  const bstr = atob(parts[1] || '');
  const u8 = new Uint8Array(bstr.length);
  for (let i = 0; i < bstr.length; i++) {
    u8[i] = bstr.charCodeAt(i);
  }
  return new File([u8], filename, { type: mime });
}

export function upsertPinnedEntry(
  current: PinnedCameraSpecies[],
  entry: Omit<PinnedCameraSpecies, 'pinId' | 'createdAt'> & { pinId?: string }
): { next: PinnedCameraSpecies[]; limitHit: boolean } {
  const normName = entry.name.toLowerCase().trim();
  const existingIdx = current.findIndex(
    (p) =>
      (entry.pinId && p.pinId === entry.pinId) ||
      (entry.speciesId !== 'custom' && p.speciesId === entry.speciesId) ||
      (entry.speciesId === 'custom' &&
        p.speciesId === 'custom' &&
        p.category === entry.category &&
        p.name.toLowerCase().trim() === normName)
  );
  const nextEntry: PinnedCameraSpecies = {
    pinId: entry.pinId || (existingIdx >= 0 ? current[existingIdx].pinId : `pin-${Date.now().toString(36)}`),
    speciesId: entry.speciesId,
    name: entry.name.trim(),
    scientificName: entry.scientificName?.trim() || undefined,
    category: entry.category,
    photoDataUrl: entry.photoDataUrl,
    photoMime: entry.photoMime,
    photoName: entry.photoName,
    sourceActivityId: entry.sourceActivityId || (existingIdx >= 0 ? current[existingIdx].sourceActivityId : undefined),
    sourcePhotoUrl: entry.sourcePhotoUrl || (existingIdx >= 0 ? current[existingIdx].sourcePhotoUrl : undefined),
    createdAt: new Date().toISOString(),
  };
  if (existingIdx >= 0) {
    const filtered = current.filter((_, i) => i !== existingIdx);
    return { next: [nextEntry, ...filtered], limitHit: false };
  }
  if (current.length >= MAX_PINNED_SPECIES) {
    return { next: current, limitHit: true };
  }
  return { next: [nextEntry, ...current], limitHit: false };
}
