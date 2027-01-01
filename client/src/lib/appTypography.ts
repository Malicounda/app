/**
 * Moteur typographique et de personnalisation visuelle globale + pages Login SCODI.
 * - Saisie administrateur simple en pixels (px) entiers et bornés.
 * - Compatible avec le zoom personnel de l'outil Apparence (rem sur <html>).
 * - Chargement non bloquant des polices Google Fonts sur Web (repli système instantané hors-ligne / APK).
 */

export interface FontFamilyOption {
  id: string;
  label: string;
  category: string;
  cssStack: string;
  googleFontFamily?: string;
}

export const FONT_FAMILY_CATALOG: FontFamilyOption[] = [
  {
    id: 'system',
    label: 'Système Moderne (Défaut SCODI)',
    category: 'Sans-serif natif',
    cssStack: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  },
  {
    id: 'inter',
    label: 'Inter',
    category: 'UI Moderne',
    cssStack: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    googleFontFamily: 'Inter:wght@400;500;600;700;800',
  },
  {
    id: 'plus-jakarta',
    label: 'Plus Jakarta Sans',
    category: 'Institutionnel Moderne',
    cssStack: '"Plus Jakarta Sans", "Inter", -apple-system, "Segoe UI", sans-serif',
    googleFontFamily: 'Plus+Jakarta+Sans:wght@400;500;600;700;800',
  },
  {
    id: 'roboto',
    label: 'Roboto',
    category: 'Standard Google / Android',
    cssStack: '"Roboto", -apple-system, "Segoe UI", Arial, sans-serif',
    googleFontFamily: 'Roboto:wght@400;500;700',
  },
  {
    id: 'open-sans',
    label: 'Open Sans',
    category: 'Haute lisibilité',
    cssStack: '"Open Sans", -apple-system, "Segoe UI", Arial, sans-serif',
    googleFontFamily: 'Open+Sans:wght@400;500;600;700',
  },
  {
    id: 'poppins',
    label: 'Poppins',
    category: 'Géométrique',
    cssStack: '"Poppins", "Inter", -apple-system, sans-serif',
    googleFontFamily: 'Poppins:wght@400;500;600;700',
  },
  {
    id: 'merriweather',
    label: 'Merriweather',
    category: 'Sérif Officiel',
    cssStack: '"Merriweather", Georgia, Cambria, "Times New Roman", serif',
    googleFontFamily: 'Merriweather:wght@400;700',
  },
  {
    id: 'jetbrains-mono',
    label: 'JetBrains Mono',
    category: 'Technique / Données',
    cssStack: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    googleFontFamily: 'JetBrains+Mono:wght@400;500;600;700',
  },
];

export interface LoginTypographyConfig {
  /** Identifiant de police dans FONT_FAMILY_CATALOG ('' = hériter de la police générale) */
  fontFamily?: string;
  /** Taille du titre principal Login en px (18..34) */
  titleSizePx?: number;
  /** Taille des libellés et textes Login en px (12..17) */
  textSizePx?: number;
  /** Couleur du titre principal (hex ou vide = défaut du domaine) */
  titleColor?: string;
  /** Couleur des textes et sous-titres (hex ou vide = défaut du domaine) */
  textColor?: string;
  /** Couleur du bouton principal / accent Login (hex ou vide = défaut du domaine) */
  accentColor?: string;
  /** Couleur de fond de la carte Login (hex ou vide = défaut du domaine) */
  cardBgColor?: string;
  /** Couleur de fond de la page Login (hex ou vide = défaut du domaine) */
  pageBgColor?: string;
}

