/**
 * Icônes dynamiques par domaine et par page - lues depuis la config thème admin.
 *
 * L'admin définit l'icône de chaque domaine et de chaque page via la page Thème ;
 * elle est stockée en base (theme_systeme.config) et synchronisée dans localStorage('theme:superadmin').
 */
import { NAV_MENU_CATALOG } from "@shared/navMenuCatalog";
import {
    Activity,
    AlertTriangle,
    Archive,
    Award,
    BarChart3,
    Bell,
    BookOpen,
    Briefcase,
    Coins,
    Compass,
    Database,
    FileText,
    Globe,
    History,
    Home,
    KeyRound,
    Layers,
    Leaf,
    Map as MapLucide,
    MapPin,
    MessageSquare,
    PenTool,
    Server,
    Settings,
    Shield,
    SlidersHorizontal,
    Sprout,
    Target,
    Trees,
    Users,
    type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { applySystemDialogStyleToDocument } from "./systemMessages";

/** Mapping nom d'icône (string) -> composant Lucide (partagé Accueil, Login, Thème et Sidebar) */
export const ICONS: Record<string, LucideIcon> = {
  Activity,
  AlertTriangle,
  Archive,
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Briefcase,
  Coins,
  Compass,
  Database,
  FileText,
  Globe,
  History,
  Home,
  KeyRound,
  Layers,
  Leaf,
  Map: MapLucide,
  MapPin,
  MessageSquare,
  PenTool,
  Server,
  Settings,
  Shield,
  SlidersHorizontal,
  Sprout,
  Target,
  Trees,
  Users,
};

export const PAGE_ICON_CHOICES = Object.keys(ICONS).sort();

/** Index inverse chemin -> clé de page (calculé une seule fois depuis NAV_MENU_CATALOG) */
const PATH_TO_PAGE_KEY: Array<{ path: string; key: string }> = NAV_MENU_CATALOG.flatMap((item) =>
  item.paths.map((p) => ({ path: p.toLowerCase(), key: item.key }))
).sort((a, b) => b.path.length - a.path.length);

/** Icônes par défaut quand aucun thème n'est configuré */
const DEFAULT_ICONS: Record<string, LucideIcon> = {
  CHASSE: Target,
  REBOISEMENT: Sprout,
  ALERTE: Bell,
  CITES: Globe,
  "PRODUITS FORESTIERS": Trees,
  "PRODUITS_FORESTIERS": Trees,
  PRODUITSFORESTIERS: Trees,
};

export type ThemeDomainEntry = {
  from?: string;
  to?: string;
  icon?: string;
  logoUrl?: string;
  /** Drapeau ou emblème spécifique à l'en-tête de ce domaine (vide = hérite du global). */
  headerFlagUrl?: string;
  /** Titre court d'en-tête Web / Desktop pour ce domaine (ex. SN Chasse, EF Alerte). */
  headerBrandTitle?: string;
  /** Sous-titre d'activité spécifique au domaine (Mobile / APK / En-tête). */
  headerSubtitle?: string;
  /** Surcharge optionnelle de la ligne 1 officielle pour ce domaine. */
  headerRepublicTitle?: string;
  /** Surcharge optionnelle de la ligne 2 institutionnelle pour ce domaine. */
  headerInstitutionSubtitle?: string;
  /** Description / slogan spécifique affiché sur la carte portail de ce domaine. */
  headerDescription?: string;
};

export type AppBrandingConfig = {
  /** Nom principal de l'application (onglet Identité et Configuration). */
  appName?: string;
  /** Nom court / Mobile de l'application. */
  appShortName?: string;
  /** Slogan / Sous-titre principal de l'application. */
  appSubtitle?: string;
  /** Logo principal de l'application SCODI (SVG, ICO, PNG, WebP). */
  appLogoUrl?: string;
  /** Mentions légales / Copyright de l'application. */
  appCopyright?: string;
  /** Informations de contact / support associées. */
  appContactInfo?: string;
  /** Drapeau ou emblème affiché dans l'en-tête (Web, Desktop, APK). */
  headerFlagUrl?: string;
  /** Emblème gauche (Blason / Armoiries du pays) : écran de chargement/actualisation et pied d'accueil mobile. */
  emblemLeftUrl?: string;
  /** Emblème droit (Logo Eaux et Forêts / Institutionnel) : écran de chargement/actualisation et pied d'accueil mobile. */
  emblemRightUrl?: string;
  /** Icône de l'onglet navigateur (favicon : SVG, ICO ou PNG). */
  browserFaviconUrl?: string;
  /** Titre de l'onglet navigateur / fenêtre Desktop. */
  browserTitle?: string;
  /** Ligne 1 officielle des en-têtes (ex. République du Sénégal). */
  republicTitle?: string;
  /** Ligne 2 institutionnelle des en-têtes (ex. Direction des Eaux et Forêts). */
  institutionSubtitle?: string;
  /** Sous-titre activité Chasse dans l'en-tête mobile / APK. */
  chasseHeaderSubtitle?: string;
  /** Sous-titre activité Alerte dans l'en-tête mobile / APK. */
  alerteHeaderSubtitle?: string;
  /** Titre court d'en-tête Web / Desktop à côté du drapeau (vide = auto par domaine : SN Chasse, EF Alerte...). */
  desktopBrandTitle?: string;
  /** Icône affichée dans les notifications système Windows / navigateur / PWA. */
  notificationIconUrl?: string;
  /** Nom d'application affiché dans l'en-tête des notifications système (manifest.json PWA). */
  notificationAppName?: string;
};

export const DEFAULT_APP_BRANDING: Required<AppBrandingConfig> = {
  appName: "SYSCoDi",
  appShortName: "SCoDi Mobile",
  appSubtitle: "Système de Contrôle et de Digitalisation",
  appLogoUrl: "/assets/logoprojets/Sans fond_Scodi/android-chrome-512x512.png",
  appCopyright: "© 2024 SYSCoDi - Système de Contrôle et de Digitalisation",
  appContactInfo: "",
  headerFlagUrl: "/assets/Flag_of_Senegal.svg",
  emblemLeftUrl: "/icon-blason.svg",
  emblemRightUrl: "",
  browserFaviconUrl: "/scodi-icon-192.png",
  browserTitle: "SYSCoDi (SCODI) - Gestion des ressources forestières, Chasse et Alertes",
  republicTitle: "République du Sénégal",
  institutionSubtitle: "Direction des Eaux et Forêts",
  chasseHeaderSubtitle: "Activité de Chasse Réglementaire",
  alerteHeaderSubtitle: "Système d'Alerte",
  desktopBrandTitle: "",
  notificationIconUrl: "/scodi-icon-192.png",
  notificationAppName: "SYSCoDi - Système de Contrôle et de Digitalisation",
};

type ThemeConfig = {
  domains?: Record<string, ThemeDomainEntry>;
  pageIcons?: Record<string, string>;
  branding?: AppBrandingConfig;
};

function readThemeCfg(): ThemeConfig | null {
  try {
    const raw = localStorage.getItem("theme:superadmin");
    return raw ? JSON.parse(raw) : null;
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
    return null;
   }
}

export type DomainVisual = {
  icon: LucideIcon;
  logoUrl: string | undefined;
};

/**
 * Résout l'icône et le logo d'un domaine à partir de la config thème.
 */
function resolveVisual(domainKey: string): DomainVisual {
  const cfg = readThemeCfg();
  const entry = cfg?.domains?.[domainKey];
  const iconName = entry?.icon?.trim();
  let logoUrl = entry?.logoUrl?.trim() || undefined;
  
  if (!logoUrl && domainKey === 'CHASSE') {
    logoUrl = '/logo_chasse.png';
  }
  
  const icon = (iconName && ICONS[iconName]) ? ICONS[iconName] : (DEFAULT_ICONS[domainKey] ?? Target);
  return { icon, logoUrl };
}

/**
 * Hook React : retourne { icon, logoUrl } du domaine et se met à jour
 * quand le thème change (événement `theme:superadmin:updated`).
 */
export function useDomainVisual(domainKey: string): DomainVisual {
  const [visual, setVisual] = useState<DomainVisual>(() => resolveVisual(domainKey));

  useEffect(() => {
    setVisual(resolveVisual(domainKey));

    const onUpdate = () => setVisual(resolveVisual(domainKey));
    window.addEventListener("theme:superadmin:updated", onUpdate);
    return () => window.removeEventListener("theme:superadmin:updated", onUpdate);
  }, [domainKey]);

  return visual;
}

/**
 * Hook de commodité : retourne uniquement le composant icône Lucide.
 */
export function useDomainIcon(domainKey: string): LucideIcon {
  return useDomainVisual(domainKey).icon;
}

/**
 * Hook React : retourne la table des icônes personnalisées par page (theme_systeme.config.pageIcons).
 */
export function usePageIcons(): Record<string, string> {
  const readMap = () => {
    const cfg = readThemeCfg();
    return cfg?.pageIcons && typeof cfg.pageIcons === 'object' ? cfg.pageIcons : {};
  };
  const [map, setMap] = useState<Record<string, string>>(readMap);

  useEffect(() => {
    const onUpdate = () => setMap(readMap());
    window.addEventListener("theme:superadmin:updated", onUpdate);
    return () => window.removeEventListener("theme:superadmin:updated", onUpdate);
  }, []);

  return map;
}

/**
 * Résout l'icône personnalisée d'un lien de menu à partir de son chemin.
 */
export function resolvePageIconForPath(
  href: string,
  pageIcons: Record<string, string> | undefined
): LucideIcon | null {
  if (!href || !pageIcons) return null;
  const clean = href.split('?')[0].split('#')[0].toLowerCase();
  const match = PATH_TO_PAGE_KEY.find((entry) => entry.path === clean || clean.startsWith(`${entry.path}/`));
  if (!match) return null;
  const iconName = pageIcons[match.key]?.trim();
  return iconName && ICONS[iconName] ? ICONS[iconName] : null;
}

/**
 * Résout la configuration dynamique d'en-têtes, logos institutionnels et identité applicative.
 */
export function resolveAppBranding(override?: AppBrandingConfig | null): Required<AppBrandingConfig> {
  const b = override ?? readThemeCfg()?.branding ?? {};
  const str = (v: unknown, fallback: string) =>
    typeof v === "string" && v.trim().length > 0 ? v.trim() : fallback;
  return {
    appName: str(b.appName, DEFAULT_APP_BRANDING.appName),
    appShortName: str(b.appShortName, DEFAULT_APP_BRANDING.appShortName),
    appSubtitle: str(b.appSubtitle, DEFAULT_APP_BRANDING.appSubtitle),
    appLogoUrl: str(b.appLogoUrl, DEFAULT_APP_BRANDING.appLogoUrl),
    appCopyright: str(b.appCopyright, DEFAULT_APP_BRANDING.appCopyright),
    appContactInfo: typeof b.appContactInfo === "string" ? b.appContactInfo.trim() : "",
    headerFlagUrl: str(b.headerFlagUrl, DEFAULT_APP_BRANDING.headerFlagUrl),
    emblemLeftUrl: str(b.emblemLeftUrl, DEFAULT_APP_BRANDING.emblemLeftUrl),
    emblemRightUrl: typeof b.emblemRightUrl === "string" ? b.emblemRightUrl.trim() : "",
    browserFaviconUrl: str(b.browserFaviconUrl, DEFAULT_APP_BRANDING.browserFaviconUrl),
    browserTitle: str(b.browserTitle, DEFAULT_APP_BRANDING.browserTitle),
    republicTitle: str(b.republicTitle, DEFAULT_APP_BRANDING.republicTitle),
    institutionSubtitle: str(b.institutionSubtitle, DEFAULT_APP_BRANDING.institutionSubtitle),
    chasseHeaderSubtitle: str(b.chasseHeaderSubtitle, DEFAULT_APP_BRANDING.chasseHeaderSubtitle),
    alerteHeaderSubtitle: str(b.alerteHeaderSubtitle, DEFAULT_APP_BRANDING.alerteHeaderSubtitle),
    desktopBrandTitle: typeof b.desktopBrandTitle === "string" ? b.desktopBrandTitle.trim() : "",
    notificationIconUrl: str(b.notificationIconUrl, DEFAULT_APP_BRANDING.notificationIconUrl),
    notificationAppName: str(b.notificationAppName, DEFAULT_APP_BRANDING.notificationAppName),
  };
}

function normalizeDomainLookupKey(key: string): string {
  return String(key || "")
    .trim()
    .toUpperCase()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ");
}

function findDomainThemeEntry(
  domains: Record<string, ThemeDomainEntry> | undefined,
  domainKey: string
): ThemeDomainEntry | undefined {
  if (!domains || !domainKey) return undefined;
  const direct = domains[domainKey] || domains[domainKey.toUpperCase()];
  if (direct) return direct;
  const wanted = normalizeDomainLookupKey(domainKey);
  if (!wanted) return undefined;
  for (const [k, val] of Object.entries(domains)) {
    if (normalizeDomainLookupKey(k) === wanted) return val;
  }
  return undefined;
}

/**
 * Retourne les valeurs par défaut d'en-tête pour n'importe quel domaine
 * (domaines connus + tout futur domaine créé dynamiquement dans SuperAdmin).
 */
export function getDefaultDomainBrandingMeta(
  domainKey: string,
  globalBranding?: Required<AppBrandingConfig>
): { brandTitle: string; headerSubtitle: string; logoUrl: string } {
  const b = globalBranding ?? resolveAppBranding();
  const norm = normalizeDomainLookupKey(domainKey);
  if (norm === "CHASSE") {
    return {
      brandTitle: "SN Chasse",
      headerSubtitle: b.chasseHeaderSubtitle,
      logoUrl: "/logo_chasse.png",
    };
  }
  if (norm === "ALERTE") {
    return {
      brandTitle: "EF Alerte",
      headerSubtitle: b.alerteHeaderSubtitle,
      logoUrl: "",
    };
  }
  if (norm === "CITES") {
    return {
      brandTitle: "SN e-CITES",
      headerSubtitle: "Système de Délivrance Informatisée des Permis CITES",
      logoUrl: "",
    };
  }
  if (norm === "REBOISEMENT") {
    return {
      brandTitle: "Reboisement",
      headerSubtitle: "Division REBOISEMENT",
      logoUrl: "",
    };
  }
  if (norm === "PRODUITS FORESTIERS") {
    return {
      brandTitle: "Produits Forestiers",
      headerSubtitle: "Suivi et Traçabilité des Produits Forestiers",
      logoUrl: "",
    };
  }
  const formatted = norm
    ? norm
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase())
    : "SN Chasse";
  return {
    brandTitle: formatted,
    headerSubtitle: `Espace ${formatted}`,
    logoUrl: "",
  };
}

