import { isCapacitorNative, isChasseAPK, isCitesAPK } from '@/utils/environment';
import { OTA_BASE_URL, OTA_BUILTIN_BUNDLE_ID } from './otaBuildInfo';
import { reportApkCrash } from './apkCrashReporter';

export type OtaChannel = string;

export interface OtaManifest {
  bundleId: string;
  version: string;
  minVersionCode: number;
  url: string;
  checksum: string;
  mandatory?: boolean;
  notes?: string;
  publishedAt?: string;
}

export type OtaCheckResult =
  | { status: 'skipped'; reason: string }
  | { status: 'up-to-date'; bundleId: string }
  | { status: 'incompatible'; minVersionCode: number; currentVersionCode: number }
  | { status: 'blocked'; bundleId: string }
  | { status: 'staged'; manifest: OtaManifest };

const MIN_CHECK_INTERVAL_MS = 15 * 60 * 1000;
const MANIFEST_TIMEOUT_MS = 10_000;
const BUNDLE_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

let lastCheckAt = 0;
let readyCalled = false;
let initialized = false;
let inFlightCheck: Promise<OtaCheckResult> | null = null;
let lastStagedManifest: OtaManifest | null = null;

function isLiveUpdateSupported(): boolean {
  if (typeof window === 'undefined') return false;
  if (!isCapacitorNative()) return false;
  const cap = (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

/** Détermine dynamiquement le canal OTA de l'APK courant (`alerte`, `chasse`, `cites`, ou futur `<nom>APK`). */
export function getOtaChannel(): OtaChannel {
  if (isCitesAPK()) return 'cites';
  if (isChasseAPK()) return 'chasse';
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent || '';
    const customMatch = ua.match(/\b([A-Za-z0-9_-]+)APK\b/);
    if (customMatch?.[1]) {
      const normalized = customMatch[1].toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (normalized && normalized !== 'alerte') return normalized;
    }
  }
  return 'alerte';
}

function isValidManifest(raw: unknown): raw is OtaManifest {
  if (!raw || typeof raw !== 'object') return false;
  const m = raw as Record<string, unknown>;
  if (typeof m.bundleId !== 'string' || m.bundleId === 'public' || !BUNDLE_ID_REGEX.test(m.bundleId)) {
    return false;
  }
  if (typeof m.version !== 'string' || !m.version.trim()) return false;
  if (typeof m.minVersionCode !== 'number' || !Number.isFinite(m.minVersionCode)) return false;
  if (typeof m.url !== 'string' || !m.url.startsWith(`${OTA_BASE_URL}/`)) return false;
  if (typeof m.checksum !== 'string' || !SHA256_HEX_REGEX.test(m.checksum)) return false;
  return true;
}

/** Signale au plugin natif que le bundle courant a démarré sans erreur (désactive le rollback). */
export async function markOtaReady(): Promise<void> {
  if (!isLiveUpdateSupported() || readyCalled) return;
  try {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    const result = await LiveUpdate.ready();
    readyCalled = true;
    if (result.rollback) {
      console.warn('[OTA] Rollback effectué vers le bundle par défaut après échec du bundle précédent:', result.previousBundleId);
      void reportApkCrash({
        errorType: 'ota_error',
        severity: 'error',
        isFatal: false,
        errorName: 'OTA_ROLLBACK',
        errorMessage: `Rollback OTA automatique après échec du bundle ${result.previousBundleId || 'inconnu'}`,
        extraContext: {
          previousBundleId: result.previousBundleId || null,
          currentBundleId: result.currentBundleId || null,
          channel: getOtaChannel(),
        },
      });
    } else if (result.currentBundleId) {
      console.log('[OTA] Bundle actif prêt:', result.currentBundleId);
    }
  } catch (err) {
    console.warn('[OTA] Impossible de confirmer ready():', err);
  }
}

async function fetchOtaManifest(channel: OtaChannel): Promise<OtaManifest | null> {
  if (!OTA_BASE_URL) {
    return null;
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), MANIFEST_TIMEOUT_MS);

  try {
    const manifestUrl = `${OTA_BASE_URL}/${channel}/manifest.json?t=${Date.now()}`;
    const response = await fetch(manifestUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok || response.status === 204) return null;
    const data: unknown = await response.json();
    if (!isValidManifest(data)) {
      console.warn('[OTA] Manifeste invalide ignoré');
      return null;
    }
    return data;
  } catch (err) {
    console.warn('[OTA] Échec récupération manifeste:', err);
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function dispatchOtaReadyEvent(manifest: OtaManifest): void {
  lastStagedManifest = manifest;
  window.dispatchEvent(new CustomEvent<OtaManifest>('ota-update-ready', { detail: manifest }));
}

export function getStagedOtaManifest(): OtaManifest | null {
  return lastStagedManifest;
}

/** Vérifie, télécharge (avec contrôle SHA-256) et prépare la mise à jour OTA pour le canal actif. */
export async function checkAndStageOtaUpdate(options?: {
  force?: boolean;
  onProgress?: (progressPercent: number) => void;
}): Promise<OtaCheckResult> {
  if (!isLiveUpdateSupported()) {
    return { status: 'skipped', reason: 'not-native' };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { status: 'skipped', reason: 'offline' };
  }

  const now = Date.now();
  if (!options?.force && lastCheckAt > 0 && now - lastCheckAt < MIN_CHECK_INTERVAL_MS) {
    return { status: 'skipped', reason: 'cooldown' };
  }

  if (inFlightCheck) return inFlightCheck;

  inFlightCheck = (async (): Promise<OtaCheckResult> => {
    lastCheckAt = Date.now();
    await markOtaReady();

    const channel = getOtaChannel();
    const manifest = await fetchOtaManifest(channel);
    if (!manifest) {
      return { status: 'skipped', reason: 'no-manifest' };
    }

    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');

    const [{ versionCode }, currentRes, nextRes, blockedRes, downloadedRes] = await Promise.all([
      LiveUpdate.getVersionCode(),
      LiveUpdate.getCurrentBundle(),
      LiveUpdate.getNextBundle(),
      LiveUpdate.getBlockedBundles(),
      LiveUpdate.getDownloadedBundles(),
    ]);

    const currentVersionCode = Number(versionCode) || 0;
    if (currentVersionCode < manifest.minVersionCode) {
      console.warn(`[OTA] Mise à jour ${manifest.bundleId} ignorée : versionCode natif ${currentVersionCode} < ${manifest.minVersionCode}`);
      return { status: 'incompatible', minVersionCode: manifest.minVersionCode, currentVersionCode };
    }

    const activeBundleId = currentRes.bundleId || OTA_BUILTIN_BUNDLE_ID;
    if (manifest.bundleId === activeBundleId) {
      return { status: 'up-to-date', bundleId: activeBundleId };
    }

    if (blockedRes.bundleIds.includes(manifest.bundleId)) {
      console.warn(`[OTA] Bundle ${manifest.bundleId} bloqué suite à un rollback précédent.`);
      return { status: 'blocked', bundleId: manifest.bundleId };
    }

    if (nextRes.bundleId === manifest.bundleId) {
      dispatchOtaReadyEvent(manifest);
      return { status: 'staged', manifest };
    }

    let progressListener: { remove: () => Promise<void> } | null = null;
    try {
      if (!downloadedRes.bundleIds.includes(manifest.bundleId)) {
        if (options?.onProgress) {
          progressListener = await LiveUpdate.addListener('downloadBundleProgress', (ev) => {
            if (ev.bundleId === manifest.bundleId && typeof ev.progress === 'number') {
              options.onProgress?.(Math.round(ev.progress * 100));
            }
          });
        }

        await LiveUpdate.downloadBundle({
          artifactType: 'zip',
          bundleId: manifest.bundleId,
          url: manifest.url,
          checksum: manifest.checksum,
        });
      }

      await LiveUpdate.setNextBundle({ bundleId: manifest.bundleId });
      dispatchOtaReadyEvent(manifest);
      console.log(`[OTA] Bundle ${manifest.bundleId} prêt pour activation (${channel}).`);
      return { status: 'staged', manifest };
    } finally {
      if (progressListener) {
        await progressListener.remove().catch(() => {});
      }
    }
  })().catch((err): OtaCheckResult => {
    console.warn('[OTA] Erreur vérification/téléchargement OTA:', err);
    return { status: 'skipped', reason: 'error' };
  }).finally(() => {
    inFlightCheck = null;
  });

  return inFlightCheck;
}

/** Applique immédiatement la mise à jour préparée en rechargeant la WebView (APK ou Desktop Electron). */
export async function applyStagedOtaUpdate(): Promise<void> {
  const desktopBridge =
    typeof window !== 'undefined'
      ? (window as Window & { chasseDesktop?: { applyOtaUpdate?: () => Promise<void> | void } }).chasseDesktop
      : undefined;
  if (desktopBridge && typeof desktopBridge.applyOtaUpdate === 'function') {
    await desktopBridge.applyOtaUpdate();
    return;
  }
  if (!isLiveUpdateSupported()) return;
  const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
  await LiveUpdate.reload();
}

/** Initialise le cycle de vie OTA (ready au boot + vérification au démarrage, reconnexion et reprise d'app). */
export function initOtaUpdater(): () => void {
  if (!isLiveUpdateSupported() || initialized) {
    return () => {};
  }
  initialized = true;

  void markOtaReady();

  const startupTimer = window.setTimeout(() => {
    void checkAndStageOtaUpdate();
  }, 2500);

  const onOnline = () => {
    void checkAndStageOtaUpdate();
  };
  window.addEventListener('online', onOnline);

  let appStateListener: { remove: () => Promise<void> } | null = null;
  import('@capacitor/app')
    .then(({ App }) =>
      App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          void checkAndStageOtaUpdate();
        }
      })
    )
    .then((handle) => {
      appStateListener = handle;
    })
    .catch(() => {});

  return () => {
    initialized = false;
    window.clearTimeout(startupTimer);
    window.removeEventListener('online', onOnline);
    void appStateListener?.remove().catch(() => {});
  };
}