export interface AppTypographyConfig {
  /** Police principale de l'application */
  fontFamily?: string;
  /** Police des titres ('' = identique à la police principale) */
  headingFontFamily?: string;
  /** Taille du contenu des pages en px (12..18, défaut 14) */
  baseSizePx?: number;
  /** Taille des titres principaux h1 / h2 / .page-title en px (18..32, défaut 22) */
  headingSizePx?: number;
  /** Taille des textes dans les tableaux en px (11..16, défaut 13) */
  tableSizePx?: number;
  /** Taille du texte du menu latéral en px (12..16, défaut 14) */
  sidebarSizePx?: number;
  /** Interligne global (1.35 | 1.5 | 1.65) */
  lineHeight?: number;
  /** Couleur du texte principal (vide = défaut du thème actif) */
  textColor?: string;
  /** Couleur des titres (vide = défaut du thème actif) */
  headingColor?: string;
  /** Couleur des textes secondaires (vide = défaut du thème actif) */
  mutedColor?: string;
  /** Personnalisation globale des pages de connexion */
  login?: LoginTypographyConfig;
  /** Surcharges spécifiques par domaine de connexion (CHASSE, ALERTE, CITES, REBOISEMENT, SYSTEM...) */
  loginByDomain?: Record<string, LoginTypographyConfig>;
}

export const DEFAULT_LOGIN_TYPOGRAPHY: Required<LoginTypographyConfig> = {
  fontFamily: '',
  titleSizePx: 24,
  textSizePx: 14,
  titleColor: '',
  textColor: '',
  accentColor: '',
  cardBgColor: '',
  pageBgColor: '',
};

export const DEFAULT_APP_TYPOGRAPHY: Required<Omit<AppTypographyConfig, 'login' | 'loginByDomain'>> & {
  login: Required<LoginTypographyConfig>;
  loginByDomain: Record<string, LoginTypographyConfig>;
} = {
  fontFamily: 'system',
  headingFontFamily: '',
  baseSizePx: 14,
  headingSizePx: 22,
  tableSizePx: 13,
  sidebarSizePx: 14,
  lineHeight: 1.5,
  textColor: '',
  headingColor: '',
  mutedColor: '',
  login: { ...DEFAULT_LOGIN_TYPOGRAPHY },
  loginByDomain: {},
};

export interface TypographyPreset {
  id: string;
  name: string;
  description: string;
  values: Partial<AppTypographyConfig>;
}

export const TYPOGRAPHY_PRESETS: TypographyPreset[] = [
  {
    id: 'scodi-default',
    name: 'Institutionnel SCODI (Défaut)',
    description: 'Équilibre optimal sur PC, Desktop et APK (14 px contenu, 13 px tableaux).',
    values: {
      fontFamily: 'system',
      headingFontFamily: '',
      baseSizePx: 14,
      headingSizePx: 22,
      tableSizePx: 13,
      sidebarSizePx: 14,
      lineHeight: 1.5,
      textColor: '',
      headingColor: '',
      mutedColor: '',
    },
  },
  {
    id: 'compact-pro',
    name: 'Compact Haute Densité',
    description: 'Idéal pour grands tableaux et écrans 13 pouces (13 px contenu, 12 px tableaux).',
    values: {
      fontFamily: 'inter',
      headingFontFamily: '',
      baseSizePx: 13,
      headingSizePx: 20,
      tableSizePx: 12,
      sidebarSizePx: 13,
      lineHeight: 1.35,
    },
  },
  {
    id: 'comfort-reading',
    name: 'Confort Lecture',
    description: 'Police aérée et taille généreuse pour tablettes et grands écrans (15 px contenu).',
    values: {
      fontFamily: 'plus-jakarta',
      headingFontFamily: '',
      baseSizePx: 15,
      headingSizePx: 24,
      tableSizePx: 14,
      sidebarSizePx: 14,
      lineHeight: 1.65,
    },
  },
  {
    id: 'official-serif',
    name: 'Officiel Administratif',
    description: 'Titres en sérif solennel (Merriweather) associés à Open Sans pour le contenu.',
    values: {
      fontFamily: 'open-sans',
      headingFontFamily: 'merriweather',
      baseSizePx: 14,
      headingSizePx: 23,
      tableSizePx: 13,
      sidebarSizePx: 14,
      lineHeight: 1.5,
    },
  },
];

function clampPx(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampLineHeight(val: unknown, fallback = 1.5): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  if (n <= 1.4) return 1.35;
  if (n >= 1.6) return 1.65;
  return 1.5;
}

function cleanHexColor(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  return '';
}

