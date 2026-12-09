import { isCapacitorNative, isChasseAPK, resolveApiUrl } from '@/utils/environment';
import { OTA_BUILTIN_BUNDLE_ID } from './otaBuildInfo';
import { parseUserAgentDevice } from './deviceParser';

export type ApkErrorType =
  | 'js_error'
  | 'react_crash'
  | 'unhandled_promise'
  | 'api_error'
  | 'offline_sync_error'
  | 'ota_error'
  | 'permission_hardware_error'
  | 'chunk_load_error';

export type ApkCrashSeverity = 'fatal' | 'error' | 'warning';

export interface CrashBreadcrumb {
  ts: string;
  type: 'navigation' | 'api' | 'network' | 'action' | 'ota' | 'error';
  message: string;
  data?: Record<string, unknown>;
}

export interface ReportApkCrashInput {
  errorType: ApkErrorType;
  severity?: ApkCrashSeverity;
  isFatal?: boolean;
  errorName?: string;
  errorMessage: string;
  stackTrace?: string | null;
  componentStack?: string | null;
  route?: string | null;
  apiEndpoint?: string | null;
  httpStatus?: number | null;
  extraContext?: Record<string, unknown>;
}

const OUTBOX_STORAGE_KEY = 'scodi_crash_outbox_v1';
const MAX_OUTBOX_ITEMS = 25;
const MAX_BREADCRUMBS = 15;

let initialized = false;
let flushing = false;
const breadcrumbs: CrashBreadcrumb[] = [];
const recentDedupeMap = new Map<string, number>();

// Cache des métadonnées appareil / APK natif (résolues une seule fois au boot)
let cachedHighEntropyModel: string | null = null;
let cachedHighEntropyOsVersion: string | null = null;
let cachedNativeAppVersion: string | null = null;
let cachedOtaBundleId: string | null = OTA_BUILTIN_BUNDLE_ID || null;

function resolveAppIdentity(): { appName: string; appChannel: string; platform: string } {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const native = isCapacitorNative();
  let domain = '';
  try {
    domain = String(localStorage.getItem('domain') || '').toUpperCase().trim();
  } catch {
    // ignore
  }

  let appName = 'SYSCoDi Web';
  let appChannel = 'web';

  if (isChasseAPK() || (native && domain === 'CHASSE')) {
    appName = 'SN Chasse';
    appChannel = 'chasse';
  } else if (ua.includes('AlerteAPK') || (native && domain === 'ALERTE')) {
    appName = 'EF Alerte';
    appChannel = 'alerte';
  } else if (native && domain === 'REBOISEMENT') {
    appName = 'Reboisement';
    appChannel = 'reboisement';
  } else if (native) {
    appName = 'APK SYSCoDi';
    appChannel = domain ? domain.toLowerCase() : 'native';
  }

  let platform = 'desktop-web';
  const isAndroid = /Android/i.test(ua);
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  if (native && isAndroid) platform = 'android-apk';
  else if (native && isIos) platform = 'ios-ipa';
  else if (native) platform = 'android-apk';
  else if (isAndroid) platform = 'android-web';
  else if (isIos) platform = 'ios-web';

  return { appName, appChannel, platform };
}

function readClientUserHint(): Record<string, unknown> | undefined {
  try {
    const raw = localStorage.getItem('scodi_session') || localStorage.getItem('user');
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    const u = parsed?.user || parsed;
    if (!u || typeof u !== 'object') return undefined;
    const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || undefined;
    return {
      id: typeof u.id === 'number' ? u.id : undefined,
      username: typeof u.username === 'string' ? u.username.slice(0, 120) : undefined,
      fullName: fullName ? fullName.slice(0, 150) : undefined,
      role: typeof u.role === 'string' ? u.role.slice(0, 60) : undefined,
      matricule: typeof u.matricule === 'string' ? u.matricule.slice(0, 60) : undefined,
      region: typeof u.region === 'string' ? u.region.slice(0, 60) : undefined,
      departement: typeof u.departement === 'string' ? u.departement.slice(0, 60) : undefined,
    };
  } catch {
    return undefined;
  }
}

async function resolveDeviceTelemetryAsync(): Promise<void> {
  // 1. Client Hints haute entropie (Android 10-15 WebView / Chrome donne le vrai modèle exact!)
  try {
    const navAny = navigator as any;
    if (navAny?.userAgentData?.getHighEntropyValues) {
      const hints = await navAny.userAgentData.getHighEntropyValues(['model', 'platformVersion']);
      if (hints?.model && typeof hints.model === 'string') {
        cachedHighEntropyModel = hints.model;
      }
      if (hints?.platformVersion && typeof hints.platformVersion === 'string') {
        cachedHighEntropyOsVersion = hints.platformVersion;
      }
    }
  } catch {
    // non supporté
  }

  // 2. Version APK native via @capacitor/app si présent
  if (isCapacitorNative()) {
    try {
      const capAny = (window as any)?.Capacitor;
      const appPlugin = capAny?.Plugins?.App;
      if (appPlugin?.getInfo) {
        const info = await appPlugin.getInfo();
        if (info?.version) {
          cachedNativeAppVersion = info.build ? `${info.version} (${info.build})` : String(info.version);
        }
      }
    } catch {
      // ignore
    }

    // 3. Bundle OTA actif via LiveUpdate
    try {
      const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
      const cur = await LiveUpdate.getCurrentBundle();
      if (cur?.bundleId) {
        cachedOtaBundleId = cur.bundleId;
      }
    } catch {
      // fallback OTA_BUILTIN_BUNDLE_ID
    }
  }
}

