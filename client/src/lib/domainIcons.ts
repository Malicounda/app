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

type ThemeDomainEntry = { from?: string; to?: string; icon?: string; logoUrl?: string };
type ThemeConfig = {
  domains?: Record<string, ThemeDomainEntry>;
  pageIcons?: Record<string, string>;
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
