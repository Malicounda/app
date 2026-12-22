/**
 * Registre dynamique unique des clients SCODI (APK mobiles, logiciels Desktop Electron et Web).
 * Source de verite partagee entre le serveur (diagnostics/API), les rapports de crash
 * et les interfaces SuperAdmin (Sessions & Crashs/Diagnostics).
 *
 * Convention obligatoire pour tout futur client :
 * - APK mobile : ajouter "<Nom>APK" dans appendUserAgent (Capacitor) et completer CLIENT_APP_REGISTRY si besoin.
 * - Logiciel Desktop : ajouter "<Nom>-Desktop" dans le User-Agent Electron (ou utiliser "Electron/").
 * Meme sans entree explicite, resolveClientAppIdentity detecte automatiquement "<Nom> APK" et "<Nom> Desktop".
 */

export type ClientAppChannel = 'apk' | 'desktop' | 'web';

export interface ClientAppDefinition {
  key: string;
  label: string;
  channel: ClientAppChannel;
  domain: string; // 'CHASSE' | 'ALERTE' | 'CITES' | 'REBOISEMENT' | 'ALL' | ...
  uaTokens: string[];
  badgeClass: string;
  legacyNames?: string[];
}

export interface ResolvedClientApp {
  appKey: string;
  appName: string;
  channel: ClientAppChannel;
  domain: string; // majuscule normalisee, ex: 'CHASSE', 'CITES', 'ALERTE', 'GLOBAL'
  domainLabel: string;
  badgeClass: string;
}

