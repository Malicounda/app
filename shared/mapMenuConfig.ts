/**
 * Contrat partagé pour le panneau de contrôle carte modulaire et les icônes/couleurs
 * des types de zones (Chasse & Zones protégées).
 */

export type MapIconType = 'builtin' | 'custom' | 'initials';
export type ProtectedZonePlacement = 'submenu' | 'main';
export type MapBasemapId = 'osm' | 'google_hybrid' | 'google_satellite' | 'google_plan' | 'topo' | 'satellite';

export const MAP_BASEMAP_OPTIONS: ReadonlyArray<{
  id: MapBasemapId;
  label: string;
  shortLabel: string;
  isSatelliteLike: boolean;
  maxZoom: number;
  accentGradient: string;
  previewTileUrl: string;
}> = [
  { id: 'google_hybrid', label: 'Google Hybride', shortLabel: 'Hybride', isSatelliteLike: true, maxZoom: 20, accentGradient: 'linear-gradient(135deg,#0f172a 0%,#1d4ed8 55%,#22c55e 100%)', previewTileUrl: '/basemaps/google-hybrid.webp' },
  { id: 'google_satellite', label: 'Google Satellite', shortLabel: 'G. Satellite', isSatelliteLike: true, maxZoom: 20, accentGradient: 'linear-gradient(135deg,#0c2340 0%,#166534 100%)', previewTileUrl: '/basemaps/google-satellite.webp' },
  { id: 'google_plan', label: 'Google Plan', shortLabel: 'G. Plan', isSatelliteLike: false, maxZoom: 20, accentGradient: 'linear-gradient(135deg,#bae6fd 0%,#bbf7d0 55%,#fef08a 100%)', previewTileUrl: '/basemaps/google-plan.webp' },
  { id: 'topo', label: 'Topographique', shortLabel: 'Topo', isSatelliteLike: false, maxZoom: 17, accentGradient: 'linear-gradient(135deg,#0ea5e9 0%,#22c55e 50%,#a16207 100%)', previewTileUrl: '/basemaps/topo.webp' },
  { id: 'osm', label: 'OpenStreetMap', shortLabel: 'OSM Plan', isSatelliteLike: false, maxZoom: 22, accentGradient: 'linear-gradient(135deg,#e2e8f0 0%,#86efac 55%,#fde68a 100%)', previewTileUrl: '/basemaps/osm.webp' },
  { id: 'satellite', label: 'Esri Satellite', shortLabel: 'Esri Sat.', isSatelliteLike: true, maxZoom: 17, accentGradient: 'linear-gradient(135deg,#0f291e 0%,#1e3a5f 100%)', previewTileUrl: '/basemaps/esri-satellite.webp' },
];

export interface MapMenuSystemItem {
  key: string;
  label: string;
  visible: boolean;
  iconType: MapIconType;
  iconValue: string;
  color: string;
  sortOrder: number;
  parentKey?: 'regions' | 'departements';
}

export interface DefaultProtectedZoneTypeSpec {
  key: string;
  label: string;
  color: string;
  iconType: MapIconType;
  iconValue: string;
  sortOrder: number;
  placement: ProtectedZonePlacement;
}

export const DEFAULT_MAP_SYSTEM_MENU_ITEMS: MapMenuSystemItem[] = [
  { key: 'alerts', label: 'Alertes', visible: true, iconType: 'builtin', iconValue: 'warning', color: '#dc2626', sortOrder: 1 },
  { key: 'infractions', label: 'Infractions', visible: true, iconType: 'builtin', iconValue: 'warning', color: '#d97706', sortOrder: 2 },
  { key: 'regions', label: 'Régions', visible: true, iconType: 'builtin', iconValue: 'map', color: '#111827', sortOrder: 3 },
  { key: 'eco_zones', label: 'Zones Éco.', visible: true, iconType: 'builtin', iconValue: 'leaf', color: '#15803d', sortOrder: 4, parentKey: 'regions' },
  { key: 'statuses', label: 'Statuts', visible: true, iconType: 'builtin', iconValue: 'palette', color: '#059669', sortOrder: 5 },
  { key: 'departements', label: 'Départements', visible: true, iconType: 'builtin', iconValue: 'layers', color: '#1e293b', sortOrder: 6 },
  { key: 'communes', label: 'Communes', visible: true, iconType: 'builtin', iconValue: 'layers', color: '#0f766e', sortOrder: 7, parentKey: 'departements' },
  { key: 'localites', label: 'Localités', visible: true, iconType: 'builtin', iconValue: 'marker', color: '#0284c7', sortOrder: 8, parentKey: 'departements' },
  { key: 'arrondissements', label: 'Arrondissements', visible: true, iconType: 'builtin', iconValue: 'map', color: '#475569', sortOrder: 9, parentKey: 'departements' },
  { key: 'protected_zones', label: 'Zones protégées', visible: true, iconType: 'builtin', iconValue: 'polygon', color: '#000000', sortOrder: 10 },
  { key: 'abattage', label: 'Abattage', visible: true, iconType: 'builtin', iconValue: 'rifle', color: '#be123c', sortOrder: 20 },
  { key: 'satellite', label: 'Fond de carte', visible: true, iconType: 'builtin', iconValue: 'satellite', color: '#334155', sortOrder: 21 },
];