export function getFontFamilyOption(id?: string | null): FontFamilyOption {
  const key = String(id || '').trim();
  return FONT_FAMILY_CATALOG.find((f) => f.id === key) || FONT_FAMILY_CATALOG[0];
}

export function resolveLoginTypography(
  raw?: LoginTypographyConfig | null,
  fallbackBase?: Required<LoginTypographyConfig>
): Required<LoginTypographyConfig> {
  const base = fallbackBase || DEFAULT_LOGIN_TYPOGRAPHY;
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    fontFamily: typeof src.fontFamily === 'string' && src.fontFamily.trim() ? src.fontFamily.trim() : base.fontFamily,
    titleSizePx: src.titleSizePx !== undefined ? clampPx(src.titleSizePx, 18, 34, base.titleSizePx) : base.titleSizePx,
    textSizePx: src.textSizePx !== undefined ? clampPx(src.textSizePx, 12, 17, base.textSizePx) : base.textSizePx,
    titleColor: cleanHexColor(src.titleColor) || base.titleColor,
    textColor: cleanHexColor(src.textColor) || base.textColor,
    accentColor: cleanHexColor(src.accentColor) || base.accentColor,
    cardBgColor: cleanHexColor(src.cardBgColor) || base.cardBgColor,
    pageBgColor: cleanHexColor(src.pageBgColor) || base.pageBgColor,
  };
}

export function resolveAppTypography(raw?: AppTypographyConfig | null): typeof DEFAULT_APP_TYPOGRAPHY {
  const src = raw && typeof raw === 'object' ? raw : {};
  const loginGlobal = resolveLoginTypography(src.login, DEFAULT_LOGIN_TYPOGRAPHY);
  const loginByDomain: Record<string, LoginTypographyConfig> = {};
  if (src.loginByDomain && typeof src.loginByDomain === 'object') {
    for (const [k, v] of Object.entries(src.loginByDomain)) {
      if (v && typeof v === 'object') {
        loginByDomain[k.toUpperCase()] = { ...v };
      }
    }
  }
  return {
    fontFamily: typeof src.fontFamily === 'string' && src.fontFamily.trim() ? src.fontFamily.trim() : DEFAULT_APP_TYPOGRAPHY.fontFamily,
    headingFontFamily: typeof src.headingFontFamily === 'string' ? src.headingFontFamily.trim() : '',
    baseSizePx: clampPx(src.baseSizePx, 12, 18, DEFAULT_APP_TYPOGRAPHY.baseSizePx),
    headingSizePx: clampPx(src.headingSizePx, 18, 32, DEFAULT_APP_TYPOGRAPHY.headingSizePx),
    tableSizePx: clampPx(src.tableSizePx, 11, 16, DEFAULT_APP_TYPOGRAPHY.tableSizePx),
    sidebarSizePx: clampPx(src.sidebarSizePx, 12, 16, DEFAULT_APP_TYPOGRAPHY.sidebarSizePx),
    lineHeight: clampLineHeight(src.lineHeight, DEFAULT_APP_TYPOGRAPHY.lineHeight),
    textColor: cleanHexColor(src.textColor),
    headingColor: cleanHexColor(src.headingColor),
    mutedColor: cleanHexColor(src.mutedColor),
    login: loginGlobal,
    loginByDomain,
  };
}

export function detectLoginDomainFromLocation(location?: string | null): string | null {
  const path = String(location || (typeof window !== 'undefined' ? window.location.pathname : '') || '')
    .trim()
    .toLowerCase();
  if (path === '/login') return 'CHASSE';
  if (path === '/alerte-login') return 'ALERTE';
  if (path === '/cites-login') return 'CITES';
  if (path === '/reboisement-login') return 'REBOISEMENT';
  if (path === '/connexion') return 'SYSTEM';
  return null;
}

