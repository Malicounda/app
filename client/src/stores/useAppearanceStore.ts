import { create } from 'zustand';
import { getPreference, setPreference } from '@/utils/preferences';

export const APPEARANCE_SCALE_STEPS = [85, 90, 95, 100, 105, 110, 115] as const;
export type AppearanceScale = (typeof APPEARANCE_SCALE_STEPS)[number];
export type AppearanceHeaderMode = 'standard' | 'compact' | 'minimal';
export type AppearanceDensity = 'compact' | 'normal' | 'comfortable';
export type AppearanceColorScheme = 'institutional' | 'light' | 'dark' | 'high-contrast';

export interface UserAppearancePrefs {
  scale: AppearanceScale;
  headerMode: AppearanceHeaderMode;
  density: AppearanceDensity;
  colorScheme: AppearanceColorScheme;
  sidebarCollapsed: boolean;
}

export const DEFAULT_APPEARANCE_PREFS: UserAppearancePrefs = {
  scale: 90,
  headerMode: 'standard',
  density: 'compact',
  colorScheme: 'institutional',
  sidebarCollapsed: false,
};

/**
 * Calcule les préférences par défaut adaptées à la résolution utile réelle de l'écran
 * (portables 1366x768, Windows DPI 125-150 %, écrans Full HD / 4K) uniquement lorsqu'aucun
 * réglage manuel n'a encore été sauvegardé ou lors d'une réinitialisation.
 */
export function getAdaptiveDefaultAppearancePrefs(): UserAppearancePrefs {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_APPEARANCE_PREFS };
  }
  const w = window.innerWidth || 1440;
  const h = window.innerHeight || 900;
  let scale: AppearanceScale = 90;
  if (h <= 700 || w <= 1220) {
    scale = 85;
  } else if (w > 1600 && h > 920) {
    scale = 95;
  }
  return {
    ...DEFAULT_APPEARANCE_PREFS,
    scale,
  };
}

const VALID_HEADER_MODES = new Set<AppearanceHeaderMode>(['standard', 'compact', 'minimal']);
const VALID_DENSITIES = new Set<AppearanceDensity>(['compact', 'normal', 'comfortable']);
const VALID_COLOR_SCHEMES = new Set<AppearanceColorScheme>(['institutional', 'light', 'dark', 'high-contrast']);

export const DEVICE_APPEARANCE_STORAGE_KEY = 'scodi:appearance:v2:device';

export function getAppearanceStorageKey(userId: number | string): string {
  return `scodi:appearance:v2:user:${userId}`;
}

export function readDeviceAppearancePrefsSync(): UserAppearancePrefs {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_APPEARANCE_PREFS };
  }
  try {
    const raw = localStorage.getItem(DEVICE_APPEARANCE_STORAGE_KEY);
    if (raw) {
      return sanitizeAppearancePrefs(JSON.parse(raw));
    }
  } catch {
    // fallback silencieux
  }
  return getAdaptiveDefaultAppearancePrefs();
}

function sanitizeScale(value: unknown): AppearanceScale {
  const num = Number(value);
  if (!Number.isFinite(num)) return 100;
  let closest: AppearanceScale = 100;
  let minDiff = Infinity;
  for (const step of APPEARANCE_SCALE_STEPS) {
    const diff = Math.abs(step - num);
    if (diff < minDiff) {
      minDiff = diff;
      closest = step;
    }
  }
  return closest;
}

export function sanitizeAppearancePrefs(raw: unknown): UserAppearancePrefs {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const scale = sanitizeScale(obj.scale);
  const headerMode = VALID_HEADER_MODES.has(obj.headerMode as AppearanceHeaderMode)
    ? (obj.headerMode as AppearanceHeaderMode)
    : DEFAULT_APPEARANCE_PREFS.headerMode;
  const density = VALID_DENSITIES.has(obj.density as AppearanceDensity)
    ? (obj.density as AppearanceDensity)
    : DEFAULT_APPEARANCE_PREFS.density;
  const colorScheme = VALID_COLOR_SCHEMES.has(obj.colorScheme as AppearanceColorScheme)
    ? (obj.colorScheme as AppearanceColorScheme)
    : DEFAULT_APPEARANCE_PREFS.colorScheme;
  const sidebarCollapsed =
    typeof obj.sidebarCollapsed === 'boolean'
      ? obj.sidebarCollapsed
      : DEFAULT_APPEARANCE_PREFS.sidebarCollapsed;

  return { scale, headerMode, density, colorScheme, sidebarCollapsed };
}

export function readAppearancePrefsSync(userId: number | string | null | undefined): UserAppearancePrefs {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_APPEARANCE_PREFS };
  }
  if (userId === null || userId === undefined) {
    return readDeviceAppearancePrefsSync();
  }
  try {
    const raw = localStorage.getItem(getAppearanceStorageKey(userId));
    if (raw) {
      return sanitizeAppearancePrefs(JSON.parse(raw));
    }
    const deviceRaw = localStorage.getItem(DEVICE_APPEARANCE_STORAGE_KEY);
    if (deviceRaw) {
      return sanitizeAppearancePrefs(JSON.parse(deviceRaw));
    }
    // Reprise transparente de l'ancien réglage sidebar:collapsed lors de la première migration
    const legacySidebar = localStorage.getItem('sidebar:collapsed');
    if (legacySidebar === '1') {
      return { ...getAdaptiveDefaultAppearancePrefs(), sidebarCollapsed: true };
    }
  } catch {
    // fallback silencieux
  }
  return getAdaptiveDefaultAppearancePrefs();
}