export type ResolvedDomainBranding = {
  domainKey: string;
  headerFlagUrl: string;
  logoUrl: string;
  brandTitle: string;
  headerSubtitle: string;
  republicTitle: string;
  institutionSubtitle: string;
  description: string;
  emblemLeftUrl: string;
  emblemRightUrl: string;
};

/**
 * Résout l'identité complète d'un domaine spécifique en cascade :
 * Surcharge du domaine -> Configuration globale (En-têtes et Logos) -> Défaut du domaine.
 * Fonctionne automatiquement pour les domaines existants et tous les futurs domaines.
 */
export function resolveDomainBranding(
  domainKey?: string | null,
  cfgOverride?: { branding?: AppBrandingConfig; domains?: Record<string, ThemeDomainEntry> } | null
): ResolvedDomainBranding {
  const cfg = cfgOverride ?? readThemeCfg();
  const globalB = resolveAppBranding(cfg?.branding);
  let activeDom = String(domainKey || "").trim().toUpperCase();
  if (!activeDom && typeof window !== "undefined") {
    try {
      activeDom = String(localStorage.getItem("domain") || "").trim().toUpperCase();
    } catch {
      activeDom = "";
    }
  }
  const effectiveDom = activeDom || "CHASSE";
  const entry = findDomainThemeEntry(cfg?.domains, effectiveDom);
  const defaults = getDefaultDomainBrandingMeta(effectiveDom, globalB);
  const pick = (...vals: Array<string | undefined | null>) => {
    for (const v of vals) {
      if (typeof v === "string" && v.trim().length > 0) return v.trim();
    }
    return "";
  };

  return {
    domainKey: effectiveDom,
    headerFlagUrl: pick(entry?.headerFlagUrl, globalB.headerFlagUrl),
    logoUrl: pick(entry?.logoUrl, defaults.logoUrl),
    brandTitle: pick(entry?.headerBrandTitle, globalB.desktopBrandTitle, defaults.brandTitle),
    headerSubtitle: pick(entry?.headerSubtitle, defaults.headerSubtitle),
    republicTitle: pick(entry?.headerRepublicTitle, globalB.republicTitle),
    institutionSubtitle: pick(entry?.headerInstitutionSubtitle, globalB.institutionSubtitle),
    description: pick(entry?.headerDescription),
    emblemLeftUrl: globalB.emblemLeftUrl,
    emblemRightUrl: globalB.emblemRightUrl,
  };
}