function ensureGoogleFontsLoaded(fontIds: string[]): void {
  if (typeof document === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const families = Array.from(
    new Set(
      fontIds
        .map((id) => getFontFamilyOption(id).googleFontFamily)
        .filter((f): f is string => Boolean(f))
    )
  );

  const linkId = 'scodi-dynamic-google-fonts';
  const existing = document.getElementById(linkId) as HTMLLinkElement | null;

  if (families.length === 0) {
    if (existing) existing.remove();
    return;
  }

  const href = `https://fonts.googleapis.com/css2?${families.map((f) => `family=${f}`).join('&')}&display=swap`;
  if (existing && existing.href === href) return;

  const link = existing || document.createElement('link');
  link.id = linkId;
  link.rel = 'stylesheet';
  link.href = href;
  if (!existing) {
    document.head.appendChild(link);
  }
}

function setOrRemoveVar(html: HTMLElement, name: string, value?: string | null): void {
  if (value && value.trim()) {
    html.style.setProperty(name, value.trim());
  } else {
    html.style.removeProperty(name);
  }
}

function setOrRemoveAttr(html: HTMLElement, attr: string, enabled: boolean): void {
  if (enabled) {
    html.setAttribute(attr, '1');
  } else {
    html.removeAttribute(attr);
  }
}

/**
 * Applique de façon synchrone la typographie générale et celle des pages Login sur `<html>`.
 * Si la configuration est strictement par défaut, aucun attribut de surcharge n'est posé
 * afin de préserver 100 % le rendu d'origine.
 */
export function applyTypographyToDocument(
  rawConfig?: AppTypographyConfig | null,
  location?: string | null
): void {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  const cfg = resolveAppTypography(rawConfig);

  const hasCustomAppTypography =
    cfg.fontFamily !== DEFAULT_APP_TYPOGRAPHY.fontFamily ||
    Boolean(cfg.headingFontFamily) ||
    cfg.baseSizePx !== DEFAULT_APP_TYPOGRAPHY.baseSizePx ||
    cfg.headingSizePx !== DEFAULT_APP_TYPOGRAPHY.headingSizePx ||
    cfg.tableSizePx !== DEFAULT_APP_TYPOGRAPHY.tableSizePx ||
    cfg.sidebarSizePx !== DEFAULT_APP_TYPOGRAPHY.sidebarSizePx ||
    cfg.lineHeight !== DEFAULT_APP_TYPOGRAPHY.lineHeight ||
    Boolean(cfg.textColor) ||
    Boolean(cfg.headingColor) ||
    Boolean(cfg.mutedColor);

  const bodyFont = getFontFamilyOption(cfg.fontFamily);
  const headingFont = cfg.headingFontFamily ? getFontFamilyOption(cfg.headingFontFamily) : bodyFont;

  // Résolution de la config Login pour le domaine courant (ou global)
  const activeLoginDomain = detectLoginDomainFromLocation(location);
  const domainOverride = activeLoginDomain ? cfg.loginByDomain[activeLoginDomain] : undefined;
  const effectiveLogin = resolveLoginTypography(domainOverride, cfg.login);
  const loginFont = effectiveLogin.fontFamily ? getFontFamilyOption(effectiveLogin.fontFamily) : bodyFont;

  const hasCustomLoginTypography =
    Boolean(effectiveLogin.fontFamily) ||
    cfg.fontFamily !== DEFAULT_APP_TYPOGRAPHY.fontFamily ||
    effectiveLogin.titleSizePx !== DEFAULT_LOGIN_TYPOGRAPHY.titleSizePx ||
    effectiveLogin.textSizePx !== DEFAULT_LOGIN_TYPOGRAPHY.textSizePx ||
    Boolean(effectiveLogin.titleColor) ||
    Boolean(effectiveLogin.textColor) ||
    Boolean(effectiveLogin.accentColor) ||
    Boolean(effectiveLogin.cardBgColor) ||
    Boolean(effectiveLogin.pageBgColor);

  ensureGoogleFontsLoaded([
    cfg.fontFamily,
    cfg.headingFontFamily || cfg.fontFamily,
    effectiveLogin.fontFamily || cfg.fontFamily,
  ]);

  if (hasCustomAppTypography) {
    html.setAttribute('data-scodi-custom-typography', '1');
    setOrRemoveVar(html, '--scodi-font-family', bodyFont.cssStack);
    setOrRemoveVar(html, '--scodi-heading-font-family', headingFont.cssStack);
    setOrRemoveVar(html, '--scodi-content-px', `${cfg.baseSizePx}px`);
    setOrRemoveVar(html, '--scodi-heading-px', `${cfg.headingSizePx}px`);
    setOrRemoveVar(html, '--scodi-table-px', `${cfg.tableSizePx}px`);
    setOrRemoveVar(html, '--scodi-sidebar-px', `${cfg.sidebarSizePx}px`);
    setOrRemoveVar(html, '--scodi-line-height', String(cfg.lineHeight));
    setOrRemoveVar(html, '--scodi-text-color', cfg.textColor);
    setOrRemoveVar(html, '--scodi-heading-color', cfg.headingColor);
    setOrRemoveVar(html, '--scodi-muted-color', cfg.mutedColor);
    setOrRemoveAttr(html, 'data-scodi-has-text-color', Boolean(cfg.textColor));
    setOrRemoveAttr(html, 'data-scodi-has-heading-color', Boolean(cfg.headingColor));
    setOrRemoveAttr(html, 'data-scodi-has-muted-color', Boolean(cfg.mutedColor));
  } else {
    html.removeAttribute('data-scodi-custom-typography');
    ['data-scodi-has-text-color', 'data-scodi-has-heading-color', 'data-scodi-has-muted-color'].forEach((a) =>
      html.removeAttribute(a)
    );
    [
      '--scodi-font-family',
      '--scodi-heading-font-family',
      '--scodi-content-px',
      '--scodi-heading-px',
      '--scodi-table-px',
      '--scodi-sidebar-px',
      '--scodi-line-height',
      '--scodi-text-color',
      '--scodi-heading-color',
      '--scodi-muted-color',
    ].forEach((v) => html.style.removeProperty(v));
  }

  if (hasCustomLoginTypography) {
    html.setAttribute('data-scodi-custom-login', '1');
    setOrRemoveVar(html, '--scodi-login-font-family', loginFont.cssStack);
    setOrRemoveVar(html, '--scodi-login-title-px', `${effectiveLogin.titleSizePx}px`);
    setOrRemoveVar(html, '--scodi-login-text-px', `${effectiveLogin.textSizePx}px`);
    setOrRemoveVar(html, '--scodi-login-title-color', effectiveLogin.titleColor);
    setOrRemoveVar(html, '--scodi-login-text-color', effectiveLogin.textColor);
    setOrRemoveVar(html, '--scodi-login-accent-color', effectiveLogin.accentColor);
    setOrRemoveVar(html, '--scodi-login-card-bg', effectiveLogin.cardBgColor);
    setOrRemoveVar(html, '--scodi-login-page-bg', effectiveLogin.pageBgColor);
    setOrRemoveAttr(html, 'data-scodi-login-has-title-color', Boolean(effectiveLogin.titleColor));
    setOrRemoveAttr(html, 'data-scodi-login-has-text-color', Boolean(effectiveLogin.textColor));
    setOrRemoveAttr(html, 'data-scodi-login-has-accent', Boolean(effectiveLogin.accentColor));
    setOrRemoveAttr(html, 'data-scodi-login-has-card-bg', Boolean(effectiveLogin.cardBgColor));
    setOrRemoveAttr(html, 'data-scodi-login-has-page-bg', Boolean(effectiveLogin.pageBgColor));
  } else {
    html.removeAttribute('data-scodi-custom-login');
    [
      'data-scodi-login-has-title-color',
      'data-scodi-login-has-text-color',
      'data-scodi-login-has-accent',
      'data-scodi-login-has-card-bg',
      'data-scodi-login-has-page-bg',
    ].forEach((a) => html.removeAttribute(a));
    [
      '--scodi-login-font-family',
      '--scodi-login-title-px',
      '--scodi-login-text-px',
      '--scodi-login-title-color',
      '--scodi-login-text-color',
      '--scodi-login-accent-color',
      '--scodi-login-card-bg',
      '--scodi-login-page-bg',
    ].forEach((v) => html.style.removeProperty(v));
  }
}
