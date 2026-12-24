import type { Request } from 'express';

export type ClientChannel = 'web' | 'desktop' | 'apk';

export interface ClientChannelDetection {
  channel: ClientChannel;
  source: 'apk_ua' | 'apk_origin' | 'desktop_ua' | 'web_default';
  suspiciousSpoof: boolean;
  spoofReason?: string;
}

type HeaderLike = Record<string, string | string[] | undefined>;

function readHeader(headers: HeaderLike, name: string): string {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(raw)) return String(raw[0] || '').trim();
  return typeof raw === 'string' ? raw.trim() : '';
}

function isCapacitorOrigin(origin: string): boolean {
  if (!origin) return false;
  const lower = origin.toLowerCase();
  return (
    lower === 'capacitor://localhost' ||
    lower === 'ionic://localhost' ||
    lower === 'https://localhost' ||
    lower === 'http://localhost'
  );
}

/**
 * Détecte si les Client Hints Chromium (Sec-CH-UA) révèlent un navigateur grand public
 * (Chrome, Edge, Opera, Brave) qui ne peut pas être Electron ni un APK Android/iOS natif.
 * Les extensions de spoof d'User-Agent laissent généralement Sec-CH-UA intact.
 */
function hasDesktopBrowserBrandHints(secChUa: string, secChUaMobile: string): boolean {
  if (!secChUa) return false;
  const lower = secChUa.toLowerCase();
  const isBrandedBrowser =
    lower.includes('"google chrome"') ||
    lower.includes('"microsoft edge"') ||
    lower.includes('"opera"') ||
    lower.includes('"brave"');
  if (!isBrandedBrowser) return false;
  // Un APK Android WebView envoie "Android WebView" (pas "Google Chrome" desktop) ;
  // Electron envoie uniquement "Chromium" (pas "Google Chrome" ni "Microsoft Edge").
  if (secChUaMobile === '?1') {
    return !lower.includes('android webview');
  }
  return true;
}

/**
 * Identifie de façon fiable le canal client ('apk' | 'desktop' | 'web') à partir des en-têtes HTTP,
 * avec rétrocompatibilité totale pour les APK Capacitor (ChasseAPK / AlerteAPK) et les applications
 * Desktop Electron déjà distribuées en production, tout en détectant les tentatives d'usurpation d'en-têtes.
 */
export function detectClientChannelFromHeaders(headers: HeaderLike): ClientChannelDetection {
  const ua = readHeader(headers, 'user-agent');
  const uaLower = ua.toLowerCase();
  const origin = readHeader(headers, 'origin');
  const secChUa = readHeader(headers, 'sec-ch-ua');
  const secChUaMobile = readHeader(headers, 'sec-ch-ua-mobile');
  const declaredChannel = readHeader(headers, 'x-client-channel').toLowerCase();

  const hasApkUa =
    uaLower.includes('chasseapk') ||
    uaLower.includes('alerteapk') ||
    uaLower.includes('citesapk') ||
    /[a-z0-9_-]apk\b/i.test(ua);
  const hasDesktopUa =
    /\belectron\/\d+/i.test(ua) ||
    uaLower.includes('syscodi-desktop') ||
    uaLower.includes('sn-chasse-desktop') ||
    /[a-z0-9_]-desktop\b/i.test(ua);
  const capacitorOrigin = isCapacitorOrigin(origin);
  const brandedBrowserHints = hasDesktopBrowserBrandHints(secChUa, secChUaMobile);

  // 1. APK Capacitor (ChasseAPK / AlerteAPK)
  if (hasApkUa) {
    // Si un navigateur desktop/mobile standard (Chrome/Edge) falsifie l'User-Agent pour imiter l'APK
    if (brandedBrowserHints && !capacitorOrigin) {
      return {
        channel: 'web',
        source: 'web_default',
        suspiciousSpoof: true,
        spoofReason: 'apk_ua_with_browser_client_hints',
      };
    }
    return {
      channel: 'apk',
      source: 'apk_ua',
      suspiciousSpoof: false,
    };
  }

  // Fallback origine Capacitor native (sans User-Agent personnalisé)
  if (capacitorOrigin && (declaredChannel === 'apk' || uaLower.includes('wv') || uaLower.includes('mobile'))) {
    if (brandedBrowserHints && origin.toLowerCase().startsWith('http')) {
      return {
        channel: 'web',
        source: 'web_default',
        suspiciousSpoof: true,
        spoofReason: 'capacitor_origin_with_browser_hints',
      };
    }
    return {
      channel: 'apk',
      source: 'apk_origin',
      suspiciousSpoof: false,
    };
  }

  // 2. Logiciel Desktop Electron (SN-Chasse / SYSCODI-PORTAIL)
  if (hasDesktopUa) {
    // Electron envoie Chromium dans Sec-CH-UA, jamais "Google Chrome" ni "Microsoft Edge"
    if (brandedBrowserHints) {
      return {
        channel: 'web',
        source: 'web_default',
        suspiciousSpoof: true,
        spoofReason: 'desktop_ua_with_browser_client_hints',
      };
    }
    return {
      channel: 'desktop',
      source: 'desktop_ua',
      suspiciousSpoof: false,
    };
  }

  // 3. En-tête déclaratif X-Client-Channel envoyé sans signature correspondante -> ignoré & signalé
  if (declaredChannel === 'apk' || declaredChannel === 'desktop') {
    return {
      channel: 'web',
      source: 'web_default',
      suspiciousSpoof: true,
      spoofReason: `unverified_channel_header_${declaredChannel}`,
    };
  }

  // 4. Navigateur Web classique par défaut
  return {
    channel: 'web',
    source: 'web_default',
    suspiciousSpoof: false,
  };
}

export function detectClientChannel(req: Request): ClientChannelDetection {
  return detectClientChannelFromHeaders((req.headers || {}) as HeaderLike);
}

export function getChannelBlockedMessage(channel: ClientChannel): string {
  switch (channel) {
    case 'web':
      return "La connexion via navigateur web est actuellement désactivée pour ce domaine. Veuillez utiliser l'application autorisée ou contacter votre administrateur.";
    case 'desktop':
      return "La connexion via le logiciel de bureau est actuellement désactivée pour ce domaine. Veuillez contacter votre administrateur.";
    case 'apk':
      return "La connexion via l'application mobile est actuellement désactivée pour ce domaine. Veuillez contacter votre administrateur.";
  }
}
