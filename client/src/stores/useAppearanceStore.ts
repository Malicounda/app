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
  scale: 100,
  headerMode: 'standard',
  density: 'normal',
  colorScheme: 'institutional',
  sidebarCollapsed: false,
};

const VALID_HEADER_MODES = new Set<AppearanceHeaderMode>(['standard', 'compact', 'minimal']);
const VALID_DENSITIES = new Set<AppearanceDensity>(['compact', 'normal', 'comfortable']);
const VALID_COLOR_SCHEMES = new Set<AppearanceColorScheme>(['institutional', 'light', 'dark', 'high-contrast']);

export function getAppearanceStorageKey(userId: number | string): string {
  return `scodi:appearance:v1:user:${userId}`;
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
  if (userId === null || userId === undefined || typeof window === 'undefined') {
    return { ...DEFAULT_APPEARANCE_PREFS };
  }
  try {
    const raw = localStorage.getItem(getAppearanceStorageKey(userId));
    if (raw) {
      return sanitizeAppearancePrefs(JSON.parse(raw));
    }
    // Reprise transparente de l'ancien réglage sidebar:collapsed lors de la première migration
    const legacySidebar = localStorage.getItem('sidebar:collapsed');
    if (legacySidebar === '1') {
      return { ...DEFAULT_APPEARANCE_PREFS, sidebarCollapsed: true };
    }
  } catch {
    // fallback silencieux
  }
  return { ...DEFAULT_APPEARANCE_PREFS };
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

export const useAppearanceStore = create<AppearanceStoreState>((set, get) => ({
  activeUserId: null,
  prefs: { ...DEFAULT_APPEARANCE_PREFS },
  isPanelOpen: false,
  isLicenseOpen: false,

  hydrateForUser: (userId) => {
    const prevUserId = get().activeUserId;
    if (userId === null) {
      const defaults = { ...DEFAULT_APPEARANCE_PREFS };
      applyAppearanceToDocument(defaults);
      set({ activeUserId: null, prefs: defaults, isPanelOpen: false });
      return;
    }

    const syncPrefs = readAppearancePrefsSync(userId);
    applyAppearanceToDocument(syncPrefs);
    set({ activeUserId: userId, prefs: syncPrefs });

    // Si on change d'utilisateur sur APK Capacitor, vérifier aussi Preferences natif de façon asynchrone
    if (prevUserId !== userId && typeof window !== 'undefined' && (window as any).Capacitor) {
      const key = getAppearanceStorageKey(userId);
      void getPreference(key).then((nativeRaw) => {
        if (!nativeRaw || get().activeUserId !== userId) return;
        try {
          const parsed = sanitizeAppearancePrefs(JSON.parse(nativeRaw));
          applyAppearanceToDocument(parsed);
          set({ prefs: parsed });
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

    if (activeUserId !== null) {
      const key = getAppearanceStorageKey(activeUserId);
      void setPreference(key, JSON.stringify(next));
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
    const defaults = { ...DEFAULT_APPEARANCE_PREFS };
    applyAppearanceToDocument(defaults);
    set({ prefs: defaults });

    if (activeUserId !== null) {
      const key = getAppearanceStorageKey(activeUserId);
      void setPreference(key, JSON.stringify(defaults));
    }
  },

  openPanel: () => set({ isPanelOpen: true }),
  closePanel: () => set({ isPanelOpen: false }),
  setPanelOpen: (open) => set({ isPanelOpen: open }),
  openLicense: () => set({ isLicenseOpen: true }),
  closeLicense: () => set({ isLicenseOpen: false }),
}));