export const DEFAULT_PROTECTED_ZONE_TYPES: DefaultProtectedZoneTypeSpec[] = [
  { key: 'foret_classee', label: 'Forêt classée', color: '#22c55e', iconType: 'builtin', iconValue: 'tree', sortOrder: 1, placement: 'submenu' },
  { key: 'reserve', label: 'Réserve', color: '#0ea5e9', iconType: 'initials', iconValue: 'RÉ', sortOrder: 2, placement: 'submenu' },
  { key: 'amp', label: 'AMP', color: '#0891b2', iconType: 'builtin', iconValue: 'water', sortOrder: 3, placement: 'submenu' },
  { key: 'zone_tampon', label: 'Zone tampon', color: '#34d399', iconType: 'builtin', iconValue: 'shield', sortOrder: 4, placement: 'submenu' },
  { key: 'exploitation_forestiere', label: 'Exploit. forest.', color: '#b45309', iconType: 'builtin', iconValue: 'wood', sortOrder: 5, placement: 'submenu' },
  { key: 'empietement', label: 'Empiétement', color: '#f59e0b', iconType: 'builtin', iconValue: 'warning', sortOrder: 6, placement: 'submenu' },
  { key: 'feux_brousse', label: 'Feux de brousse', color: '#ea580c', iconType: 'builtin', iconValue: 'fire', sortOrder: 7, placement: 'submenu' },
  { key: 'carriere', label: 'Carrière', color: '#38bdf8', iconType: 'initials', iconValue: 'CA', sortOrder: 8, placement: 'submenu' },
  { key: 'concession_miniere', label: 'Concession', color: '#9333ea', iconType: 'builtin', iconValue: 'industry', sortOrder: 9, placement: 'submenu' },
  { key: 'autre', label: 'Autre', color: '#6b7280', iconType: 'builtin', iconValue: 'marker', sortOrder: 10, placement: 'submenu' },
];

export function sanitizeHexColor(input: unknown, fallback = '#065f46'): string {
  const raw = String(input ?? '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw) || /^#[0-9a-fA-F]{3}$/.test(raw)) {
    return raw;
  }
  return fallback;
}

export function sanitizeIconType(input: unknown): MapIconType {
  const v = String(input ?? '').trim().toLowerCase();
  if (v === 'custom' || v === 'initials') return v;
  return 'builtin';
}

export function sanitizeIconValue(iconType: MapIconType, input: unknown, fallback = 'marker'): string {
  const raw = String(input ?? '').trim();
  if (!raw) return fallback;
  if (iconType === 'initials') {
    return raw.toUpperCase().slice(0, 3);
  }
  if (iconType === 'custom') {
    // Uniquement le nom de fichier sécurisé (aucun chemin relatif)
    const base = raw.split(/[\\/]/).pop() || '';
    return /^[a-zA-Z0-9._-]{1,120}$/.test(base) ? base : fallback;
  }
  return /^[a-z0-9_-]{1,40}$/i.test(raw) ? raw.toLowerCase() : fallback;
}

export function sanitizePlacement(input: unknown): ProtectedZonePlacement {
  return String(input ?? '').trim().toLowerCase() === 'main' ? 'main' : 'submenu';
}

export function mergeMapSystemMenuItems(raw: unknown): MapMenuSystemItem[] {
  const incoming = Array.isArray(raw) ? raw : [];
  const byKey = new Map<string, any>();
  for (const item of incoming) {
    if (item && typeof item === 'object' && typeof (item as any).key === 'string') {
      byKey.set(String((item as any).key).trim().toLowerCase(), item);
    }
  }

  const defaultKeys = new Set(DEFAULT_MAP_SYSTEM_MENU_ITEMS.map((d) => d.key));
  const merged: MapMenuSystemItem[] = DEFAULT_MAP_SYSTEM_MENU_ITEMS.map((def) => {
    const ov = byKey.get(def.key);
    if (!ov) return { ...def };
    const iconType = sanitizeIconType(ov.iconType ?? def.iconType);
    const label = String(ov.label ?? '').trim().slice(0, 48) || def.label;
    const sortOrder = Number.isFinite(Number(ov.sortOrder)) ? Math.round(Number(ov.sortOrder)) : def.sortOrder;
    return {
      key: def.key,
      label,
      visible: typeof ov.visible === 'boolean' ? ov.visible : def.visible,
      iconType,
      iconValue: sanitizeIconValue(iconType, ov.iconValue, def.iconValue),
      color: sanitizeHexColor(ov.color, def.color),
      sortOrder,
      ...(def.parentKey ? { parentKey: def.parentKey } : {}),
    };
  });

  // Conserver aussi les positions personnalisées des boutons de zones (zone:<key> / protected:<key>)
  for (const [k, ov] of byKey.entries()) {
    if (defaultKeys.has(k)) continue;
    if (!/^(zone|protected):[a-z0-9_-]{1,64}$/i.test(k)) continue;
    const iconType = sanitizeIconType(ov.iconType);
    const sortOrder = Number.isFinite(Number(ov.sortOrder)) ? Math.round(Number(ov.sortOrder)) : 15;
    merged.push({
      key: k,
      label: String(ov.label ?? k).trim().slice(0, 48) || k,
      visible: typeof ov.visible === 'boolean' ? ov.visible : true,
      iconType,
      iconValue: sanitizeIconValue(iconType, ov.iconValue, 'crosshairs'),
      color: sanitizeHexColor(ov.color, '#0ea5e9'),
      sortOrder,
    });
  }

  return merged.sort((a, b) => a.sortOrder - b.sortOrder);
}