/**
 * Applique les préférences d'apparence directement sur `<html>` de manière synchrone et idempotente.
 * Utilise la taille racine `rem` + attributs `data-ui-*` (jamais `transform: scale()` sur body)
 * afin de préserver `position: fixed`, les cartes Leaflet/MapLibre et les portails Radix UI.
 */
export function applyAppearanceToDocument(prefs: UserAppearancePrefs): void {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;

  if (prefs.scale === 100) {
    html.style.removeProperty('font-size');
  } else {
    html.style.fontSize = `${(16 * prefs.scale) / 100}px`;
  }

  if (prefs.headerMode === 'standard') {
    delete html.dataset.uiHeader;
  } else {
    html.dataset.uiHeader = prefs.headerMode;
  }

  if (prefs.density === 'normal') {
    delete html.dataset.uiDensity;
  } else {
    html.dataset.uiDensity = prefs.density;
  }

  if (prefs.colorScheme === 'institutional') {
    delete html.dataset.uiMode;
  } else {
    html.dataset.uiMode = prefs.colorScheme;
  }

  if (typeof window !== 'undefined') {
    requestAnimationFrame(() => {
      try {
        window.dispatchEvent(new Event('resize'));
      } catch {
        // ignore
      }
    });
  }
}

interface AppearanceStoreState {
  activeUserId: number | null;
  prefs: UserAppearancePrefs;
  isPanelOpen: boolean;
  isLicenseOpen: boolean;
  hydrateForUser: (userId: number | null) => void;
  updatePrefs: (partial: Partial<UserAppearancePrefs>) => void;
  stepScale: (direction: 1 | -1) => void;
  resetPrefs: () => void;
  openPanel: () => void;
  closePanel: () => void;
  setPanelOpen: (open: boolean) => void;
  openLicense: () => void;
  closeLicense: () => void;
}

const initialDevicePrefs = readDeviceAppearancePrefsSync();
if (typeof document !== 'undefined') {
  applyAppearanceToDocument(initialDevicePrefs);
}

export const useAppearanceStore = create<AppearanceStoreState>((set, get) => ({
  activeUserId: null,
  prefs: initialDevicePrefs,
  isPanelOpen: false,
  isLicenseOpen: false,

  hydrateForUser: (userId) => {
    const prevUserId = get().activeUserId;
    if (userId === null) {
      const devicePrefs = readDeviceAppearancePrefsSync();
      applyAppearanceToDocument(devicePrefs);
      set({ activeUserId: null, prefs: devicePrefs, isPanelOpen: false });
      return;
    }

    const syncPrefs = readAppearancePrefsSync(userId);
    applyAppearanceToDocument(syncPrefs);
    set({ activeUserId: userId, prefs: syncPrefs });
    void setPreference(DEVICE_APPEARANCE_STORAGE_KEY, JSON.stringify(syncPrefs));

    // Si on change d'utilisateur sur APK Capacitor, vérifier aussi Preferences natif de façon asynchrone
    if (prevUserId !== userId && typeof window !== 'undefined' && (window as any).Capacitor) {
      const key = getAppearanceStorageKey(userId);
      void getPreference(key).then((nativeRaw) => {
        if (!nativeRaw || get().activeUserId !== userId) return;
        try {
          const parsed = sanitizeAppearancePrefs(JSON.parse(nativeRaw));
          applyAppearanceToDocument(parsed);
          set({ prefs: parsed });
          void setPreference(DEVICE_APPEARANCE_STORAGE_KEY, JSON.stringify(parsed));
        } catch {
          // ignore
        }
      });
    }
  },

  updatePrefs: (partial) => {
    const { activeUserId, prefs } = get();
    const next = sanitizeAppearancePrefs({ ...prefs, ...partial });
    applyAppearanceToDocument(next);
    set({ prefs: next });

    const serialized = JSON.stringify(next);
    void setPreference(DEVICE_APPEARANCE_STORAGE_KEY, serialized);
    if (activeUserId !== null) {
      const key = getAppearanceStorageKey(activeUserId);
      void setPreference(key, serialized);
    }
  },

  stepScale: (direction) => {
    const current = get().prefs.scale;
    const idx = APPEARANCE_SCALE_STEPS.indexOf(current);
    const safeIdx = idx === -1 ? APPEARANCE_SCALE_STEPS.indexOf(100) : idx;
    const nextIdx = Math.max(0, Math.min(APPEARANCE_SCALE_STEPS.length - 1, safeIdx + direction));
    get().updatePrefs({ scale: APPEARANCE_SCALE_STEPS[nextIdx] });
  },

  resetPrefs: () => {
    const { activeUserId } = get();
    const defaults = getAdaptiveDefaultAppearancePrefs();
    applyAppearanceToDocument(defaults);
    set({ prefs: defaults });

    const serialized = JSON.stringify(defaults);
    void setPreference(DEVICE_APPEARANCE_STORAGE_KEY, serialized);
    if (activeUserId !== null) {
      const key = getAppearanceStorageKey(activeUserId);
      void setPreference(key, serialized);
    }
  },

  openPanel: () => set({ isPanelOpen: true }),
  closePanel: () => set({ isPanelOpen: false }),
  setPanelOpen: (open) => set({ isPanelOpen: open }),
  openLicense: () => set({ isLicenseOpen: true }),
  closeLicense: () => set({ isLicenseOpen: false }),
}));