export const CLIENT_APP_REGISTRY: ClientAppDefinition[] = [
  {
    key: 'chasse-apk',
    label: 'SN Chasse APK',
    channel: 'apk',
    domain: 'CHASSE',
    uaTokens: ['ChasseAPK'],
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    legacyNames: ['SN Chasse'],
  },
  {
    key: 'chasse-desktop',
    label: 'SN Chasse Desktop',
    channel: 'desktop',
    domain: 'CHASSE',
    uaTokens: ['SN-Chasse-Desktop', 'SYSCODI-Desktop'],
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
  },
  {
    key: 'alerte-apk',
    label: 'EF Alerte APK',
    channel: 'apk',
    domain: 'ALERTE',
    uaTokens: ['AlerteAPK'],
    badgeClass: 'bg-orange-100 text-orange-800 border-orange-200',
    legacyNames: ['EF Alerte'],
  },
  {
    key: 'cites-apk',
    label: 'SN e-CITES APK',
    channel: 'apk',
    domain: 'CITES',
    uaTokens: ['CitesAPK'],
    badgeClass: 'bg-teal-100 text-teal-800 border-teal-200',
  },
  {
    key: 'reboisement-apk',
    label: 'Reboisement APK',
    channel: 'apk',
    domain: 'REBOISEMENT',
    uaTokens: ['ReboisementAPK'],
    badgeClass: 'bg-lime-100 text-lime-800 border-lime-200',
    legacyNames: ['Reboisement'],
  },
  {
    key: 'web',
    label: 'SYSCoDi Web',
    channel: 'web',
    domain: 'GLOBAL',
    uaTokens: [],
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
];

const FALLBACK_BADGE_CLASSES: Record<ClientAppChannel, string> = {
  apk: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  desktop: 'bg-cyan-100 text-cyan-800 border-cyan-200',
  web: 'bg-slate-100 text-slate-700 border-slate-200',
};

const KNOWN_DOMAIN_LABELS: Record<string, string> = {
  CHASSE: 'Chasse',
  ALERTE: 'Alerte',
  CITES: 'e-CITES',
  REBOISEMENT: 'Reboisement',
  PRODUITS_FORESTIERS: 'Produits Forestiers',
  'PRODUITS FORESTIERS': 'Produits Forestiers',
  SYSTEM: 'Système',
  GLOBAL: 'Multi-domaines',
};

export function normalizeDomainCode(rawDomain?: string | null, role?: string | null): string {
  const d = String(rawDomain || '').trim().toUpperCase().replace(/-/g, '_');
  if (d && d !== 'NULL' && d !== 'UNDEFINED' && d !== 'NATIVE' && d !== 'WEB') {
    if (d.includes('CITES')) return 'CITES';
    if (d.includes('CHASSE')) return 'CHASSE';
    if (d.includes('ALERTE')) return 'ALERTE';
    if (d.includes('REBOIS')) return 'REBOISEMENT';
    if (d.includes('PRODUIT') || d.includes('FORESTIER')) return 'PRODUITS_FORESTIERS';
    return d;
  }
  const r = String(role || '').trim().toLowerCase();
  if (r.startsWith('cites')) return 'CITES';
  if (r === 'hunter' || r === 'hunting-guide') return 'CHASSE';
  return 'GLOBAL';
}

export function formatDomainLabel(domainCode?: string | null): string {
  const normalized = normalizeDomainCode(domainCode);
  if (KNOWN_DOMAIN_LABELS[normalized]) return KNOWN_DOMAIN_LABELS[normalized];
  return normalized
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function humanizeTokenName(raw: string): string {
  const cleaned = raw.replace(/[-_]+/g, ' ').trim();
  if (!cleaned) return 'SYSCoDi';
  if (/^cites$/i.test(cleaned)) return 'SN e-CITES';
  if (/^chasse$/i.test(cleaned)) return 'SN Chasse';
  if (/^alerte$/i.test(cleaned)) return 'EF Alerte';
  return cleaned
    .split(/\s+/)
    .map((w) => (w.length <= 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

function buildDynamicResult(
  appKey: string,
  appName: string,
  channel: ClientAppChannel,
  domainCode: string,
  badgeClass?: string
): ResolvedClientApp {
  return {
    appKey,
    appName,
    channel,
    domain: domainCode,
    domainLabel: formatDomainLabel(domainCode),
    badgeClass: badgeClass || FALLBACK_BADGE_CLASSES[channel],
  };
}

/**
 * Identifie dynamiquement l'application cliente a partir du User-Agent, du domaine et des drapeaux d'execution.
 */
export function resolveClientAppIdentity(input: {
  userAgent?: string | null;
  domain?: string | null;
  role?: string | null;
  isNative?: boolean;
  isDesktop?: boolean;
  platform?: string | null;
}): ResolvedClientApp {
  const ua = String(input.userAgent || '');
  const plat = String(input.platform || '').toLowerCase();
  const domain = normalizeDomainCode(input.domain, input.role);
  const isDesktop =
    Boolean(input.isDesktop) ||
    plat.includes('desktop-electron') ||
    plat.includes('electron') ||
    /\bElectron\/\d+/i.test(ua) ||
    /SYSCODI-Desktop|SN-Chasse-Desktop/i.test(ua);

  // 1. Correspondance directe dans le registre canonique (APK + Desktop explicites)
  for (const def of CLIENT_APP_REGISTRY) {
    if (def.uaTokens.length === 0) continue;
    if (def.uaTokens.some((tok) => ua.toLowerCase().includes(tok.toLowerCase()))) {
      return buildDynamicResult(def.key, def.label, def.channel, def.domain, def.badgeClass);
    }
  }

  // 2. Detection dynamique future APK : "<Nom>APK" dans User-Agent
  const dynamicApkMatch = ua.match(/\b([A-Za-z0-9_-]{2,24})APK\b/);
  if (dynamicApkMatch && dynamicApkMatch[1]) {
    const token = dynamicApkMatch[1];
    const dynDomain = normalizeDomainCode(token, input.role);
    const label = `${humanizeTokenName(token)} APK`;
    const key = `${token.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-apk`;
    return buildDynamicResult(key, label, 'apk', dynDomain !== 'GLOBAL' ? dynDomain : domain);
  }

  // 3. Detection dynamique futur Desktop : "<Nom>-Desktop" dans User-Agent
  const dynamicDesktopMatch = ua.match(/\b([A-Za-z0-9_-]{2,24})-Desktop\b/i);
  if (dynamicDesktopMatch && dynamicDesktopMatch[1]) {
    const token = dynamicDesktopMatch[1];
    const dynDomain = normalizeDomainCode(token, input.role);
    const label = `${humanizeTokenName(token)} Desktop`;
    const key = `${token.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-desktop`;
    return buildDynamicResult(key, label, 'desktop', dynDomain !== 'GLOBAL' ? dynDomain : domain);
  }

  // 4. Desktop Electron sans jeton metier explicite -> rattachement dynamique au domaine (defaut SN Chasse Desktop)
  if (isDesktop) {
    if (domain && domain !== 'GLOBAL' && domain !== 'CHASSE') {
      const key = `${domain.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-desktop`;
      return buildDynamicResult(key, `${formatDomainLabel(domain)} Desktop`, 'desktop', domain);
    }
    const def = CLIENT_APP_REGISTRY.find((d) => d.key === 'chasse-desktop')!;
    return buildDynamicResult(def.key, def.label, def.channel, def.domain, def.badgeClass);
  }

  // 5. APK Capacitor / native sans jeton explicite -> rattachement dynamique au domaine
  const isNative =
    Boolean(input.isNative) ||
    plat === 'android-apk' ||
    plat === 'ios-ipa' ||
    /\bwv\b/i.test(ua);
  if (isNative) {
    const matchByDomain = CLIENT_APP_REGISTRY.find((d) => d.channel === 'apk' && d.domain === domain);
    if (matchByDomain) {
      return buildDynamicResult(
        matchByDomain.key,
        matchByDomain.label,
        matchByDomain.channel,
        matchByDomain.domain,
        matchByDomain.badgeClass
      );
    }
    if (domain && domain !== 'GLOBAL') {
      const key = `${domain.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-apk`;
      return buildDynamicResult(key, `${formatDomainLabel(domain)} APK`, 'apk', domain);
    }
    return buildDynamicResult('apk-syscodi', 'APK SYSCoDi', 'apk', 'GLOBAL');
  }

  // 6. Navigateur Web classique
  const webDef = CLIENT_APP_REGISTRY.find((d) => d.key === 'web')!;
  return buildDynamicResult(webDef.key, webDef.label, 'web', domain, webDef.badgeClass);
}

/**
 * Normalise une entree existante issue de apk_crash_reports (y compris les anciens libelles).
 */
export function normalizeStoredClientApp(input: {
  appName?: string | null;
  appChannel?: string | null;
  rawUserAgent?: string | null;
  platform?: string | null;
  userRole?: string | null;
  route?: string | null;
}): ResolvedClientApp {
  const rawName = String(input.appName || '').trim();
  const lowerName = rawName.toLowerCase();
  const ua = String(input.rawUserAgent || '');
  const plat = String(input.platform || '').toLowerCase();

  // Deduire un indice de domaine fiable depuis le canal, la route ou le role
  const route = String(input.route || '').toLowerCase();
  const routeDomain = route.startsWith('/cites')
    ? 'CITES'
    : route.startsWith('/alerte')
      ? 'ALERTE'
      : route.startsWith('/reboisement')
        ? 'REBOISEMENT'
        : null;
  const domainHint = normalizeDomainCode(input.appChannel || routeDomain, input.userRole);

  // Si Electron / Desktop est detecte meme dans une ancienne ligne "SYSCoDi Web"
  if (
    plat.includes('electron') ||
    /\bElectron\/\d+/i.test(ua) ||
    /SYSCODI-Desktop|SN-Chasse-Desktop/i.test(ua)
  ) {
    return resolveClientAppIdentity({
      userAgent: ua,
      domain: domainHint,
      role: input.userRole,
      isDesktop: true,
      platform: plat,
    });
  }

  // Correspondance directe ou alias historique dans le registre
  for (const def of CLIENT_APP_REGISTRY) {
    if (def.label.toLowerCase() === lowerName) {
      return buildDynamicResult(
        def.key,
        def.label,
        def.channel,
        def.domain === 'GLOBAL' ? domainHint : def.domain,
        def.badgeClass
      );
    }
    if (def.legacyNames?.some((ln) => ln.toLowerCase() === lowerName)) {
      return buildDynamicResult(def.key, def.label, def.channel, def.domain, def.badgeClass);
    }
  }

  // Ancien libelle generique "APK SYSCoDi" -> affiner via UA / canal / role
  if (lowerName === 'apk syscodi' || lowerName === 'native') {
    return resolveClientAppIdentity({
      userAgent: ua,
      domain: domainHint,
      role: input.userRole,
      isNative: true,
      platform: plat || 'android-apk',
    });
  }

  // Si c'est deja une future app personnalisee enregistree en base
  if (rawName) {
    const channel: ClientAppChannel = /\bdesktop\b|electron/i.test(rawName) || plat.includes('desktop-electron')
      ? 'desktop'
      : /\bapk\b|ipa/i.test(rawName) || plat === 'android-apk' || plat === 'ios-ipa'
        ? 'apk'
        : 'web';
    const key = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-app';
    return buildDynamicResult(key, rawName, channel, domainHint);
  }

  return resolveClientAppIdentity({
    userAgent: ua,
    domain: domainHint,
    role: input.userRole,
    platform: plat,
  });
}

export function getClientAppBadgeClass(appName?: string | null, channel?: ClientAppChannel): string {
  const lower = String(appName || '').trim().toLowerCase();
  const match = CLIENT_APP_REGISTRY.find(
    (d) =>
      d.label.toLowerCase() === lower ||
      d.legacyNames?.some((ln) => ln.toLowerCase() === lower)
  );
  if (match) return match.badgeClass;
  if (channel && FALLBACK_BADGE_CLASSES[channel]) return FALLBACK_BADGE_CLASSES[channel];
  if (/\bdesktop\b|electron/i.test(lower)) return FALLBACK_BADGE_CLASSES.desktop;
  if (/\bapk\b|ipa/i.test(lower)) return FALLBACK_BADGE_CLASSES.apk;
  return FALLBACK_BADGE_CLASSES.web;
}

/**
 * Deduit dynamiquement le domaine metier a partir d'une route API ou d'une URL.
 * Utilise par le Journal Securite / Surcharge SOC et tout futur module.
 */
export function inferDomainFromApiPath(rawPath?: string | null): string | null {
  const p = String(rawPath || '').toLowerCase().split('?')[0].trim();
  if (!p) return null;
  if (p.includes('/cites')) return 'CITES';
  if (
    p.includes('/hunter') ||
    p.includes('/permit') ||
    p.includes('/hunting-') ||
    p.includes('/carnet') ||
    p.includes('/guide') ||
    p.includes('/taxe') ||
    p.includes('/taxes') ||
    p.includes('/amodiataire') ||
    p.includes('/declaration-espece')
  ) {
    return 'CHASSE';
  }
  if (p.includes('/alert')) return 'ALERTE';
  if (p.includes('/reboisement') || p.includes('/pepinier')) return 'REBOISEMENT';
  if (p.includes('/infraction')) return 'INFRACTIONS';
  if (p.includes('/produits-forestier')) return 'PRODUITS_FORESTIERS';
  if (
    p.includes('/superadmin') ||
    p.includes('/domaines') ||
    p.includes('/settings') ||
    p.includes('/themes') ||
    p.includes('/client-diagnostics') ||
    p.includes('/auth') ||
    p.includes('/health')
  ) {
    return 'SYSTEM';
  }
  // Fallback dynamique pour tout futur domaine monte sous /api/<domaine>/...
  const dynMatch = p.match(/^\/api(?:\/v\d+)?\/([a-z0-9_-]{3,28})(?:\/|$)/);
  if (dynMatch && dynMatch[1]) {
    const seg = dynMatch[1];
    if (!['public', 'users', 'agents', 'messages', 'history', 'stats', 'sync', 'push', 'partner'].includes(seg)) {
      return seg.toUpperCase().replace(/-/g, '_');
    }
  }
  return null;
}
