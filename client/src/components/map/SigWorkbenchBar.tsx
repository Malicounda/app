import proj4 from 'proj4';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Calculator,
  Check,
  CheckSquare,
  ChevronDown,
  Clock,
  Crosshair,
  Download,
  GripHorizontal,
  GripVertical,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Paintbrush,
  Pencil,
  Plus,
  PlusCircle,
  Save,
  ScanSearch,
  Search,
  Table2,
  Tag,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { saveSigLayerToDisk, type SigExportFormat } from '@/lib/sigExport';
import { exportArrayToCsv, exportMultiSheetXlsx } from '@/utils/export';
import { resolveApiUrl } from '@/utils/environment';
import { repairMojibakeText } from '../../../../shared/textEncoding';
import { MapComposerDialog, type ComposerBasemapId, type ComposerLegendEntry } from './MapComposerDialog';
import { SigImportPreviewDialog } from './SigImportPreviewDialog';

export type SigFillPattern = 'solid' | 'outline' | 'hatch' | 'cross' | 'dots' | 'vegetation';
export type SigPointSymbol = 'dot' | 'pin' | 'target' | 'diamond' | 'triangle' | 'star';

export interface SigWorkLayer {
  id: number;
  name: string;
  sourceFormat: string;
  operationType: string | null;
  referenceLayerKey: string | null;
  color: string;
  fillOpacity: number;
  fillPattern?: SigFillPattern;
  pointSymbol?: SigPointSymbol;
  pointSize?: number;
  labelField: string | null;
  showLabels: boolean;
  isVisible: boolean;
  surfaceHa: number;
  perimeterKm: number;
  featureCount: number;
  geojson: GeoJSON.FeatureCollection;
  isTemporary?: boolean;
}

export interface ActiveMapTarget {
  key: string;
  label: string;
  group: string;
}

export interface SigHighlightState {
  layerId: number;
  featureIndices: number[];
  shouldZoom?: boolean;
}

export type SigDrawMode = 'point' | 'line' | 'polygon';

export interface SigDrawSession {
  mode: SigDrawMode;
  points: Array<[number, number]>;
  color: string;
}

type SpatialOp = 'intersection' | 'clip' | 'difference' | 'merge' | 'vertices';

interface SigWorkbenchBarProps {
  workLayers: SigWorkLayer[];
  onWorkLayersChange: (layers: SigWorkLayer[]) => void;
  drawerOpen?: boolean;
  onDrawerOpenChange?: (open: boolean) => void;
  drawerMinimized?: boolean;
  onDrawerMinimizedChange?: (minimized: boolean) => void;
  onFocusLocation: (lat: number, lon: number, label: string, zoom?: number) => void;
  onZoomToLayer?: (layer: SigWorkLayer) => void;
  sigHighlight?: SigHighlightState | null;
  onHighlightChange?: (hl: SigHighlightState | null) => void;
  sigSelectMode?: boolean;
  onSigSelectModeChange?: (active: boolean) => void;
  sigDrawSession?: SigDrawSession | null;
  onSigDrawSessionChange?: (session: SigDrawSession | null) => void;
  onActiveLayerIdChange?: (layerId: number | null) => void;
  onAvoidRectChange?: (rect: { left: number; top: number; width: number; height: number } | null) => void;
  leftReservePx?: number;
  rightReservePx?: number;
  activeMapTargets?: ActiveMapTarget[];
  legendEntries: ComposerLegendEntry[];
  defaultAuthor?: string;
  activeBasemap?: ComposerBasemapId;
  getMapView?: () => { center: [number, number]; zoom: number } | null;
}

const OP_LABELS: Record<SpatialOp, string> = {
  intersection: 'Intersection',
  clip: 'Couper',
  difference: 'Différence',
  merge: 'Fusion',
  vertices: 'Extraire sommets',
};

const OP_DESCRIPTIONS: Record<SpatialOp, string> = {
  intersection: 'Zone commune où les 2 couches se touchent',
  clip: 'Découpe la source selon le contour de la cible',
  difference: 'Zones où les couches ne se touchent pas',
  merge: 'Réunit 2 couches ou plus en une seule',
  vertices: 'Extrait les sommets (bornes X/Y) d’une ou plusieurs couches',
};

const FILL_PATTERNS: Array<{ id: SigFillPattern; label: string }> = [
  { id: 'solid', label: 'Simple' },
  { id: 'outline', label: 'Bordure' },
  { id: 'hatch', label: 'Hachures' },
  { id: 'cross', label: 'Croix' },
  { id: 'dots', label: 'Points' },
  { id: 'vegetation', label: 'Verdure' },
];

const POINT_SYMBOLS: Array<{ id: SigPointSymbol; label: string }> = [
  { id: 'dot', label: 'Point' },
  { id: 'pin', label: 'Repère GPS' },
  { id: 'target', label: 'Borne' },
  { id: 'diamond', label: 'Losange' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'star', label: 'Étoile' },
];

const QUICK_FILL_COLORS = [
  '#0b5d3f',
  '#16a34a',
  '#84cc16',
  '#eab308',
  '#f97316',
  '#dc2626',
  '#e11d48',
  '#d946ef',
  '#7c3aed',
  '#2563eb',
  '#0891b2',
  '#334155',
];

const PATTERN_STORAGE_KEY = 'scodi_sig_layer_patterns_v1';
const POINT_STYLE_STORAGE_KEY = 'scodi_sig_layer_point_styles_v1';