export function addCrashBreadcrumb(
  type: CrashBreadcrumb['type'],
  message: string,
  data?: Record<string, unknown>
): void {
  breadcrumbs.push({
    ts: new Date().toISOString(),
    type,
    message: String(message || '').slice(0, 280),
    ...(data ? { data } : {}),
  });
  if (breadcrumbs.length > MAX_BREADCRUMBS) {
    breadcrumbs.splice(0, breadcrumbs.length - MAX_BREADCRUMBS);
  }
}

function readOutbox(): Array<Record<string, unknown>> {
  try {
    const raw = localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeOutbox(items: Array<Record<string, unknown>>): void {
  try {
    localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(items.slice(-MAX_OUTBOX_ITEMS)));
  } catch {
    // quota plein ou navigation privée
  }
}

async function sendSinglePayload(payload: Record<string, unknown>): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    const url = resolveApiUrl('/api/client-diagnostics/report');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    try {
      const token = localStorage.getItem('token');
      if (token && token !== 'null' && token !== 'undefined') {
        headers['Authorization'] = `Bearer ${token}`;
      }
    } catch {
      // ignore
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      credentials: 'include',
      keepalive: true,
      body: JSON.stringify(payload),
    });
    return res.ok || res.status === 400; // 400 = payload rejeté définitivement, ne pas réessayer en boucle
  } catch {
    return false;
  }
}

export async function flushCrashOutbox(): Promise<void> {
  if (flushing) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const items = readOutbox();
  if (items.length === 0) return;

  flushing = true;
  try {
    const remaining: Array<Record<string, unknown>> = [];
    for (const item of items) {
      const ok = await sendSinglePayload(item);
      if (!ok) {
        remaining.push(item);
      }
    }
    writeOutbox(remaining);
  } finally {
    flushing = false;
  }
}

