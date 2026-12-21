// Environment detection and dynamic configurations
// Decoupled from static Tauri imports to prevent browser hanging issues

/** Capacitor APK / app native (WebView embarquée). */
export const isCapacitorNative = (): boolean => {
  try {
    if (typeof window === 'undefined') return false;
    
    // 1. Détection par l'User Agent personnalisé injecté dans la config Capacitor
    if (
      window.navigator.userAgent &&
      (window.navigator.userAgent.includes('AlerteAPK') ||
        window.navigator.userAgent.includes('ChasseAPK') ||
        window.navigator.userAgent.includes('CitesAPK'))
    ) {
      return true;
    }
    
    // 2. Détection par l'objet global Capacitor
    const cap = (window as any).Capacitor;
    if (cap?.isNativePlatform?.()) {
      return true;
    }
    
    // 3. Détection par l'URL de chargement locale (localhost sans port en natif)
    const hostname = window.location.hostname;
    const port = window.location.port;
    if ((hostname === 'localhost' || hostname === '127.0.0.1') && !port) {
      return true;
    }
  } catch (e) {
    if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error in isCapacitorNative', e);
  }
  return false;
};

export const isChasseAPK = (): boolean => {
  try {
    if (typeof window === 'undefined') return false;
    return !!(window.navigator.userAgent && window.navigator.userAgent.includes('ChasseAPK'));
  } catch (e) {
    return false;
  }
};

export const isCitesAPK = (): boolean => {
  try {
    if (typeof window === 'undefined') return false;
    return !!(window.navigator.userAgent && window.navigator.userAgent.includes('CitesAPK'));
  } catch {
    return false;
  }
};

/** Logiciel de bureau Electron (SN-Chasse / SYSCODI-PORTAIL). */
export const isElectronDesktop = (): boolean => {
  try {
    if (typeof window === 'undefined') return false;
    const ua = window.navigator.userAgent || '';
    if (/\bElectron\/\d+/i.test(ua)) return true;
    if (ua.includes('SYSCODI-Desktop') || ua.includes('SN-Chasse-Desktop')) return true;
    if (typeof (window as any).chasseDesktop !== 'undefined') return true;
  } catch {
    // ignore
  }
  return false;
};

/** Logiciel de bureau Electron chargé depuis son bundle local embarqué (scodi://app). */
export const isElectronLocalBundle = (): boolean => {
  try {
    if (typeof window === 'undefined') return false;
    return window.location.protocol === 'scodi:' && isElectronDesktop();
  } catch {
    return false;
  }
};

export type ClientChannel = 'apk' | 'desktop' | 'web';

/** Retourne le canal courant de l'application côté client ('apk' | 'desktop' | 'web'). */
export const getClientChannel = (): ClientChannel => {
  if (isCapacitorNative()) return 'apk';
  if (isElectronDesktop()) return 'desktop';
  return 'web';
};

export const getAppLogo = (): string => {
  if (isChasseAPK()) return '/logo_chasse.png';
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem('domain') === 'CHASSE') {
      return '/logo_chasse.png';
    }
  } catch (e) {}
  return '/logo_forets.png';
};

// Helper retained for compatibility; Tauri runtime has been removed
export const isTauriEnv = (): boolean => false;

export const isAndroid = async (): Promise<boolean> => false;

export const isMobile = async (): Promise<boolean> => {
  return typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
};

export const getEnvironment = async (): Promise<'android' | 'desktop' | 'web'> => 'web';

// URL API HTTPS canonique versionnée (/api/v1) utilisée par défaut par les APK/IPA Capacitor et Electron local
const CAPACITOR_DEFAULT_API_URL = 'https://syscodi.org/api/v1';

const normalizeApiBaseToV1 = (rawBase: string): string => {
  const trimmed = rawBase.trim().replace(/\/+$/, "");
  if (/\/api\/v1$/i.test(trimmed)) return trimmed;
  if (/\/api$/i.test(trimmed)) return `${trimmed}/v1`;
  return `${trimmed}/api/v1`;
};

// Centralized robust dynamic API Base URL resolver (principal : /api/v1)
export const getApiBaseUrl = (): string => {
  const nativeApp = isCapacitorNative();
  const desktopLocal = isElectronLocalBundle();

  // 1. Prioritize explicit environment variables FIRST
  const rawEnv = (import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL) as string | undefined;

  if (rawEnv) {
    const trimmed = rawEnv.trim().replace(/\/+$/, "");
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return normalizeApiBaseToV1(trimmed);
    }
    // En Capacitor natif (https://localhost) ou Desktop local (scodi://app), ne jamais utiliser un chemin relatif '/api/v1'
    if (trimmed.startsWith("/") && !nativeApp && !desktopLocal) {
      return normalizeApiBaseToV1(trimmed);
    }
  }

  // 2. APK / IPA Capacitor ou Desktop Electron embarqué : toujours cibler l'API HTTPS absolue
  if (nativeApp || desktopLocal) {
    return CAPACITOR_DEFAULT_API_URL;
  }

  // 3. Web / PWA : architecture cible même origine (/api/v1)
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isDevHost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname.startsWith('192.168.') || hostname.startsWith('10.');
  const isViteProd = import.meta.env.MODE === 'production';

  if (isViteProd && hostname) {
    return '/api/v1';
  }

  // Development in a standard web browser (must use relative proxy to avoid cookie/CORS issues)
  if (isDevHost && hostname && !isTauriEnv()) {
    return '/api/v1';
  }

  // Mobile / Desktop local development
  return 'http://localhost:3000/api/v1';
};

/** Retourne l'origine serveur (sans /api ni /api/v1) pour Socket.IO et fichiers statiques /uploads. */
export const getServerOrigin = (): string => {
  return getApiBaseUrl().replace(/\/api(?:\/v1)?\/?$/i, '');
};

/** Construit l'URL API versionnée (/api/v1/...) à partir d'un chemin (/api/..., /api/v1/... ou /...). */
export function resolveApiUrl(endpoint: string): string {
  if (/^https?:\/\//i.test(endpoint)) return endpoint;
  const apiBaseUrl = getApiBaseUrl();
  let path = endpoint || '';
  if (path.startsWith('/api/v1/')) path = path.slice(7);
  else if (path === '/api/v1') path = '/';
  else if (path.startsWith('/api/')) path = path.slice(4);
  else if (path === '/api') path = '/';
  if (!path.startsWith('/')) path = `/${path}`;
  return `${apiBaseUrl}${path}`;
};

// Intelligent logger for application status
export const logEnvironmentInfo = () => {
  try {
    const hostname = typeof window !== 'undefined' ? window.location.hostname : 'unknown';
    const mode = import.meta.env.MODE;
    const isProd = mode === 'production';
    const api = getApiBaseUrl();
    const network = typeof navigator !== 'undefined' && navigator.onLine ? 'ONLINE' : 'OFFLINE';
    const platform = 'WEB / CAPACITOR';

    console.log(
      `%c[SYSTEM CONFIG]%c\n` +
      `  • Mode: ${isProd ? '🔴 PRODUCTION' : '🟢 DEVELOPMENT'} (${mode})\n` +
      `  • Platform: ${platform}\n` +
      `  • Host Origin: ${hostname}\n` +
      `  • API Target: ${api}\n` +
      `  • Network Status: ${network}`,
      'color: #00ffcc; font-weight: bold; font-size: 11px;',
      'color: inherit;'
    );
  } catch (err) {
    console.error('Failed to log env info:', err);
  }
};