/**
 * Applique dynamiquement le titre d'onglet navigateur et le favicon si configurés
 * (support natif SVG, ICO, PNG et WebP).
 */
export function applyAppBrandingToDocument(override?: AppBrandingConfig | null): void {
  if (typeof document === "undefined") return;
  try {
    const resolved = resolveAppBranding(override);
    if (resolved.browserTitle && document.title !== resolved.browserTitle) {
      document.title = resolved.browserTitle;
    }
    if (resolved.browserFaviconUrl) {
      const iconLinks = document.querySelectorAll<HTMLLinkElement>(
        'link[rel="icon"], link[rel="shortcut icon"]'
      );
      if (iconLinks.length > 0) {
        const lower = resolved.browserFaviconUrl.toLowerCase();
        const mime =
          lower.startsWith("data:image/svg") || lower.endsWith(".svg")
            ? "image/svg+xml"
            : lower.startsWith("data:image/x-icon") ||
                lower.startsWith("data:image/vnd.microsoft.icon") ||
                lower.endsWith(".ico")
              ? "image/x-icon"
              : lower.startsWith("data:image/webp") || lower.endsWith(".webp")
                ? "image/webp"
                : "image/png";
        iconLinks.forEach((link) => {
          if (link.getAttribute("href") !== resolved.browserFaviconUrl) {
            link.setAttribute("href", resolved.browserFaviconUrl);
            link.setAttribute("type", mime);
          }
        });
      }
    }
    applySystemDialogStyleToDocument();
  } catch {
    // ignore DOM errors
  }
}