function loadSavedPatterns(): Record<string, SigFillPattern> {
  try {
    const raw = localStorage.getItem(PATTERN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLayerPatternLocal(layerId: number, pattern: SigFillPattern) {
  try {
    const current = loadSavedPatterns();
    current[String(layerId)] = pattern;
    localStorage.setItem(PATTERN_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore quota errors
  }
}

function loadSavedPointStyles(): Record<string, { pointSymbol?: SigPointSymbol; pointSize?: number }> {
  try {
    const raw = localStorage.getItem(POINT_STYLE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLayerPointStyleLocal(layerId: number, patch: { pointSymbol?: SigPointSymbol; pointSize?: number }) {
  try {
    const current = loadSavedPointStyles();
    current[String(layerId)] = { ...(current[String(layerId)] || {}), ...patch };
    localStorage.setItem(POINT_STYLE_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore quota errors
  }
}

const LAYER_ORDER_STORAGE_KEY = 'scodi_sig_layer_order_v1';

function loadSavedLayerOrder(): number[] {
  try {
    const raw = localStorage.getItem(LAYER_ORDER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((n) => Number(n)).filter((n) => Number.isFinite(n)) : [];
  } catch {
    return [];
  }
}

function saveLayerOrderLocal(layers: SigWorkLayer[]) {
  try {
    localStorage.setItem(LAYER_ORDER_STORAGE_KEY, JSON.stringify(layers.map((l) => l.id)));
  } catch {
    // ignore quota errors
  }
}

function applySavedLayerOrder(layers: SigWorkLayer[]): SigWorkLayer[] {
  const order = loadSavedLayerOrder();
  if (order.length === 0) return layers;
  const rank = new Map(order.map((id, idx) => [id, idx]));
  return [...layers].sort((a, b) => {
    const ra = rank.has(a.id) ? (rank.get(a.id) as number) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b.id) ? (rank.get(b.id) as number) : Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });
}

const PointSymbolSwatch: React.FC<{ symbol: SigPointSymbol; color: string; size?: number }> = ({
  symbol,
  color,
  size = 18,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" className="shrink-0" aria-hidden="true">
    {symbol === 'dot' && <circle cx="12" cy="12" r="7.5" fill={color} stroke="#ffffff" strokeWidth="2" />}
    {symbol === 'pin' && (
      <>
        <path
          d="M12 2C7.86 2 4.5 5.36 4.5 9.5C4.5 14.9 12 22.5 12 22.5C12 22.5 19.5 14.9 19.5 9.5C19.5 5.36 16.14 2 12 2Z"
          fill={color}
        />
        <circle cx="12" cy="9.5" r="3" fill="#ffffff" />
      </>
    )}
    {symbol === 'target' && (
      <>
        <circle cx="12" cy="12" r="7" fill={color} fillOpacity="0.2" stroke={color} strokeWidth="2" />
        <path d="M12 2.5V6.5M12 17.5V21.5M2.5 12H6.5M17.5 12H21.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
        <circle cx="12" cy="12" r="3.2" fill={color} />
      </>
    )}
    {symbol === 'diamond' && <polygon points="12,3 21,12 12,21 3,12" fill={color} />}
    {symbol === 'triangle' && <polygon points="12,3.5 21,20 3,20" fill={color} />}
    {symbol === 'star' && (
      <polygon points="12,2.5 14.9,8.5 21.5,9.3 16.6,13.9 17.9,20.5 12,17.2 6.1,20.5 7.4,13.9 2.5,9.3 9.1,8.5" fill={color} />
    )}
  </svg>
);

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;

function haversineMeters(a: number[], b: number[]): number {
  const lat1 = a[1] * DEG_TO_RAD;
  const lat2 = b[1] * DEG_TO_RAD;
  const dLat = lat2 - lat1;
  const dLon = (b[0] - a[0]) * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function computeRingLengthKm(coords: number[][]): number {
  let meters = 0;
  for (let i = 0; i + 1 < coords.length; i++) {
    if (coords[i]?.length >= 2 && coords[i + 1]?.length >= 2) {
      meters += haversineMeters(coords[i], coords[i + 1]);
    }
  }
  return meters / 1000;
}

function computeRingAreaHa(ring: number[][]): number {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let total = 0;
  const len = ring.length;
  for (let i = 0; i < len; i++) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % len];
    if (!p1 || !p2 || p1.length < 2 || p2.length < 2) continue;
    total += (p2[0] - p1[0]) * DEG_TO_RAD * (2 + Math.sin(p1[1] * DEG_TO_RAD) + Math.sin(p2[1] * DEG_TO_RAD));
  }
  const areaM2 = Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
  return areaM2 / 10000;
}

function computePolygonMetrics(rings: number[][][]): { areaHa: number; perimKm: number } {
  if (!Array.isArray(rings) || rings.length === 0) return { areaHa: 0, perimKm: 0 };
  let areaHa = computeRingAreaHa(rings[0]);
  let perimKm = computeRingLengthKm(rings[0]);
  for (let i = 1; i < rings.length; i++) {
    areaHa = Math.max(0, areaHa - computeRingAreaHa(rings[i]));
    perimKm += computeRingLengthKm(rings[i]);
  }
  return { areaHa, perimKm };
}

function computeGeometryMetrics(geom: GeoJSON.Geometry | null | undefined): { areaHa: number; perimKm: number; kindLabel: string } {
  if (!geom) return { areaHa: 0, perimKm: 0, kindLabel: 'Géométrie' };
  switch (geom.type) {
    case 'Polygon': {
      const m = computePolygonMetrics(geom.coordinates);
      return { ...m, kindLabel: 'Polygone' };
    }
    case 'MultiPolygon': {
      let areaHa = 0;
      let perimKm = 0;
      for (const poly of geom.coordinates) {
        const m = computePolygonMetrics(poly);
        areaHa += m.areaHa;
        perimKm += m.perimKm;
      }
      return { areaHa, perimKm, kindLabel: 'Multipolygone' };
    }
    case 'LineString':
      return { areaHa: 0, perimKm: computeRingLengthKm(geom.coordinates), kindLabel: 'Ligne' };
    case 'MultiLineString':
      return {
        areaHa: 0,
        perimKm: geom.coordinates.reduce((sum, line) => sum + computeRingLengthKm(line), 0),
        kindLabel: 'Multiligne',
      };
    case 'Point':
      return { areaHa: 0, perimKm: 0, kindLabel: 'Point' };
    case 'MultiPoint':
      return { areaHa: 0, perimKm: 0, kindLabel: 'Multipoint' };
    case 'GeometryCollection': {
      let areaHa = 0;
      let perimKm = 0;
      for (const g of geom.geometries) {
        const m = computeGeometryMetrics(g);
        areaHa += m.areaHa;
        perimKm += m.perimKm;
      }
      return { areaHa, perimKm, kindLabel: 'Collection' };
    }
    default:
      return { areaHa: 0, perimKm: 0, kindLabel: 'Entité' };
  }
}

function getFeatureDisplayMetrics(f: GeoJSON.Feature, idx: number) {
  const props = (f?.properties || {}) as Record<string, any>;
  const cleanNom =
    typeof props.nom === 'string' && /^Point CSV \d+$/i.test(props.nom.trim()) ? undefined : props.nom;
  const nameRaw =
    props.Points ||
    props.Point ||
    props.points ||
    props.point ||
    props.Matricules ||
    props.matricule ||
    props.Borne ||
    props.borne ||
    cleanNom ||
    props.name ||
    props.NOM ||
    props.NAME ||
    props.LIBELLE ||
    props.libelle ||
    `Entité ${idx + 1}`;
  const computed = computeGeometryMetrics(f?.geometry);
  const propArea = Number(props.surface_ha ?? props.empietement_ha);
  const propPerim = Number(props.perimetre_km);
  const areaHa = Number.isFinite(propArea) && propArea > 0 ? propArea : computed.areaHa;
  const perimKm = Number.isFinite(propPerim) && propPerim > 0 ? propPerim : computed.perimKm;
  return {
    idx,
    name: String(nameRaw),
    kindLabel: computed.kindLabel,
    subtitle: props.couche_cible ? String(props.couche_cible) : computed.kindLabel,
    areaHa: Number(areaHa.toFixed(3)),
    perimKm: Number(perimKm.toFixed(3)),
  };
}

const PatternSwatch: React.FC<{ pattern: SigFillPattern; color: string; size?: number }> = ({ pattern, color, size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" className="rounded-[3px] shrink-0" aria-hidden="true">
    {pattern === 'solid' && (
      <rect x="1" y="1" width="14" height="14" rx="2" fill={color} fillOpacity="0.35" stroke={color} strokeWidth="1.6" />
    )}
    {pattern === 'outline' && (
      <rect x="1" y="1" width="14" height="14" rx="2" fill="none" stroke={color} strokeWidth="1.8" />
    )}
    {pattern === 'hatch' && (
      <>
        <rect x="1" y="1" width="14" height="14" rx="2" fill={color} fillOpacity="0.12" stroke={color} strokeWidth="1.5" />
        <path d="M2 10L10 2M2 14L14 2M6 14L14 6" stroke={color} strokeWidth="1.4" />
      </>
    )}
    {pattern === 'cross' && (
      <>
        <rect x="1" y="1" width="14" height="14" rx="2" fill={color} fillOpacity="0.1" stroke={color} strokeWidth="1.5" />
        <path d="M3.5 5.5H7.5M5.5 3.5V7.5M8.5 10.5H12.5M10.5 8.5V12.5" stroke={color} strokeWidth="1.35" strokeLinecap="round" />
      </>
    )}
    {pattern === 'dots' && (
      <>
        <rect x="1" y="1" width="14" height="14" rx="2" fill={color} fillOpacity="0.1" stroke={color} strokeWidth="1.5" />
        <circle cx="5" cy="5" r="1.4" fill={color} />
        <circle cx="11" cy="5" r="1.4" fill={color} />
        <circle cx="5" cy="11" r="1.4" fill={color} />
        <circle cx="11" cy="11" r="1.4" fill={color} />
      </>
    )}
    {pattern === 'vegetation' && (
      <>
        <rect x="1" y="1" width="14" height="14" rx="2" fill={color} fillOpacity="0.18" stroke={color} strokeWidth="1.5" />
        <path d="M4.5 11.5L6.5 6.5M8 11.5V5M11.5 11.5L9.5 6.5M4 11.8H12" stroke={color} strokeWidth="1.3" strokeLinecap="round" />
      </>
    )}
  </svg>
);

function getAuthHeaders(): Record<string, string> {
  try {
    const token = localStorage.getItem('scodi_token') || localStorage.getItem('token') || '';
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

const PROJ_UTM28N = '+proj=utm +zone=28 +datum=WGS84 +units=m +no_defs';
const PROJ_WGS84 = 'EPSG:4326';

function formatCoordDms(value: number, axis: 'lat' | 'lon'): string {
  const hemi = axis === 'lat' ? (value >= 0 ? 'N' : 'S') : value < 0 ? 'W' : 'E';
  const abs = Math.abs(value);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = ((minFloat - min) * 60).toFixed(1);
  return `${deg}°${String(min).padStart(2, '0')}'${sec}"${hemi}`;
}

function extractVerticesFromGeometry(geom: GeoJSON.Geometry | null | undefined, dedupeClosing = true): Array<[number, number]> {
  if (!geom) return [];
  const out: Array<[number, number]> = [];
  const pushRing = (ring: number[][], isRing: boolean) => {
    const len = isRing && dedupeClosing && ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
      ? ring.length - 1
      : ring.length;
    for (let i = 0; i < len; i++) {
      const pt = ring[i];
      if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
        out.push([Number(pt[0]), Number(pt[1])]);
      }
    }
  };

  switch (geom.type) {
    case 'Point':
      if (geom.coordinates.length >= 2) out.push([Number(geom.coordinates[0]), Number(geom.coordinates[1])]);
      break;
    case 'MultiPoint':
      pushRing(geom.coordinates, false);
      break;
    case 'LineString':
      pushRing(geom.coordinates, false);
      break;
    case 'MultiLineString':
      geom.coordinates.forEach((line) => pushRing(line, false));
      break;
    case 'Polygon':
      geom.coordinates.forEach((ring) => pushRing(ring, true));
      break;
    case 'MultiPolygon':
      geom.coordinates.forEach((poly) => poly.forEach((ring) => pushRing(ring, true)));
      break;
    case 'GeometryCollection':
      geom.geometries.forEach((g) => out.push(...extractVerticesFromGeometry(g, dedupeClosing)));
      break;
  }
  return out;
}

/**
 * Parse intuitivement une paire de coordonnées GPS en :
 * - DMS : 14°44'17.6"N 16°59'48.2"W (ou O/E/S, virgule ou point)
 * - Degrés Décimaux (DD) : 14.7167, -17.4677
 * - UTM Zone 28N (mètres) : 234567 1628450
 */
function parseSmartCoordinates(raw: string): { lat: number; lon: number; crsLabel: 'DMS' | 'DD' | 'UTM 28N' } | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;

  const dmsRegex = /(\d{1,3})\s*°\s*(\d{1,2})\s*['′’]\s*(\d{1,2}(?:[.,]\d+)?)\s*(?:["″”]|'')?\s*([NSEWO])/gi;
  const dmsMatches = Array.from(cleaned.matchAll(dmsRegex));
  if (dmsMatches.length >= 2) {
    let lat: number | null = null;
    let lon: number | null = null;
    for (const m of dmsMatches.slice(0, 2)) {
      const deg = Number(m[1]);
      const min = Number(m[2]);
      const sec = Number(m[3].replace(',', '.'));
      const hemi = m[4].toUpperCase();
      if (![deg, min, sec].every(Number.isFinite)) continue;
      let dd = deg + min / 60 + sec / 3600;
      if (hemi === 'S' || hemi === 'W' || hemi === 'O') dd = -dd;
      if (hemi === 'N' || hemi === 'S') lat = dd;
      else lon = dd;
    }
    if (lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon, crsLabel: 'DMS' };
    }
  }

  if (/[a-zA-Z]/.test(cleaned)) return null;

  let tokens: string[] = [];
  if (cleaned.includes(';') || /\s+/.test(cleaned)) {
    tokens = cleaned
      .split(/[;\s]+/)
      .map((t) => t.replace(/,$/, '').trim())
      .filter(Boolean);
  } else {
    tokens = cleaned.split(',').map((t) => t.trim()).filter(Boolean);
  }
  if (tokens.length !== 2) return null;
  const a = Number(tokens[0].replace(',', '.'));
  const b = Number(tokens[1].replace(',', '.'));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;

  const isUtmDirect = a >= 100_000 && a <= 950_000 && b >= 1_200_000 && b <= 2_000_000;
  const isUtmSwapped = b >= 100_000 && b <= 950_000 && a >= 1_200_000 && a <= 2_000_000;
  if (isUtmDirect || isUtmSwapped) {
    const easting = isUtmDirect ? a : b;
    const northing = isUtmDirect ? b : a;
    try {
      const [lon, lat] = proj4(PROJ_UTM28N, PROJ_WGS84, [easting, northing]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        return { lat, lon, crsLabel: 'UTM 28N' };
      }
    } catch {
      return null;
    }
  }

  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) {
    if (a < 0 && b > 0 && Math.abs(b) <= 90) {
      return { lat: b, lon: a, crsLabel: 'DD' };
    }
    return { lat: a, lon: b, crsLabel: 'DD' };
  }
  if (Math.abs(b) <= 90 && Math.abs(a) <= 180) {
    return { lat: b, lon: a, crsLabel: 'DD' };
  }
  return null;
}

function getLayerGeometryKind(layer: SigWorkLayer): 'point' | 'line' | 'polygon' {
  const firstType = layer.geojson?.features?.find((f) => f?.geometry?.type)?.geometry?.type || '';
  if (firstType === 'Point' || firstType === 'MultiPoint') return 'point';
  if (firstType === 'LineString' || firstType === 'MultiLineString') return 'line';
  return 'polygon';
}

/** Icône Outils spatiaux (Compas géométrique bleu/acier et équerre jaune graduée) */
const QgisSpatialToolsIcon: React.FC<{ className?: string }> = ({ className = 'w-[18px] h-[18px]' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    {/* Équerre jaune graduée à l'arrière-plan */}
    <path
      d="M7.5 19.5L19.5 7.5V19.5H7.5Z"
      fill="#facc15"
      stroke="#334155"
      strokeWidth="1.45"
      strokeLinejoin="round"
    />
    <path
      d="M12.6 17.2L17.2 12.6V17.2H12.6Z"
      fill="#ffffff"
      stroke="#334155"
      strokeWidth="1.15"
      strokeLinejoin="round"
    />
    <path
      d="M17.8 11.2H19.4M17.8 13.6H19.4M17.8 16H19.4M17.8 18H19.4"
      stroke="#334155"
      strokeWidth="1.1"
      strokeLinecap="round"
    />
    {/* Compas de géométrie (tête bleue, branches acier, barre transversale) */}
    <path
      d="M7.6 3.5H10.4V6.2H7.6V3.5Z"
      fill="#3b82f6"
      stroke="#334155"
      strokeWidth="1.35"
      strokeLinejoin="round"
    />
    <path d="M4.2 13.4H13.8" stroke="#334155" strokeWidth="1.35" strokeLinecap="round" />
    <path d="M9 12V14.8" stroke="#334155" strokeWidth="1.35" strokeLinecap="round" />
    <path
      d="M7.4 9.2L4.4 17.6L5.9 18.2L9.2 10.1"
      fill="#cbd5e1"
      stroke="#334155"
      strokeWidth="1.35"
      strokeLinejoin="round"
    />
    <path
      d="M10.6 9.2L13.6 17.6L12.1 18.2L8.8 10.1"
      fill="#94a3b8"
      stroke="#334155"
      strokeWidth="1.35"
      strokeLinejoin="round"
    />
    <path d="M4.9 18L4.2 19.9M13.1 18L13.8 19.9" stroke="#334155" strokeWidth="1.35" strokeLinecap="round" />
    <circle cx="9" cy="7.9" r="2.7" fill="#3b82f6" stroke="#334155" strokeWidth="1.4" />
    <circle cx="9" cy="7.9" r="1.05" fill="#ffffff" />
  </svg>
);

/** Icône QGIS "Sélectionner des entités" (capture 1 vert) : carré jaune dans cadre pointillé + flèche blanche */
const QgisSelectIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="2.2" y="2.2" width="12.5" height="12.5" rx="1" stroke="#334155" strokeWidth="1.2" strokeDasharray="2.2 1.6" />
    <rect x="3.4" y="3.4" width="7.2" height="7.2" fill="#facc15" stroke="#a16207" strokeWidth="1.1" />
    <path d="M9.8 8.8L17.4 12.2L14 13.6L12.6 17.4L9.8 8.8Z" fill="#ffffff" stroke="#1e293b" strokeWidth="1.25" strokeLinejoin="round" />
  </svg>
);

/** Icône QGIS "Désélectionner toutes les entités" (capture 1 bleu) : deux carrés jaunes + badge rouge interdit */
const QgisDeselectIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="2.2" y="2.6" width="8.5" height="8.5" rx="0.8" fill="#facc15" stroke="#a16207" strokeWidth="1.15" />
    <rect x="5.4" y="5.6" width="8.5" height="8.5" rx="0.8" fill="#fde047" stroke="#a16207" strokeWidth="1.15" />
    <rect x="11" y="10.8" width="7" height="7" rx="1.6" fill="#dc2626" />
    <circle cx="14.5" cy="14.3" r="2.2" stroke="#ffffff" strokeWidth="1.2" />
    <path d="M13 15.8L16 12.8" stroke="#ffffff" strokeWidth="1.2" strokeLinecap="round" />
  </svg>
);

/** Icône QGIS style "Retirer la couche" : pile de couches avec pastille rouge signe moins */
const QgisRemoveLayerIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path d="M9.5 3L2.5 6.8L9.5 10.6L16.5 6.8L9.5 3Z" stroke="#334155" strokeWidth="1.4" strokeLinejoin="round" fill="#f8fafc" />
    <path d="M2.5 10.3L9.5 14.1L12.5 12.5" stroke="#475569" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M2.5 13.6L9.5 17.4L11.2 16.5" stroke="#64748b" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="15" cy="14.5" r="4" fill="#dc2626" />
    <path d="M13.1 14.5H16.9" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

/** Icône cartographique "Exporter la carte / Mise en page image et PDF" */
const QgisMapExportIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="2.2" y="2.8" width="13.6" height="12.2" rx="1.6" fill="#f8fafc" stroke="#334155" strokeWidth="1.35" />
    <circle cx="6.2" cy="6.6" r="1.45" fill="#f59e0b" />
    <path d="M3.4 13.5L7.1 9.6L9.9 12.2L12.2 10.1L14.6 13.5H3.4Z" fill="#10b981" stroke="#0b5d3f" strokeWidth="0.9" strokeLinejoin="round" />
    <circle cx="15.2" cy="14.7" r="3.9" fill="#0b5d3f" stroke="#ffffff" strokeWidth="1.1" />
    <path d="M15.2 12.8V16.4M13.6 15L15.2 16.6L16.8 15" stroke="#ffffff" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const SigWorkbenchBar: React.FC<SigWorkbenchBarProps> = ({
  workLayers,
  onWorkLayersChange,
  drawerOpen: controlledDrawerOpen,
  onDrawerOpenChange,
  drawerMinimized: controlledDrawerMinimized,
  onDrawerMinimizedChange,
  onFocusLocation,
  onZoomToLayer,
  sigHighlight = null,
  onHighlightChange,
  sigSelectMode = false,
  onSigSelectModeChange,
  sigDrawSession = null,
  onSigDrawSessionChange,
  onActiveLayerIdChange,
  onAvoidRectChange,
  leftReservePx = 12,
  rightReservePx = 76,
  activeMapTargets = [],
  legendEntries,
  defaultAuthor,
  activeBasemap,
  getMapView,
}) => {
  const { toast } = useToast();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [detectedCoordMode, setDetectedCoordMode] = useState<'DMS' | 'DD' | 'UTM 28N' | null>(null);
  const lastFocusedRef = useRef<string>('');

  const [internalDrawerOpen, setInternalDrawerOpen] = useState(false);
  const [internalDrawerMinimized, setInternalDrawerMinimized] = useState(false);
  const drawerOpen = controlledDrawerOpen !== undefined ? controlledDrawerOpen : internalDrawerOpen;
  const setDrawerOpen = (val: boolean | ((prev: boolean) => boolean)) => {
    const next = typeof val === 'function' ? val(drawerOpen) : val;
    if (onDrawerOpenChange) onDrawerOpenChange(next);
    else setInternalDrawerOpen(next);
  };
  const drawerMinimized = controlledDrawerMinimized !== undefined ? controlledDrawerMinimized : internalDrawerMinimized;
  const setDrawerMinimized = (val: boolean | ((prev: boolean) => boolean)) => {
    const next = typeof val === 'function' ? val(drawerMinimized) : val;
    if (onDrawerMinimizedChange) onDrawerMinimizedChange(next);
    else setInternalDrawerMinimized(next);
  };
  const [drawerPos, setDrawerPos] = useState<{ left: number; top: number } | null>(null);
  const [scaleDockHost, setScaleDockHost] = useState<HTMLDivElement | null>(null);
  const barAnchorRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const onCloseSigPanel = (event: Event) => {
      if (drawerOpen || searchOpen) {
        setDrawerOpen(false);
        setSearchOpen(false);
        event.preventDefault();
      }
    };
    window.addEventListener('scodi:close-sig-panel', onCloseSigPanel);
    return () => window.removeEventListener('scodi:close-sig-panel', onCloseSigPanel);
  }, [drawerOpen, searchOpen]);
  const [parentSize, setParentSize] = useState<{ width: number; height: number }>({ width: 1200, height: 720 });
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ startX: number; startY: number; origLeft: number; origTop: number } | null>(null);

  // Couche active dans l'arbre QGIS
  const [selectedLayerId, setSelectedLayerId] = useState<number | null>(null);

  // Menu déroulant Outils spatiaux + menu Dessin / Création de couche + modale flottante Style
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const [drawMenuOpen, setDrawMenuOpen] = useState(false);
  const drawMenuRef = useRef<HTMLDivElement | null>(null);
  const [drawLayerName, setDrawLayerName] = useState('');
  const [drawBarPos, setDrawBarPos] = useState<{ left: number; top: number } | null>(null);
  const drawBarRef = useRef<HTMLDivElement | null>(null);
  const drawBarDragStateRef = useRef<{ startX: number; startY: number; origLeft: number; origTop: number } | null>(null);
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [styleModalPos, setStyleModalPos] = useState<{ left: number; top: number } | null>(null);
  const styleModalRef = useRef<HTMLDivElement | null>(null);
  const styleDragStateRef = useRef<{ startX: number; startY: number; origLeft: number; origTop: number } | null>(null);
  const [spatialModalOp, setSpatialModalOp] = useState<SpatialOp | null>(null);
  const [modalSourceId, setModalSourceId] = useState<string>('');
  const [modalTargetKey, setModalTargetKey] = useState<string>('');
  const [mergeSelectedKeys, setMergeSelectedKeys] = useState<string[]>([]);
  const [mergeDissolve, setMergeDissolve] = useState<boolean>(false);
  const [diffSymmetric, setDiffSymmetric] = useState<boolean>(true);
  const [verticesSelectedIds, setVerticesSelectedIds] = useState<number[]>([]);
  const [verticesDedupe, setVerticesDedupe] = useState<boolean>(true);
  const [verticesPrefix, setVerticesPrefix] = useState<string>('B');
  const [attrExportMenuOpen, setAttrExportMenuOpen] = useState<boolean>(false);
  const attrExportMenuRef = useRef<HTMLDivElement | null>(null);
  const [draggedLayerId, setDraggedLayerId] = useState<number | null>(null);
  const [dragOverLayerId, setDragOverLayerId] = useState<number | null>(null);
  const [renamingLayerId, setRenamingLayerId] = useState<number | null>(null);
  const [renamingLayerDraft, setRenamingLayerDraft] = useState<string>('');
  const [modalResultName, setModalResultName] = useState('');
  const [modalOutputColor, setModalOutputColor] = useState('#e11d48');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<any | null>(null);

  // Modale d'import et prévisualisation SIG 2D
  const [importOpen, setImportOpen] = useState(false);

  // Modale "Enregistrer la couche sous..."
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [saveAsName, setSaveAsName] = useState('');
  const [saveAsFormat, setSaveAsFormat] = useState<SigExportFormat>('geojson');
  const [saveAsAlsoDb, setSaveAsAlsoDb] = useState(false);
  const [savingDisk, setSavingDisk] = useState(false);

  // Table attributaire interactive façon QGIS (plein écran par défaut, persistante + synchronisée avec la carte)
  const [attrLayerId, setAttrLayerId] = useState<number | null>(null);
  const [attrFullscreen, setAttrFullscreen] = useState(true);
  const [attrEditMode, setAttrEditMode] = useState(false);
  const [attrRenamingCol, setAttrRenamingCol] = useState<{ oldName: string; newName: string } | null>(null);
  const [attrAddingCol, setAttrAddingCol] = useState<string | null>(null);
  const [attrSyncing, setAttrSyncing] = useState(false);
  const [attrRecalcBusy, setAttrRecalcBusy] = useState(false);
  const [attrSearch, setAttrSearch] = useState('');
  const deferredAttrSearch = useDeferredValue(attrSearch);
  const [attrActiveCell, setAttrActiveCell] = useState<{ rowIdx: number; col: string } | null>(null);

  const pendingPatchTimerRef = useRef<number | null>(null);
  const pendingPatchPayloadRef = useRef<{ layerId: number; geojson: GeoJSON.FeatureCollection; seq: number } | null>(null);
  const patchSeqByLayerRef = useRef<Record<number, number>>({});

  const [composerOpen, setComposerOpen] = useState(false);
  const [totalLayersCount, setTotalLayersCount] = useState<number>(0);
  const [confirmClearAllOpen, setConfirmClearAllOpen] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);

  const workLayersRef = useRef<SigWorkLayer[]>(workLayers);
  workLayersRef.current = workLayers;

  const selectedLayer = useMemo(
    () => (selectedLayerId != null ? workLayers.find((l) => l.id === selectedLayerId) || null : null),
    [selectedLayerId, workLayers]
  );

  const attrLayer = useMemo(
    () => (attrLayerId != null ? workLayers.find((l) => l.id === attrLayerId) || null : null),
    [attrLayerId, workLayers]
  );

  const attrFeatures = useMemo(() => attrLayer?.geojson?.features || [], [attrLayer]);

  const attrFilteredRows = useMemo(() => {
    const q = deferredAttrSearch.trim().toLowerCase();
    const mapped = attrFeatures.map((feature, idx) => ({ feature, idx }));
    if (!q) return mapped;
    return mapped.filter(({ feature, idx }) => {
      if (String(idx + 1).includes(q)) return true;
      const props = (feature?.properties || {}) as Record<string, unknown>;
      return Object.values(props).some((v) => String(v ?? '').toLowerCase().includes(q));
    });
  }, [attrFeatures, deferredAttrSearch]);

  // Synchronisation bidirectionnelle : la sélection de la table lit directement sigHighlight
  const attrSelectedRows = useMemo(
    () => (attrLayerId != null && sigHighlight && sigHighlight.layerId === attrLayerId ? sigHighlight.featureIndices : []),
    [attrLayerId, sigHighlight]
  );

  // Sur Desktop Electron, masquer les boutons Windows (-, [], X) quand la table attributaire est en plein écran
  // pour éviter toute confusion ou fermeture accidentelle de l'application.
  useEffect(() => {
    const shouldHideWinControls = Boolean(attrLayer) && attrFullscreen;
    const bridge =
      typeof window !== 'undefined'
        ? ((window as any)?.chasseDesktop || (window as any)?.electronAPI)
        : null;
    if (typeof bridge?.setWindowControlsHidden === 'function') {
      void bridge.setWindowControlsHidden(shouldHideWinControls);
    }
    return () => {
      if (shouldHideWinControls && typeof bridge?.setWindowControlsHidden === 'function') {
        void bridge.setWindowControlsHidden(false);
      }
    };
  }, [attrLayer, attrFullscreen]);

  // Synchroniser la couche active avec MapComponent (prioritaire pour la sélection directe sur carte)
  useEffect(() => {
    onActiveLayerIdChange?.(selectedLayerId);
  }, [selectedLayerId, onActiveLayerIdChange]);

  // Quand on clique une entité sur la carte en mode sélection directe, activer sa couche dans la liste
  useEffect(() => {
    if (sigHighlight && sigHighlight.featureIndices.length > 0) {
      setSelectedLayerId(sigHighlight.layerId);
    }
  }, [sigHighlight]);

  // Fermer le menu déroulant Outils spatiaux, Dessin ou Export Table au clic extérieur
  useEffect(() => {
    if (!toolsMenuOpen && !drawMenuOpen && !attrExportMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (toolsMenuOpen && toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setToolsMenuOpen(false);
      }
      if (drawMenuOpen && drawMenuRef.current && !drawMenuRef.current.contains(e.target as Node)) {
        setDrawMenuOpen(false);
      }
      if (attrExportMenuOpen && attrExportMenuRef.current && !attrExportMenuRef.current.contains(e.target as Node)) {
        setAttrExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [toolsMenuOpen, drawMenuOpen, attrExportMenuOpen]);

  // Raccourcis clavier pendant le dessin (Échap annule, Ctrl+Z annule le dernier point)
  useEffect(() => {
    if (!sigDrawSession) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
      if (e.key === 'Escape') {
        e.preventDefault();
        onSigDrawSessionChange?.(null);
        return;
      }
      if (!isTyping && ((e.ctrlKey && e.key.toLowerCase() === 'z') || e.key === 'Backspace')) {
        if (sigDrawSession.points.length > 0) {
          e.preventDefault();
          onSigDrawSessionChange?.({
            ...sigDrawSession,
            points: sigDrawSession.points.slice(0, -1),
          });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sigDrawSession, onSigDrawSessionChange]);

  const startDrawMode = (mode: SigDrawMode) => {
    setDrawMenuOpen(false);
    setToolsMenuOpen(false);
    setStyleMenuOpen(false);
    if (sigSelectMode) onSigSelectModeChange?.(false);
    const defaultColors: Record<SigDrawMode, string> = {
      point: '#dc2626',
      line: '#2563eb',
      polygon: '#0b5d3f',
    };
    const defaultNames: Record<SigDrawMode, string> = {
      point: 'Points dessinés',
      line: 'Ligne dessinée',
      polygon: 'Polygone dessiné',
    };
    setDrawLayerName(defaultNames[mode]);
    onSigDrawSessionChange?.({
      mode,
      points: [],
      color: defaultColors[mode],
    });
  };

  // Métriques temps réel du dessin en cours
  const drawLiveMetrics = useMemo(() => {
    if (!sigDrawSession) return null;
    const pts = sigDrawSession.points;
    const lonLat = pts.map(([lat, lon]) => [lon, lat]);
    const lengthKm = lonLat.length >= 2 ? computeRingLengthKm(lonLat) : 0;
    const closedRing = lonLat.length >= 3 ? [...lonLat, lonLat[0]] : [];
    const areaHa = closedRing.length >= 4 ? computeRingAreaHa(closedRing) : 0;
    const perimKm = closedRing.length >= 4 ? computeRingLengthKm(closedRing) : 0;
    return {
      count: pts.length,
      lengthKm: Number(lengthKm.toFixed(3)),
      lengthM: Math.round(lengthKm * 1000),
      areaHa: Number(areaHa.toFixed(3)),
      perimKm: Number(perimKm.toFixed(3)),
    };
  }, [sigDrawSession]);

  const finishDrawSession = (closePointsAsPolygon = false) => {
    if (!sigDrawSession) return;
    const { mode, points, color } = sigDrawSession;
    const lonLat = points.map(([lat, lon]) => [lon, lat]);
    const effectiveKind: SigDrawMode = mode === 'point' && closePointsAsPolygon ? 'polygon' : mode;

    if (effectiveKind === 'point' && lonLat.length < 1) {
      toast({ title: 'Aucun point', description: 'Cliquez sur la carte pour placer au moins un point.', variant: 'destructive' });
      return;
    }
    if (effectiveKind === 'line' && lonLat.length < 2) {
      toast({ title: 'Ligne incomplète', description: 'Placez au moins 2 sommets pour créer une ligne.', variant: 'destructive' });
      return;
    }
    if (effectiveKind === 'polygon' && lonLat.length < 3) {
      toast({ title: 'Polygone incomplet', description: 'Placez au moins 3 points pour fermer un polygone.', variant: 'destructive' });
      return;
    }

    const fallbackName =
      effectiveKind === 'point'
        ? `Points (${lonLat.length})`
        : effectiveKind === 'line'
          ? 'Ligne tracée'
          : mode === 'point'
            ? 'Polygone (bornes)'
            : 'Polygone dessiné';
    const chosenName = drawLayerName.trim() || fallbackName;

    let geojson: GeoJSON.FeatureCollection;
    let surfaceHa = 0;
    let perimeterKm = 0;

    if (effectiveKind === 'point') {
      const features: GeoJSON.Feature[] = points.map(([lat, lon], idx) => {
        let utmX = 0;
        let utmY = 0;
        try {
          const [x, y] = proj4(PROJ_WGS84, PROJ_UTM28N, [lon, lat]);
          utmX = Number(x.toFixed(2));
          utmY = Number(y.toFixed(2));
        } catch {
          // ignore
        }
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lon, lat] },
          properties: {
            nom: `P${idx + 1}`,
            latitude: Number(lat.toFixed(6)),
            longitude: Number(lon.toFixed(6)),
            utm_x: utmX,
            utm_y: utmY,
          },
        };
      });
      geojson = { type: 'FeatureCollection', features };
    } else if (effectiveKind === 'line') {
      const lenKm = Number(computeRingLengthKm(lonLat).toFixed(3));
      const lenM = Math.round(lenKm * 1000);
      perimeterKm = lenKm;
      geojson = {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: lonLat },
            properties: {
              nom: chosenName,
              sommets: lonLat.length,
              longueur_km: lenKm,
              longueur_m: lenM,
            },
          },
        ],
      };
    } else {
      const closedRing = [...lonLat, lonLat[0]];
      surfaceHa = Number(computeRingAreaHa(closedRing).toFixed(3));
      perimeterKm = Number(computeRingLengthKm(closedRing).toFixed(3));
      geojson = {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [closedRing] },
            properties: {
              nom: chosenName,
              sommets: lonLat.length,
              surface_ha: surfaceHa,
              perimetre_km: perimeterKm,
            },
          },
        ],
      };
    }

    const newLayer: SigWorkLayer = {
      id: -Date.now(),
      name: chosenName,
      sourceFormat: 'DESSIN',
      operationType: `DRAW_${effectiveKind.toUpperCase()}`,
      referenceLayerKey: null,
      color,
      fillOpacity: effectiveKind === 'polygon' ? 0.35 : 0.9,
      fillPattern: 'solid',
      pointSymbol: effectiveKind === 'point' ? 'dot' : undefined,
      labelField: 'nom',
      showLabels: effectiveKind === 'point',
      isVisible: true,
      surfaceHa,
      perimeterKm,
      featureCount: geojson.features.length,
      geojson,
      isTemporary: true,
    };

    const nextList = [newLayer, ...workLayersRef.current];
    workLayersRef.current = nextList;
    saveLayerOrderLocal(nextList);
    onWorkLayersChange(nextList);
    setSelectedLayerId(newLayer.id);
    onSigDrawSessionChange?.(null);

    if (effectiveKind === 'line') {
      toast({
        title: `Couche ligne créée : ${chosenName}`,
        description: `Longueur : ${perimeterKm.toLocaleString('fr-FR')} km (${Math.round(perimeterKm * 1000).toLocaleString('fr-FR')} m)`,
      });
    } else if (effectiveKind === 'polygon') {
      toast({
        title: `Couche polygone créée : ${chosenName}`,
        description: `Surface : ${surfaceHa.toLocaleString('fr-FR')} ha - Périmètre : ${perimeterKm.toLocaleString('fr-FR')} km`,
      });
    } else {
      toast({
        title: `Couche points créée : ${chosenName}`,
        description: `${geojson.features.length} point(s) ajouté(s) en couche temporaire`,
      });
    }
  };

  // Convertir une couche de points (>= 3 points) en couche polygone fermée pour obtenir surface et périmètre
  const closePointLayerAsPolygon = (layer: SigWorkLayer) => {
    const coords: number[][] = [];
    for (const f of layer.geojson?.features || []) {
      const g = f?.geometry;
      if (g?.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
        coords.push([Number(g.coordinates[0]), Number(g.coordinates[1])]);
      } else if (g?.type === 'MultiPoint' && Array.isArray(g.coordinates)) {
        for (const c of g.coordinates) {
          if (Array.isArray(c) && c.length >= 2) coords.push([Number(c[0]), Number(c[1])]);
        }
      }
    }
    if (coords.length < 3) {
      toast({
        title: 'Minimum 3 points requis',
        description: 'Il faut au moins 3 points pour fermer une forme en polygone.',
        variant: 'destructive',
      });
      return;
    }
    const closedRing = [...coords, coords[0]];
    const surfaceHa = Number(computeRingAreaHa(closedRing).toFixed(3));
    const perimeterKm = Number(computeRingLengthKm(closedRing).toFixed(3));
    const polyName = `${layer.name} (Polygone)`;
    const polyLayer: SigWorkLayer = {
      id: -Date.now(),
      name: polyName,
      sourceFormat: 'GEOJSON',
      operationType: 'POINTS_TO_POLYGON',
      referenceLayerKey: null,
      color: '#0b5d3f',
      fillOpacity: 0.35,
      fillPattern: 'solid',
      labelField: 'nom',
      showLabels: false,
      isVisible: true,
      surfaceHa,
      perimeterKm,
      featureCount: 1,
      geojson: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [closedRing] },
            properties: {
              nom: polyName,
              sommets: coords.length,
              surface_ha: surfaceHa,
              perimetre_km: perimeterKm,
            },
          },
        ],
      },
      isTemporary: true,
    };
    const nextList = [polyLayer, ...workLayersRef.current];
    workLayersRef.current = nextList;
    saveLayerOrderLocal(nextList);
    onWorkLayersChange(nextList);
    setSelectedLayerId(polyLayer.id);
    toast({
      title: `Polygone créé : ${polyName}`,
      description: `Surface : ${surfaceHa.toLocaleString('fr-FR')} ha - Périmètre : ${perimeterKm.toLocaleString('fr-FR')} km`,
    });
  };

  const handleDrawBarDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, select, textarea')) return;
    const bar = drawBarRef.current;
    const parent = bar?.offsetParent as HTMLElement | null;
    if (!bar || !parent) return;
    e.preventDefault();
    e.stopPropagation();
    const origLeft = bar.offsetLeft;
    const origTop = bar.offsetTop;
    drawBarDragStateRef.current = { startX: e.clientX, startY: e.clientY, origLeft, origTop };
    const onMove = (ev: PointerEvent) => {
      const ds = drawBarDragStateRef.current;
      if (!ds) return;
      const maxLeft = Math.max(8, parent.clientWidth - bar.offsetWidth - 8);
      const maxTop = Math.max(8, parent.clientHeight - bar.offsetHeight - 8);
      const nextLeft = Math.min(maxLeft, Math.max(8, ds.origLeft + (ev.clientX - ds.startX)));
      const nextTop = Math.min(maxTop, Math.max(8, ds.origTop + (ev.clientY - ds.startY)));
      setDrawBarPos({ left: nextLeft, top: nextTop });
    };
    const onUp = () => {
      drawBarDragStateRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Garder la barre flottante de dessin calée dans le viewport lors d'un redimensionnement
  useEffect(() => {
    if (!sigDrawSession) return;
    const clampDrawBar = () => {
      const bar = drawBarRef.current;
      const parent = bar?.offsetParent as HTMLElement | null;
      if (!bar || !parent) return;
      const maxLeft = Math.max(8, parent.clientWidth - bar.offsetWidth - 8);
      const maxTop = Math.max(8, parent.clientHeight - bar.offsetHeight - 8);
      setDrawBarPos((prev) => {
        if (!prev) return prev;
        const clampedLeft = Math.min(maxLeft, Math.max(8, prev.left));
        const clampedTop = Math.min(maxTop, Math.max(8, prev.top));
        if (clampedLeft === prev.left && clampedTop === prev.top) return prev;
        return { left: clampedLeft, top: clampedTop };
      });
    };
    window.addEventListener('resize', clampDrawBar);
    return () => window.removeEventListener('resize', clampDrawBar);
  }, [sigDrawSession]);

  const handleStyleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const panel = styleModalRef.current;
    const parent = panel?.offsetParent as HTMLElement | null;
    if (!panel || !parent) return;
    e.preventDefault();
    const origLeft = panel.offsetLeft;
    const origTop = panel.offsetTop;
    styleDragStateRef.current = { startX: e.clientX, startY: e.clientY, origLeft, origTop };
    const onMove = (ev: PointerEvent) => {
      const ds = styleDragStateRef.current;
      if (!ds) return;
      const maxLeft = Math.max(8, parent.clientWidth - panel.offsetWidth - Math.max(8, rightReservePx));
      const maxTop = Math.max(8, parent.clientHeight - panel.offsetHeight - 8);
      const nextLeft = Math.min(maxLeft, Math.max(8, ds.origLeft + (ev.clientX - ds.startX)));
      const nextTop = Math.min(maxTop, Math.max(8, ds.origTop + (ev.clientY - ds.startY)));
      setStyleModalPos({ left: nextLeft, top: nextTop });
    };
    const onUp = () => {
      styleDragStateRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Désactiver le curseur de sélection directe à la fermeture du panneau
  useEffect(() => {
    if (!drawerOpen && sigSelectMode) {
      onSigSelectModeChange?.(false);
    }
  }, [drawerOpen, sigSelectMode, onSigSelectModeChange]);

  const refreshLayers = async () => {
    try {
      const layersRes = await fetch(resolveApiUrl('/api/sig-workbench/layers'), {
        headers: getAuthHeaders(),
        credentials: 'include',
      });
      if (layersRes.ok) {
        const json = await layersRes.json();
        const savedPatterns = loadSavedPatterns();
        const savedPointStyles = loadSavedPointStyles();
        const list: SigWorkLayer[] = (json.layers || []).map((l: SigWorkLayer) => {
          const ps = savedPointStyles[String(l.id)] || {};
          const cleanFeatures = (l.geojson?.features || []).map((f) => {
            if (!f?.properties || typeof f.properties !== 'object') return f;
            const nextProps: Record<string, any> = {};
            for (const [k, v] of Object.entries(f.properties)) {
              nextProps[repairMojibakeText(k)] = typeof v === 'string' ? repairMojibakeText(v) : v;
            }
            return { ...f, properties: nextProps };
          });
          return {
            ...l,
            name: repairMojibakeText(l.name),
            labelField: l.labelField ? repairMojibakeText(l.labelField) : l.labelField,
            geojson: { type: 'FeatureCollection', features: cleanFeatures },
            fillPattern: savedPatterns[String(l.id)] || l.fillPattern || 'solid',
            pointSymbol: ps.pointSymbol || l.pointSymbol || 'dot',
            pointSize: ps.pointSize || l.pointSize || 14,
          };
        });
        const orderedList = applySavedLayerOrder(list);
        setTotalLayersCount(typeof json.totalCount === 'number' ? json.totalCount : orderedList.length);
        onWorkLayersChange(orderedList);
        if (orderedList.length > 0 && !selectedLayerId) {
          setSelectedLayerId(orderedList[0].id);
        }
      }
    } catch {
      // silencieux hors-ligne
    }
  };

  useEffect(() => {
    void refreshLayers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Suivre la taille du conteneur carte et éviter toute superposition avec le panneau de contrôle droit
  useEffect(() => {
    if (!drawerOpen) return;
    const syncParentAndClamp = () => {
      const panel = drawerRef.current;
      const parent = panel?.offsetParent as HTMLElement | null;
      const pw = parent?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1200);
      const ph = parent?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720);
      setParentSize((prev) => (prev.width === pw && prev.height === ph ? prev : { width: pw, height: ph }));
      const panelW = panel?.offsetWidth || 388;
      const panelH = panel?.offsetHeight || 520;
      const maxLeft = Math.max(8, pw - Math.max(8, rightReservePx) - panelW - 8);
      const maxTop = Math.max(8, ph - panelH - 8);
      setDrawerPos((prev) => {
        if (!prev) return prev;
        const clampedLeft = Math.min(maxLeft, Math.max(8, prev.left));
        const clampedTop = Math.min(maxTop, Math.max(8, prev.top));
        if (clampedLeft === prev.left && clampedTop === prev.top) return prev;
        return { left: clampedLeft, top: clampedTop };
      });
    };
    const raf = window.requestAnimationFrame(syncParentAndClamp);
    window.addEventListener('resize', syncParentAndClamp);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncParentAndClamp);
    };
  }, [drawerOpen, drawerMinimized, rightReservePx]);

  // Notifier MapComponent de la zone occupée par le panneau Atelier SIG pour écarter la Légende
  useEffect(() => {
    if (!onAvoidRectChange) return;
    if (!drawerOpen) {
      onAvoidRectChange(null);
      return;
    }
    const updateRect = () => {
      const el = drawerRef.current;
      if (!el) return;
      onAvoidRectChange({
        left: el.offsetLeft,
        top: el.offsetTop,
        width: el.offsetWidth,
        height: el.offsetHeight,
      });
    };
    const raf = window.requestAnimationFrame(updateRect);
    window.addEventListener('resize', updateRect);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updateRect);
    };
  }, [drawerOpen, drawerMinimized, drawerPos, leftReservePx, rightReservePx, workLayers.length, analysisResult, onAvoidRectChange]);

  // Attacher le bloc GPS (DD / DMS / UTM) directement à gauche de l'échelle/attribution Leaflet en bas à droite
  useEffect(() => {
    let createdHost: HTMLDivElement | null = null;
    let observer: MutationObserver | null = null;
    let retryTimer: number | null = null;

    const stopLeafletEvent = (ev: Event) => {
      ev.stopPropagation();
    };

    const tryAttach = (): boolean => {
      const scopeRoot = barAnchorRef.current?.parentElement || document;
      const bottomRight = scopeRoot.querySelector('.leaflet-bottom.leaflet-right') as HTMLElement | null;
      if (!bottomRight) return false;
      if (createdHost && createdHost.parentElement === bottomRight) return true;

      const host = document.createElement('div');
      host.className = 'leaflet-control scodi-gps-scale-control';
      host.addEventListener('mousedown', stopLeafletEvent);
      host.addEventListener('pointerdown', stopLeafletEvent);
      host.addEventListener('click', stopLeafletEvent);
      host.addEventListener('dblclick', stopLeafletEvent);
      host.addEventListener('wheel', stopLeafletEvent, { passive: true });
      bottomRight.insertBefore(host, bottomRight.firstChild);
      createdHost = host;
      setScaleDockHost(host);
      return true;
    };

    if (!tryAttach()) {
      const scopeRoot = barAnchorRef.current?.parentElement || document.body;
      if (typeof MutationObserver !== 'undefined') {
        observer = new MutationObserver(() => {
          if (tryAttach()) {
            observer?.disconnect();
            observer = null;
          }
        });
        observer.observe(scopeRoot, { childList: true, subtree: true });
      }
      retryTimer = window.setInterval(() => {
        if (tryAttach() && retryTimer !== null) {
          window.clearInterval(retryTimer);
          retryTimer = null;
        }
      }, 250);
    }

    return () => {
      observer?.disconnect();
      if (retryTimer !== null) window.clearInterval(retryTimer);
      if (createdHost) {
        createdHost.removeEventListener('mousedown', stopLeafletEvent);
        createdHost.removeEventListener('pointerdown', stopLeafletEvent);
        createdHost.removeEventListener('click', stopLeafletEvent);
        createdHost.removeEventListener('dblclick', stopLeafletEvent);
        createdHost.removeEventListener('wheel', stopLeafletEvent);
        createdHost.remove();
      }
      setScaleDockHost(null);
    };
  }, []);

  // Ciblage GPS intuitif en temps réel (DMS, DD ou UTM 28N)
  useEffect(() => {
    if (!searchOpen) {
      setDetectedCoordMode(null);
      return;
    }
    const parsed = parseSmartCoordinates(searchQuery);
    setDetectedCoordMode(parsed ? parsed.crsLabel : null);
    if (!parsed) return;
    const key = `${parsed.lat.toFixed(5)},${parsed.lon.toFixed(5)}`;
    if (key === lastFocusedRef.current) return;
    const timer = window.setTimeout(() => {
      lastFocusedRef.current = key;
      onFocusLocation(parsed.lat, parsed.lon, 'Point GPS', 14);
    }, 420);
    return () => window.clearTimeout(timer);
  }, [searchOpen, searchQuery, onFocusLocation]);

  const handleSmartSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseSmartCoordinates(searchQuery);
    if (!parsed) return;
    lastFocusedRef.current = `${parsed.lat.toFixed(5)},${parsed.lon.toFixed(5)}`;
    onFocusLocation(parsed.lat, parsed.lon, 'Point GPS', 14);
  };

  const handleDrawerDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const panel = drawerRef.current;
    const parent = panel?.offsetParent as HTMLElement | null;
    if (!panel || !parent) return;
    e.preventDefault();
    const origLeft = panel.offsetLeft;
    const origTop = panel.offsetTop;
    const maxLeft = Math.max(8, parent.clientWidth - panel.offsetWidth - Math.max(8, rightReservePx));
    const maxTop = Math.max(8, parent.clientHeight - panel.offsetHeight - 8);
    let finalLeft = origLeft;
    let finalTop = origTop;
    let moved = false;

    dragStateRef.current = { startX: e.clientX, startY: e.clientY, origLeft, origTop };
    panel.style.transition = 'none';
    panel.style.willChange = 'transform';

    const onMove = (ev: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      finalLeft = Math.round(Math.min(maxLeft, Math.max(8, ds.origLeft + (ev.clientX - ds.startX))));
      finalTop = Math.round(Math.min(maxTop, Math.max(8, ds.origTop + (ev.clientY - ds.startY))));
      moved = true;
      panel.style.transform = `translate3d(${finalLeft - origLeft}px, ${finalTop - origTop}px, 0)`;
    };

    const onUp = () => {
      dragStateRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      panel.style.transform = '';
      panel.style.willChange = '';
      if (moved) {
        panel.style.left = `${finalLeft}px`;
        panel.style.top = `${finalTop}px`;
        setDrawerPos({ left: finalLeft, top: finalTop });
      }
      window.requestAnimationFrame(() => {
        if (panel) panel.style.transition = '';
      });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleSigLayersImported = (createdLayers: SigWorkLayer[]) => {
    if (createdLayers.length === 0) return;
    const styledLayers = createdLayers.map((layer) => {
      if (Number(layer.fillOpacity) === 0) {
        saveLayerPatternLocal(layer.id, 'outline');
        return { ...layer, fillPattern: 'outline' as SigFillPattern };
      }
      return layer;
    });
    const nextList = [...styledLayers, ...workLayersRef.current];
    workLayersRef.current = nextList;
    setTotalLayersCount((prev) => prev + styledLayers.length);
    onWorkLayersChange(nextList);
    setSelectedLayerId(styledLayers[0].id);
    setDrawerOpen(true);
    onZoomToLayer?.(styledLayers[0]);
  };

  const patchLayer = async (layer: SigWorkLayer, patch: Partial<SigWorkLayer>) => {
    if (patch.fillPattern) {
      saveLayerPatternLocal(layer.id, patch.fillPattern);
    }
    if (patch.pointSymbol !== undefined || patch.pointSize !== undefined) {
      saveLayerPointStyleLocal(layer.id, {
        ...(patch.pointSymbol !== undefined ? { pointSymbol: patch.pointSymbol } : {}),
        ...(patch.pointSize !== undefined ? { pointSize: patch.pointSize } : {}),
      });
    }
    // Mise à jour optimiste en mémoire immédiate
    const nextList = workLayersRef.current.map((l) => (l.id === layer.id ? { ...l, ...patch } : l));
    workLayersRef.current = nextList;
    onWorkLayersChange(nextList);
    if (layer.isTemporary) return;

    // Si seul un style vectoriel local a changé, pas besoin d'appel serveur
    const serverPatch: Record<string, any> = { ...patch };
    delete serverPatch.fillPattern;
    delete serverPatch.pointSymbol;
    delete serverPatch.pointSize;
    if (Object.keys(serverPatch).length === 0) return;

    try {
      const res = await fetch(resolveApiUrl(`/api/sig-workbench/layers/${layer.id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        body: JSON.stringify(serverPatch),
      });
      if (res.ok) {
        const json = await res.json();
        const savedPatterns = loadSavedPatterns();
        const savedPointStyles = loadSavedPointStyles();
        const ps = savedPointStyles[String(layer.id)] || {};
        const merged: SigWorkLayer = {
          ...json.layer,
          fillPattern: savedPatterns[String(layer.id)] || patch.fillPattern || layer.fillPattern || 'solid',
          pointSymbol: ps.pointSymbol || patch.pointSymbol || layer.pointSymbol || 'dot',
          pointSize: ps.pointSize || patch.pointSize || layer.pointSize || 14,
        };
        const updated = workLayersRef.current.map((l) => (l.id === layer.id ? merged : l));
        workLayersRef.current = updated;
        onWorkLayersChange(updated);
      }
    } catch {
      // reste en mémoire si hors-ligne
    }
  };

  const flushPendingGeoJsonPatch = async () => {
    if (pendingPatchTimerRef.current !== null) {
      window.clearTimeout(pendingPatchTimerRef.current);
      pendingPatchTimerRef.current = null;
    }
    const pending = pendingPatchPayloadRef.current;
    if (!pending) return;
    pendingPatchPayloadRef.current = null;
    const targetLayer = workLayersRef.current.find((l) => l.id === pending.layerId);
    if (!targetLayer || targetLayer.isTemporary) return;
    setAttrSyncing(true);
    try {
      const res = await fetch(resolveApiUrl(`/api/sig-workbench/layers/${pending.layerId}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        body: JSON.stringify({ geojson: pending.geojson }),
      });
      if (res.ok) {
        const json = await res.json();
        const serverCount = Array.isArray(json?.layer?.geojson?.features) ? json.layer.geojson.features.length : -1;
        const expectedCount = pending.geojson.features.length;
        // Vérifier que le serveur a bien appliqué le GeoJSON (évite qu'un serveur local non redémarré n'écrase la suppression)
        if (!json?.geojsonUpdated && serverCount !== expectedCount) {
          toast({
            title: 'Serveur local non à jour',
            description: 'Modification conservée localement. Redémarrez le serveur backend pour persister les suppressions en base.',
            variant: 'destructive',
          });
          return;
        }
        // N'appliquer la réponse serveur que si aucune édition plus récente n'a eu lieu sur cette couche
        if ((patchSeqByLayerRef.current[pending.layerId] || 0) === pending.seq && json?.layer) {
          const updatedList = workLayersRef.current.map((l) => (l.id === pending.layerId ? json.layer : l));
          workLayersRef.current = updatedList;
          onWorkLayersChange(updatedList);
        }
      } else {
        const errJson = await res.json().catch(() => null);
        toast({
          title: 'Sauvegarde table échouée',
          description: errJson?.message || `Erreur serveur (${res.status}).`,
          variant: 'destructive',
        });
      }
    } catch {
      toast({
        title: 'Sauvegarde hors ligne',
        description: 'Modifications conservées en mémoire locale uniquement.',
        variant: 'destructive',
      });
    } finally {
      setAttrSyncing(false);
    }
  };

  /**
   * Persiste immédiatement toute modification de la table attributaire en mémoire sur la couche
   * (et synchronise avec la base pour les couches enregistrées), sans jamais perdre les éditions ni suppressions.
   */
  const commitLayerFeatures = (
    layer: SigWorkLayer,
    nextFeatures: GeoJSON.Feature[],
    options?: { immediateSync?: boolean; metrics?: { surfaceHa: number; perimeterKm: number } }
  ) => {
    const nextGeo: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: nextFeatures,
    };
    const nextSeq = (patchSeqByLayerRef.current[layer.id] || 0) + 1;
    patchSeqByLayerRef.current[layer.id] = nextSeq;

    const updatedList = workLayersRef.current.map((l) =>
      l.id === layer.id
        ? {
            ...l,
            geojson: nextGeo,
            featureCount: nextFeatures.length,
            ...(nextFeatures.length === 0
              ? { surfaceHa: 0, perimeterKm: 0 }
              : options?.metrics
                ? { surfaceHa: options.metrics.surfaceHa, perimeterKm: options.metrics.perimeterKm }
                : {}),
          }
        : l
    );
    // Mise à jour synchrone du ref avant React pour que des suppressions enchaînées ne se marchent jamais dessus
    workLayersRef.current = updatedList;
    onWorkLayersChange(updatedList);

    if (layer.isTemporary) return;
    pendingPatchPayloadRef.current = { layerId: layer.id, geojson: nextGeo, seq: nextSeq };
    if (pendingPatchTimerRef.current !== null) {
      window.clearTimeout(pendingPatchTimerRef.current);
      pendingPatchTimerRef.current = null;
    }
    if (options?.immediateSync) {
      void flushPendingGeoJsonPatch();
    } else {
      pendingPatchTimerRef.current = window.setTimeout(() => {
        void flushPendingGeoJsonPatch();
      }, 650);
    }
  };

  const startLayerRename = (layer: SigWorkLayer) => {
    setRenamingLayerId(layer.id);
    setRenamingLayerDraft(layer.name);
  };

  const commitLayerRename = (layer: SigWorkLayer) => {
    const trimmed = renamingLayerDraft.trim().slice(0, 120);
    setRenamingLayerId(null);
    setRenamingLayerDraft('');
    if (!trimmed || trimmed === layer.name) return;
    void patchLayer(layer, { name: trimmed });
  };

  const cancelLayerRename = () => {
    setRenamingLayerId(null);
    setRenamingLayerDraft('');
  };

  const deleteLayer = async (layer: SigWorkLayer) => {
    if (!layer.isTemporary) {
      const res = await fetch(resolveApiUrl(`/api/sig-workbench/layers/${layer.id}`), {
        method: 'DELETE',
        headers: getAuthHeaders(),
        credentials: 'include',
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        toast({
          title: 'Suppression impossible',
          description: errBody?.message || `Erreur serveur (${res.status}).`,
          variant: 'destructive',
        });
        return;
      }
      setTotalLayersCount((prev) => Math.max(0, prev - 1));
    }
    const next = workLayersRef.current.filter((l) => l.id !== layer.id);
    workLayersRef.current = next;
    saveLayerOrderLocal(next);
    onWorkLayersChange(next);
    if (selectedLayerId === layer.id) setSelectedLayerId(next[0]?.id ?? null);
    if (attrLayerId === layer.id) setAttrLayerId(null);
    if (sigHighlight?.layerId === layer.id) onHighlightChange?.(null);
    toast({ title: 'Couche retirée', description: layer.name });
  };

  const handleClearAllLayers = async () => {
    if (clearingAll) return;
    setClearingAll(true);
    try {
      const hasPersisted = workLayersRef.current.some((l) => !l.isTemporary) || totalLayersCount > 0;
      if (hasPersisted) {
        const res = await fetch(resolveApiUrl('/api/sig-workbench/layers/bulk-delete'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          credentials: 'include',
          body: JSON.stringify({ deleteAll: true }),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => null);
          toast({
            title: 'Suppression impossible',
            description: errBody?.message || `Erreur serveur (${res.status}).`,
            variant: 'destructive',
          });
          return;
        }
      }
      workLayersRef.current = [];
      saveLayerOrderLocal([]);
      setTotalLayersCount(0);
      onWorkLayersChange([]);
      setSelectedLayerId(null);
      setAttrLayerId(null);
      onHighlightChange?.(null);
      setConfirmClearAllOpen(false);
      toast({ title: 'Couches supprimées', description: 'Toutes les couches de travail ont été retirées définitivement.' });
    } catch {
      toast({ title: 'Erreur réseau', description: 'Impossible de supprimer les couches.', variant: 'destructive' });
    } finally {
      setClearingAll(false);
    }
  };

  const openAttributeTable = (layer: SigWorkLayer) => {
    setAttrLayerId(layer.id);
    setAttrFullscreen(true);
    setAttrEditMode(false);
    setAttrRenamingCol(null);
    setAttrAddingCol(null);
  };

  const toggleAttrRowSelect = (rowIndex: number) => {
    if (attrLayerId == null) return;
    const prev = attrSelectedRows;
    const next = prev.includes(rowIndex) ? prev.filter((i) => i !== rowIndex) : [...prev, rowIndex];
    onHighlightChange?.(next.length > 0 ? { layerId: attrLayerId, featureIndices: next, shouldZoom: true } : null);
  };

  const handleAttrRecalculate = async () => {
    if (!attrLayer) return;
    setAttrRecalcBusy(true);
    try {
      await flushPendingGeoJsonPatch();
      if (attrLayer.isTemporary) {
        const res = await fetch(resolveApiUrl('/api/sig-workbench/recalculate-geojson'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          credentials: 'include',
          body: JSON.stringify({ geojson: attrLayer.geojson }),
        });
        if (res.ok) {
          const json = await res.json();
          commitLayerFeatures(attrLayer, json.geojson?.features || [], {
            metrics: {
              surfaceHa: Number(json.metrics?.surfaceHa || 0),
              perimeterKm: Number(json.metrics?.perimeterKm || 0),
            },
          });
          toast({
            title: 'Calculatrice PostGIS exécutée',
            description: `Total : ${Number(json.metrics?.surfaceHa || 0).toLocaleString('fr-FR')} ha - ${Number(json.metrics?.perimeterKm || 0).toLocaleString('fr-FR')} km`,
          });
        }
      } else {
        const res = await fetch(resolveApiUrl(`/api/sig-workbench/layers/${attrLayer.id}/recalculate`), {
          method: 'POST',
          headers: getAuthHeaders(),
          credentials: 'include',
        });
        if (res.ok) {
          const json = await res.json();
          const updated: SigWorkLayer = json.layer;
          onWorkLayersChange(workLayersRef.current.map((l) => (l.id === updated.id ? updated : l)));
          toast({
            title: 'Calculatrice PostGIS exécutée',
            description: `Total : ${json.metrics.surfaceHa.toLocaleString('fr-FR')} ha - ${json.metrics.perimeterKm.toLocaleString('fr-FR')} km`,
          });
        }
      }
    } finally {
      setAttrRecalcBusy(false);
    }
  };

  // Liste des cibles disponibles pour la modale Outil d'analyse (exclut la source choisie)
  const modalTargetOptions = useMemo(() => {
    const srcNum = Number(modalSourceId);
    const otherWork = workLayers
      .filter((l) => l.id !== srcNum)
      .map((l) => ({
        key: l.isTemporary ? `temp_layer:${l.id}` : `work_layer:${l.id}`,
        label: l.isTemporary ? `${l.name} (Temp)` : l.name,
        group: 'Couches de travail',
        layer: l,
      }));
    const mapActives = activeMapTargets.map((t) => ({
      key: t.key,
      label: t.label,
      group: t.group,
      layer: null as SigWorkLayer | null,
    }));
    return { otherWork, mapActives, all: [...otherWork, ...mapActives] };
  }, [workLayers, activeMapTargets, modalSourceId]);

  const openSpatialToolModal = (op: SpatialOp) => {
    setToolsMenuOpen(false);
    if (workLayers.length === 0) {
      toast({
        title: 'Aucune couche disponible',
        description: 'Importez d’abord un fichier SIG pour exécuter une analyse spatiale.',
        variant: 'destructive',
      });
      return;
    }
    const defaultSrc = selectedLayer || workLayers[0];
    const defaultSrcId = String(defaultSrc.id);
    setModalSourceId(defaultSrcId);

    const otherLayer = workLayers.find((l) => l.id !== defaultSrc.id);
    const defaultTarget = otherLayer
      ? otherLayer.isTemporary
        ? `temp_layer:${otherLayer.id}`
        : `work_layer:${otherLayer.id}`
      : activeMapTargets[0]?.key || '';
    setModalTargetKey(defaultTarget);

    const targetLabel =
      otherLayer?.name || activeMapTargets[0]?.label || 'cible';
    const cleanSlug = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 26);

    if (op === 'vertices') {
      setVerticesSelectedIds([defaultSrc.id]);
      setVerticesDedupe(true);
      setVerticesPrefix('B');
      setModalOutputColor('#dc2626');
      setModalResultName(`sommets_${cleanSlug(defaultSrc.name)}`);
      setSpatialModalOp('vertices');
      return;
    }

    if (op === 'merge') {
      const initialKeys: string[] = [];
      const primaryKey = defaultSrc.isTemporary ? `temp_layer:${defaultSrc.id}` : `work_layer:${defaultSrc.id}`;
      initialKeys.push(primaryKey);
      if (otherLayer) {
        initialKeys.push(otherLayer.isTemporary ? `temp_layer:${otherLayer.id}` : `work_layer:${otherLayer.id}`);
      } else if (activeMapTargets[0]?.key) {
        initialKeys.push(`official:${activeMapTargets[0].key}`);
      }
      setMergeSelectedKeys(initialKeys);
      setMergeDissolve(false);
      setModalOutputColor('#0b5d3f');
      setModalResultName(`fusion_${cleanSlug(defaultSrc.name)}_${cleanSlug(targetLabel)}`);
      setSpatialModalOp('merge');
      return;
    }

    const prefix = op === 'clip' ? 'couper' : op === 'difference' ? 'difference' : 'intersection';
    if (op === 'difference') {
      setDiffSymmetric(true);
    }
    setModalResultName(`${prefix}_${cleanSlug(defaultSrc.name)}_${cleanSlug(targetLabel)}`);
    setSpatialModalOp(op);
  };

  const moveLayerByDelta = (layerId: number, delta: -1 | 1) => {
    const idx = workLayersRef.current.findIndex((l) => l.id === layerId);
    if (idx < 0) return;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= workLayersRef.current.length) return;
    const nextList = [...workLayersRef.current];
    const [moved] = nextList.splice(idx, 1);
    nextList.splice(targetIdx, 0, moved);
    workLayersRef.current = nextList;
    saveLayerOrderLocal(nextList);
    onWorkLayersChange(nextList);
  };

  const reorderLayerToTarget = (fromId: number, toId: number) => {
    if (fromId === toId) return;
    const fromIdx = workLayersRef.current.findIndex((l) => l.id === fromId);
    const toIdx = workLayersRef.current.findIndex((l) => l.id === toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const nextList = [...workLayersRef.current];
    const [moved] = nextList.splice(fromIdx, 1);
    nextList.splice(toIdx, 0, moved);
    workLayersRef.current = nextList;
    saveLayerOrderLocal(nextList);
    onWorkLayersChange(nextList);
  };

  const toggleMergeLayerKey = (key: string) => {
    setMergeSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleVerticesLayerId = (layerId: number) => {
    setVerticesSelectedIds((prev) =>
      prev.includes(layerId) ? prev.filter((id) => id !== layerId) : [...prev, layerId]
    );
  };

  const handleExportAttrTable = (format: 'csv' | 'xlsx') => {
    setAttrExportMenuOpen(false);
    if (!attrLayer || attrCols.length === 0) {
      toast({ title: 'Export impossible', description: 'Aucune colonne à exporter dans cette table.' });
      return;
    }
    const rowsSource =
      attrSelectedRows.length > 0
        ? attrSelectedRows
            .map((rowIdx) => ({ idx: rowIdx, feature: attrFeatures[rowIdx] }))
            .filter((item) => Boolean(item.feature))
        : attrFilteredRows;

    if (rowsSource.length === 0) {
      toast({ title: 'Aucune ligne à exporter', description: 'Vérifiez votre filtre ou votre sélection.' });
      return;
    }

    const headers = ['#', ...attrCols];
    const dataRows: (string | number)[][] = rowsSource.map(({ feature, idx }) => {
      const props = (feature?.properties || {}) as Record<string, any>;
      return [
        idx + 1,
        ...attrCols.map((c) => {
          const val = props[c];
          if (val === null || val === undefined) return '';
          if (typeof val === 'number' && Number.isFinite(val)) return val;
          return String(val);
        }),
      ];
    });

    const safeFileName = attrLayer.name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_|_$/g, '') || 'table_attributaire';

    if (format === 'csv') {
      exportArrayToCsv(`${safeFileName}_attributs.csv`, headers, dataRows);
      toast({
        title: 'Table exportée en CSV',
        description: `${rowsSource.length} ligne(s) et ${attrCols.length} colonne(s) téléchargées.`,
      });
    } else {
      exportMultiSheetXlsx(`${safeFileName}_attributs.xlsx`, [
        {
          name: attrLayer.name.slice(0, 31) || 'Attributs',
          headers,
          rows: dataRows,
        },
      ]);
      toast({
        title: 'Table exportée en Excel (.xlsx)',
        description: `${rowsSource.length} ligne(s) et ${attrCols.length} colonne(s) téléchargées.`,
      });
    }
  };

  const handleRunSpatialModal = async () => {
    if (!spatialModalOp) return;

    // Mode Extraction de sommets (1 ou plusieurs couches -> couche de Points bornes X/Y)
    if (spatialModalOp === 'vertices') {
      const selectedLayersList = workLayersRef.current.filter((l) => verticesSelectedIds.includes(l.id));
      if (selectedLayersList.length === 0) {
        toast({
          title: 'Aucune couche sélectionnée',
          description: 'Cochez au moins une couche dont extraire les sommets.',
          variant: 'destructive',
        });
        return;
      }

      const prefix = verticesPrefix.trim() || 'B';
      const seenCoordKeys = new Set<string>();
      const pointFeatures: GeoJSON.Feature[] = [];
      let orderNum = 0;

      for (const layer of selectedLayersList) {
        const feats = layer.geojson?.features || [];
        feats.forEach((f, fIdx) => {
          const entMetrics = getFeatureDisplayMetrics(f, fIdx);
          const pts = extractVerticesFromGeometry(f?.geometry, verticesDedupe);
          for (const [lon, lat] of pts) {
            const coordKey = `${lon.toFixed(7)},${lat.toFixed(7)}`;
            if (verticesDedupe && seenCoordKeys.has(coordKey)) continue;
            seenCoordKeys.add(coordKey);
            orderNum += 1;
            let utmX: number | string = '';
            let utmY: number | string = '';
            try {
              const [ux, uy] = proj4(PROJ_WGS84, PROJ_UTM28N, [lon, lat]);
              if (Number.isFinite(ux) && Number.isFinite(uy)) {
                utmX = Number(ux.toFixed(2));
                utmY = Number(uy.toFixed(2));
              }
            } catch {
              // hors bande UTM
            }
            pointFeatures.push({
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [lon, lat] },
              properties: {
                nom: `${prefix}${orderNum}`,
                ordre: orderNum,
                couche_source: layer.name,
                entite_source: entMetrics.name,
                utm_x: utmX,
                utm_y: utmY,
                longitude: Number(lon.toFixed(6)),
                latitude: Number(lat.toFixed(6)),
                dms_lat: formatCoordDms(lat, 'lat'),
                dms_lon: formatCoordDms(lon, 'lon'),
              },
            });
          }
        });
      }

      if (pointFeatures.length === 0) {
        toast({
          title: 'Aucun sommet extrait',
          description: 'Les couches sélectionnées ne contiennent aucune coordonnée valide.',
          variant: 'destructive',
        });
        return;
      }

      const chosenName =
        modalResultName.trim() ||
        (selectedLayersList.length === 1
          ? `Sommets - ${selectedLayersList[0].name}`
          : `Sommets (${selectedLayersList.length} couches)`);

      const newLayer: SigWorkLayer = {
        id: -Date.now(),
        name: chosenName,
        sourceFormat: 'GEOJSON',
        operationType: 'VERTICES',
        referenceLayerKey: null,
        color: modalOutputColor,
        fillOpacity: 0.9,
        fillPattern: 'solid',
        pointSymbol: 'target',
        pointSize: 14,
        labelField: 'nom',
        showLabels: pointFeatures.length <= 120,
        isVisible: true,
        surfaceHa: 0,
        perimeterKm: 0,
        featureCount: pointFeatures.length,
        geojson: { type: 'FeatureCollection', features: pointFeatures },
        isTemporary: true,
      };
      const nextList = [newLayer, ...workLayersRef.current];
      workLayersRef.current = nextList;
      saveLayerOrderLocal(nextList);
      onWorkLayersChange(nextList);
      setSelectedLayerId(newLayer.id);
      setSpatialModalOp(null);
      onZoomToLayer?.(newLayer);
      toast({
        title: `${pointFeatures.length} sommet(s) extrait(s)`,
        description: `Couche « ${chosenName} » créée avec X/Y (UTM 28N et WGS 84). Ouvrez la table attributaire pour exporter en CSV ou Excel.`,
      });
      return;
    }

    // Mode Fusion multi-couches (2 ou plusieurs couches)
    if (spatialModalOp === 'merge') {
      if (mergeSelectedKeys.length < 2) {
        toast({
          title: 'Au moins 2 couches requises',
          description: 'Cochez au minimum deux couches à fusionner.',
          variant: 'destructive',
        });
        return;
      }
      setAnalyzing(true);
      try {
        await flushPendingGeoJsonPatch();
        const sources: Array<{
          kind: 'work_layer' | 'temp_layer' | 'official';
          id?: number;
          key?: string;
          name: string;
          geojson?: GeoJSON.FeatureCollection;
        }> = [];

        for (const k of mergeSelectedKeys) {
          if (k.startsWith('work_layer:') || k.startsWith('temp_layer:')) {
            const idNum = Number(k.split(':')[1]);
            const wl = workLayersRef.current.find((l) => l.id === idNum);
            if (!wl) continue;
            // Envoyer le GeoJSON courant en mémoire pour inclure toute édition locale ou couche temporaire
            sources.push({
              kind: 'temp_layer',
              id: wl.id,
              name: wl.name,
              geojson: wl.geojson,
            });
          } else if (k.startsWith('official:')) {
            const officialKey = k.slice('official:'.length);
            const target = activeMapTargets.find((t) => t.key === officialKey);
            sources.push({
              kind: 'official',
              key: officialKey,
              name: target?.label || officialKey,
            });
          }
        }

        if (sources.length < 2) {
          toast({ title: 'Couches insuffisantes', description: 'Sélectionnez au moins 2 couches valides.', variant: 'destructive' });
          return;
        }

        const chosenName = modalResultName.trim() || `Fusion (${sources.length} couches)`;
        const res = await fetch(resolveApiUrl('/api/sig-workbench/merge'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          credentials: 'include',
          body: JSON.stringify({
            sources,
            dissolve: mergeDissolve,
            resultName: chosenName,
            outputColor: modalOutputColor,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          toast({ title: 'Fusion échouée', description: json?.message || 'Erreur PostGIS.', variant: 'destructive' });
          return;
        }
        setAnalysisResult(json);
        setSpatialModalOp(null);

        const feats = json.resultGeoJson?.features || [];
        if (feats.length > 0) {
          const totalHa = Number(json.totalSurfaceHa || 0);
          const totalKm = Number(json.totalPerimKm || 0);
          const tempLayer: SigWorkLayer = {
            id: -Date.now(),
            name: chosenName,
            sourceFormat: 'GEOJSON',
            operationType: 'MERGE',
            referenceLayerKey: null,
            color: modalOutputColor,
            fillOpacity: 0.42,
            labelField: 'nom',
            showLabels: false,
            isVisible: true,
            surfaceHa: totalHa,
            perimeterKm: totalKm,
            featureCount: feats.length,
            geojson: json.resultGeoJson,
            isTemporary: true,
          };
          const nextList = [tempLayer, ...workLayersRef.current];
          workLayersRef.current = nextList;
          saveLayerOrderLocal(nextList);
          onWorkLayersChange(nextList);
          setSelectedLayerId(tempLayer.id);
          toast({
            title: `Fusion terminée : ${chosenName}`,
            description: `${sources.length} couches fusionnées - ${feats.length} entité(s) - ${totalHa.toLocaleString('fr-FR')} ha - ${totalKm.toLocaleString('fr-FR')} km`,
          });
        } else {
          toast({ title: 'Résultat vide', description: 'Aucune géométrie issue de la fusion.' });
        }
      } catch {
        toast({ title: 'Erreur réseau', description: 'Impossible de fusionner les couches.', variant: 'destructive' });
      } finally {
        setAnalyzing(false);
      }
      return;
    }

    const srcLayer = workLayers.find((l) => String(l.id) === modalSourceId);
    if (!srcLayer) {
      toast({ title: 'Couche source requise', variant: 'destructive' });
      return;
    }
    if (!modalTargetKey) {
      toast({
        title: 'Couche cible requise',
        description: 'Importez une 2e couche ou activez une couche polygone dans le panneau droit de la carte.',
        variant: 'destructive',
      });
      return;
    }

    setAnalyzing(true);
    try {
      await flushPendingGeoJsonPatch();
      const targetOption = modalTargetOptions.all.find((t) => t.key === modalTargetKey);
      const targetLabels: Record<string, string> = {};
      if (targetOption) targetLabels[targetOption.key] = targetOption.label.replace(/\s*\(Temp\)$/, '');

      const inlineTargets: Record<string, GeoJSON.FeatureCollection> = {};
      if (targetOption?.layer) {
        // Toujours envoyer le GeoJSON courant en mémoire pour refléter d'éventuelles éditions locales / Temp
        inlineTargets[targetOption.key] = targetOption.layer.geojson;
      }

      const chosenName = modalResultName.trim() || `${OP_LABELS[spatialModalOp]} - ${srcLayer.name}`;
      const apiOperation =
        spatialModalOp === 'difference' ? (diffSymmetric ? 'sym_difference' : 'difference') : spatialModalOp;

      const res = await fetch(resolveApiUrl('/api/sig-workbench/analyze'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          workLayerId: srcLayer.isTemporary ? undefined : srcLayer.id,
          sourceGeoJson: srcLayer.geojson,
          sourceName: srcLayer.name,
          targetLayers: [modalTargetKey],
          targetLabels,
          inlineTargets,
          operation: apiOperation,
          outputColor: modalOutputColor,
          saveResult: false,
          resultName: chosenName,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast({ title: 'Analyse échouée', description: json?.message || 'Erreur PostGIS.', variant: 'destructive' });
        return;
      }
      setAnalysisResult(json);
      setSpatialModalOp(null);

      const feats = json.resultGeoJson?.features || [];
      if (feats.length > 0) {
        const totalHa = Number(json.totalOverlapHa || 0);
        const totalKm = Number(json.totalPerimKm || 0);
        const tempLayer: SigWorkLayer = {
          id: -Date.now(),
          name: chosenName,
          sourceFormat: 'GEOJSON',
          operationType: spatialModalOp.toUpperCase(),
          referenceLayerKey: modalTargetKey,
          color: modalOutputColor,
          fillOpacity: 0.45,
          labelField: 'nom',
          showLabels: false,
          isVisible: true,
          surfaceHa: totalHa,
          perimeterKm: totalKm,
          featureCount: feats.length,
          geojson: json.resultGeoJson,
          isTemporary: true,
        };
        const nextList = [tempLayer, ...workLayersRef.current];
        workLayersRef.current = nextList;
        onWorkLayersChange(nextList);
        setSelectedLayerId(tempLayer.id);
        toast({
          title: `Couche générée : ${chosenName}`,
          description: `${feats.length} entité(s) - ${totalHa.toLocaleString('fr-FR')} ha - ${totalKm.toLocaleString('fr-FR')} km`,
        });
      } else {
        toast({
          title: 'Résultat vide',
          description: 'Aucune géométrie résultante entre les deux couches sélectionnées.',
        });
      }
    } catch {
      toast({ title: 'Erreur réseau', description: "Impossible d'exécuter l'analyse spatiale.", variant: 'destructive' });
    } finally {
      setAnalyzing(false);
    }
  };

  const openSaveLayerAsModal = () => {
    const target = selectedLayer || workLayers[0];
    if (!target) {
      toast({ title: 'Aucune couche sélectionnée', description: 'Sélectionnez une couche dans la liste à enregistrer.' });
      return;
    }
    setSelectedLayerId(target.id);
    setSaveAsName(target.name);
    setSaveAsFormat('geojson');
    setSaveAsAlsoDb(false);
    setSaveAsOpen(true);
  };

  const handleConfirmSaveAs = async () => {
    const target = selectedLayer || workLayers[0];
    if (!target) return;
    setSavingDisk(true);
    try {
      await flushPendingGeoJsonPatch();
      const finalName = saveAsName.trim() || target.name;
      const { saved, suggestedName } = await saveSigLayerToDisk(finalName, saveAsFormat, target.geojson);
      if (!saved) {
        setSavingDisk(false);
        return;
      }

      if (saveAsAlsoDb && target.isTemporary) {
        const res = await fetch(resolveApiUrl('/api/sig-workbench/layers'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          credentials: 'include',
          body: JSON.stringify({
            name: finalName,
            color: target.color,
            operationType: target.operationType,
            geojson: target.geojson,
          }),
        });
        if (res.ok) {
          const json = await res.json();
          const persisted: SigWorkLayer = json.layer;
          onWorkLayersChange(workLayersRef.current.map((l) => (l.id === target.id ? persisted : l)));
          if (selectedLayerId === target.id) setSelectedLayerId(persisted.id);
          if (sigHighlight?.layerId === target.id) {
            onHighlightChange?.({ ...sigHighlight, layerId: persisted.id });
          }
        }
      }

      setSaveAsOpen(false);
      toast({
        title: 'Couche enregistrée',
        description: `Fichier "${suggestedName}" exporté avec succès.`,
      });
    } catch {
      toast({ title: 'Export impossible', description: "Erreur lors de l'enregistrement du fichier.", variant: 'destructive' });
    } finally {
      setSavingDisk(false);
    }
  };

  const attrCols = useMemo(() => {
    const cols = Array.from(
      new Set(attrFeatures.flatMap((f) => Object.keys((f?.properties || {}) as Record<string, any>).filter((k) => !k.startsWith('__'))))
    );
    // Masquer la colonne synthétique "nom" ("Point CSV 1", "Point CSV 2"...) des anciens imports CSV
    if (
      cols.length > 1 &&
      cols.includes('nom') &&
      attrFeatures.length > 0 &&
      attrFeatures.every((f) => typeof (f?.properties as any)?.nom === 'string' && /^Point CSV \d+$/i.test(String((f?.properties as any)?.nom).trim()))
    ) {
      return cols.filter((c) => c !== 'nom');
    }
    return cols;
  }, [attrFeatures]);

  const selectedSamplePropKeys = useMemo(() => {
    if (!selectedLayer) return [];
    const sample = (selectedLayer.geojson?.features || []).slice(0, 10);
    const cols = Array.from(
      new Set(sample.flatMap((f) => Object.keys((f?.properties || {}) as Record<string, any>).filter((k) => !k.startsWith('__'))))
    );
    if (
      cols.length > 1 &&
      cols.includes('nom') &&
      sample.length > 0 &&
      sample.every((f) => typeof (f?.properties as any)?.nom === 'string' && /^Point CSV \d+$/i.test(String((f?.properties as any)?.nom).trim()))
    ) {
      return cols.filter((c) => c !== 'nom');
    }
    return cols;
  }, [selectedLayer]);

  const hasActiveSelection = Boolean(sigHighlight && sigHighlight.featureIndices.length > 0);

  // Métriques dynamiques de la couche sélectionnée (ou des entités sélectionnées sur cette couche) - Surface + Périmètre
  const dynamicLayerSummary = useMemo(() => {
    const target = selectedLayer || workLayers[0] || null;
    if (!target) return null;
    const allFeatures = target.geojson?.features || [];
    const hlIndices =
      sigHighlight && sigHighlight.layerId === target.id && sigHighlight.featureIndices.length > 0
        ? sigHighlight.featureIndices.filter((i) => i >= 0 && i < allFeatures.length)
        : null;

    const items = (hlIndices ? hlIndices.map((idx) => getFeatureDisplayMetrics(allFeatures[idx], idx)) : allFeatures.slice(0, 120).map((f, idx) => getFeatureDisplayMetrics(f, idx)));
    const computedTotalHa = items.reduce((s, it) => s + it.areaHa, 0);
    const computedTotalKm = items.reduce((s, it) => s + it.perimKm, 0);

    const totalHa = hlIndices ? Number(computedTotalHa.toFixed(3)) : Number((target.surfaceHa > 0 ? target.surfaceHa : computedTotalHa).toFixed(3));
    const totalKm = hlIndices ? Number(computedTotalKm.toFixed(3)) : Number((target.perimeterKm > 0 ? target.perimeterKm : computedTotalKm).toFixed(3));
    const layerBaseHa = target.surfaceHa > 0 ? target.surfaceHa : computedTotalHa;

    return {
      layer: target,
      isSubset: Boolean(hlIndices),
      selectedCount: hlIndices ? hlIndices.length : allFeatures.length,
      totalCount: allFeatures.length,
      totalHa,
      totalKm,
      layerBaseHa,
      items,
    };
  }, [selectedLayer, workLayers, sigHighlight]);

  const gpsScaleControlNode = (
    <div className="hidden sm:inline-flex items-center gap-1">
      {searchOpen ? (
        <form onSubmit={handleSmartSearchSubmit} className="inline-flex items-center gap-1">
          <Crosshair className="w-3.5 h-3.5 text-[#0b5d3f] shrink-0" />
          <Input
            autoFocus
            placeholder="DD / DMS / UTM"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-6 w-[138px] border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-mono focus-visible:ring-1 focus-visible:ring-[#0b5d3f]"
            title={`Exemples : 14.738, -16.996 | 14°44'17.6"N 16°59'48.2"W | 284850 1630100`}
          />
          {detectedCoordMode && (
            <Badge variant="outline" className="h-5 px-1 text-[9.5px] bg-emerald-50 text-[#0b5d3f] border-emerald-300 whitespace-nowrap shrink-0">
              {detectedCoordMode}
            </Badge>
          )}
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
              setDetectedCoordMode(null);
            }}
            className="p-0.5 text-slate-400 hover:text-slate-700 shrink-0"
            aria-label="Fermer les coordonnées"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="inline-flex items-center gap-1.5 h-6 px-1.5 rounded text-[11.5px] font-medium text-slate-800 hover:bg-slate-100/90 hover:text-[#0b5d3f] whitespace-nowrap transition-colors"
          title="Cibler un point GPS en DD, DMS ou UTM Zone 28N"
        >
          <Crosshair className="w-3.5 h-3.5 text-[#0b5d3f] shrink-0" />
          <span>GPS (DD / DMS / UTM)</span>
        </button>
      )}
    </div>
  );

  return (
    <>
      <span ref={barAnchorRef} className="hidden" aria-hidden="true" />
      {/* GPS (DD / DMS / UTM) rattaché directement à l'échelle en bas à droite (repli bas-droite si Leaflet non encore prêt) */}
      {scaleDockHost ? (
        createPortal(gpsScaleControlNode, scaleDockHost)
      ) : (
        <div
          className="hidden sm:flex items-center rounded-lg border border-slate-300/90 bg-white/95 backdrop-blur px-1.5 py-0.5 shadow-md"
          style={{ position: 'absolute', bottom: 8, right: 240, zIndex: 980 }}
        >
          {gpsScaleControlNode}
        </div>
      )}

      {/* Barre flottante déplaçable, simple et flexible de numérisation SIG en direct (Point / Ligne / Polygone) */}
      {sigDrawSession && drawLiveMetrics && (() => {
        const estimatedBarW = 460;
        const drawerRight = drawerOpen && !drawerMinimized
          ? (drawerPos ? drawerPos.left : Math.max(12, leftReservePx)) + Math.min(388, Math.max(280, parentSize.width - 32)) + 12
          : 12;
        const availableCenterLeft = Math.round((parentSize.width - estimatedBarW) / 2);
        const preferredDefaultLeft = Math.max(drawerRight, availableCenterLeft);
        const maxDefaultLeft = Math.max(8, parentSize.width - Math.min(estimatedBarW, parentSize.width - 16) - 8);
        const computedLeft = drawBarPos
          ? Math.min(maxDefaultLeft, Math.max(8, drawBarPos.left))
          : Math.min(maxDefaultLeft, Math.max(8, preferredDefaultLeft));
        const computedTop = drawBarPos ? Math.max(8, drawBarPos.top) : 12;

        const modeTitle =
          sigDrawSession.mode === 'point'
            ? 'Points'
            : sigDrawSession.mode === 'line'
              ? 'Ligne'
              : 'Polygone';

        return (
          <div
            ref={drawBarRef}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="rounded-xl border border-[#0b5d3f]/35 bg-white/95 backdrop-blur shadow-2xl overflow-hidden text-xs max-w-[calc(100%-16px)] w-[min(468px,calc(100%-16px))]"
            style={{
              position: 'absolute',
              left: computedLeft,
              top: computedTop,
              zIndex: 1060,
            }}
          >
            {/* Ligne 1 : poignée de déplacement + mode actif + mesures temps réel + fermer */}
            <div
              onPointerDown={handleDrawBarDragStart}
              title="Glisser pour déplacer la barre de dessin"
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-50/95 border-b border-slate-200/80 cursor-move select-none"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <GripHorizontal className="w-4 h-4 text-slate-400 shrink-0" />
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 border border-white shadow-2xs"
                  style={{ backgroundColor: sigDrawSession.color }}
                />
                <span className="font-bold text-slate-900 whitespace-nowrap">
                  {modeTitle}
                </span>
                <span className="text-slate-300">|</span>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0b5d3f] tabular-nums truncate">
                  {sigDrawSession.mode === 'point' && (
                    <span className="truncate">
                      {drawLiveMetrics.count} pt(s)
                      {drawLiveMetrics.count >= 3
                        ? ` - ${drawLiveMetrics.areaHa.toLocaleString('fr-FR')} ha - ${drawLiveMetrics.perimKm.toLocaleString('fr-FR')} km`
                        : ''}
                    </span>
                  )}
                  {sigDrawSession.mode === 'line' && (
                    <span className="truncate">
                      {drawLiveMetrics.count} som. -{' '}
                      {drawLiveMetrics.lengthKm >= 1
                        ? `${drawLiveMetrics.lengthKm.toLocaleString('fr-FR')} km`
                        : `${drawLiveMetrics.lengthM.toLocaleString('fr-FR')} m`}
                    </span>
                  )}
                  {sigDrawSession.mode === 'polygon' && (
                    <span className="truncate">
                      {drawLiveMetrics.count} som. - {drawLiveMetrics.areaHa.toLocaleString('fr-FR')} ha -{' '}
                      {drawLiveMetrics.perimKm.toLocaleString('fr-FR')} km
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSigDrawSessionChange?.(null)}
                className="inline-flex items-center justify-center h-6 w-6 rounded-md border border-slate-200 bg-white hover:bg-red-50 hover:text-red-600 text-slate-500 shrink-0 transition-colors"
                title="Annuler le dessin (Échap)"
                aria-label="Annuler le dessin"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Ligne 2 : nom de la couche, couleur et actions rapides flexibles */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-2">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <input
                  type="text"
                  value={drawLayerName}
                  onChange={(e) => setDrawLayerName(e.target.value)}
                  placeholder="Nom de la couche..."
                  className="h-7 min-w-[110px] flex-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] text-slate-800 focus:outline-none focus:border-[#0b5d3f]"
                />
                <input
                  type="color"
                  value={sigDrawSession.color}
                  onChange={(e) =>
                    onSigDrawSessionChange?.({
                      ...sigDrawSession,
                      color: e.target.value,
                    })
                  }
                  className="w-7 h-7 rounded-md border border-slate-300 cursor-pointer p-0.5 bg-white shrink-0"
                  title="Couleur de la couche"
                />
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={sigDrawSession.points.length === 0}
                  onClick={() =>
                    onSigDrawSessionChange?.({
                      ...sigDrawSession,
                      points: sigDrawSession.points.slice(0, -1),
                    })
                  }
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 disabled:opacity-40 whitespace-nowrap shrink-0"
                  title="Annuler le dernier point (Ctrl+Z)"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Annuler pt</span>
                </button>

                {sigDrawSession.mode === 'point' ? (
                  <>
                    <button
                      type="button"
                      disabled={sigDrawSession.points.length < 1}
                      onClick={() => finishDrawSession(false)}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#0b5d3f] hover:bg-[#094c33] text-white text-[11px] font-semibold disabled:opacity-40 whitespace-nowrap shrink-0"
                      title="Créer la couche de points"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Terminer</span>
                    </button>
                    {sigDrawSession.points.length >= 3 && (
                      <button
                        type="button"
                        onClick={() => finishDrawSession(true)}
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-[#0b5d3f] bg-emerald-50 hover:bg-emerald-100 text-[#0b5d3f] text-[11px] font-semibold whitespace-nowrap shrink-0"
                        title="Fermer les points en une couche polygone pour calculer la surface et le périmètre"
                      >
                        <span>Polygone</span>
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={
                      sigDrawSession.mode === 'line'
                        ? sigDrawSession.points.length < 2
                        : sigDrawSession.points.length < 3
                    }
                    onClick={() => finishDrawSession(false)}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#0b5d3f] hover:bg-[#094c33] text-white text-[11px] font-semibold disabled:opacity-40 whitespace-nowrap shrink-0"
                    title="Valider et créer la couche temporaire"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Terminer</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Panneau latéral Atelier SIG et Vérification spatiale (déplaçable, réductible, anti-superposition) */}
      {drawerOpen && (() => {
        const defaultW = Math.min(388, Math.max(280, parentSize.width - Math.max(16, rightReservePx) - 16));
        const maxSafeLeft = Math.max(12, parentSize.width - Math.max(12, rightReservePx) - defaultW - 8);
        const autoLeft = Math.min(maxSafeLeft, Math.max(12, leftReservePx));
        const resolvedLeft = drawerPos ? Math.min(maxSafeLeft, Math.max(8, drawerPos.left)) : autoLeft;
        const resolvedTop = drawerPos ? Math.max(8, drawerPos.top) : 12;

        return (
        <div
          ref={drawerRef}
          className="w-[388px] max-w-[calc(100%-24px)] max-h-[calc(100%-24px)] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden transition-[left,top,height] duration-150"
          style={
            drawerMinimized
              ? { position: 'absolute', left: resolvedLeft, top: resolvedTop, height: 'auto', zIndex: 1050 }
              : drawerPos
                ? { position: 'absolute', left: resolvedLeft, top: resolvedTop, height: 'calc(100% - 24px)', zIndex: 1050 }
                : { position: 'absolute', top: 12, left: resolvedLeft, bottom: 12, zIndex: 1050 }
          }
        >
          {/* En-tête déplaçable bleu nuit / ardoise foncé */}
          <div
            onPointerDown={handleDrawerDragStart}
            title="Glisser pour déplacer le panneau"
            className="flex items-center justify-between px-3.5 py-2.5 bg-slate-900 text-white cursor-move select-none shrink-0 gap-2"
          >
            <div className="text-xs font-bold flex items-center gap-1.5 min-w-0">
              <GripHorizontal className="w-4 h-4 text-slate-400 shrink-0" />
              <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">Atelier SIG et Vérification spatiale</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setDrawerMinimized((v) => !v)}
                className="text-slate-300 hover:text-white p-1 rounded hover:bg-white/10 transition-colors shrink-0"
                title={drawerMinimized ? "Agrandir l'atelier SIG" : "Réduire l'atelier SIG"}
                aria-label={drawerMinimized ? "Agrandir l'atelier SIG" : "Réduire l'atelier SIG"}
              >
                {drawerMinimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minus className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  setDrawerMinimized(false);
                }}
                className="text-slate-300 hover:text-white p-1 rounded hover:bg-white/10 transition-colors shrink-0"
                title="Fermer l'atelier SIG"
                aria-label="Fermer l'atelier SIG"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {!drawerMinimized && (
          <>
          <div className="flex-1 min-h-0 flex flex-col p-2.5 gap-2 overflow-hidden text-xs bg-slate-50/40">
            {/* 1. BARRE D'OUTILS COMPACTE STYLE QGIS */}
            <div className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 space-y-1.5 shrink-0">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-bold tracking-wide text-slate-600 uppercase">Analyse spatiale PostGIS</span>
                <span className="text-slate-400 font-medium">Outils et couches</span>
              </div>

              <div className="flex items-center justify-between gap-1 min-w-0">
                <div className="flex items-center gap-[2px] min-w-0">
                  {/* Icône 1 - Outils spatiaux (Clé à molette + flèche déroulante) */}
                  <div className="relative" ref={toolsMenuRef}>
                    <button
                      type="button"
                      onClick={() => {
                        setStyleMenuOpen(false);
                        setDrawMenuOpen(false);
                        setToolsMenuOpen((v) => !v);
                      }}
                      title="Outils spatiaux (Intersection, Couper, Différence, Fusion, Extraire sommets)"
                      className={`h-8 px-1 rounded-lg border flex items-center gap-0.5 transition-colors shrink-0 ${
                        toolsMenuOpen || spatialModalOp
                          ? 'bg-emerald-50 border-[#0b5d3f] text-[#0b5d3f] ring-2 ring-[#0b5d3f]/30 shadow-sm'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300'
                      }`}
                    >
                      <QgisSpatialToolsIcon className="w-[17px] h-[17px]" />
                      <ChevronDown className="w-2.5 h-2.5 opacity-80" />
                    </button>

                    {toolsMenuOpen && (
                      <div className="absolute left-0 top-9 z-40 w-64 rounded-xl border border-slate-200 bg-white shadow-xl py-1 overflow-hidden">
                        {(['intersection', 'clip', 'difference', 'merge', 'vertices'] as SpatialOp[]).map((op) => (
                          <button
                            key={op}
                            type="button"
                            onClick={() => openSpatialToolModal(op)}
                            className="w-full px-3 py-1.5 text-left text-xs hover:bg-[#0b5d3f]/10 hover:text-[#0b5d3f] flex items-center justify-between gap-2 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 leading-tight">{OP_LABELS[op]}</div>
                              <div className="text-[10px] text-slate-500 leading-tight truncate">{OP_DESCRIPTIONS[op]}</div>
                            </div>
                            {(analysisResult?.operation === op ||
                              (op === 'difference' && analysisResult?.operation === 'sym_difference')) && (
                              <Check className="w-3.5 h-3.5 text-[#0b5d3f] shrink-0" />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Icône 2 - Table attributaire */}
                  <button
                    type="button"
                    disabled={!selectedLayer}
                    onClick={() => selectedLayer && openAttributeTable(selectedLayer)}
                    title={selectedLayer ? `Table attributaire : ${selectedLayer.name}` : 'Sélectionnez une couche'}
                    className="h-8 w-[26px] rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center transition-colors shrink-0"
                  >
                    <Table2 className="w-3.5 h-3.5" />
                  </button>

                  {/* Icône 3 - Sélectionner des entités de la couche active */}
                  <button
                    type="button"
                    disabled={workLayers.length === 0}
                    onClick={() => {
                      if (!selectedLayer && workLayers.length > 0) {
                        setSelectedLayerId(workLayers[0].id);
                      }
                      onSigSelectModeChange?.(!sigSelectMode);
                    }}
                    title={
                      sigSelectMode
                        ? `Sélection active sur "${selectedLayer?.name || 'couche active'}" (cliquez une entité, Maj+clic pour multiple)`
                        : `Sélectionner sur la carte (${selectedLayer?.name || 'couche active'})`
                    }
                    className={`h-8 w-[26px] rounded-lg border flex items-center justify-center transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                      sigSelectMode
                        ? 'bg-emerald-50 border-[#0b5d3f] ring-2 ring-[#0b5d3f]/30 shadow-sm'
                        : 'bg-white border-slate-200 hover:bg-slate-50 hover:border-slate-300'
                    }`}
                  >
                    <QgisSelectIcon className="w-3.5 h-3.5" />
                  </button>

                  {/* Icône 4 - Désélectionner toutes les entités */}
                  <button
                    type="button"
                    onClick={() => onHighlightChange?.(null)}
                    title={
                      hasActiveSelection
                        ? `Désélectionner tout (${sigHighlight?.featureIndices.length} entité(s) sélectionnée(s))`
                        : 'Désélectionner toutes les entités'
                    }
                    className={`relative h-8 w-[26px] rounded-lg border flex items-center justify-center transition-colors shrink-0 ${
                      hasActiveSelection
                        ? 'bg-amber-50 border-amber-400 hover:bg-amber-100'
                        : 'bg-white border-slate-200 hover:bg-slate-50 hover:border-slate-300'
                    }`}
                  >
                    <QgisDeselectIcon className="w-3.5 h-3.5" />
                    {hasActiveSelection && (
                      <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-amber-500 text-white text-[9px] font-bold flex items-center justify-center leading-none">
                        {sigHighlight?.featureIndices.length}
                      </span>
                    )}
                  </button>

                  {/* Icône 5 - Zoomer sur la couche sélectionnée */}
                  <button
                    type="button"
                    disabled={!selectedLayer}
                    onClick={() => {
                      if (!selectedLayer) return;
                      if (!selectedLayer.isVisible) {
                        void patchLayer(selectedLayer, { isVisible: true });
                      }
                      onZoomToLayer?.(selectedLayer);
                    }}
                    title={selectedLayer ? `Zoomer sur la couche "${selectedLayer.name}"` : 'Sélectionnez une couche à centrer'}
                    className="h-8 w-[26px] rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:text-[#0b5d3f] hover:border-emerald-300 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center transition-colors shrink-0"
                  >
                    <ScanSearch className="w-3.5 h-3.5" />
                  </button>

                  {/* Icône 6 - Modale déplaçable Style et Remplissage */}
                  <button
                    type="button"
                    disabled={!selectedLayer}
                    onClick={() => {
                      setToolsMenuOpen(false);
                      setDrawMenuOpen(false);
                      setStyleMenuOpen((v) => !v);
                    }}
                    title={selectedLayer ? `Style et remplissage : ${selectedLayer.name}` : 'Sélectionnez une couche'}
                    className={`h-8 w-[26px] rounded-lg border flex items-center justify-center transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                      styleMenuOpen
                        ? 'bg-[#0b5d3f] border-[#0b5d3f] text-white shadow-sm'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300'
                    }`}
                  >
                    <Paintbrush className="w-3.5 h-3.5" />
                  </button>

                  {/* Icône 7 - Retirer la couche (pile de couches + moins rouge, style QGIS) */}
                  <button
                    type="button"
                    disabled={!selectedLayer}
                    onClick={() => selectedLayer && void deleteLayer(selectedLayer)}
                    title={selectedLayer ? `Retirer la couche "${selectedLayer.name}"` : 'Sélectionnez une couche à retirer'}
                    className="h-8 w-[26px] rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:border-red-200 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center transition-colors shrink-0"
                  >
                    <QgisRemoveLayerIcon className="w-3.5 h-3.5" />
                  </button>

                  {/* Icône 8 - Dessiner / Créer une couche (Point, Ligne, Polygone) */}
                  <div className="relative" ref={drawMenuRef}>
                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        setStyleMenuOpen(false);
                        setDrawMenuOpen((v) => !v);
                      }}
                      title="Créer une couche sur la carte (Point, Ligne, Polygone)"
                      className={`h-8 px-1 rounded-lg border flex items-center gap-0.5 transition-colors shrink-0 ${
                        drawMenuOpen || sigDrawSession
                          ? 'bg-[#0b5d3f] border-[#0b5d3f] text-white shadow-sm'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300'
                      }`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <ChevronDown className="w-2.5 h-2.5 opacity-80" />
                    </button>

                    {drawMenuOpen && (
                      <div className="absolute right-0 top-9 z-40 w-56 rounded-xl border border-slate-200 bg-white shadow-xl py-1 overflow-hidden">
                        <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-400 border-b border-slate-100">
                          Créer une couche
                        </div>
                        <button
                          type="button"
                          onClick={() => startDrawMode('point')}
                          className="w-full px-3 py-1.5 text-left text-xs hover:bg-[#0b5d3f]/10 hover:text-[#0b5d3f] flex items-center gap-2 transition-colors"
                        >
                          <svg width="14" height="14" viewBox="0 0 16 16" className="shrink-0" aria-hidden="true">
                            <circle cx="8" cy="8" r="4.5" fill="#dc2626" stroke="#ffffff" strokeWidth="1.5" />
                          </svg>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 leading-tight">Couche de points</div>
                            <div className="text-[10px] text-slate-500 leading-tight">Points et option fermer en polygone</div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => startDrawMode('line')}
                          className="w-full px-3 py-1.5 text-left text-xs hover:bg-[#0b5d3f]/10 hover:text-[#0b5d3f] flex items-center gap-2 transition-colors"
                        >
                          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" className="shrink-0" aria-hidden="true">
                            <polyline points="2,12 6.5,5 10.5,9.5 14,3.5" stroke="#2563eb" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                            <circle cx="2" cy="12" r="1.6" fill="#2563eb" />
                            <circle cx="14" cy="3.5" r="1.6" fill="#2563eb" />
                          </svg>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 leading-tight">Couche de ligne</div>
                            <div className="text-[10px] text-slate-500 leading-tight">Tracé et calcul de longueur</div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => startDrawMode('polygon')}
                          className="w-full px-3 py-1.5 text-left text-xs hover:bg-[#0b5d3f]/10 hover:text-[#0b5d3f] flex items-center gap-2 transition-colors"
                        >
                          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" className="shrink-0" aria-hidden="true">
                            <polygon points="3,12 2.5,5 9,2.5 14,7.5 11.5,13.5" fill="#0b5d3f" fillOpacity="0.25" stroke="#0b5d3f" strokeWidth="1.7" strokeLinejoin="round" />
                          </svg>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 leading-tight">Couche de polygone</div>
                            <div className="text-[10px] text-slate-500 leading-tight">Zone, surface (ha) et périmètre (km)</div>
                          </div>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Utilitaires discrets à droite (Exporter carte / Étiquettes / Importer couche) */}
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      setStyleMenuOpen(false);
                      setDrawMenuOpen(false);
                      setComposerOpen(true);
                    }}
                    title="Exporter la carte (mise en page image PNG et PDF, légende, Nord, échelle)"
                    aria-label="Exporter la carte"
                    className={`h-7 w-7 rounded-md border flex items-center justify-center transition-colors shrink-0 ${
                      composerOpen
                        ? 'bg-[#0b5d3f]/10 border-[#0b5d3f]/40 text-[#0b5d3f]'
                        : 'border-transparent text-slate-600 hover:bg-emerald-50 hover:border-emerald-200 hover:text-[#0b5d3f]'
                    }`}
                  >
                    <QgisMapExportIcon className="w-[17px] h-[17px]" />
                  </button>
                  <button
                    type="button"
                    disabled={!selectedLayer}
                    onClick={() => selectedLayer && void patchLayer(selectedLayer, { showLabels: !selectedLayer.showLabels })}
                    title={selectedLayer?.showLabels ? 'Masquer les étiquettes' : 'Afficher les étiquettes de la couche'}
                    className={`h-7 w-7 rounded-md border flex items-center justify-center transition-colors disabled:opacity-35 ${
                      selectedLayer?.showLabels
                        ? 'bg-[#0b5d3f]/10 border-[#0b5d3f]/40 text-[#0b5d3f]'
                        : 'border-transparent text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    title="Importer une nouvelle couche SIG"
                    className="h-7 w-7 rounded-md border border-transparent text-slate-500 hover:bg-slate-100 hover:text-[#0b5d3f] flex items-center justify-center transition-colors"
                  >
                    <PlusCircle className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {sigSelectMode && (
                <div className="rounded-md bg-[#0b5d3f]/10 border border-[#0b5d3f]/25 px-2 py-1 text-[10px] text-[#0b5d3f] font-medium flex items-center justify-between gap-2">
                  <span className="truncate">
                    Sélection : <strong>{selectedLayer?.name || 'couche active'}</strong> (Maj+clic : multiple)
                  </span>
                  <button
                    type="button"
                    onClick={() => onSigSelectModeChange?.(false)}
                    className="underline font-semibold shrink-0"
                  >
                    Quitter
                  </button>
                </div>
              )}
            </div>

            {/* 2. LISTE DES COUCHES STYLE ARBRE QGIS (déployée par défaut, défilement interne au-delà de la limite basse) */}
            <div className="flex-1 min-h-[120px] rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
              <div className="px-2.5 py-1.5 border-b border-slate-100 flex items-center justify-between gap-1.5 shrink-0">
                <span className="font-bold text-slate-600 uppercase text-[10px] tracking-wide truncate">
                  Couches de travail ({totalLayersCount > workLayers.length ? `${workLayers.length}/${totalLayersCount}` : workLayers.length})
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {selectedLayer && (
                    <span className="text-[10px] text-slate-500 tabular-nums truncate max-w-[105px]">
                      {selectedLayer.featureCount} ent. - {selectedLayer.surfaceHa.toLocaleString('fr-FR')} ha
                    </span>
                  )}
                  {workLayers.length > 1 && (() => {
                    const selIdx = selectedLayer ? workLayers.findIndex((l) => l.id === selectedLayer.id) : -1;
                    return (
                      <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                        <button
                          type="button"
                          disabled={selIdx <= 0}
                          onClick={() => selectedLayer && moveLayerByDelta(selectedLayer.id, -1)}
                          title="Monter la couche sélectionnée (au-dessus sur la carte)"
                          className="h-5 w-5 rounded flex items-center justify-center text-slate-600 hover:bg-white hover:text-[#0b5d3f] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={selIdx < 0 || selIdx >= workLayers.length - 1}
                          onClick={() => selectedLayer && moveLayerByDelta(selectedLayer.id, 1)}
                          title="Descendre la couche sélectionnée (en dessous sur la carte)"
                          className="h-5 w-5 rounded flex items-center justify-center text-slate-600 hover:bg-white hover:text-[#0b5d3f] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })()}
                  {workLayers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setConfirmClearAllOpen(true)}
                      title="Supprimer toutes les couches de travail"
                      aria-label="Supprimer toutes les couches de travail"
                      className="h-6 w-6 rounded-md border border-red-200 bg-red-50/70 text-red-600 hover:bg-red-100 hover:text-red-700 flex items-center justify-center transition-colors shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {workLayers.length === 0 ? (
                <div className="flex-1 flex items-center justify-center p-4 text-center text-slate-500 text-[11px]">
                  Importez un fichier SIG (.zip, .kml, .kmz, .csv, .geojson, .gpx, .dxf) pour démarrer.
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100/80">
                  {workLayers.map((layer, layerIdx) => {
                    const isSelected = selectedLayerId === layer.id;
                    const geomKind = getLayerGeometryKind(layer);
                    const layerSelCount = sigHighlight?.layerId === layer.id ? sigHighlight.featureIndices.length : 0;
                    const pat = layer.fillPattern || (Number(layer.fillOpacity) === 0 ? 'outline' : 'solid');
                    const isDropTarget = dragOverLayerId === layer.id && draggedLayerId !== null && draggedLayerId !== layer.id;
                    const isRenaming = renamingLayerId === layer.id;

                    return (
                      <div
                        key={layer.id}
                        draggable={workLayers.length > 1 && !isRenaming}
                        onDragStart={(e) => {
                          setDraggedLayerId(layer.id);
                          e.dataTransfer.effectAllowed = 'move';
                          try {
                            e.dataTransfer.setData('text/plain', String(layer.id));
                          } catch {}
                        }}
                        onDragOver={(e) => {
                          if (draggedLayerId === null || draggedLayerId === layer.id) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverLayerId !== layer.id) setDragOverLayerId(layer.id);
                        }}
                        onDragLeave={() => {
                          if (dragOverLayerId === layer.id) setDragOverLayerId(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (draggedLayerId !== null && draggedLayerId !== layer.id) {
                            reorderLayerToTarget(draggedLayerId, layer.id);
                          }
                          setDraggedLayerId(null);
                          setDragOverLayerId(null);
                        }}
                        onDragEnd={() => {
                          setDraggedLayerId(null);
                          setDragOverLayerId(null);
                        }}
                        onClick={() => {
                          setSelectedLayerId(layer.id);
                          if (hasActiveSelection && sigHighlight?.layerId !== layer.id) {
                            onHighlightChange?.(null);
                          }
                        }}
                        className={`group flex items-center gap-1.5 px-2 py-1.5 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#0b5d3f]/10 border-l-2 border-l-[#0b5d3f]'
                            : 'hover:bg-slate-50 border-l-2 border-l-transparent'
                        } ${draggedLayerId === layer.id ? 'opacity-45' : ''} ${
                          isDropTarget ? 'ring-2 ring-inset ring-[#0b5d3f]/60 bg-emerald-50/70' : ''
                        }`}
                      >
                        {/* Poignée glisser-déposer façon QGIS */}
                        {workLayers.length > 1 && (
                          <span
                            title="Glisser pour réordonner la couche (haut = au-dessus sur la carte)"
                            className="text-slate-300 group-hover:text-slate-500 cursor-grab active:cursor-grabbing shrink-0"
                          >
                            <GripVertical className="w-3.5 h-3.5" />
                          </span>
                        )}

                        {/* Case à cocher visibilité à gauche */}
                        <input
                          type="checkbox"
                          checked={layer.isVisible}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => void patchLayer(layer, { isVisible: e.target.checked })}
                          className="h-3.5 w-3.5 rounded accent-[#0b5d3f] cursor-pointer shrink-0"
                          title={layer.isVisible ? 'Masquer la couche' : 'Afficher la couche'}
                        />

                        {/* Pastille de couleur typée selon géométrie et motif de remplissage */}
                        <label
                          onClick={(e) => e.stopPropagation()}
                          title="Changer la couleur de la couche"
                          className="relative flex items-center justify-center w-4 h-4 cursor-pointer shrink-0"
                        >
                          {geomKind === 'point' ? (
                            <PointSymbolSwatch symbol={layer.pointSymbol || 'dot'} color={layer.color} size={15} />
                          ) : geomKind === 'line' ? (
                            <span
                              className="w-3.5 h-1 rounded-full block"
                              style={{ backgroundColor: layer.color }}
                            />
                          ) : (
                            <PatternSwatch pattern={pat} color={layer.color} size={15} />
                          )}
                          <input
                            type="color"
                            value={layer.color}
                            onChange={(e) => void patchLayer(layer, { color: e.target.value })}
                            className="sr-only"
                          />
                        </label>

                        {/* Nom de la couche (double-clic ou crayon pour renommer) + Badge jaune pastel Temp */}
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          {isRenaming ? (
                            <input
                              type="text"
                              autoFocus
                              value={renamingLayerDraft}
                              onClick={(e) => e.stopPropagation()}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => setRenamingLayerDraft(e.target.value)}
                              onBlur={() => commitLayerRename(layer)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitLayerRename(layer);
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  cancelLayerRename();
                                }
                              }}
                              maxLength={120}
                              className="w-full h-6 rounded border border-[#0b5d3f] bg-white px-1.5 text-[11.5px] font-semibold text-slate-900 focus:outline-none focus:ring-1 focus:ring-[#0b5d3f]"
                            />
                          ) : (
                            <span
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                startLayerRename(layer);
                              }}
                              className={`truncate text-[11.5px] ${
                                isSelected || layer.isTemporary ? 'font-semibold text-slate-900' : 'font-medium text-slate-700'
                              }`}
                              title={`${layer.name} (double-clic pour renommer)`}
                            >
                              {layer.name}
                            </span>
                          )}
                          {!isRenaming && layer.isTemporary && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100/90 border border-amber-300/90 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-900 whitespace-nowrap shrink-0">
                              <Clock className="w-2.5 h-2.5" />
                              Temp
                            </span>
                          )}
                          {!isRenaming && layerSelCount > 0 && (
                            <span className="inline-flex items-center rounded-full bg-yellow-200 border border-yellow-400 px-1.5 py-0 text-[9px] font-bold text-yellow-950 whitespace-nowrap shrink-0">
                              {layerSelCount} sél.
                            </span>
                          )}
                        </div>

                        {/* Actions rapides au survol (Renommer + Monter/Descendre) + Badge de format à droite */}
                        {!isRenaming && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={`${
                              isSelected ? 'inline-flex' : 'hidden group-hover:inline-flex'
                            } items-center gap-0.5 shrink-0`}
                          >
                            <button
                              type="button"
                              onClick={() => startLayerRename(layer)}
                              title={`Renommer la couche « ${layer.name} »`}
                              className="h-5 w-5 rounded border border-slate-200 bg-white text-slate-500 hover:text-[#0b5d3f] hover:border-emerald-300 flex items-center justify-center"
                            >
                              <Pencil className="w-2.5 h-2.5" />
                            </button>
                            {workLayers.length > 1 && (
                              <>
                                <button
                                  type="button"
                                  disabled={layerIdx === 0}
                                  onClick={() => moveLayerByDelta(layer.id, -1)}
                                  title="Monter cette couche"
                                  className="h-5 w-5 rounded border border-slate-200 bg-white text-slate-600 hover:text-[#0b5d3f] hover:border-emerald-300 disabled:opacity-25 flex items-center justify-center"
                                >
                                  <ArrowUp className="w-2.5 h-2.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={layerIdx === workLayers.length - 1}
                                  onClick={() => moveLayerByDelta(layer.id, 1)}
                                  title="Descendre cette couche"
                                  className="h-5 w-5 rounded border border-slate-200 bg-white text-slate-600 hover:text-[#0b5d3f] hover:border-emerald-300 disabled:opacity-25 flex items-center justify-center"
                                >
                                  <ArrowDown className="w-2.5 h-2.5" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                        <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-600 whitespace-nowrap shrink-0">
                          {layer.sourceFormat === 'RESULT' ? 'GEOJSON' : layer.sourceFormat}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Sélecteur de champ d'étiquette discret si étiquettes activées sur la couche sélectionnée */}
              {selectedLayer?.showLabels && selectedSamplePropKeys.length > 0 && (
                <div className="px-2.5 py-1.5 border-t border-slate-100 bg-slate-50/70 flex items-center gap-2 shrink-0">
                  <span className="text-[10px] font-semibold text-slate-600 whitespace-nowrap">Étiquette :</span>
                  <select
                    value={selectedLayer.labelField || selectedSamplePropKeys[0]}
                    onChange={(e) => void patchLayer(selectedLayer, { labelField: e.target.value })}
                    className="flex-1 h-6 rounded border border-slate-200 bg-white px-1.5 text-[10.5px] min-w-0"
                  >
                    {selectedSamplePropKeys.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* 3. FICHE DYNAMIQUE DE LA COUCHE SÉLECTIONNÉE (Surface, Périmètre ou Longueur en temps réel) */}
            {dynamicLayerSummary && (() => {
              const summaryKind = getLayerGeometryKind(dynamicLayerSummary.layer);
              const totalMeters = Math.round(dynamicLayerSummary.totalKm * 1000);
              return (
              <div className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 space-y-1.5 shrink-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-slate-900 truncate flex items-center gap-1.5">
                      <span className="truncate">{dynamicLayerSummary.layer.name}</span>
                      {dynamicLayerSummary.isSubset && (
                        <span className="rounded-full bg-yellow-200 border border-yellow-400 px-1.5 py-0 text-[9px] font-bold text-yellow-950 whitespace-nowrap shrink-0">
                          {dynamicLayerSummary.selectedCount}/{dynamicLayerSummary.totalCount} sél.
                        </span>
                      )}
                    </div>
                    <div className="text-[10.5px] font-semibold text-[#0b5d3f] tabular-nums">
                      {summaryKind === 'line' ? (
                        <>
                          Longueur : {dynamicLayerSummary.totalKm.toLocaleString('fr-FR')} km
                          {dynamicLayerSummary.totalKm < 1 && ` (${totalMeters.toLocaleString('fr-FR')} m)`}
                        </>
                      ) : summaryKind === 'point' ? (
                        <>{dynamicLayerSummary.totalCount} point(s) géolocalisé(s)</>
                      ) : (
                        <>
                          Surface : {dynamicLayerSummary.totalHa.toLocaleString('fr-FR')} ha - Périmètre :{' '}
                          {dynamicLayerSummary.totalKm.toLocaleString('fr-FR')} km
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {summaryKind === 'point' && dynamicLayerSummary.totalCount >= 3 && (
                      <button
                        type="button"
                        onClick={() => closePointLayerAsPolygon(dynamicLayerSummary.layer)}
                        className="h-6 px-2 rounded-md border border-[#0b5d3f]/40 bg-emerald-50 hover:bg-emerald-100 text-[10px] font-semibold text-[#0b5d3f] whitespace-nowrap transition-colors"
                        title="Relier les points en un polygone fermé pour calculer sa surface et son périmètre"
                      >
                        Fermer en polygone
                      </button>
                    )}
                    <span className="text-[10px] text-slate-400 tabular-nums whitespace-nowrap">
                      {dynamicLayerSummary.selectedCount} ent.
                    </span>
                  </div>
                </div>

                {dynamicLayerSummary.items.length > 0 && (
                  <div className="max-h-[108px] overflow-y-auto divide-y divide-slate-100 border-t border-slate-100 pt-1">
                    {dynamicLayerSummary.items.map((item) => {
                      const pct =
                        dynamicLayerSummary.layerBaseHa > 0 && item.areaHa > 0
                          ? Number(((item.areaHa / dynamicLayerSummary.layerBaseHa) * 100).toFixed(1))
                          : null;
                      return (
                        <div
                          key={item.idx}
                          onClick={() =>
                            onHighlightChange?.({
                              layerId: dynamicLayerSummary.layer.id,
                              featureIndices: [item.idx],
                              shouldZoom: true,
                            })
                          }
                          title="Cliquer pour centrer et sélectionner cette entité sur la carte"
                          className="py-1 flex items-center justify-between gap-2 text-[10px] hover:bg-slate-50 rounded px-1 cursor-pointer transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{item.name}</div>
                            <div className="text-slate-500 truncate">{item.subtitle}</div>
                          </div>
                          <div className="text-right font-semibold tabular-nums shrink-0 leading-tight">
                            {summaryKind === 'line' ? (
                              <div className="text-[#0b5d3f]">
                                {item.perimKm >= 1
                                  ? `${item.perimKm.toLocaleString('fr-FR')} km`
                                  : `${Math.round(item.perimKm * 1000).toLocaleString('fr-FR')} m`}
                              </div>
                            ) : summaryKind === 'point' ? (
                              <div className="text-slate-500 font-medium">Point</div>
                            ) : (
                              <>
                                <div className="text-[#0b5d3f]">
                                  {item.areaHa.toLocaleString('fr-FR')} ha{pct !== null ? ` (${pct}%)` : ''}
                                </div>
                                <div className="text-[9.5px] text-slate-500 font-medium">
                                  {item.perimKm.toLocaleString('fr-FR')} km
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              );
            })()}
          </div>

          {/* 4. BOUTON ENREGISTRER EN BAS DU PANNEAU (icône disquette, actif dès qu'il y a au moins une couche) */}
          <div className="p-2.5 pt-2 border-t border-slate-200 bg-white shrink-0">
            <Button
              type="button"
              disabled={workLayers.length === 0}
              onClick={openSaveLayerAsModal}
              className="w-full h-9 bg-[#0b5d3f] hover:bg-[#094c33] text-white font-semibold text-xs rounded-xl shadow-sm flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-45"
            >
              <Save className="w-4 h-4 shrink-0" />
              <span>Enregistrer la couche sous...</span>
            </Button>
          </div>
          </>
          )}
        </div>
        );
      })()}

      {/* Modale flottante déplaçable : Style adapté au type de géométrie (Point -> Icône & Taille, Polygone -> Motif & Opacité) */}
      {drawerOpen && styleMenuOpen && selectedLayer && (() => {
        const selKind = getLayerGeometryKind(selectedLayer);
        const isPointLayer = selKind === 'point';
        return (
          <div
            ref={styleModalRef}
            className="w-[300px] max-w-[calc(100%-24px)] rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-xs"
            style={
              styleModalPos
                ? { position: 'absolute', left: styleModalPos.left, top: styleModalPos.top, zIndex: 1065 }
                : {
                    position: 'absolute',
                    left: Math.min((drawerPos?.left ?? 12) + 400, typeof window !== 'undefined' ? Math.max(12, window.innerWidth - 330) : 412),
                    top: (drawerPos?.top ?? 12) + 44,
                    zIndex: 1065,
                  }
            }
          >
            <div
              onPointerDown={handleStyleDragStart}
              title="Glisser pour déplacer la fenêtre de style"
              className="flex items-center justify-between px-3 py-2 bg-slate-900 text-white cursor-move select-none"
            >
              <div className="flex items-center gap-1.5 font-bold min-w-0">
                <GripHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <Paintbrush className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">Style - {selectedLayer.name}</span>
              </div>
              <button
                type="button"
                onClick={() => setStyleMenuOpen(false)}
                className="text-slate-300 hover:text-white shrink-0"
                aria-label="Fermer la fenêtre de style"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 space-y-3">
              {isPointLayer ? (
                /* Choix de l'icône de point (Point plein, Repère GPS Google, Borne, Losange, Triangle, Étoile) */
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
                    Icône de représentation du point
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {POINT_SYMBOLS.map((ps) => {
                      const activeSym = (selectedLayer.pointSymbol || 'dot') === ps.id;
                      return (
                        <button
                          key={ps.id}
                          type="button"
                          onClick={() => void patchLayer(selectedLayer, { pointSymbol: ps.id })}
                          className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[10.5px] font-medium transition-colors ${
                            activeSym
                              ? 'border-[#0b5d3f] bg-[#0b5d3f]/10 text-[#0b5d3f] font-semibold shadow-xs'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <PointSymbolSwatch symbol={ps.id} color={selectedLayer.color} size={20} />
                          <span className="whitespace-nowrap">{ps.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* Choix du motif de remplissage (Polygones) */
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
                    Motif de remplissage
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {FILL_PATTERNS.map((fp) => {
                      const activePat = (selectedLayer.fillPattern || 'solid') === fp.id;
                      return (
                        <button
                          key={fp.id}
                          type="button"
                          onClick={() => void patchLayer(selectedLayer, { fillPattern: fp.id })}
                          className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[10.5px] font-medium transition-colors ${
                            activePat
                              ? 'border-[#0b5d3f] bg-[#0b5d3f]/10 text-[#0b5d3f] font-semibold shadow-xs'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <PatternSwatch pattern={fp.id} color={selectedLayer.color} size={20} />
                          <span className="whitespace-nowrap">{fp.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Choix de la couleur */}
              <div className="space-y-1.5 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
                    {isPointLayer ? 'Couleur du point' : 'Couleur de remplissage'}
                  </span>
                  <label className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 cursor-pointer hover:bg-slate-100">
                    <input
                      type="color"
                      value={selectedLayer.color}
                      onChange={(e) => void patchLayer(selectedLayer, { color: e.target.value })}
                      className="w-4 h-4 rounded border-0 cursor-pointer p-0 bg-transparent"
                    />
                    <span className="font-mono text-[10px] text-slate-700 uppercase">{selectedLayer.color}</span>
                  </label>
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  {QUICK_FILL_COLORS.map((hex) => {
                    const isCur = selectedLayer.color.toLowerCase() === hex.toLowerCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => void patchLayer(selectedLayer, { color: hex })}
                        title={hex}
                        className={`h-6 w-full rounded-md border transition-transform ${
                          isCur ? 'ring-2 ring-offset-1 ring-slate-900 scale-105 border-white' : 'border-slate-300/80 hover:scale-105'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    );
                  })}
                </div>
              </div>

              {isPointLayer ? (
                /* Taille du symbole de point */
                <div className="space-y-1 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between text-[10.5px] text-slate-600">
                    <span className="font-semibold">Taille du symbole</span>
                    <span className="font-bold text-[#0b5d3f] tabular-nums">
                      {selectedLayer.pointSize ?? 14} px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={24}
                    step={2}
                    value={selectedLayer.pointSize ?? 14}
                    onChange={(e) => void patchLayer(selectedLayer, { pointSize: Number(e.target.value) })}
                    className="w-full accent-[#0b5d3f] cursor-pointer h-1.5"
                  />
                </div>
              ) : (
                /* Opacité du remplissage (Polygones) */
                <div className="space-y-1 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between text-[10.5px] text-slate-600">
                    <span className="font-semibold">Opacité du remplissage</span>
                    <span className="font-bold text-[#0b5d3f] tabular-nums">
                      {Math.round((selectedLayer.fillOpacity ?? 0.32) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={0.9}
                    step={0.05}
                    value={selectedLayer.fillOpacity ?? 0.32}
                    onChange={(e) => void patchLayer(selectedLayer, { fillOpacity: Number(e.target.value) })}
                    className="w-full accent-[#0b5d3f] cursor-pointer h-1.5"
                  />
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Modale dédiée Outil d'analyse (Intersection / Découpe / Fusion) */}
      <Dialog open={Boolean(spatialModalOp)} onOpenChange={(o) => !o && !analyzing && setSpatialModalOp(null)}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-5">
          <DialogHeader className="shrink-0 pr-6 min-w-0">
            <DialogTitle className="text-base font-bold text-slate-900 truncate">
              Outil d&apos;analyse : {spatialModalOp ? OP_LABELS[spatialModalOp] : ''}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Le résultat sera ajouté automatiquement en couche temporaire en haut de la liste.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs min-w-0 flex-1 overflow-y-auto overflow-x-hidden pr-0.5">
            {spatialModalOp === 'vertices' ? (
              <>
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <Label className="text-xs font-medium text-slate-700 truncate">
                      Couche(s) dont extraire les sommets
                    </Label>
                    <span className="text-[10.5px] font-semibold text-[#0b5d3f] whitespace-nowrap shrink-0">
                      {verticesSelectedIds.length} sélectionnée(s)
                    </span>
                  </div>
                  <div className="max-h-48 overflow-y-auto overflow-x-hidden rounded-lg border border-slate-200 bg-slate-50/50 divide-y divide-slate-100">
                    {workLayers.map((l) => {
                      const checked = verticesSelectedIds.includes(l.id);
                      const kind = getLayerGeometryKind(l);
                      return (
                        <label
                          key={l.id}
                          className={`flex items-center gap-2 px-2.5 py-1.5 cursor-pointer transition-colors min-w-0 w-full overflow-hidden ${
                            checked ? 'bg-[#0b5d3f]/10' : 'hover:bg-white'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleVerticesLayerId(l.id)}
                            className="h-3.5 w-3.5 rounded accent-[#0b5d3f] shrink-0"
                          />
                          <span
                            className={`w-2.5 h-2.5 shrink-0 border ${kind === 'point' ? 'rounded-full' : 'rounded-[2px]'}`}
                            style={{ backgroundColor: l.color, borderColor: l.color }}
                          />
                          <span className="truncate font-medium text-slate-800 flex-1 min-w-0" title={l.name}>
                            {l.name}
                          </span>
                          <span className="text-[9.5px] text-slate-500 whitespace-nowrap shrink-0">
                            {l.featureCount} ent. - {l.isTemporary ? 'Temp' : l.sourceFormat}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                  <div className="space-y-1">
                    <Label className="text-xs font-medium text-slate-700">Préfixe des bornes</Label>
                    <Input
                      value={verticesPrefix}
                      onChange={(e) => setVerticesPrefix(e.target.value.slice(0, 8))}
                      placeholder="B (ex: B1, B2...)"
                      className="h-8 text-xs rounded-lg border-slate-300"
                    />
                  </div>
                  <label className="flex items-center gap-2 pt-4 cursor-pointer text-[11px] text-slate-700 font-medium">
                    <input
                      type="checkbox"
                      checked={verticesDedupe}
                      onChange={(e) => setVerticesDedupe(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#0b5d3f] shrink-0"
                    />
                    <span>Supprimer les doublons (fermeture)</span>
                  </label>
                </div>
              </>
            ) : spatialModalOp === 'merge' ? (
              <>
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <Label className="text-xs font-medium text-slate-700 truncate">
                      Couches à fusionner (2 ou plus)
                    </Label>
                    <span className="text-[10.5px] font-semibold text-[#0b5d3f] whitespace-nowrap shrink-0">
                      {mergeSelectedKeys.length} sélectionnée(s)
                    </span>
                  </div>
                  <div className="max-h-48 overflow-y-auto overflow-x-hidden rounded-lg border border-slate-200 bg-slate-50/50 divide-y divide-slate-100">
                    {workLayers.map((l) => {
                      const key = l.isTemporary ? `temp_layer:${l.id}` : `work_layer:${l.id}`;
                      const checked = mergeSelectedKeys.includes(key);
                      const kind = getLayerGeometryKind(l);
                      return (
                        <label
                          key={key}
                          className={`flex items-center gap-2 px-2.5 py-1.5 cursor-pointer transition-colors min-w-0 w-full overflow-hidden ${
                            checked ? 'bg-[#0b5d3f]/10' : 'hover:bg-white'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMergeLayerKey(key)}
                            className="h-3.5 w-3.5 rounded accent-[#0b5d3f] shrink-0"
                          />
                          <span
                            className={`w-2.5 h-2.5 shrink-0 border ${kind === 'point' ? 'rounded-full' : 'rounded-[2px]'}`}
                            style={{ backgroundColor: l.color, borderColor: l.color }}
                          />
                          <span className="truncate font-medium text-slate-800 flex-1 min-w-0" title={l.name}>
                            {l.name}
                          </span>
                          <span className="text-[9.5px] text-slate-500 whitespace-nowrap shrink-0">
                            {l.featureCount} ent. - {l.isTemporary ? 'Temp' : l.sourceFormat}
                          </span>
                        </label>
                      );
                    })}
                    {activeMapTargets.map((t) => {
                      const key = `official:${t.key}`;
                      const checked = mergeSelectedKeys.includes(key);
                      return (
                        <label
                          key={key}
                          className={`flex items-center gap-2 px-2.5 py-1.5 cursor-pointer transition-colors min-w-0 w-full overflow-hidden ${
                            checked ? 'bg-[#0b5d3f]/10' : 'hover:bg-white'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMergeLayerKey(key)}
                            className="h-3.5 w-3.5 rounded accent-[#0b5d3f] shrink-0"
                          />
                          <span className="w-2.5 h-2.5 rounded-[2px] bg-slate-500 shrink-0" />
                          <span className="truncate font-medium text-slate-700 flex-1 min-w-0" title={t.label}>
                            {t.label}
                          </span>
                          <span className="text-[9.5px] text-slate-400 whitespace-nowrap shrink-0">{t.group}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5 min-w-0">
                  <Label className="text-xs font-medium text-slate-700">Mode de fusion</Label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => setMergeDissolve(false)}
                      className={`min-w-0 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        !mergeDissolve
                          ? 'border-[#0b5d3f] bg-[#0b5d3f]/10 text-[#0b5d3f]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="font-semibold text-[11px] leading-snug">Regrouper les entités</div>
                      <div className="text-[10px] opacity-80 leading-snug">Conserve chaque entité et ses attributs</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMergeDissolve(true)}
                      className={`min-w-0 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        mergeDissolve
                          ? 'border-[#0b5d3f] bg-[#0b5d3f]/10 text-[#0b5d3f]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="font-semibold text-[11px] leading-snug">Dissoudre les limites</div>
                      <div className="text-[10px] opacity-80 leading-snug">Unit les polygones en une enveloppe</div>
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-1 min-w-0">
                  <Label className="text-xs font-medium text-slate-700">Couche source / entité 1</Label>
                  <select
                    value={modalSourceId}
                    onChange={(e) => {
                      const nextSrc = e.target.value;
                      setModalSourceId(nextSrc);
                      if (modalTargetKey === `work_layer:${nextSrc}` || modalTargetKey === `temp_layer:${nextSrc}`) {
                        setModalTargetKey('');
                      }
                    }}
                    className="w-full min-w-0 max-w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 truncate focus:outline-none focus:ring-2 focus:ring-[#0b5d3f]/30 focus:border-[#0b5d3f]"
                  >
                    {workLayers.map((l) => (
                      <option key={l.id} value={String(l.id)}>
                        {l.name} {l.isTemporary ? '(Temp)' : `(${l.sourceFormat})`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1 min-w-0">
                  <Label className="text-xs font-medium text-slate-700">Couche cible / entité 2</Label>
                  <select
                    value={modalTargetKey}
                    onChange={(e) => setModalTargetKey(e.target.value)}
                    className="w-full min-w-0 max-w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 truncate focus:outline-none focus:ring-2 focus:ring-[#0b5d3f]/30 focus:border-[#0b5d3f]"
                  >
                    <option value="">Sélectionner une couche cible...</option>
                    {modalTargetOptions.otherWork.length > 0 && (
                      <optgroup label="Couches de travail">
                        {modalTargetOptions.otherWork.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {modalTargetOptions.mapActives.length > 0 && (
                      <optgroup label="Couches actives de la carte">
                        {modalTargetOptions.mapActives.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.label} ({t.group})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  {modalTargetOptions.all.length === 0 && (
                    <p className="text-[11px] text-amber-700">
                      Importez une 2e couche ou activez une couche polygone dans le panneau droit (ex. Forêt classée).
                    </p>
                  )}
                </div>

                {spatialModalOp === 'difference' && (
                  <div className="space-y-1.5 min-w-0">
                    <Label className="text-xs font-medium text-slate-700">Mode de différence</Label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => setDiffSymmetric(true)}
                        className={`min-w-0 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          diffSymmetric
                            ? 'border-[#0b5d3f] bg-[#0b5d3f]/10 text-[#0b5d3f]'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="font-semibold text-[11px] leading-snug">Zones non superposées</div>
                        <div className="text-[10px] opacity-80 leading-snug">Là où les 2 couches ne se touchent pas</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiffSymmetric(false)}
                        className={`min-w-0 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          !diffSymmetric
                            ? 'border-[#0b5d3f] bg-[#0b5d3f]/10 text-[#0b5d3f]'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="font-semibold text-[11px] leading-snug">Retirer la cible de la source</div>
                        <div className="text-[10px] opacity-80 leading-snug">Garde uniquement la source hors cible</div>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="space-y-1 min-w-0">
              <Label className="text-xs font-medium text-slate-700">Nom de la couche résultat...</Label>
              <div className="flex items-center gap-2 min-w-0">
                <Input
                  value={modalResultName}
                  onChange={(e) => setModalResultName(e.target.value)}
                  placeholder="Nom de la couche résultat..."
                  className="h-9 text-xs flex-1 min-w-0 rounded-lg border-slate-300"
                />
                <input
                  type="color"
                  value={modalOutputColor}
                  onChange={(e) => setModalOutputColor(e.target.value)}
                  className="w-9 h-9 rounded-lg border border-slate-300 cursor-pointer shrink-0 p-0.5 bg-white"
                  title="Couleur de la couche résultat"
                />
              </div>
            </div>
          </div>

          <DialogFooter className="shrink-0 gap-2 pt-3 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              disabled={analyzing}
              onClick={() => setSpatialModalOp(null)}
              className="rounded-lg whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              disabled={
                analyzing ||
                (spatialModalOp === 'vertices'
                  ? verticesSelectedIds.length < 1
                  : spatialModalOp === 'merge'
                    ? mergeSelectedKeys.length < 2
                    : !modalSourceId || !modalTargetKey)
              }
              onClick={() => void handleRunSpatialModal()}
              className="bg-[#0b5d3f] hover:bg-[#094c33] text-white rounded-lg whitespace-nowrap"
            >
              {analyzing && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              {analyzing
                ? 'Calcul PostGIS...'
                : spatialModalOp === 'vertices'
                  ? 'Extraire les sommets'
                  : 'Exécuter'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale "Enregistrer la couche sous..." (choix nom + format + emplacement sur l'ordinateur) */}
      <Dialog open={saveAsOpen} onOpenChange={(o) => !savingDisk && setSaveAsOpen(o)}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-5">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Download className="w-4 h-4 text-[#0b5d3f]" />
              Enregistrer la couche sous...
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Exportez la couche sélectionnée vers votre ordinateur avec choix de l&apos;emplacement et du format SIG.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <Label className="text-xs font-medium text-slate-700">Nom du fichier</Label>
              <Input
                value={saveAsName}
                onChange={(e) => setSaveAsName(e.target.value)}
                placeholder="Nom de la couche"
                className="h-9 text-xs rounded-lg"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-medium text-slate-700">Format d&apos;export</Label>
              <select
                value={saveAsFormat}
                onChange={(e) => setSaveAsFormat(e.target.value as SigExportFormat)}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
              >
                <option value="geojson">GeoJSON (.geojson) - Standard SIG / QGIS</option>
                <option value="shp">Shapefile ESRI (.zip : .shp, .shx, .dbf, .prj)</option>
                <option value="kml">Google Earth (.kml)</option>
                <option value="csv">Tableau Excel / CSV avec WKT (.csv)</option>
              </select>
            </div>

            {selectedLayer?.isTemporary && (
              <label className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 px-2.5 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveAsAlsoDb}
                  onChange={(e) => setSaveAsAlsoDb(e.target.checked)}
                  className="accent-[#0b5d3f] h-3.5 w-3.5"
                />
                <span className="text-[11px] text-slate-700">
                  Conserver aussi dans mon espace de travail SYSCoDi (supprime le statut Temp)
                </span>
              </label>
            )}
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={savingDisk}
              onClick={() => setSaveAsOpen(false)}
              className="rounded-lg whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              disabled={savingDisk || !selectedLayer}
              onClick={() => void handleConfirmSaveAs()}
              className="bg-[#0b5d3f] hover:bg-[#094c33] text-white rounded-lg whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5 mr-1.5" />
              {savingDisk ? 'Export...' : 'Enregistrer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale Table attributaire façon logiciel QGIS (modifications persistantes + sélection synchronisée avec la carte) */}
      <Dialog
        open={Boolean(attrLayer)}
        onOpenChange={(o) => {
          if (!o) {
            void flushPendingGeoJsonPatch();
            setAttrLayerId(null);
            setAttrRenamingCol(null);
            setAttrAddingCol(null);
            setAttrSearch('');
            setAttrActiveCell(null);
            // NE PAS effacer sigHighlight à la fermeture : la sélection reste synchronisée sur la carte et à la réouverture
          }
        }}
      >
        <DialogContent
          hideClose
          overlayClassName={attrFullscreen ? 'bg-slate-900/45' : 'bg-slate-900/25'}
          className={
            attrFullscreen
              ? 'left-0 top-0 translate-x-0 translate-y-0 data-[state=open]:slide-in-from-left-0 data-[state=open]:slide-in-from-top-0 data-[state=closed]:slide-out-to-left-0 data-[state=closed]:slide-out-to-top-0 w-screen max-w-none h-[100dvh] max-h-[100dvh] flex flex-col gap-0 rounded-none sm:rounded-none border-0 p-0 bg-[#f3f4f6] overflow-hidden'
              : 'w-[calc(100vw-2rem)] max-w-5xl h-[82dvh] max-h-[82dvh] flex flex-col gap-0 rounded-lg sm:rounded-lg border border-slate-300 shadow-2xl p-0 bg-[#f3f4f6] overflow-hidden'
          }
        >
          {/* Barre de titre logiciel dédiée (séparée des contrôles Windows) */}
          <DialogHeader className="shrink-0 space-y-0 text-left bg-[#e9edf2] border-b border-slate-300 px-3 py-1.5">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <Table2 className="w-4 h-4 text-[#0b5d3f] shrink-0" />
                <DialogTitle className="text-[13px] font-semibold text-slate-900 truncate leading-tight">
                  {attrLayer?.name} - Table attributaire
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Table attributaire interactive de la couche {attrLayer?.name}
                </DialogDescription>
                {attrLayer?.isTemporary && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 shrink-0 whitespace-nowrap">
                    <Clock className="w-2.5 h-2.5" />
                    Temp
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setAttrFullscreen((v) => !v)}
                  className="inline-flex items-center gap-1 h-7 px-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 whitespace-nowrap shrink-0 transition-colors"
                  title={attrFullscreen ? 'Revenir en mode fenêtré' : 'Passer en plein écran'}
                >
                  {attrFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  <span className="hidden sm:inline">{attrFullscreen ? 'Fenêtré' : 'Plein écran'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void flushPendingGeoJsonPatch();
                    setAttrLayerId(null);
                    setAttrRenamingCol(null);
                    setAttrAddingCol(null);
                    setAttrSearch('');
                    setAttrActiveCell(null);
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-slate-300 bg-white hover:bg-red-600 hover:text-white hover:border-red-600 text-[11px] font-medium text-slate-800 whitespace-nowrap shrink-0 transition-colors"
                  title="Fermer la table attributaire (Échap)"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Fermer</span>
                </button>
              </div>
            </div>
          </DialogHeader>

          {/* Barre d'outils compacte style logiciel QGIS */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 bg-[#f8fafc] border-b border-slate-300 px-2 py-1">
            <div className="flex flex-wrap items-center gap-0.5">
              {/* Groupe 1 : Édition & Sauvegarde */}
              <button
                type="button"
                onClick={() => setAttrEditMode((v) => !v)}
                className={`inline-flex items-center justify-center h-7 w-7 rounded border transition-colors ${
                  attrEditMode
                    ? 'border-[#0b5d3f] bg-[#0b5d3f] text-white shadow-2xs'
                    : 'border-transparent hover:border-slate-300 hover:bg-slate-200/70 text-slate-700'
                }`}
                title={attrEditMode ? 'Désactiver le mode édition' : 'Basculer en mode édition'}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={attrSyncing}
                onClick={() => {
                  void flushPendingGeoJsonPatch();
                  toast({ title: 'Modifications enregistrées sur la couche' });
                }}
                className="inline-flex items-center justify-center h-7 w-7 rounded border border-transparent hover:border-slate-300 hover:bg-slate-200/70 text-slate-700 disabled:opacity-40 transition-colors"
                title="Enregistrer les modifications"
              >
                {attrSyncing ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0b5d3f]" /> : <Save className="w-3.5 h-3.5" />}
              </button>

              <span className="w-px h-5 bg-slate-300 mx-1" aria-hidden="true" />

              {/* Groupe 2 : Sélection, Zoom & Suppression */}
              <button
                type="button"
                disabled={attrFeatures.length === 0}
                onClick={() => {
                  if (attrLayerId == null) return;
                  const allIndices = attrFilteredRows.map((r) => r.idx);
                  onHighlightChange?.(
                    allIndices.length > 0 ? { layerId: attrLayerId, featureIndices: allIndices, shouldZoom: true } : null
                  );
                }}
                className="inline-flex items-center justify-center h-7 w-7 rounded border border-transparent hover:border-slate-300 hover:bg-slate-200/70 text-slate-700 disabled:opacity-40 transition-colors"
                title="Tout sélectionner"
              >
                <CheckSquare className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={attrSelectedRows.length === 0}
                onClick={() => onHighlightChange?.(null)}
                className="inline-flex items-center justify-center h-7 w-7 rounded border border-transparent hover:border-slate-300 hover:bg-slate-200/70 text-slate-700 disabled:opacity-35 transition-colors"
                title="Désélectionner tout"
              >
                <QgisDeselectIcon className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={attrSelectedRows.length === 0}
                onClick={() => {
                  if (attrLayerId == null || attrSelectedRows.length === 0) return;
                  onHighlightChange?.({ layerId: attrLayerId, featureIndices: [...attrSelectedRows], shouldZoom: true });
                  setAttrFullscreen(false);
                }}
                className="inline-flex items-center justify-center h-7 w-7 rounded border border-transparent hover:border-slate-300 hover:bg-slate-200/70 text-slate-700 disabled:opacity-35 transition-colors"
                title="Zoomer sur les entités sélectionnées"
              >
                <ScanSearch className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={attrSelectedRows.length === 0}
                onClick={() => {
                  if (!attrLayer || attrSelectedRows.length === 0) return;
                  const sel = new Set(attrSelectedRows);
                  const remaining = attrFeatures.filter((_, i) => !sel.has(i));
                  commitLayerFeatures(attrLayer, remaining, { immediateSync: true });
                  onHighlightChange?.(null);
                  setAttrActiveCell(null);
                  toast({ title: `${sel.size} entité(s) supprimée(s)` });
                }}
                className="inline-flex items-center justify-center h-7 w-7 rounded border border-transparent hover:border-red-300 hover:bg-red-50 text-red-600 disabled:opacity-35 transition-colors"
                title={
                  attrSelectedRows.length > 0
                    ? `Supprimer les entités sélectionnées (${attrSelectedRows.length})`
                    : 'Supprimer les entités sélectionnées'
                }
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              <span className="w-px h-5 bg-slate-300 mx-1" aria-hidden="true" />

              {/* Groupe 3 : Colonnes & Calculatrice */}
              <button
                type="button"
                onClick={() => {
                  if (!attrEditMode) setAttrEditMode(true);
                  setAttrAddingCol('');
                }}
                className="inline-flex items-center justify-center h-7 w-7 rounded border border-transparent hover:border-slate-300 hover:bg-slate-200/70 text-[#0b5d3f] transition-colors"
                title="Nouveau champ (ajouter une colonne)"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={attrRecalcBusy}
                onClick={() => void handleAttrRecalculate()}
                className="inline-flex items-center gap-1 h-7 px-2 rounded border border-transparent hover:border-slate-300 hover:bg-slate-200/70 text-[11px] font-medium text-slate-700 whitespace-nowrap disabled:opacity-45 transition-colors"
                title="Calculatrice PostGIS : recalculer surface (ha) et périmètre (km) par entité"
              >
                {attrRecalcBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0b5d3f]" />
                ) : (
                  <Calculator className="w-3.5 h-3.5 text-[#0b5d3f]" />
                )}
                <span className="hidden md:inline">Calculatrice ha/km</span>
              </button>

              {/* Bouton Exporter la table attributaire (CSV / Excel .xlsx) */}
              <div className="relative" ref={attrExportMenuRef}>
                <button
                  type="button"
                  disabled={attrFeatures.length === 0 || attrCols.length === 0}
                  onClick={() => setAttrExportMenuOpen((v) => !v)}
                  className={`inline-flex items-center gap-1 h-7 px-2 rounded border text-[11px] font-medium whitespace-nowrap disabled:opacity-40 transition-colors ${
                    attrExportMenuOpen
                      ? 'border-[#0b5d3f] bg-emerald-50 text-[#0b5d3f]'
                      : 'border-transparent hover:border-slate-300 hover:bg-slate-200/70 text-slate-700'
                  }`}
                  title={
                    attrSelectedRows.length > 0
                      ? `Exporter les ${attrSelectedRows.length} ligne(s) sélectionnée(s) en CSV ou Excel`
                      : 'Exporter toute la table attributaire en CSV ou Excel (.xlsx)'
                  }
                >
                  <Download className="w-3.5 h-3.5 text-[#0b5d3f]" />
                  <span>Exporter</span>
                  <ChevronDown className="w-3 h-3 opacity-70" />
                </button>
                {attrExportMenuOpen && (
                  <div className="absolute left-0 top-8 z-30 w-44 rounded-lg border border-slate-200 bg-white shadow-xl py-1 text-xs">
                    <button
                      type="button"
                      onClick={() => handleExportAttrTable('xlsx')}
                      className="w-full px-3 py-1.5 text-left hover:bg-emerald-50 hover:text-[#0b5d3f] font-medium text-slate-800 flex items-center justify-between gap-2 whitespace-nowrap"
                    >
                      <span>Excel (.xlsx)</span>
                      <span className="text-[10px] text-slate-400">Tableur</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportAttrTable('csv')}
                      className="w-full px-3 py-1.5 text-left hover:bg-emerald-50 hover:text-[#0b5d3f] font-medium text-slate-800 flex items-center justify-between gap-2 whitespace-nowrap"
                    >
                      <span>CSV (.csv)</span>
                      <span className="text-[10px] text-slate-400">UTF-8</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Recherche rapide dans les attributs */}
            <div className="relative flex items-center min-w-[160px] max-w-[240px] flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 pointer-events-none" />
              <input
                type="text"
                value={attrSearch}
                onChange={(e) => setAttrSearch(e.target.value)}
                placeholder="Filtrer la table..."
                className="w-full h-7 pl-7 pr-6 rounded border border-slate-300 bg-white text-[11.5px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#0b5d3f] focus:ring-1 focus:ring-[#0b5d3f]/30"
              />
              {attrSearch && (
                <button
                  type="button"
                  onClick={() => setAttrSearch('')}
                  className="absolute right-1.5 text-slate-400 hover:text-slate-700"
                  title="Effacer le filtre"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {attrAddingCol !== null && (
            <div className="flex flex-wrap items-center gap-2 border-b border-emerald-200 bg-emerald-50/90 px-3 py-1.5 text-xs shrink-0">
              <span className="font-medium text-emerald-950">Nouvelle colonne :</span>
              <Input
                autoFocus
                value={attrAddingCol}
                onChange={(e) => setAttrAddingCol(e.target.value)}
                placeholder="ex: observation"
                className="h-7 w-44 bg-white text-xs"
              />
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  if (!attrLayer) return;
                  const colName = attrAddingCol.trim();
                  if (!colName) return;
                  const next = attrFeatures.map((f) => ({
                    ...f,
                    properties: { ...(f.properties || {}), [colName]: '' },
                  }));
                  commitLayerFeatures(attrLayer, next, { immediateSync: true });
                  setAttrAddingCol(null);
                }}
                className="h-7 px-2.5 text-xs bg-[#0b5d3f] text-white"
              >
                Ajouter
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAttrAddingCol(null)} className="h-7 px-2 text-xs">
                Annuler
              </Button>
            </div>
          )}

          {attrRenamingCol && (
            <div className="flex flex-wrap items-center gap-2 border-b border-emerald-200 bg-emerald-50/90 px-3 py-1.5 text-xs shrink-0">
              <span className="text-emerald-950">
                Renommer colonne <strong>{attrRenamingCol.oldName}</strong> en :
              </span>
              <Input
                autoFocus
                value={attrRenamingCol.newName}
                onChange={(e) => setAttrRenamingCol((p) => (p ? { ...p, newName: e.target.value } : null))}
                className="h-7 w-44 bg-white text-xs"
              />
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  if (!attrLayer) return;
                  const nextName = attrRenamingCol.newName.trim();
                  if (!nextName || nextName === attrRenamingCol.oldName) {
                    setAttrRenamingCol(null);
                    return;
                  }
                  const next = attrFeatures.map((f) => {
                    const p = { ...((f.properties || {}) as Record<string, any>) };
                    p[nextName] = p[attrRenamingCol.oldName];
                    delete p[attrRenamingCol.oldName];
                    return { ...f, properties: p };
                  });
                  commitLayerFeatures(attrLayer, next, { immediateSync: true });
                  setAttrRenamingCol(null);
                }}
                className="h-7 px-2.5 text-xs bg-[#0b5d3f] text-white"
              >
                Appliquer
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAttrRenamingCol(null)} className="h-7 px-2 text-xs">
                Annuler
              </Button>
            </div>
          )}

          {/* Grille tableur style QGIS (fond blanc propre, colonnes compactes, bordures fines) */}
          <div className="flex-1 min-h-0 overflow-auto bg-white">
            <table className="w-max min-w-0 border-collapse text-[12px] select-none">
              <thead className="sticky top-0 z-10">
                <tr>
                  <th className="w-9 min-w-[36px] bg-[#eceef1] border-r border-b border-slate-300 px-1 py-1 text-center font-medium text-slate-600">
                    <input
                      type="checkbox"
                      checked={attrFilteredRows.length > 0 && attrSelectedRows.length === attrFilteredRows.length}
                      onChange={(e) => {
                        if (attrLayerId == null) return;
                        const next = e.target.checked ? attrFilteredRows.map((r) => r.idx) : [];
                        onHighlightChange?.(
                          next.length > 0 ? { layerId: attrLayerId, featureIndices: next, shouldZoom: true } : null
                        );
                      }}
                      title="Tout sélectionner / désélectionner"
                      className="accent-[#0b5d3f] align-middle"
                    />
                  </th>
                  <th className="w-10 min-w-[40px] bg-[#eceef1] border-r border-b border-slate-300 px-1.5 py-1 text-center font-semibold text-slate-600">
                    #
                  </th>
                  {attrCols.map((c) => (
                    <th
                      key={c}
                      className="min-w-[115px] max-w-[260px] bg-[#eceef1] border-r border-b border-slate-300 px-2.5 py-1 text-center font-semibold text-slate-800 whitespace-nowrap"
                    >
                      <div className="flex items-center justify-center gap-1">
                        <span className="truncate" title={c}>{c}</span>
                        {attrEditMode && (
                          <>
                            <button
                              type="button"
                              onClick={() => setAttrRenamingCol({ oldName: c, newName: c })}
                              className="p-0.5 text-slate-500 hover:text-[#0b5d3f]"
                              title={`Renommer ${c}`}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (!attrLayer) return;
                                const next = attrFeatures.map((f) => {
                                  const p = { ...((f.properties || {}) as Record<string, any>) };
                                  delete p[c];
                                  return { ...f, properties: p };
                                });
                                commitLayerFeatures(attrLayer, next, { immediateSync: true });
                                toast({ title: `Colonne "${c}" supprimée` });
                              }}
                              className="p-0.5 text-red-500 hover:text-red-700"
                              title={`Supprimer définitivement la colonne ${c}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {attrFilteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={attrCols.length + 2} className="px-6 py-8 text-center text-slate-400 border-b border-slate-200">
                      {attrFeatures.length === 0
                        ? 'Aucune entité restante dans cette couche.'
                        : 'Aucune entité ne correspond au filtre.'}
                    </td>
                  </tr>
                ) : (
                  attrFilteredRows.slice(0, 500).map(({ feature: f, idx }, displayIdx) => {
                    const isSel = attrSelectedRows.includes(idx);
                    const zebraBg = displayIdx % 2 === 1 ? 'bg-[#f0f0ee]' : 'bg-white';
                    return (
                      <tr
                        key={idx}
                        className={
                          isSel
                            ? 'bg-yellow-200/85 hover:bg-yellow-200'
                            : `${zebraBg} hover:bg-emerald-50/40`
                        }
                      >
                        <td
                          className="w-9 bg-[#f3f4f6] border-r border-b border-slate-300 px-1 py-1 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={isSel}
                            onChange={() => toggleAttrRowSelect(idx)}
                            className="accent-[#0b5d3f] align-middle cursor-pointer"
                          />
                        </td>
                        <td
                          onClick={() => toggleAttrRowSelect(idx)}
                          className={`w-10 border-r border-b border-slate-300 px-1.5 py-1 text-right tabular-nums text-[11px] cursor-pointer ${
                            isSel ? 'bg-[#0b5d3f] text-white font-semibold' : 'bg-[#f3f4f6] text-slate-600'
                          }`}
                          title="Cliquer pour sélectionner la ligne sur la carte"
                        >
                          {idx + 1}
                        </td>
                        {attrCols.map((c) => {
                          const isCellFocused =
                            attrActiveCell?.rowIdx === idx && attrActiveCell?.col === c;
                          const cellVal = String((f?.properties as any)?.[c] ?? '');
                          return (
                            <td
                              key={c}
                              onClick={() => {
                                setAttrActiveCell({ rowIdx: idx, col: c });
                                if (!attrEditMode) toggleAttrRowSelect(idx);
                              }}
                              onDoubleClick={() => {
                                setAttrEditMode(true);
                                setAttrActiveCell({ rowIdx: idx, col: c });
                              }}
                              className={`min-w-[115px] max-w-[260px] border-r border-b border-slate-300/90 px-2 py-1 text-slate-900 cursor-cell ${
                                isCellFocused ? 'ring-2 ring-inset ring-emerald-500 bg-emerald-50/40' : ''
                              }`}
                            >
                              {attrEditMode ? (
                                <input
                                  type="text"
                                  value={cellVal}
                                  onFocus={() => setAttrActiveCell({ rowIdx: idx, col: c })}
                                  onChange={(e) => {
                                    if (!attrLayer) return;
                                    const val = e.target.value;
                                    const next = attrFeatures.map((row, rIdx) =>
                                      rIdx === idx ? { ...row, properties: { ...(row.properties || {}), [c]: val } } : row
                                    );
                                    commitLayerFeatures(attrLayer, next);
                                  }}
                                  onBlur={() => void flushPendingGeoJsonPatch()}
                                  className="w-full min-w-[95px] h-5 bg-transparent text-[12px] text-slate-900 focus:outline-none select-text"
                                />
                              ) : (
                                <span className="block truncate leading-snug" title={cellVal || '-'}>
                                  {cellVal || '-'}
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Barre d'état fine façon logiciel SIG */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 bg-[#e9edf2] border-t border-slate-300 px-3 py-1 text-[11px] text-slate-700">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
              <span>
                Total : <strong>{attrFeatures.length}</strong>
              </span>
              {attrSearch.trim() !== '' && (
                <span>
                  Filtrées : <strong>{attrFilteredRows.length}</strong>
                </span>
              )}
              <span>
                Sélectionnées : <strong className={attrSelectedRows.length > 0 ? 'text-[#0b5d3f]' : ''}>{attrSelectedRows.length}</strong>
              </span>
              <span className="hidden sm:inline text-slate-500">
                {attrLayer?.surfaceHa.toLocaleString('fr-FR')} ha - {attrLayer?.perimeterKm.toLocaleString('fr-FR')} km
              </span>
            </div>
            <div className="flex items-center gap-2 text-[10.5px] text-slate-600">
              <span className={attrEditMode ? 'font-semibold text-[#0b5d3f]' : ''}>
                {attrEditMode ? 'Mode édition actif (double-clic pour éditer)' : 'Lecture seule (double-clic ou crayon pour modifier)'}
              </span>
              {attrSyncing && <span className="text-[#0b5d3f] font-medium">- Sauvegarde...</span>}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modale d'import SIG 2D avec prévisualisation cartographique, détection régions PostGIS et filtrage */}
      <SigImportPreviewDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={handleSigLayersImported}
      />

      <MapComposerDialog
        open={composerOpen}
        onOpenChange={setComposerOpen}
        defaultAuthor={defaultAuthor}
        legendEntries={legendEntries}
        workLayers={workLayers}
        activeBasemap={activeBasemap}
        getMapView={getMapView}
      />

      <AlertDialog open={confirmClearAllOpen} onOpenChange={(o) => !clearingAll && setConfirmClearAllOpen(o)}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer toutes les couches ?</AlertDialogTitle>
            <AlertDialogDescription>
              Cette action supprimera définitivement les {Math.max(totalLayersCount, workLayers.length)} couche(s) de travail enregistrée(s) dans votre atelier SIG. Elles ne réapparaîtront plus après actualisation.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={clearingAll}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={clearingAll}
              onClick={(e) => {
                e.preventDefault();
                void handleClearAllLayers();
              }}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {clearingAll ? 'Suppression...' : 'Supprimer tout'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