async function getOptionalBatteryLevel(): Promise<number | null> {
  try {
    const navAny = navigator as any;
    if (typeof navAny?.getBattery === 'function') {
      const bat = await navAny.getBattery();
      if (typeof bat?.level === 'number' && Number.isFinite(bat.level)) {
        return Math.round(bat.level * 100);
      }
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Enregistre un crash ou incident technique APK/Web avec contexte complet et mise en file hors-ligne automatique.
 */
export async function reportApkCrash(input: ReportApkCrashInput): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const msg = String(input.errorMessage || 'Erreur inconnue').trim();
    if (!msg) return;
    // Ignorer les boucles ou erreurs bénignes ResizeObserver / AbortError utilisateur
    if (/ResizeObserver loop/i.test(msg)) return;
    if (input.apiEndpoint && input.apiEndpoint.includes('/client-diagnostics/')) return;

    // Anti-spam client : dédupliquer la même erreur sur 30s
    const dedupeKey = `${input.errorType}|${msg.slice(0, 100)}|${input.route || ''}`;
    const now = Date.now();
    const lastSent = recentDedupeMap.get(dedupeKey) ?? 0;
    if (now - lastSent < 30_000) return;
    recentDedupeMap.set(dedupeKey, now);
    if (recentDedupeMap.size > 50) {
      const firstKey = recentDedupeMap.keys().next().value;
      if (firstKey) recentDedupeMap.delete(firstKey);
    }

    const identity = resolveAppIdentity();
    const ua = navigator.userAgent || '';
    const parsedDevice = parseUserAgentDevice(ua, cachedHighEntropyModel, cachedHighEntropyOsVersion);
    const navAny = navigator as any;
    const conn = navAny?.connection || navAny?.mozConnection || navAny?.webkitConnection;
    const isOnline = navigator.onLine !== false;
    const networkType = !isOnline ? 'offline' : String(conn?.effectiveType || conn?.type || 'unknown').slice(0, 32);

    const perfMem = (performance as any)?.memory;
    const memoryUsedMb =
      perfMem && typeof perfMem.usedJSHeapSize === 'number'
        ? Math.round(perfMem.usedJSHeapSize / 1048576)
        : null;
    const batteryLevel = await getOptionalBatteryLevel();

    const dpr = window.devicePixelRatio ? ` @${Number(window.devicePixelRatio.toFixed(1))}x` : '';
    const screenResolution =
      typeof window.screen !== 'undefined'
        ? `${window.screen.width}x${window.screen.height}${dpr}`
        : null;

    const route =
      input.route ||
      (typeof window.location !== 'undefined'
        ? `${window.location.pathname}${window.location.search}`.slice(0, 400)
        : '/');

    const payload: Record<string, unknown> = {
      appName: identity.appName,
      appChannel: identity.appChannel,
      platform: identity.platform,
      appVersion: cachedNativeAppVersion || (import.meta.env.VITE_APP_VERSION as string | undefined) || 'web',
      otaBundleId: cachedOtaBundleId || OTA_BUILTIN_BUNDLE_ID || null,
      deviceManufacturer: parsedDevice.manufacturer,
      deviceModel: parsedDevice.model,
      osName: parsedDevice.osName,
      osVersion: parsedDevice.osVersion || null,
      webviewVersion: parsedDevice.browserOrWebview,
      screenResolution,
      networkType,
      isOnline,
      batteryLevel,
      memoryUsedMb,
      errorType: input.errorType,
      severity: input.severity || (input.isFatal ? 'fatal' : 'error'),
      isFatal: Boolean(input.isFatal),
      errorName: input.errorName ? String(input.errorName).slice(0, 120) : null,
      errorMessage: msg.slice(0, 1900),
      stackTrace: input.stackTrace ? String(input.stackTrace).slice(0, 11000) : null,
      componentStack: input.componentStack ? String(input.componentStack).slice(0, 5500) : null,
      route,
      apiEndpoint: input.apiEndpoint ? String(input.apiEndpoint).slice(0, 450) : null,
      httpStatus: typeof input.httpStatus === 'number' ? input.httpStatus : null,
      breadcrumbs: breadcrumbs.slice(-MAX_BREADCRUMBS),
      extraContext: {
        ...(input.extraContext || {}),
        capturedAt: new Date().toISOString(),
        language: navigator.language || null,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
        href: window.location.origin,
      },
      clientUserHint: readClientUserHint(),
    };

    const delivered = await sendSinglePayload(payload);
    if (!delivered) {
      const box = readOutbox();
      box.push(payload);
      writeOutbox(box);
    }
  } catch {
    // Le reporter ne doit jamais provoquer lui-même une erreur applicative
  }
}

export function reportApiFailure(endpoint: string, status: number, message: string): void {
  if (endpoint.includes('/client-diagnostics/')) return;
  addCrashBreadcrumb('api', `HTTP ${status} sur ${endpoint}`, { status });
  if (status >= 500 || status === 0) {
    void reportApkCrash({
      errorType: 'api_error',
      severity: status >= 500 ? 'error' : 'warning',
      isFatal: false,
      errorName: status >= 500 ? `HTTP_${status}` : 'NETWORK_FAILURE',
      errorMessage: message || `Erreur serveur HTTP ${status} sur ${endpoint}`,
      apiEndpoint: endpoint,
      httpStatus: status,
    });
  }
}

/**
 * Initialise les capteurs globaux de crashs (JS, Promises, réseau, file hors-ligne).
 */
export function initApkCrashReporter(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  void resolveDeviceTelemetryAsync();

  addCrashBreadcrumb('navigation', `Démarrage sur ${window.location.pathname}`);

  window.addEventListener('error', (event: ErrorEvent) => {
    const err = event.error;
    const message = err?.message || event.message || 'Erreur JavaScript non interceptée';
    const stack = err?.stack || (event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : null);
    addCrashBreadcrumb('error', message);
    void reportApkCrash({
      errorType: /Loading chunk|Failed to fetch dynamically imported module/i.test(message)
        ? 'chunk_load_error'
        : 'js_error',
      severity: 'error',
      isFatal: false,
      errorName: err?.name || 'Error',
      errorMessage: message,
      stackTrace: stack,
    });
  });

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Promesse rejetée non gérée';
    // Ignorer les annulations volontaires AbortError ou 401 session expirée
    if (/AbortError|Session expirée|Non authentifié/i.test(message)) return;
    const stack = reason instanceof Error ? reason.stack : null;
    addCrashBreadcrumb('error', `UnhandledPromise: ${message}`);
    void reportApkCrash({
      errorType: 'unhandled_promise',
      severity: 'error',
      isFatal: false,
      errorName: reason instanceof Error ? reason.name : 'UnhandledRejection',
      errorMessage: message,
      stackTrace: stack,
    });
  });

  window.addEventListener('online', () => {
    addCrashBreadcrumb('network', 'Connexion réseau rétablie');
    void flushCrashOutbox();
  });

  window.addEventListener('offline', () => {
    addCrashBreadcrumb('network', 'Passage hors-ligne');
  });

  // Flush initial au démarrage (rapports mis en attente lors d'un crash précédent hors-ligne)
  setTimeout(() => {
    void flushCrashOutbox();
  }, 4_000);

  setInterval(() => {
    void flushCrashOutbox();
  }, 60_000);
}