/**
 * Hook React réactif : retourne les logos institutionnels, l'identité SCODI et les textes d'en-tête
 * et se met à jour immédiatement quand SuperAdmin applique le thème.
 */
export function useAppBranding(): Required<AppBrandingConfig> {
  const [branding, setBranding] = useState<Required<AppBrandingConfig>>(() => resolveAppBranding());

  useEffect(() => {
    const refresh = () => {
      const next = resolveAppBranding();
      setBranding(next);
      applyAppBrandingToDocument(next);
    };
    refresh();
    window.addEventListener("theme:superadmin:updated", refresh);
    return () => window.removeEventListener("theme:superadmin:updated", refresh);
  }, []);

  return branding;
}

/**
 * Hook React réactif : retourne les logos et textes d'en-tête spécifiques à un domaine
 * (avec héritage automatique vers En-têtes et Logos pour tout champ laissé vide).
 */
export function useDomainBranding(domainKey?: string | null): ResolvedDomainBranding {
  const [resolved, setResolved] = useState<ResolvedDomainBranding>(() =>
    resolveDomainBranding(domainKey)
  );

  useEffect(() => {
    const refresh = () => setResolved(resolveDomainBranding(domainKey));
    refresh();
    window.addEventListener("theme:superadmin:updated", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("theme:superadmin:updated", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [domainKey]);

  return resolved;
}
