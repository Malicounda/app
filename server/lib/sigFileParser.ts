import shapefile from 'shapefile';
import {
  cleanFeatureProperties,
  detectDbfEncoding,
  repairMojibakeString,
  reprojectGeometry,
} from './shapefileUtils.js';
import { decodeTextBufferSmart, normalizeOriginalFilename } from './filenameEncoding.js';
import { parseXlsxBuffer, unzipEntries } from './spreadsheetParser.js';
import {
  convertDwgWithServerTools,
  convertVectorWithGdal,
  type GdalExtractedLayer,
} from './sigGdalBridge.js';

export interface ParsedSigFeatureCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry: any;
    properties: Record<string, any>;
  }>;
}

export type SigSourceFormat =
  | 'SHP'
  | 'KML'
  | 'KMZ'
  | 'GEOJSON'
  | 'TOPOJSON'
  | 'ESRIJSON'
  | 'NDJSON'
  | 'CSV'
  | 'XLSX'
  | 'GPX'
  | 'GML'
  | 'DXF'
  | 'DWG'
  | 'GPKG'
  | 'FGB'
  | 'GDB'
  | 'MAPINFO'
  | 'SPATIALITE';

export type SigKnownCrs = 'EPSG:4326' | 'EPSG:32628' | 'EPSG:32629' | 'EPSG:3857';
export type SigCrsChoice = 'auto' | SigKnownCrs;
export type SigCsvGeometryMode = 'points' | 'line' | 'polygon';

export interface CadGeorefTransform {
  anchorLat: number;
  anchorLon: number;
  unitMeters: number;
  rotationDeg?: number;
}

export interface CadLocalBoundsMeta {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  insUnitsCode?: number | null;
}

export interface SigCsvOptions {
  xColumn?: string;
  yColumn?: string;
  geometryMode?: SigCsvGeometryMode;
  swapAxes?: boolean;
  groupByColumn?: string;
  cadGeoref?: CadGeorefTransform | null;
}

export interface ParsedSigLayer {
  layerId: string;
  name: string;
  format: SigSourceFormat;
  nativeCrs: SigKnownCrs | null;
  appliedCrs: SigKnownCrs;
  missingPrj?: boolean;
  featureCount: number;
  geometryTypes: string[];
  warnings: string[];
  cadColor?: string;
  collection: ParsedSigFeatureCollection;
}

export interface SigImportMeta {
  format: SigSourceFormat;
  baseName: string;
  detectedCrs: SigKnownCrs;
  appliedCrs: SigKnownCrs;
  crsSource: 'native' | 'auto-detected' | 'user-override';
  swappedAxes: boolean;
  manualSwapAxes?: boolean;
  axisSwapSuggested?: boolean;
  axisSwapReason?: string | null;
  detectedCoordFormat?: 'DD' | 'DMS' | 'UTM28N' | 'UTM29N' | null;
  ignoredArchiveFiles?: string[];
  outsideSenegal: boolean;
  outOfBoundsCount: number;
  featureCount: number;
  layerCount?: number;
  missingPrj?: boolean;
  geometryTypes: string[];
  warnings: string[];
  csvColumns?: string[];
  csvXColumn?: string | null;
  csvYColumn?: string | null;
  csvWktColumn?: string | null;
  csvGroupByColumn?: string | null;
  csvGeometryMode?: SigCsvGeometryMode;
  needsColumnMapping?: boolean;
  isLocalCad?: boolean;
  cadGeorefApplied?: boolean;
  cadLocalBounds?: CadLocalBoundsMeta | null;
}

// Emprise géographique du Sénégal (WGS 84)
const SN_LON_MIN = -17.65;
const SN_LON_MAX = -11.3;
const SN_LAT_MIN = 12.25;
const SN_LAT_MAX = 16.75;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseDmsCoordinate(raw: string): { value: number; isDms: boolean; hemisphere: 'N' | 'S' | 'E' | 'W' | null } | null {
  const s = String(raw || '').trim().replace(/^["']|["']$/g, '').trim();
  if (!s) return null;

  // 1. Formats DMS / DDM complets : 14°44'17.6"N, 16° 59' 48,2" O, 14°44'17''N, W 17°26'40", 14d 44m 17.6s N, 14°44.29'N
  const dmsRegex =
    /^([NSEWO])?\s*(-?\d{1,3})\s*[°ºd]\s*(\d{1,2}(?:[.,]\d+)?)\s*(?:(?:'|’|′|m)\s*(\d{1,2}(?:[.,]\d+)?)?\s*(?:(?:"|”|″|''|s))?)?\s*([NSEWO])?$/i;
  const match = s.match(dmsRegex);
  if (match) {
    const rawDir = (match[1] || match[5] || '').toUpperCase();
    const dir = rawDir === 'O' ? 'W' : rawDir;
    const deg = Number(match[2].replace(',', '.'));
    const min = Number(match[3].replace(',', '.'));
    const sec = match[4] ? Number(match[4].replace(',', '.')) : 0;
    if (Number.isFinite(deg) && Number.isFinite(min) && Number.isFinite(sec) && min < 60 && sec < 60) {
      const sign = deg < 0 || dir === 'S' || dir === 'W' ? -1 : 1;
      return {
        value: sign * (Math.abs(deg) + min / 60 + sec / 3600),
        isDms: true,
        hemisphere: (dir === 'N' || dir === 'S' || dir === 'E' || dir === 'W' ? dir : null),
      };
    }
  }

  // 2. DMS séparé par espaces sans symbole ° : "14 44 17.6 N" ou "W 17 26 40,2"
  const spaceDmsRegex = /^([NSEWO])?\s*(-?\d{1,3})\s+(\d{1,2})\s+(\d{1,2}(?:[.,]\d+)?)\s*([NSEWO])?$/i;
  const spaceMatch = s.match(spaceDmsRegex);
  if (spaceMatch && (spaceMatch[1] || spaceMatch[5])) {
    const rawDir = (spaceMatch[1] || spaceMatch[5] || '').toUpperCase();
    const dir = rawDir === 'O' ? 'W' : rawDir;
    const deg = Number(spaceMatch[2]);
    const min = Number(spaceMatch[3]);
    const sec = Number(spaceMatch[4].replace(',', '.'));
    if (Number.isFinite(deg) && Number.isFinite(min) && Number.isFinite(sec) && min < 60 && sec < 60) {
      const sign = deg < 0 || dir === 'S' || dir === 'W' ? -1 : 1;
      return {
        value: sign * (Math.abs(deg) + min / 60 + sec / 3600),
        isDms: true,
        hemisphere: (dir === 'N' || dir === 'S' || dir === 'E' || dir === 'W' ? dir : null),
      };
    }
  }

  // 3. DD avec direction cardinale ou symbole ° : "14.7167° N", "17,4677 O", "W 17.4677", "14,7167N"
  const ddCardRegex = /^([NSEWO])?\s*(-?\d{1,3}(?:[.,]\d+)?)\s*[°º]?\s*([NSEWO])?$/i;
  const ddMatch = s.match(ddCardRegex);
  if (ddMatch && (ddMatch[1] || ddMatch[3] || /[°º]/.test(s))) {
    const rawDir = (ddMatch[1] || ddMatch[3] || '').toUpperCase();
    const dir = rawDir === 'O' ? 'W' : rawDir;
    const num = Number(ddMatch[2].replace(',', '.'));
    if (Number.isFinite(num)) {
      const sign = num < 0 || dir === 'S' || dir === 'W' ? -1 : 1;
      return {
        value: sign * Math.abs(num),
        isDms: false,
        hemisphere: (dir === 'N' || dir === 'S' || dir === 'E' || dir === 'W' ? dir : null),
      };
    }
  }

  return null;
}

function normalizeNumberString(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const str = String(raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
  if (!str) return NaN;
  if (/[°ºNSEWO'’′"”″d]/i.test(str)) {
    const parsed = parseDmsCoordinate(str);
    if (parsed && Number.isFinite(parsed.value)) return parsed.value;
  }
  // Retirer espaces milliers (y compris espaces insécables) et éventuel suffixe métrique "m"
  let cleaned = str.replace(/[\u00a0\u202f\s]+/g, '').replace(/m$/i, '');
  if (!cleaned) return NaN;
  // Gérer séparateurs milliers + décimal : "234.567,45" ou "234,567.45" ou virgule française "14,7825"
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',') && !cleaned.includes('.')) {
    cleaned = cleaned.replace(',', '.');
  }
  return Number(cleaned);
}

function ensureClosedRing(ring: number[][]): number[][] {
  if (ring.length < 3) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    return [...ring, [first[0], first[1]]];
  }
  return ring;
}

function mapCoords(geometry: any, fn: (pt: number[]) => number[]): any {
  if (!geometry || typeof geometry !== 'object') return geometry;
  if (geometry.type === 'GeometryCollection' && Array.isArray(geometry.geometries)) {
    return {
      ...geometry,
      geometries: geometry.geometries.map((g: any) => mapCoords(g, fn)),
    };
  }
  const recurse = (coords: any): any => {
    if (!Array.isArray(coords) || coords.length === 0) return coords;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      return fn(coords);
    }
    return coords.map(recurse);
  };
  return { ...geometry, coordinates: recurse(geometry.coordinates) };
}

function getFirstCoord(geometry: any): number[] | null {
  if (!geometry || typeof geometry !== 'object') return null;
  if (geometry.type === 'GeometryCollection' && Array.isArray(geometry.geometries)) {
    for (const g of geometry.geometries) {
      const found = getFirstCoord(g);
      if (found) return found;
    }
    return null;
  }
  const walk = (arr: any): number[] | null => {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    if (typeof arr[0] === 'number' && typeof arr[1] === 'number') return [arr[0], arr[1]];
    for (const item of arr) {
      const found = walk(item);
      if (found) return found;
    }
    return null;
  };
  return walk(geometry?.coordinates);
}

function stripZCoords(geometry: any): any {
  return mapCoords(geometry, (pt) => [pt[0], pt[1]]);
}

function webMercatorToWgs84(x: number, y: number): [number, number] {
  const lon = (x / 20037508.342789244) * 180;
  let lat = (y / 20037508.342789244) * 180;
  lat = (180 / Math.PI) * (2 * Math.atan(Math.exp((lat * Math.PI) / 180)) - Math.PI / 2);
  return [lon, lat];
}

function isInsideSenegal(lon: number, lat: number): boolean {
  return lon >= SN_LON_MIN && lon <= SN_LON_MAX && lat >= SN_LAT_MIN && lat <= SN_LAT_MAX;
}

function parseKmlCoordinates(raw: string): number[][] {
  return raw
    .trim()
    .split(/\s+/)
    .map((tuple) => tuple.split(',').map((n) => Number(n)))
    .filter((parts) => parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1]))
    .map((parts) => [parts[0], parts[1]]);
}

function parseKmlGeometryBlock(xml: string): any | null {
  const polyMatches = Array.from(xml.matchAll(/<Polygon\b[^>]*>([\s\S]*?)<\/Polygon>/gi));
  if (polyMatches.length > 0) {
    const polygons: number[][][][] = [];
    for (const pm of polyMatches) {
      const inner = pm[1];
      const outerMatch = inner.match(/<outerBoundaryIs\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>[\s\S]*?<\/outerBoundaryIs>/i);
      if (!outerMatch) continue;
      const outer = ensureClosedRing(parseKmlCoordinates(outerMatch[1]));
      if (outer.length < 4) continue;
      const rings: number[][][] = [outer];
      for (const hm of Array.from(inner.matchAll(/<innerBoundaryIs\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>[\s\S]*?<\/innerBoundaryIs>/gi))) {
        const hole = ensureClosedRing(parseKmlCoordinates(hm[1]));
        if (hole.length >= 4) rings.push(hole);
      }
      polygons.push(rings);
    }
    if (polygons.length === 1) return { type: 'Polygon', coordinates: polygons[0] };
    if (polygons.length > 1) return { type: 'MultiPolygon', coordinates: polygons };
  }

  const lineMatches = Array.from(xml.matchAll(/<LineString\b[^>]*>([\s\S]*?)<\/LineString>/gi));
  if (lineMatches.length > 0) {
    const lines = lineMatches.map((m) => parseKmlCoordinates(m[1])).filter((l) => l.length >= 2);
    if (lines.length === 1) return { type: 'LineString', coordinates: lines[0] };
    if (lines.length > 1) return { type: 'MultiLineString', coordinates: lines };
  }

  const pointMatches = Array.from(xml.matchAll(/<Point\b[^>]*>([\s\S]*?)<\/Point>/gi));
  if (pointMatches.length > 0) {
    const pts = pointMatches.map((m) => parseKmlCoordinates(m[1])[0]).filter((p): p is number[] => Boolean(p));
    if (pts.length === 1) return { type: 'Point', coordinates: pts[0] };
    if (pts.length > 1) return { type: 'MultiPoint', coordinates: pts };
  }
  return null;
}

export function parseKmlText(kmlText: string): ParsedSigFeatureCollection {
  const features: ParsedSigFeatureCollection['features'] = [];
  const placemarks = Array.from(kmlText.matchAll(/<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi));
  for (let i = 0; i < placemarks.length; i++) {
    const block = placemarks[i][1];
    const geometry = parseKmlGeometryBlock(block);
    if (!geometry) continue;
    const props: Record<string, any> = {};
    const nameMatch = block.match(/<name\b[^>]*>([\s\S]*?)<\/name>/i);
    if (nameMatch) props.nom = decodeXmlEntities(nameMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim());
    const descMatch = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);
    if (descMatch) {
      props.description = decodeXmlEntities(
        descMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      ).slice(0, 400);
    }
    for (const dm of Array.from(block.matchAll(/<Data\b[^>]*name=["']([^"']+)["'][^>]*>[\s\S]*?<value\b[^>]*>([\s\S]*?)<\/value>[\s\S]*?<\/Data>/gi))) {
      props[decodeXmlEntities(dm[1]).trim()] = decodeXmlEntities(dm[2]).trim();
    }
    for (const sm of Array.from(block.matchAll(/<SimpleData\b[^>]*name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/SimpleData>/gi))) {
      props[decodeXmlEntities(sm[1]).trim()] = decodeXmlEntities(sm[2]).trim();
    }
    if (!props.nom) props.nom = `Entité ${i + 1}`;
    features.push({ type: 'Feature', geometry, properties: props });
  }
  return { type: 'FeatureCollection', features };
}

function parseGpxText(gpxText: string): ParsedSigFeatureCollection {
  const features: ParsedSigFeatureCollection['features'] = [];
  let idx = 0;
  for (const wm of Array.from(gpxText.matchAll(/<wpt\b([^>]*)>([\s\S]*?)<\/wpt>|<wpt\b([^>]*)\/>/gi))) {
    const attrs = wm[1] || wm[3] || '';
    const inner = wm[2] || '';
    const latM = attrs.match(/\blat=["']([^"']+)["']/i);
    const lonM = attrs.match(/\blon=["']([^"']+)["']/i);
    if (!latM || !lonM) continue;
    const lat = Number(latM[1]);
    const lon = Number(lonM[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const nameM = inner.match(/<name\b[^>]*>([\s\S]*?)<\/name>/i);
    idx += 1;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: { nom: nameM ? decodeXmlEntities(nameM[1].trim()) : `Point GPX ${idx}`, type: 'waypoint' },
    });
  }
  for (const tm of Array.from(gpxText.matchAll(/<trk\b[^>]*>([\s\S]*?)<\/trk>/gi))) {
    const body = tm[1];
    const nameM = body.match(/<name\b[^>]*>([\s\S]*?)<\/name>/i);
    const coords: number[][] = [];
    for (const pm of Array.from(body.matchAll(/<trkpt\b([^>]*)>/gi))) {
      const latM = pm[1].match(/\blat=["']([^"']+)["']/i);
      const lonM = pm[1].match(/\blon=["']([^"']+)["']/i);
      if (latM && lonM) {
        const lat = Number(latM[1]);
        const lon = Number(lonM[1]);
        if (Number.isFinite(lat) && Number.isFinite(lon)) coords.push([lon, lat]);
      }
    }
    if (coords.length >= 2) {
      idx += 1;
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { nom: nameM ? decodeXmlEntities(nameM[1].trim()) : `Trace GPX ${idx}`, type: 'track' },
      });
    }
  }
  for (const rm of Array.from(gpxText.matchAll(/<rte\b[^>]*>([\s\S]*?)<\/rte>/gi))) {
    const body = rm[1];
    const nameM = body.match(/<name\b[^>]*>([\s\S]*?)<\/name>/i);
    const coords: number[][] = [];
    for (const pm of Array.from(body.matchAll(/<rtept\b([^>]*)>/gi))) {
      const latM = pm[1].match(/\blat=["']([^"']+)["']/i);
      const lonM = pm[1].match(/\blon=["']([^"']+)["']/i);
      if (latM && lonM) {
        const lat = Number(latM[1]);
        const lon = Number(lonM[1]);
        if (Number.isFinite(lat) && Number.isFinite(lon)) coords.push([lon, lat]);
      }
    }
    if (coords.length >= 2) {
      idx += 1;
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { nom: nameM ? decodeXmlEntities(nameM[1].trim()) : `Route GPX ${idx}`, type: 'route' },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

function parsePosList(raw: string): number[][] {
  const nums = raw.trim().split(/[\s,]+/).map((n) => Number(n)).filter((n) => Number.isFinite(n));
  const pts: number[][] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push([nums[i], nums[i + 1]]);
  }
  return pts;
}

function parseGmlText(gmlText: string): ParsedSigFeatureCollection {
  const features: ParsedSigFeatureCollection['features'] = [];
  let idx = 0;
  const memberBlocks = Array.from(gmlText.matchAll(/<(?:gml:)?(?:featureMember|member)\b[^>]*>([\s\S]*?)<\/(?:gml:)?(?:featureMember|member)>/gi));
  const blocks = memberBlocks.length > 0 ? memberBlocks.map((m) => m[1]) : [gmlText];

  for (const block of blocks) {
    let geometry: any = null;
    const polyM = block.match(/<(?:gml:)?Polygon\b[^>]*>([\s\S]*?)<\/(?:gml:)?Polygon>/i);
    if (polyM) {
      const posListM = polyM[1].match(/<(?:gml:)?(?:posList|coordinates)\b[^>]*>([\s\S]*?)<\/(?:gml:)?(?:posList|coordinates)>/i);
      if (posListM) {
        const ring = ensureClosedRing(parsePosList(posListM[1]));
        if (ring.length >= 4) geometry = { type: 'Polygon', coordinates: [ring] };
      }
    }
    if (!geometry) {
      const lineM = block.match(/<(?:gml:)?LineString\b[^>]*>([\s\S]*?)<\/(?:gml:)?LineString>/i);
      if (lineM) {
        const posListM = lineM[1].match(/<(?:gml:)?(?:posList|coordinates)\b[^>]*>([\s\S]*?)<\/(?:gml:)?(?:posList|coordinates)>/i);
        if (posListM) {
          const line = parsePosList(posListM[1]);
          if (line.length >= 2) geometry = { type: 'LineString', coordinates: line };
        }
      }
    }
    if (!geometry) {
      const ptM = block.match(/<(?:gml:)?Point\b[^>]*>([\s\S]*?)<\/(?:gml:)?Point>/i);
      if (ptM) {
        const posM = ptM[1].match(/<(?:gml:)?(?:pos|coordinates)\b[^>]*>([\s\S]*?)<\/(?:gml:)?(?:pos|coordinates)>/i);
        if (posM) {
          const pts = parsePosList(posM[1]);
          if (pts[0]) geometry = { type: 'Point', coordinates: pts[0] };
        }
      }
    }
    if (!geometry) continue;
    idx += 1;
    const nameM = block.match(/<(?:[a-z0-9_]+:)?(?:nom|name|libelle|title)\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_]+:)?(?:nom|name|libelle|title)>/i);
    features.push({
      type: 'Feature',
      geometry,
      properties: { nom: nameM ? decodeXmlEntities(nameM[1].trim()) : `Entité GML ${idx}` },
    });
  }
  return { type: 'FeatureCollection', features };
}

// Palette standard AutoCAD ACI (indices les plus courants) pour fidélité visuelle DXF/DWG
const ACI_COLOR_MAP: Record<number, string> = {
  1: '#ef4444', // Rouge
  2: '#eab308', // Jaune
  3: '#22c55e', // Vert
  4: '#06b6d4', // Cyan
  5: '#3b82f6', // Bleu
  6: '#d946ef', // Magenta
  7: '#1e293b', // Blanc/Noir AutoCAD (lisible sur fond blanc)
  8: '#64748b', // Gris foncé
  9: '#94a3b8', // Gris clair
  10: '#dc2626',
  11: '#f87171',
  12: '#b91c1c',
  20: '#ea580c',
  21: '#fb923c',
  30: '#f97316',
  31: '#fdba74',
  40: '#d97706',
  41: '#fcd34d',
  50: '#ca8a04',
  60: '#65a30d',
  70: '#16a34a',
  80: '#15803d',
  90: '#059669',
  100: '#0d9488',
  110: '#0f766e',
  120: '#0891b2',
  130: '#0284c7',
  140: '#2563eb',
  150: '#1d4ed8',
  160: '#4f46e5',
  170: '#4338ca',
  180: '#7c3aed',
  190: '#9333ea',
  200: '#a855f7',
  210: '#c026d3',
  220: '#db2777',
  230: '#e11d48',
  240: '#be123c',
  250: '#334155',
  251: '#475569',
  252: '#64748b',
  253: '#94a3b8',
  254: '#cbd5e1',
  255: '#475569',
};

function aciToHexColor(aciRaw: number): string | null {
  const aci = Math.abs(Math.round(aciRaw));
  if (!Number.isFinite(aci) || aci === 0 || aci === 256) return null; // ByBlock / ByLayer
  if (ACI_COLOR_MAP[aci]) return ACI_COLOR_MAP[aci];
  if (aci >= 10 && aci <= 249) {
    const hueBand = Math.floor((aci - 10) / 10);
    const nearest = 10 + hueBand * 10;
    return ACI_COLOR_MAP[nearest] || '#334155';
  }
  return '#334155';
}

function trueColorToHex(raw: number): string | null {
  if (!Number.isFinite(raw) || raw < 0 || raw > 0xffffff) return null;
  const n = Math.round(raw);
  // Éviter le blanc pur invisible sur fond blanc par défaut
  if (n >= 0xf5f5f5) return '#1e293b';
  return `#${n.toString(16).padStart(6, '0')}`;
}

function tessellateBulgeSegment(
  p1: [number, number],
  p2: [number, number],
  bulge: number
): number[][] {
  if (!Number.isFinite(bulge) || Math.abs(bulge) < 1e-4) return [p2];
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [p2];
  const theta = 4 * Math.atan(bulge);
  const sinHalf = Math.sin(theta / 2);
  if (Math.abs(sinHalf) < 1e-9) return [p2];
  const radius = Math.abs(chord / (2 * sinHalf));
  const halfAngle = Math.atan(bulge);
  const sagittaDist = radius * Math.cos(theta / 2);
  const sign = bulge > 0 ? 1 : -1;
  const mx = (p1[0] + p2[0]) / 2;
  const my = (p1[1] + p2[1]) / 2;
  const nx = -dy / chord;
  const ny = dx / chord;
  const distToCenter = Math.cos(theta / 2) >= 0 ? sagittaDist * sign : sagittaDist * sign;
  const cx = mx + nx * distToCenter;
  const cy = my + ny * distToCenter;
  const a1 = Math.atan2(p1[1] - cy, p1[0] - cx);
  const steps = Math.max(4, Math.min(24, Math.ceil(Math.abs(halfAngle * 4) / (Math.PI / 12))));
  const out: number[][] = [];
  for (let s = 1; s < steps; s++) {
    const a = a1 + (theta * s) / steps;
    out.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a)]);
  }
  out.push(p2);
  return out;
}

function sampleArcPoints(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
  maxSteps = 32
): number[][] {
  if (!Number.isFinite(r) || r <= 0) return [];
  let s = startDeg;
  let e = endDeg;
  while (e < s) e += 360;
  const span = e - s;
  if (span <= 0.01) return [];
  const steps = Math.max(6, Math.min(maxSteps, Math.ceil(span / 10)));
  const pts: number[][] = [];
  for (let k = 0; k <= steps; k++) {
    const rad = ((s + (span * k) / steps) * Math.PI) / 180;
    pts.push([cx + r * Math.cos(rad), cy + r * Math.sin(rad)]);
  }
  return pts;
}

interface Affine2D {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

const IDENTITY_AFFINE: Affine2D = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

function multiplyAffine2D(p: Affine2D, q: Affine2D): Affine2D {
  return {
    a: p.a * q.a + p.c * q.b,
    b: p.b * q.a + p.d * q.b,
    c: p.a * q.c + p.c * q.d,
    d: p.b * q.c + p.d * q.d,
    tx: p.a * q.tx + p.c * q.ty + p.tx,
    ty: p.b * q.tx + p.d * q.ty + p.ty,
  };
}

function applyAffine2DPoint(pt: number[], m: Affine2D): [number, number] {
  return [m.a * pt[0] + m.c * pt[1] + m.tx, m.b * pt[0] + m.d * pt[1] + m.ty];
}

function isIdentityAffine(m: Affine2D): boolean {
  return m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.tx === 0 && m.ty === 0;
}

function applyAffine2DGeometry(geom: any, m: Affine2D): any {
  if (!geom || isIdentityAffine(m)) return geom;
  return mapCoords(geom, (pt) => applyAffine2DPoint(pt, m));
}

function makeInsertAffine2D(
  baseX: number,
  baseY: number,
  insX: number,
  insY: number,
  sx: number,
  sy: number,
  rotDeg: number,
  extZ: number
): Affine2D {
  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // 1. translate(-baseX, -baseY) -> 2. scale(sx, sy) -> 3. rotate(rad) -> 4. translate(insX, insY)
  let a = cos * sx;
  let b = sin * sx;
  let c = -sin * sy;
  let d = cos * sy;
  let tx = insX - (a * baseX + c * baseY);
  let ty = insY - (b * baseX + d * baseY);
  // OCS extrusion (0, 0, -1) mirrors X axis in AutoCAD
  if (extZ < 0) {
    a = -a;
    c = -c;
    tx = -tx;
  }
  return { a, b, c, d, tx, ty };
}

type RawDxfEntity =
  | {
      kind: 'geom';
      geometry: any;
      labelPrefix: string;
      layer: string;
      aci: number | null;
      tc: number | null;
      isPaper: boolean;
    }
  | {
      kind: 'insert';
      blockName: string;
      insX: number;
      insY: number;
      sx: number;
      sy: number;
      rotDeg: number;
      cols: number;
      rows: number;
      colSpacing: number;
      rowSpacing: number;
      extZ: number;
      layer: string;
      aci: number | null;
      tc: number | null;
      isPaper: boolean;
    };

function readDxfEntityStream(
  pairs: Array<{ code: number; val: string }>,
  startIdx: number,
  stopTokens: Set<string>
): { entities: RawDxfEntity[]; nextIdx: number } {
  const entities: RawDxfEntity[] = [];
  let i = startIdx;

  const mirrorOcsX = (pts: number[][], extZ: number): number[][] =>
    extZ < 0 ? pts.map(([x, y]) => [-x, y]) : pts;

  while (i < pairs.length) {
    const p = pairs[i];
    if (p.code === 0) {
      const token = p.val.toUpperCase();
      if (stopTokens.has(token)) break;

      if (token === 'INSERT') {
        let blockName = '';
        let insX = 0;
        let insY = 0;
        let sx = 1;
        let sy = 1;
        let rotDeg = 0;
        let cols = 1;
        let rows = 1;
        let colSpacing = 0;
        let rowSpacing = 0;
        let extZ = 1;
        let layer = '0';
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const c = pairs[i].code;
          const v = pairs[i].val;
          if (c === 2) blockName = v.trim();
          else if (c === 8) layer = v;
          else if (c === 62) aci = Number(v);
          else if (c === 420) tc = Number(v);
          else if (c === 67) isPaper = Number(v) === 1;
          else if (c === 10) insX = Number(v);
          else if (c === 20) insY = Number(v);
          else if (c === 41) {
            const n = Number(v);
            if (Number.isFinite(n) && Math.abs(n) > 1e-9) sx = n;
          } else if (c === 42) {
            const n = Number(v);
            if (Number.isFinite(n) && Math.abs(n) > 1e-9) sy = n;
          } else if (c === 50) {
            const n = Number(v);
            if (Number.isFinite(n)) rotDeg = n;
          } else if (c === 70) {
            const n = Math.floor(Number(v));
            if (Number.isFinite(n) && n >= 1) cols = Math.min(n, 200);
          } else if (c === 71) {
            const n = Math.floor(Number(v));
            if (Number.isFinite(n) && n >= 1) rows = Math.min(n, 200);
          } else if (c === 44) {
            const n = Number(v);
            if (Number.isFinite(n)) colSpacing = n;
          } else if (c === 45) {
            const n = Number(v);
            if (Number.isFinite(n)) rowSpacing = n;
          } else if (c === 230) {
            const n = Number(v);
            if (Number.isFinite(n)) extZ = n;
          }
          i += 1;
        }
        if (blockName && Number.isFinite(insX) && Number.isFinite(insY)) {
          entities.push({
            kind: 'insert',
            blockName,
            insX,
            insY,
            sx,
            sy,
            rotDeg,
            cols,
            rows,
            colSpacing,
            rowSpacing,
            extZ,
            layer,
            aci,
            tc,
            isPaper,
          });
        }
        continue;
      }

      if (token === 'POINT') {
        let x = NaN;
        let y = NaN;
        let layer = '0';
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const c = pairs[i].code;
          const v = pairs[i].val;
          if (c === 8) layer = v;
          else if (c === 62) aci = Number(v);
          else if (c === 420) tc = Number(v);
          else if (c === 67) isPaper = Number(v) === 1;
          else if (c === 10) x = Number(v);
          else if (c === 20) y = Number(v);
          i += 1;
        }
        if (Number.isFinite(x) && Number.isFinite(y)) {
          entities.push({
            kind: 'geom',
            geometry: { type: 'Point', coordinates: [x, y] },
            labelPrefix: 'Point DXF',
            layer,
            aci,
            tc,
            isPaper,
          });
        }
        continue;
      }

      if (token === 'LINE') {
        let x1 = NaN;
        let y1 = NaN;
        let x2 = NaN;
        let y2 = NaN;
        let layer = '0';
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const c = pairs[i].code;
          const v = pairs[i].val;
          if (c === 8) layer = v;
          else if (c === 62) aci = Number(v);
          else if (c === 420) tc = Number(v);
          else if (c === 67) isPaper = Number(v) === 1;
          else if (c === 10) x1 = Number(v);
          else if (c === 20) y1 = Number(v);
          else if (c === 11) x2 = Number(v);
          else if (c === 21) y2 = Number(v);
          i += 1;
        }
        if ([x1, y1, x2, y2].every(Number.isFinite) && (Math.abs(x1 - x2) > 1e-9 || Math.abs(y1 - y2) > 1e-9)) {
          entities.push({
            kind: 'geom',
            geometry: { type: 'LineString', coordinates: [[x1, y1], [x2, y2]] },
            labelPrefix: 'Ligne',
            layer,
            aci,
            tc,
            isPaper,
          });
        }
        continue;
      }

      if (token === 'LWPOLYLINE') {
        let layer = '0';
        let closed = false;
        let extZ = 1;
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        const verts: Array<{ x: number; y: number; bulge: number }> = [];
        let cur: { x: number; y: number; bulge: number } | null = null;
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const c = pairs[i].code;
          const v = pairs[i].val;
          if (c === 8) layer = v;
          else if (c === 62) aci = Number(v);
          else if (c === 420) tc = Number(v);
          else if (c === 67) isPaper = Number(v) === 1;
          else if (c === 70) closed = (Number(v) & 1) === 1;
          else if (c === 230) {
            const n = Number(v);
            if (Number.isFinite(n)) extZ = n;
          } else if (c === 10) {
            if (cur && Number.isFinite(cur.x) && Number.isFinite(cur.y)) verts.push(cur);
            cur = { x: Number(v), y: NaN, bulge: 0 };
          } else if (c === 20 && cur) {
            cur.y = Number(v);
          } else if (c === 42 && cur) {
            const b = Number(v);
            if (Number.isFinite(b)) cur.bulge = b;
          }
          i += 1;
        }
        if (cur && Number.isFinite(cur.x) && Number.isFinite(cur.y)) verts.push(cur);
        if (verts.length >= 2) {
          const pts: number[][] = [[verts[0].x, verts[0].y]];
          const segCount = closed ? verts.length : verts.length - 1;
          for (let k = 0; k < segCount; k++) {
            const a = verts[k];
            const b = verts[(k + 1) % verts.length];
            pts.push(...tessellateBulgeSegment([a.x, a.y], [b.x, b.y], a.bulge));
          }
          const finalPts = mirrorOcsX(pts, extZ);
          if (closed && verts.length >= 3) {
            entities.push({
              kind: 'geom',
              geometry: { type: 'Polygon', coordinates: [ensureClosedRing(finalPts)] },
              labelPrefix: 'Contour',
              layer,
              aci,
              tc,
              isPaper,
            });
          } else {
            entities.push({
              kind: 'geom',
              geometry: { type: 'LineString', coordinates: finalPts },
              labelPrefix: 'Polyligne',
              layer,
              aci,
              tc,
              isPaper,
            });
          }
        }
        continue;
      }

      if (token === 'POLYLINE') {
        let layer = '0';
        let closed = false;
        let extZ = 1;
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        const verts: Array<{ x: number; y: number; bulge: number }> = [];
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const c = pairs[i].code;
          const v = pairs[i].val;
          if (c === 8) layer = v;
          else if (c === 62) aci = Number(v);
          else if (c === 420) tc = Number(v);
          else if (c === 67) isPaper = Number(v) === 1;
          else if (c === 70) closed = (Number(v) & 1) === 1;
          else if (c === 230) {
            const n = Number(v);
            if (Number.isFinite(n)) extZ = n;
          }
          i += 1;
        }
        while (i < pairs.length) {
          if (pairs[i].code === 0 && pairs[i].val.toUpperCase() === 'SEQEND') {
            i += 1;
            break;
          }
          if (pairs[i].code === 0 && pairs[i].val.toUpperCase() === 'VERTEX') {
            let vx = NaN;
            let vy = NaN;
            let bulge = 0;
            i += 1;
            while (i < pairs.length && pairs[i].code !== 0) {
              const c = pairs[i].code;
              const v = pairs[i].val;
              if (c === 10) vx = Number(v);
              else if (c === 20) vy = Number(v);
              else if (c === 42) {
                const b = Number(v);
                if (Number.isFinite(b)) bulge = b;
              }
              i += 1;
            }
            if (Number.isFinite(vx) && Number.isFinite(vy)) verts.push({ x: vx, y: vy, bulge });
            continue;
          }
          if (pairs[i].code === 0) break;
          i += 1;
        }
        if (verts.length >= 2) {
          const pts: number[][] = [[verts[0].x, verts[0].y]];
          const segCount = closed ? verts.length : verts.length - 1;
          for (let k = 0; k < segCount; k++) {
            const a = verts[k];
            const b = verts[(k + 1) % verts.length];
            pts.push(...tessellateBulgeSegment([a.x, a.y], [b.x, b.y], a.bulge));
          }
          const finalPts = mirrorOcsX(pts, extZ);
          if (closed && verts.length >= 3) {
            entities.push({
              kind: 'geom',
              geometry: { type: 'Polygon', coordinates: [ensureClosedRing(finalPts)] },
              labelPrefix: 'Contour',
              layer,
              aci,
              tc,
              isPaper,
            });
          } else {
            entities.push({
              kind: 'geom',
              geometry: { type: 'LineString', coordinates: finalPts },
              labelPrefix: 'Polyligne',
              layer,
              aci,
              tc,
              isPaper,
            });
          }
        }
        continue;
      }

      if (token === 'CIRCLE') {
        let cx = NaN;
        let cy = NaN;
        let r = NaN;
        let extZ = 1;
        let layer = '0';
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const c = pairs[i].code;
          const v = pairs[i].val;
          if (c === 8) layer = v;
          else if (c === 62) aci = Number(v);
          else if (c === 420) tc = Number(v);
          else if (c === 67) isPaper = Number(v) === 1;
          else if (c === 10) cx = Number(v);
          else if (c === 20) cy = Number(v);
          else if (c === 40) r = Number(v);
          else if (c === 230) {
            const n = Number(v);
            if (Number.isFinite(n)) extZ = n;
          }
          i += 1;
        }
        if ([cx, cy, r].every(Number.isFinite) && r > 0) {
          const pts = mirrorOcsX(sampleArcPoints(cx, cy, r, 0, 360, 36), extZ);
          if (pts.length >= 4) {
            entities.push({
              kind: 'geom',
              geometry: { type: 'LineString', coordinates: pts },
              labelPrefix: 'Cercle',
              layer,
              aci,
              tc,
              isPaper,
            });
          }
        }
        continue;
      }

      if (token === 'ARC') {
        let cx = NaN;
        let cy = NaN;
        let r = NaN;
        let startDeg = 0;
        let endDeg = 360;
        let extZ = 1;
        let layer = '0';
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const c = pairs[i].code;
          const v = pairs[i].val;
          if (c === 8) layer = v;
          else if (c === 62) aci = Number(v);
          else if (c === 420) tc = Number(v);
          else if (c === 67) isPaper = Number(v) === 1;
          else if (c === 10) cx = Number(v);
          else if (c === 20) cy = Number(v);
          else if (c === 40) r = Number(v);
          else if (c === 50) startDeg = Number(v);
          else if (c === 51) endDeg = Number(v);
          else if (c === 230) {
            const n = Number(v);
            if (Number.isFinite(n)) extZ = n;
          }
          i += 1;
        }
        if ([cx, cy, r, startDeg, endDeg].every(Number.isFinite) && r > 0) {
          const pts = mirrorOcsX(sampleArcPoints(cx, cy, r, startDeg, endDeg, 32), extZ);
          if (pts.length >= 2) {
            entities.push({
              kind: 'geom',
              geometry: { type: 'LineString', coordinates: pts },
              labelPrefix: 'Arc',
              layer,
              aci,
              tc,
              isPaper,
            });
          }
        }
        continue;
      }

      if (token === 'ELLIPSE') {
        let cx = NaN;
        let cy = NaN;
        let mx = NaN;
        let my = NaN;
        let ratio = 1;
        let p0 = 0;
        let p1 = Math.PI * 2;
        let extZ = 1;
        let layer = '0';
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const c = pairs[i].code;
          const v = pairs[i].val;
          if (c === 8) layer = v;
          else if (c === 62) aci = Number(v);
          else if (c === 420) tc = Number(v);
          else if (c === 67) isPaper = Number(v) === 1;
          else if (c === 10) cx = Number(v);
          else if (c === 20) cy = Number(v);
          else if (c === 11) mx = Number(v);
          else if (c === 21) my = Number(v);
          else if (c === 40) ratio = Number(v);
          else if (c === 41) p0 = Number(v);
          else if (c === 42) p1 = Number(v);
          else if (c === 230) {
            const n = Number(v);
            if (Number.isFinite(n)) extZ = n;
          }
          i += 1;
        }
        if ([cx, cy, mx, my, ratio].every(Number.isFinite) && ratio > 0) {
          let end = p1;
          while (end <= p0) end += Math.PI * 2;
          const steps = 32;
          const minX = -my * ratio;
          const minY = mx * ratio;
          const pts: number[][] = [];
          for (let k = 0; k <= steps; k++) {
            const t = p0 + ((end - p0) * k) / steps;
            pts.push([cx + mx * Math.cos(t) + minX * Math.sin(t), cy + my * Math.cos(t) + minY * Math.sin(t)]);
          }
          const finalPts = mirrorOcsX(pts, extZ);
          if (finalPts.length >= 2) {
            entities.push({
              kind: 'geom',
              geometry: { type: 'LineString', coordinates: finalPts },
              labelPrefix: 'Ellipse',
              layer,
              aci,
              tc,
              isPaper,
            });
          }
        }
        continue;
      }

      if (token === 'SPLINE') {
        let layer = '0';
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        const fitPts: number[][] = [];
        const ctrlPts: number[][] = [];
        let fx = NaN;
        let cx = NaN;
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const c = pairs[i].code;
          const v = pairs[i].val;
          if (c === 8) layer = v;
          else if (c === 62) aci = Number(v);
          else if (c === 420) tc = Number(v);
          else if (c === 67) isPaper = Number(v) === 1;
          else if (c === 11) fx = Number(v);
          else if (c === 21 && Number.isFinite(fx)) {
            const fy = Number(v);
            if (Number.isFinite(fy)) fitPts.push([fx, fy]);
            fx = NaN;
          } else if (c === 10) cx = Number(v);
          else if (c === 20 && Number.isFinite(cx)) {
            const cy = Number(v);
            if (Number.isFinite(cy)) ctrlPts.push([cx, cy]);
            cx = NaN;
          }
          i += 1;
        }
        const pts = fitPts.length >= 2 ? fitPts : ctrlPts;
        if (pts.length >= 2) {
          entities.push({
            kind: 'geom',
            geometry: { type: 'LineString', coordinates: pts },
            labelPrefix: 'Spline',
            layer,
            aci,
            tc,
            isPaper,
          });
        }
        continue;
      }

      if (token === 'SOLID' || token === 'TRACE' || token === '3DFACE') {
        let layer = '0';
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        const coords: Array<[number, number]> = [
          [NaN, NaN],
          [NaN, NaN],
          [NaN, NaN],
          [NaN, NaN],
        ];
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const c = pairs[i].code;
          const v = pairs[i].val;
          if (c === 8) layer = v;
          else if (c === 62) aci = Number(v);
          else if (c === 420) tc = Number(v);
          else if (c === 67) isPaper = Number(v) === 1;
          else if (c === 10) coords[0][0] = Number(v);
          else if (c === 20) coords[0][1] = Number(v);
          else if (c === 11) coords[1][0] = Number(v);
          else if (c === 21) coords[1][1] = Number(v);
          else if (c === 12) coords[2][0] = Number(v);
          else if (c === 22) coords[2][1] = Number(v);
          else if (c === 13) coords[3][0] = Number(v);
          else if (c === 23) coords[3][1] = Number(v);
          i += 1;
        }
        const valid = coords.filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]));
        if (valid.length >= 3) {
          // DXF SOLID stocke les sommets 3 et 4 en ordre papillon : échanger [2] et [3] si 4 sommets
          const ordered =
            token === 'SOLID' && valid.length === 4 ? [valid[0], valid[1], valid[3], valid[2]] : valid;
          entities.push({
            kind: 'geom',
            geometry: { type: 'Polygon', coordinates: [ensureClosedRing(ordered)] },
            labelPrefix: 'Surface',
            layer,
            aci,
            tc,
            isPaper,
          });
        }
        continue;
      }

      if (token === 'HATCH') {
        let layer = '0';
        let aci: number | null = null;
        let tc: number | null = null;
        let isPaper = false;
        let extZ = 1;
        const entityTags: Array<{ code: number; val: string }> = [];
        i += 1;
        while (i < pairs.length && pairs[i].code !== 0) {
          const t = pairs[i];
          if (t.code === 8) layer = t.val;
          else if (t.code === 62) aci = Number(t.val);
          else if (t.code === 420) tc = Number(t.val);
          else if (t.code === 67) isPaper = Number(t.val) === 1;
          else if (t.code === 230) {
            const n = Number(t.val);
            if (Number.isFinite(n)) extZ = n;
          }
          entityTags.push(t);
          i += 1;
        }
        // Extraire les boucles de contour HATCH (code 91 = nb boucles, 92 = flags de chaque boucle)
        let ti = 0;
        while (ti < entityTags.length && entityTags[ti].code !== 91) ti += 1;
        if (ti < entityTags.length) {
          const numLoops = Math.min(Math.max(0, Number(entityTags[ti].val) || 0), 200);
          ti += 1;
          for (let loopIdx = 0; loopIdx < numLoops && ti < entityTags.length; loopIdx++) {
            while (ti < entityTags.length && entityTags[ti].code !== 92) ti += 1;
            if (ti >= entityTags.length) break;
            const pathFlags = Number(entityTags[ti].val) || 0;
            ti += 1;
            const isPolylineLoop = (pathFlags & 2) === 2;
            if (isPolylineLoop) {
              let hasBulge = false;
              let isClosed = true;
              let vertCount = 0;
              while (ti < entityTags.length) {
                const c = entityTags[ti].code;
                if (c === 72) {
                  hasBulge = Number(entityTags[ti].val) === 1;
                  ti += 1;
                } else if (c === 73) {
                  isClosed = Number(entityTags[ti].val) !== 0;
                  ti += 1;
                } else if (c === 93) {
                  vertCount = Math.min(Math.max(0, Number(entityTags[ti].val) || 0), 5000);
                  ti += 1;
                  break;
                } else {
                  ti += 1;
                }
              }
              const verts: Array<{ x: number; y: number; bulge: number }> = [];
              for (let v = 0; v < vertCount && ti < entityTags.length; v++) {
                let vx = NaN;
                let vy = NaN;
                let bulge = 0;
                while (ti < entityTags.length && entityTags[ti].code !== 10) {
                  if (entityTags[ti].code === 92 || entityTags[ti].code === 97) break;
                  ti += 1;
                }
                if (ti < entityTags.length && entityTags[ti].code === 10) {
                  vx = Number(entityTags[ti].val);
                  ti += 1;
                }
                if (ti < entityTags.length && entityTags[ti].code === 20) {
                  vy = Number(entityTags[ti].val);
                  ti += 1;
                }
                if (hasBulge && ti < entityTags.length && entityTags[ti].code === 42) {
                  const b = Number(entityTags[ti].val);
                  if (Number.isFinite(b)) bulge = b;
                  ti += 1;
                }
                if (Number.isFinite(vx) && Number.isFinite(vy)) verts.push({ x: vx, y: vy, bulge });
              }
              if (verts.length >= 3) {
                const pts: number[][] = [[verts[0].x, verts[0].y]];
                const segCount = isClosed ? verts.length : verts.length - 1;
                for (let k = 0; k < segCount; k++) {
                  const a = verts[k];
                  const b = verts[(k + 1) % verts.length];
                  pts.push(...tessellateBulgeSegment([a.x, a.y], [b.x, b.y], a.bulge));
                }
                const finalPts = mirrorOcsX(pts, extZ);
                entities.push({
                  kind: 'geom',
                  geometry: { type: 'Polygon', coordinates: [ensureClosedRing(finalPts)] },
                  labelPrefix: 'Hachure',
                  layer,
                  aci,
                  tc,
                  isPaper,
                });
              }
            } else {
              // Boucle par arêtes (93 = nb arêtes, 72 = type 1:LINE, 2:ARC)
              let edgeCount = 0;
              while (ti < entityTags.length && entityTags[ti].code !== 93) {
                if (entityTags[ti].code === 92) break;
                ti += 1;
              }
              if (ti < entityTags.length && entityTags[ti].code === 93) {
                edgeCount = Math.min(Math.max(0, Number(entityTags[ti].val) || 0), 2000);
                ti += 1;
              }
              const loopPts: number[][] = [];
              for (let e = 0; e < edgeCount && ti < entityTags.length; e++) {
                while (ti < entityTags.length && entityTags[ti].code !== 72) {
                  if (entityTags[ti].code === 92 || entityTags[ti].code === 97) break;
                  ti += 1;
                }
                if (ti >= entityTags.length || entityTags[ti].code !== 72) break;
                const edgeType = Number(entityTags[ti].val) || 0;
                ti += 1;
                if (edgeType === 1) {
                  let x1 = NaN;
                  let y1 = NaN;
                  let x2 = NaN;
                  let y2 = NaN;
                  while (ti < entityTags.length && ![72, 92, 97, 75].includes(entityTags[ti].code)) {
                    const c = entityTags[ti].code;
                    const v = Number(entityTags[ti].val);
                    if (c === 10) x1 = v;
                    else if (c === 20) y1 = v;
                    else if (c === 11) x2 = v;
                    else if (c === 21) y2 = v;
                    ti += 1;
                  }
                  if ([x1, y1, x2, y2].every(Number.isFinite)) {
                    if (loopPts.length === 0) loopPts.push([x1, y1]);
                    loopPts.push([x2, y2]);
                  }
                } else if (edgeType === 2) {
                  let cx = NaN;
                  let cy = NaN;
                  let r = NaN;
                  let a0 = 0;
                  let a1 = 360;
                  let ccw = 1;
                  while (ti < entityTags.length && ![72, 92, 97, 75].includes(entityTags[ti].code)) {
                    const c = entityTags[ti].code;
                    const v = Number(entityTags[ti].val);
                    if (c === 10) cx = v;
                    else if (c === 20) cy = v;
                    else if (c === 40) r = v;
                    else if (c === 50) a0 = v;
                    else if (c === 51) a1 = v;
                    else if (c === 73) ccw = v;
                    ti += 1;
                  }
                  if ([cx, cy, r].every(Number.isFinite) && r > 0) {
                    const arcPts = sampleArcPoints(cx, cy, r, a0, a1, 20);
                    if (ccw === 0) arcPts.reverse();
                    loopPts.push(...arcPts);
                  }
                } else {
                  while (ti < entityTags.length && ![72, 92, 97, 75].includes(entityTags[ti].code)) {
                    ti += 1;
                  }
                }
              }
              if (loopPts.length >= 3) {
                const finalPts = mirrorOcsX(loopPts, extZ);
                entities.push({
                  kind: 'geom',
                  geometry: { type: 'Polygon', coordinates: [ensureClosedRing(finalPts)] },
                  labelPrefix: 'Hachure',
                  layer,
                  aci,
                  tc,
                  isPaper,
                });
              }
            }
          }
        }
        continue;
      }
    }
    i += 1;
  }

  return { entities, nextIdx: i };
}

export function parseDxfText(dxfText: string): ParsedSigFeatureCollection {
  const lines = dxfText.split(/\r?\n/);
  const pairs: Array<{ code: number; val: string }> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const val = lines[i + 1].trim();
    if (Number.isFinite(code)) pairs.push({ code, val });
  }

  // 0. Extraire éventuellement $INSUNITS depuis HEADER (ex: 4=mm, 5=cm, 6=m)
  let insUnitsCode: number | null = null;
  let inHeader = false;
  let hi = 0;
  while (hi < pairs.length) {
    const p = pairs[hi];
    if (p.code === 2 && p.val.toUpperCase() === 'HEADER') {
      inHeader = true;
      hi += 1;
      continue;
    }
    if (inHeader && p.code === 0 && p.val.toUpperCase() === 'ENDSEC') break;
    if (inHeader && p.code === 9 && p.val.toUpperCase() === '$INSUNITS') {
      if (hi + 1 < pairs.length && pairs[hi + 1].code === 70) {
        const u = Number(pairs[hi + 1].val);
        if (Number.isFinite(u)) insUnitsCode = u;
      }
    }
    hi += 1;
  }

  // 1. Extraire les couleurs des calques depuis TABLES -> LAYER
  const layerColors = new Map<string, string>();
  let inTables = false;
  let inLayerTable = false;
  let ti = 0;
  while (ti < pairs.length) {
    const p = pairs[ti];
    if (p.code === 2 && p.val.toUpperCase() === 'TABLES') {
      inTables = true;
      ti += 1;
      continue;
    }
    if (inTables && p.code === 0 && p.val.toUpperCase() === 'ENDSEC') break;
    if (inTables && p.code === 2 && p.val.toUpperCase() === 'LAYER') {
      inLayerTable = true;
      ti += 1;
      continue;
    }
    if (inLayerTable && p.code === 0 && p.val.toUpperCase() === 'ENDTAB') {
      inLayerTable = false;
      ti += 1;
      continue;
    }
    if (inLayerTable && p.code === 0 && p.val.toUpperCase() === 'LAYER') {
      let name = '';
      let colorHex: string | null = null;
      ti += 1;
      while (ti < pairs.length && pairs[ti].code !== 0) {
        const c = pairs[ti].code;
        const v = pairs[ti].val;
        if (c === 2) name = v.trim();
        else if (c === 420) colorHex = trueColorToHex(Number(v)) || colorHex;
        else if (c === 62 && !colorHex) colorHex = aciToHexColor(Number(v));
        ti += 1;
      }
      if (name && colorHex) layerColors.set(name, colorHex);
      continue;
    }
    ti += 1;
  }

  // 2. Extraire la table des BLOCKS AutoCAD (pour dépliage récursif fidèle des INSERT / MINSERT)
  interface DxfBlockDef {
    name: string;
    baseX: number;
    baseY: number;
    entities: RawDxfEntity[];
  }
  const blocksMap = new Map<string, DxfBlockDef>();
  let bi = 0;
  let inBlocks = false;
  const blockStopTokens = new Set(['ENDBLK', 'ENDSEC']);
  while (bi < pairs.length) {
    const p = pairs[bi];
    if (p.code === 2 && p.val.toUpperCase() === 'BLOCKS') {
      inBlocks = true;
      bi += 1;
      continue;
    }
    if (inBlocks && p.code === 0 && p.val.toUpperCase() === 'ENDSEC') break;
    if (inBlocks && p.code === 0 && p.val.toUpperCase() === 'BLOCK') {
      let blockName = '';
      let baseX = 0;
      let baseY = 0;
      bi += 1;
      while (bi < pairs.length && pairs[bi].code !== 0) {
        const c = pairs[bi].code;
        const v = pairs[bi].val;
        if (c === 2) blockName = v.trim();
        else if (c === 10) {
          const n = Number(v);
          if (Number.isFinite(n)) baseX = n;
        } else if (c === 20) {
          const n = Number(v);
          if (Number.isFinite(n)) baseY = n;
        }
        bi += 1;
      }
      const { entities: blockEntities, nextIdx } = readDxfEntityStream(pairs, bi, blockStopTokens);
      bi = nextIdx;
      if (bi < pairs.length && pairs[bi].code === 0 && pairs[bi].val.toUpperCase() === 'ENDBLK') {
        bi += 1;
        while (bi < pairs.length && pairs[bi].code !== 0) bi += 1;
      }
      const upperName = blockName.toUpperCase();
      if (
        blockName &&
        !upperName.startsWith('*MODEL_SPACE') &&
        !upperName.startsWith('*PAPER_SPACE') &&
        blockEntities.length > 0
      ) {
        blocksMap.set(upperName, { name: blockName, baseX, baseY, entities: blockEntities });
      }
      continue;
    }
    bi += 1;
  }

  const resolveEntityColor = (layer: string, entAci: number | null, entTrueColor: number | null): string | undefined => {
    if (entTrueColor !== null) {
      const tc = trueColorToHex(entTrueColor);
      if (tc) return tc;
    }
    if (entAci !== null && entAci !== 0 && entAci !== 256) {
      const ac = aciToHexColor(entAci);
      if (ac) return ac;
    }
    return layerColors.get(layer);
  };

  // 3. Lire la section ENTITIES et déplier les blocs INSERT/MINSERT récursivement
  let ei = 0;
  while (ei < pairs.length) {
    if (pairs[ei].code === 2 && pairs[ei].val.toUpperCase() === 'ENTITIES') {
      ei += 1;
      break;
    }
    ei += 1;
  }
  const { entities: rootEntities } = readDxfEntityStream(pairs, ei, new Set(['ENDSEC']));

  const modelFeatures: ParsedSigFeatureCollection['features'] = [];
  const paperFeatures: ParsedSigFeatureCollection['features'] = [];
  let idx = 0;
  const MAX_EXPANDED_FEATURES = 30_000;
  const MAX_INSERT_DEPTH = 8;

  const pushFeature = (
    geometry: any,
    labelPrefix: string,
    layer: string,
    entAci: number | null,
    entTrueColor: number | null,
    isPaperSpace = false
  ) => {
    if (modelFeatures.length + paperFeatures.length >= MAX_EXPANDED_FEATURES) return;
    idx += 1;
    const cadColor = resolveEntityColor(layer, entAci, entTrueColor);
    const props: Record<string, any> = { nom: `${labelPrefix} ${idx}`, calque: layer };
    if (cadColor) props.__cadColor = cadColor;
    if (insUnitsCode !== null) props.__insUnits = insUnitsCode;
    const feat = { type: 'Feature' as const, geometry, properties: props };
    if (isPaperSpace) paperFeatures.push(feat);
    else modelFeatures.push(feat);
  };

  const expandEntities = (
    list: RawDxfEntity[],
    parentAffine: Affine2D,
    parentLayer: string | null,
    parentAci: number | null,
    parentTc: number | null,
    forcePaper: boolean,
    depth: number,
    activeBlocks: Set<string>
  ) => {
    for (const ent of list) {
      if (modelFeatures.length + paperFeatures.length >= MAX_EXPANDED_FEATURES) return;
      const effectiveLayer =
        parentLayer && (!ent.layer || ent.layer === '0') ? parentLayer : ent.layer || parentLayer || '0';
      const effectiveAci = ent.aci === 0 ? parentAci : ent.aci;
      const effectiveTc = ent.tc === null && ent.aci === 0 ? parentTc : ent.tc;
      const effectivePaper = forcePaper || ent.isPaper;

      if (ent.kind === 'geom') {
        const transformedGeom = applyAffine2DGeometry(ent.geometry, parentAffine);
        pushFeature(transformedGeom, ent.labelPrefix, effectiveLayer, effectiveAci, effectiveTc, effectivePaper);
      } else if (ent.kind === 'insert' && depth < MAX_INSERT_DEPTH) {
        const key = ent.blockName.toUpperCase();
        if (activeBlocks.has(key)) continue;
        const blk = blocksMap.get(key);
        if (!blk) continue;

        activeBlocks.add(key);
        const rad = (ent.rotDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const maxCells = Math.min(ent.cols * ent.rows, 500);
        let emittedCells = 0;
        for (let r = 0; r < ent.rows && emittedCells < maxCells; r++) {
          for (let c = 0; c < ent.cols && emittedCells < maxCells; c++) {
            emittedCells += 1;
            const offsetX = c * ent.colSpacing;
            const offsetY = r * ent.rowSpacing;
            const cellInsX = ent.insX + offsetX * cos - offsetY * sin;
            const cellInsY = ent.insY + offsetX * sin + offsetY * cos;
            const localAffine = makeInsertAffine2D(
              blk.baseX,
              blk.baseY,
              cellInsX,
              cellInsY,
              ent.sx,
              ent.sy,
              ent.rotDeg,
              ent.extZ
            );
            const combined = multiplyAffine2D(parentAffine, localAffine);
            expandEntities(
              blk.entities,
              combined,
              effectiveLayer,
              effectiveAci,
              effectiveTc,
              effectivePaper,
              depth + 1,
              activeBlocks
            );
          }
        }
        activeBlocks.delete(key);
      }
    }
  };

  expandEntities(rootEntities, IDENTITY_AFFINE, null, null, null, false, 0, new Set());
  const features = modelFeatures.length > 0 ? modelFeatures : paperFeatures;
  return { type: 'FeatureCollection', features };
}

function parseWktGeometry(wktRaw: string): any | null {
  const s = String(wktRaw || '').trim().replace(/^SRID=\d+;/i, '');
  if (!s) return null;
  const parseRing = (text: string): number[][] =>
    text
      .split(',')
      .map((pair) => pair.trim().split(/\s+/).map(Number))
      .filter((nums) => nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1]))
      .map((nums) => [nums[0], nums[1]]);

  const pt = s.match(/^POINT\s*(?:Z|M|ZM)?\s*\(\s*([^)]+)\s*\)$/i);
  if (pt) {
    const nums = pt[1].trim().split(/\s+/).map(Number);
    if (nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1])) {
      return { type: 'Point', coordinates: [nums[0], nums[1]] };
    }
  }
  const line = s.match(/^LINESTRING\s*(?:Z|M|ZM)?\s*\(\s*([^)]+)\s*\)$/i);
  if (line) {
    const coords = parseRing(line[1]);
    if (coords.length >= 2) return { type: 'LineString', coordinates: coords };
  }
  const poly = s.match(/^POLYGON\s*(?:Z|M|ZM)?\s*\(\s*\((.+)\)\s*\)$/i);
  if (poly) {
    const ringTexts = poly[1].split(/\)\s*,\s*\(/);
    const rings = ringTexts.map((rt) => ensureClosedRing(parseRing(rt.replace(/[()]/g, '')))).filter((r) => r.length >= 4);
    if (rings.length >= 1) return { type: 'Polygon', coordinates: rings };
  }
  return null;
}

/**
 * Décodeur TopoJSON pur TypeScript (sans dépendance npm supplémentaire).
 * Retourne un tableau de sous-couches correspondant aux clés de `topology.objects`.
 */
function parseTopoJson(raw: any): Array<{ key: string; collection: ParsedSigFeatureCollection }> {
  const transform = raw?.transform;
  const scale: [number, number] | null =
    Array.isArray(transform?.scale) && transform.scale.length >= 2
      ? [Number(transform.scale[0]), Number(transform.scale[1])]
      : null;
  const translate: [number, number] | null =
    Array.isArray(transform?.translate) && transform.translate.length >= 2
      ? [Number(transform.translate[0]), Number(transform.translate[1])]
      : null;

  const transformPoint = (pt: number[]): number[] => {
    if (scale && translate) {
      return [pt[0] * scale[0] + translate[0], pt[1] * scale[1] + translate[1]];
    }
    return [pt[0], pt[1]];
  };

  const decodedArcs: number[][][] = (Array.isArray(raw?.arcs) ? raw.arcs : []).map((arc: any) => {
    if (!Array.isArray(arc)) return [];
    let x = 0;
    let y = 0;
    return arc
      .filter((pt: any) => Array.isArray(pt) && pt.length >= 2)
      .map((pt: number[]) => {
        if (scale && translate) {
          x += Number(pt[0]);
          y += Number(pt[1]);
          return [x * scale[0] + translate[0], y * scale[1] + translate[1]];
        }
        return [Number(pt[0]), Number(pt[1])];
      });
  });

  const resolveArc = (idx: number): number[][] => {
    if (idx < 0) {
      const a = decodedArcs[~idx] || [];
      return [...a].reverse();
    }
    return decodedArcs[idx] || [];
  };

  const stitchArcs = (arcIndices: number[]): number[][] => {
    const pts: number[][] = [];
    for (let i = 0; i < arcIndices.length; i++) {
      const seg = resolveArc(arcIndices[i]);
      if (seg.length === 0) continue;
      if (pts.length === 0) {
        pts.push(...seg);
      } else {
        pts.push(...seg.slice(1));
      }
    }
    return pts;
  };

  const convertGeom = (obj: any): any | null => {
    if (!obj || typeof obj !== 'object') return null;
    switch (obj.type) {
      case 'Point':
        return Array.isArray(obj.coordinates) ? { type: 'Point', coordinates: transformPoint(obj.coordinates) } : null;
      case 'MultiPoint':
        return Array.isArray(obj.coordinates)
          ? { type: 'MultiPoint', coordinates: obj.coordinates.map(transformPoint) }
          : null;
      case 'LineString':
        return Array.isArray(obj.arcs) ? { type: 'LineString', coordinates: stitchArcs(obj.arcs) } : null;
      case 'MultiLineString':
        return Array.isArray(obj.arcs)
          ? { type: 'MultiLineString', coordinates: obj.arcs.map((a: number[]) => stitchArcs(a)) }
          : null;
      case 'Polygon':
        return Array.isArray(obj.arcs)
          ? {
              type: 'Polygon',
              coordinates: obj.arcs
                .map((ringArcs: number[]) => ensureClosedRing(stitchArcs(ringArcs)))
                .filter((r: number[][]) => r.length >= 4),
            }
          : null;
      case 'MultiPolygon':
        return Array.isArray(obj.arcs)
          ? {
              type: 'MultiPolygon',
              coordinates: obj.arcs
                .map((polyArcs: number[][]) =>
                  polyArcs
                    .map((ringArcs: number[]) => ensureClosedRing(stitchArcs(ringArcs)))
                    .filter((r: number[][]) => r.length >= 4)
                )
                .filter((p: number[][][]) => p.length > 0),
            }
          : null;
      case 'GeometryCollection': {
        const geoms = (Array.isArray(obj.geometries) ? obj.geometries : []).map(convertGeom).filter(Boolean);
        return geoms.length > 0 ? { type: 'GeometryCollection', geometries: geoms } : null;
      }
      default:
        return null;
    }
  };

  const out: Array<{ key: string; collection: ParsedSigFeatureCollection }> = [];
  const objects = raw?.objects && typeof raw.objects === 'object' ? raw.objects : {};
  for (const [objKey, objVal] of Object.entries<any>(objects)) {
    const features: ParsedSigFeatureCollection['features'] = [];
    if (objVal?.type === 'GeometryCollection' && Array.isArray(objVal.geometries)) {
      objVal.geometries.forEach((g: any, idx: number) => {
        const geom = convertGeom(g);
        if (!geom) return;
        const props = { ...(g.properties || {}) };
        if (g.id !== undefined && props.id === undefined) props.id = g.id;
        features.push({ type: 'Feature', geometry: geom, properties: sanitizeProperties(props, idx) });
      });
    } else {
      const geom = convertGeom(objVal);
      if (geom) {
        const props = { ...(objVal?.properties || {}) };
        if (objVal?.id !== undefined && props.id === undefined) props.id = objVal.id;
        features.push({ type: 'Feature', geometry: geom, properties: sanitizeProperties(props, 0) });
      }
    }
    if (features.length > 0) {
      out.push({ key: objKey, collection: { type: 'FeatureCollection', features } });
    }
  }
  return out;
}

/**
 * Détecte et convertit un Esri JSON (ArcGIS REST API / ArcGIS Pro) en GeoJSON.
 */
function isEsriJsonPayload(raw: any): boolean {
  if (!raw || typeof raw !== 'object') return false;
  if (typeof raw.geometryType === 'string' && /^esriGeometry/i.test(raw.geometryType)) return true;
  if (Array.isArray(raw.features) && raw.features.length > 0) {
    const f0 = raw.features[0];
    if (f0 && typeof f0 === 'object' && ('attributes' in f0 || f0.geometry?.rings || f0.geometry?.paths || (typeof f0.geometry?.x === 'number' && typeof f0.geometry?.y === 'number'))) {
      return true;
    }
  }
  return false;
}

function parseEsriJson(raw: any): { collection: ParsedSigFeatureCollection; nativeCrs: SigKnownCrs | null } {
  const sr = raw?.spatialReference || raw?.features?.[0]?.geometry?.spatialReference;
  const wkid = Number(sr?.latestWkid ?? sr?.wkid ?? 0);
  const isWebMercator = wkid === 3857 || wkid === 102100 || wkid === 102113;
  let nativeCrs: SigKnownCrs | null = null;
  if (wkid === 32628) nativeCrs = 'EPSG:32628';
  else if (wkid === 32629) nativeCrs = 'EPSG:32629';
  else if (wkid === 4326 || isWebMercator) nativeCrs = 'EPSG:4326';

  const fixPt = (pt: number[]): number[] => (isWebMercator ? webMercatorToWgs84(pt[0], pt[1]) : [pt[0], pt[1]]);
  const features: ParsedSigFeatureCollection['features'] = [];
  const rawFeatures = Array.isArray(raw?.features) ? raw.features : [];

  rawFeatures.forEach((f: any, idx: number) => {
    const g = f?.geometry;
    if (!g || typeof g !== 'object') return;
    let geometry: any = null;
    if (Array.isArray(g.rings) && g.rings.length > 0) {
      const rings = g.rings
        .map((r: number[][]) => ensureClosedRing(r.filter((p) => Array.isArray(p) && p.length >= 2).map(fixPt)))
        .filter((r: number[][]) => r.length >= 4);
      if (rings.length > 0) geometry = { type: 'Polygon', coordinates: rings };
    } else if (Array.isArray(g.paths) && g.paths.length > 0) {
      const paths = g.paths
        .map((p: number[][]) => p.filter((pt) => Array.isArray(pt) && pt.length >= 2).map(fixPt))
        .filter((p: number[][]) => p.length >= 2);
      if (paths.length === 1) geometry = { type: 'LineString', coordinates: paths[0] };
      else if (paths.length > 1) geometry = { type: 'MultiLineString', coordinates: paths };
    } else if (Array.isArray(g.points) && g.points.length > 0) {
      const pts = g.points.filter((pt: any) => Array.isArray(pt) && pt.length >= 2).map(fixPt);
      if (pts.length > 0) geometry = { type: 'MultiPoint', coordinates: pts };
    } else if (typeof g.x === 'number' && typeof g.y === 'number' && Number.isFinite(g.x) && Number.isFinite(g.y)) {
      geometry = { type: 'Point', coordinates: fixPt([g.x, g.y]) };
    }
    if (!geometry) return;
    features.push({
      type: 'Feature',
      geometry,
      properties: sanitizeProperties(f.attributes || f.properties || {}, idx),
    });
  });

  return { collection: { type: 'FeatureCollection', features }, nativeCrs };
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

interface ParsedCsvResult {
  collection: ParsedSigFeatureCollection;
  columns: string[];
  xColumn: string | null;
  yColumn: string | null;
  wktColumn: string | null;
  groupByColumn: string | null;
  geometryMode: SigCsvGeometryMode;
  needsColumnMapping: boolean;
  detectedCoordFormat?: 'DD' | 'DMS' | 'UTM28N' | 'UTM29N' | null;
  dmsAxisSwapped?: boolean;
}

function isXHeaderName(normalized: string): boolean {
  const h = normalized.replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(lon|lng|longitude|long|x|est|east|easting|abscisse)$/.test(h)) return true;
  if (h.includes('longitude') || h.includes('easting') || h.includes('abscisse')) return true;
  if (/(^|[\s_-])(coord\w*[\s_-]*x|x[\s_-]*(utm|m|gps|wgs|coord\w*|28n)?|utm[\s_-]*x|point[\s_-]*x|borne[\s_-]*x)$/.test(h)) return true;
  if (/^(x|est|east)[\s_-]+(m|utm|wgs|dd|28n)/.test(h)) return true;
  return false;
}

function isYHeaderName(normalized: string): boolean {
  const h = normalized.replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(lat|latitude|y|nord|north|northing|ordonnee)$/.test(h)) return true;
  if (h.includes('latitude') || h.includes('northing') || h.includes('ordonnee')) return true;
  if (/(^|[\s_-])(coord\w*[\s_-]*y|y[\s_-]*(utm|m|gps|wgs|coord\w*|28n)?|utm[\s_-]*y|point[\s_-]*y|borne[\s_-]*y)$/.test(h)) return true;
  if (/^(y|nord|north)[\s_-]+(m|utm|wgs|dd|28n)/.test(h)) return true;
  return false;
}

function normalizeHeaderKey(h: string): string {
  return h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

function parseTabularRows(
  rawHeaders: string[],
  dataRows: Array<Array<unknown>>,
  options: SigCsvOptions = {}
): ParsedCsvResult {
  const headers = rawHeaders.map((h) => repairMojibakeString(String(h ?? '').replace(/^["']|["']$/g, '').trim()));
  const nHeaders = headers.map(normalizeHeaderKey);
  const geometryMode: SigCsvGeometryMode =
    options.geometryMode === 'polygon' ? 'polygon' : options.geometryMode === 'line' ? 'line' : 'points';
  const groupByColumn = options.groupByColumn && headers.includes(options.groupByColumn) ? options.groupByColumn : null;
  const groupByIdx = groupByColumn ? headers.indexOf(groupByColumn) : -1;

  const wktIdx = nHeaders.findIndex((h) => h === 'wkt' || h === 'geom' || h === 'geometry' || h.includes('wkt'));

  // Priorité au choix manuel de l'utilisateur s'il a sélectionné Champ X / Champ Y
  let lonIdx = options.xColumn ? headers.findIndex((h) => h === options.xColumn) : -1;
  let latIdx = options.yColumn ? headers.findIndex((h) => h === options.yColumn) : -1;

  if (lonIdx === -1) lonIdx = nHeaders.findIndex(isXHeaderName);
  if (latIdx === -1) latIdx = nHeaders.findIndex((h, idx) => idx !== lonIdx && isYHeaderName(h));

  // Fallback intelligent par analyse des valeurs numériques (UTM 28N ou WGS84 Sénégal) si les noms de colonnes sont exotiques
  if (wktIdx === -1 && (lonIdx === -1 || latIdx === -1)) {
    const sampleRows = dataRows.slice(0, 10);
    const colSamples = headers.map((_, ci) =>
      sampleRows.map((r) => normalizeNumberString(r[ci])).filter(Number.isFinite)
    );
    const utmX = colSamples.findIndex((vals) => vals.length > 0 && vals.every((v) => v >= 150_000 && v <= 900_000));
    const utmY = colSamples.findIndex((vals, ci) => ci !== utmX && vals.length > 0 && vals.every((v) => v >= 1_300_000 && v <= 1_900_000));
    if (utmX >= 0 && utmY >= 0) {
      if (lonIdx === -1) lonIdx = utmX;
      if (latIdx === -1) latIdx = utmY;
    } else {
      const ddLon = colSamples.findIndex((vals) => vals.length > 0 && vals.every((v) => v >= -18.5 && v <= -10.5));
      const ddLat = colSamples.findIndex((vals, ci) => ci !== ddLon && vals.length > 0 && vals.every((v) => v >= 11 && v <= 17.5));
      if (ddLon >= 0 && ddLat >= 0) {
        if (lonIdx === -1) lonIdx = ddLon;
        if (latIdx === -1) latIdx = ddLat;
      }
    }
  }

  const useWkt = wktIdx >= 0 && !options.xColumn && !options.yColumn;
  if (!useWkt && (lonIdx === -1 || latIdx === -1 || lonIdx === latIdx)) {
    return {
      collection: { type: 'FeatureCollection', features: [] },
      columns: headers.filter(Boolean),
      xColumn: lonIdx >= 0 ? headers[lonIdx] : null,
      yColumn: latIdx >= 0 ? headers[latIdx] : null,
      wktColumn: wktIdx >= 0 ? headers[wktIdx] : null,
      groupByColumn,
      geometryMode,
      needsColumnMapping: true,
    };
  }

  const features: ParsedSigFeatureCollection['features'] = [];
  const groupedCoords = new Map<string, { coords: number[][]; pointNames: string[] }>();
  let dmsHits = 0;
  let dmsSwapHits = 0;
  let utmHits = 0;
  let ddHits = 0;

  for (let i = 0; i < dataRows.length; i++) {
    const vals = dataRows[i];
    const props: Record<string, any> = {};
    headers.forEach((h, idx) => {
      if (h) props[h] = vals[idx] ?? '';
    });

    let geometry: any = null;
    let ptCoord: number[] | null = null;
    if (useWkt && vals[wktIdx] !== undefined && vals[wktIdx] !== null && vals[wktIdx] !== '') {
      const rawGeomCell = vals[wktIdx];
      if (typeof rawGeomCell === 'object' && (rawGeomCell as any).type && ((rawGeomCell as any).coordinates || (rawGeomCell as any).geometries)) {
        geometry = stripZCoords(rawGeomCell);
      } else {
        geometry = parseWktGeometry(String(rawGeomCell));
      }
    } else if (lonIdx >= 0 && latIdx >= 0) {
      const rawXStr = String(vals[lonIdx] ?? '');
      const rawYStr = String(vals[latIdx] ?? '');
      const dmsX = parseDmsCoordinate(rawXStr);
      const dmsY = parseDmsCoordinate(rawYStr);
      if (dmsX?.isDms || dmsY?.isDms) dmsHits += 1;
      if (
        !options.swapAxes &&
        ((dmsX?.hemisphere === 'N' || dmsX?.hemisphere === 'S') &&
          (dmsY?.hemisphere === 'E' || dmsY?.hemisphere === 'W'))
      ) {
        dmsSwapHits += 1;
      }

      let a = normalizeNumberString(vals[lonIdx]);
      let b = normalizeNumberString(vals[latIdx]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        if (Math.abs(a) > 1000 || Math.abs(b) > 1000) utmHits += 1;
        else ddHits += 1;

        if (options.swapAxes) {
          const tmp = a;
          a = b;
          b = tmp;
        }
        ptCoord = [a, b];
        geometry = { type: 'Point', coordinates: ptCoord };
      }
    }
    if (!geometry) continue;

    const autoNameKey = Object.keys(props).find((k) => /^(nom|name|matricule|matricules|borne|bornes|id|point|points|libelle|code)$/i.test(normalizeHeaderKey(k)));
    const ptName = autoNameKey && props[autoNameKey] ? String(props[autoNameKey]) : `P${features.length + 1}`;
    if (ptCoord) {
      const gKey = groupByIdx >= 0 ? String(vals[groupByIdx] ?? 'Sans groupe').trim() || 'Sans groupe' : '__all__';
      let bucket = groupedCoords.get(gKey);
      if (!bucket) {
        bucket = { coords: [], pointNames: [] };
        groupedCoords.set(gKey, bucket);
      }
      bucket.coords.push(ptCoord);
      bucket.pointNames.push(ptName);
    }
    features.push({ type: 'Feature', geometry, properties: props });
  }

  const headerText = `${headers[lonIdx] || ''} ${headers[latIdx] || ''}`;
  const detectedCoordFormat: ParsedCsvResult['detectedCoordFormat'] =
    utmHits > 0
      ? /29\s*n|32629/i.test(headerText)
        ? 'UTM29N'
        : 'UTM28N'
      : dmsHits > 0
        ? 'DMS'
        : ddHits > 0
          ? 'DD'
          : null;
  const dmsAxisSwapped = dmsSwapHits > 0;

  if (!useWkt && geometryMode === 'line') {
    const lineFeatures: ParsedSigFeatureCollection['features'] = [];
    for (const [gKey, bucket] of groupedCoords.entries()) {
      if (bucket.coords.length < 2) continue;
      const label = gKey === '__all__' ? `Tracé (${bucket.coords.length} points)` : gKey;
      lineFeatures.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: bucket.coords },
        properties: {
          nom: label,
          ...(groupByColumn && gKey !== '__all__' ? { [groupByColumn]: gKey } : {}),
          nb_points: bucket.coords.length,
          points: bucket.pointNames.slice(0, 20).join(', '),
        },
      });
    }
    if (lineFeatures.length > 0) {
      return {
        collection: { type: 'FeatureCollection', features: lineFeatures },
        columns: headers.filter(Boolean),
        xColumn: headers[lonIdx] || null,
        yColumn: headers[latIdx] || null,
        wktColumn: null,
        groupByColumn,
        geometryMode: 'line',
        needsColumnMapping: false,
        detectedCoordFormat,
        dmsAxisSwapped,
      };
    }
  }

  if (!useWkt && geometryMode === 'polygon') {
    const polyFeatures: ParsedSigFeatureCollection['features'] = [];
    for (const [gKey, bucket] of groupedCoords.entries()) {
      if (bucket.coords.length < 3) continue;
      const ring = ensureClosedRing(bucket.coords);
      const label = gKey === '__all__' ? `Polygone (${bucket.coords.length} bornes)` : gKey;
      polyFeatures.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [ring] },
        properties: {
          nom: label,
          ...(groupByColumn && gKey !== '__all__' ? { [groupByColumn]: gKey } : {}),
          nb_bornes: bucket.coords.length,
          bornes: bucket.pointNames.slice(0, 20).join(', '),
        },
      });
    }
    if (polyFeatures.length > 0) {
      return {
        collection: { type: 'FeatureCollection', features: polyFeatures },
        columns: headers.filter(Boolean),
        xColumn: headers[lonIdx] || null,
        yColumn: headers[latIdx] || null,
        wktColumn: null,
        groupByColumn,
        geometryMode: 'polygon',
        needsColumnMapping: false,
        detectedCoordFormat,
        dmsAxisSwapped,
      };
    }
  }

  return {
    collection: { type: 'FeatureCollection', features },
    columns: headers.filter(Boolean),
    xColumn: !useWkt && lonIdx >= 0 ? headers[lonIdx] : null,
    yColumn: !useWkt && latIdx >= 0 ? headers[latIdx] : null,
    wktColumn: useWkt ? headers[wktIdx] : null,
    groupByColumn,
    geometryMode: 'points',
    needsColumnMapping: false,
    detectedCoordFormat,
    dmsAxisSwapped,
  };
}

function parseCsvText(csvText: string, options: SigCsvOptions = {}): ParsedCsvResult {
  const lines = csvText.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error('Le fichier CSV doit contenir un en-tête et au moins une ligne de données.');
  const headLine = lines[0];
  const counts = [
    { d: ';', c: (headLine.match(/;/g) || []).length },
    { d: ',', c: (headLine.match(/,/g) || []).length },
    { d: '\t', c: (headLine.match(/\t/g) || []).length },
    { d: '|', c: (headLine.match(/\|/g) || []).length },
  ].sort((a, b) => b.c - a.c);
  const delimiter = counts[0].c > 0 ? counts[0].d : ';';

  const headers = splitCsvLine(headLine, delimiter);
  const dataRows = lines.slice(1).map((line) => splitCsvLine(line, delimiter));
  return parseTabularRows(headers, dataRows, options);
}

function extractGenericJsonArray(raw: any): Record<string, any>[] | null {
  if (Array.isArray(raw) && raw.length > 0 && raw.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
    return raw;
  }
  if (raw && typeof raw === 'object') {
    for (const key of ['data', 'items', 'records', 'rows', 'results', 'points', 'locations']) {
      const candidate = raw[key];
      if (Array.isArray(candidate) && candidate.length > 0 && typeof candidate[0] === 'object' && candidate[0] !== null) {
        return candidate;
      }
    }
  }
  return null;
}

function parseGenericJsonObjects(records: Record<string, any>[], options: SigCsvOptions): ParsedCsvResult {
  const keySet = new Set<string>();
  for (const r of records.slice(0, 50)) {
    for (const k of Object.keys(r)) keySet.add(k);
  }
  const headers = Array.from(keySet);
  const rows = records.map((r) => headers.map((h) => r[h]));
  return parseTabularRows(headers, rows, options);
}

function parseNdjsonText(
  text: string,
  options: SigCsvOptions
): { collection: ParsedSigFeatureCollection; csvMeta: ParsedCsvResult | null } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const geoFeatures: ParsedSigFeatureCollection['features'] = [];
  const tabularRecords: Record<string, any>[] = [];

  for (let i = 0; i < lines.length; i++) {
    let parsed: any;
    try {
      parsed = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    if (parsed.type === 'Feature' && parsed.geometry) {
      geoFeatures.push({
        type: 'Feature',
        geometry: stripZCoords(parsed.geometry),
        properties: sanitizeProperties(parsed.properties, geoFeatures.length),
      });
    } else if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
      for (const f of parsed.features) {
        if (f?.geometry) {
          geoFeatures.push({
            type: 'Feature',
            geometry: stripZCoords(f.geometry),
            properties: sanitizeProperties(f.properties, geoFeatures.length),
          });
        }
      }
    } else if (parsed.type && (parsed.coordinates || parsed.geometries)) {
      geoFeatures.push({
        type: 'Feature',
        geometry: stripZCoords(parsed),
        properties: sanitizeProperties({}, geoFeatures.length),
      });
    } else {
      tabularRecords.push(parsed);
    }
  }

  if (geoFeatures.length > 0) {
    return { collection: { type: 'FeatureCollection', features: geoFeatures }, csvMeta: null };
  }
  if (tabularRecords.length > 0) {
    const csvMeta = parseGenericJsonObjects(tabularRecords, options);
    return { collection: csvMeta.collection, csvMeta };
  }
  return { collection: { type: 'FeatureCollection', features: [] }, csvMeta: null };
}

function sanitizeProperties(raw: Record<string, any> | null | undefined, index: number): Record<string, any> {
  const cleaned = cleanFeatureProperties(raw || {});
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(cleaned)) {
    const cleanKey = repairMojibakeString(String(k)).trim();
    if (!cleanKey) continue;
    out[cleanKey] = typeof v === 'string' ? repairMojibakeString(v).trim() : v;
  }
  // Ne pas injecter de colonne artificielle "nom" si le fichier contient déjà ses propres champs
  if (Object.keys(out).length === 0) {
    out.nom = `Entité ${index + 1}`;
  }
  return out;
}

function detectProjFromPrjText(prjText: string): { crs: SigKnownCrs | null; customWkt: string | null } {
  const txt = String(prjText || '').trim();
  if (!txt) return { crs: null, customWkt: null };

  // 1. Projections UTM 28N / 29N (gère les espaces, underscores et tirets : "UTM_Zone_28N", "UTM zone 28N", "32628", ou méridien central -15 / -9)
  if (
    (/UTM/i.test(txt) && /(?:zone[\s_-]*28|\b28N\b)/i.test(txt)) ||
    /\b32628\b/.test(txt) ||
    (/Transverse_Mercator/i.test(txt) && /central_meridian["\s,]+-15(?:\.0*)?\b/i.test(txt))
  ) {
    return { crs: 'EPSG:32628', customWkt: null };
  }
  if (
    (/UTM/i.test(txt) && /(?:zone[\s_-]*29|\b29N\b)/i.test(txt)) ||
    /\b32629\b/.test(txt) ||
    (/Transverse_Mercator/i.test(txt) && /central_meridian["\s,]+-9(?:\.0*)?\b/i.test(txt))
  ) {
    return { crs: 'EPSG:32629', customWkt: null };
  }

  // 2. Web Mercator (EPSG:3857 / 102100 / 3785)
  if (/Web[\s_-]*Mercator|Pseudo[\s_-]*Mercator|Mercator_Auxiliary_Sphere|\b(?:3857|102100|102113|3785)\b/i.test(txt)) {
    return { crs: 'EPSG:3857', customWkt: null };
  }

  // 3. Toute autre projection PROJCS[...] : ne JAMAIS la classer en EPSG:4326 même si elle contient GEOGCS["GCS_WGS_1984"] !
  if (/^\s*PROJCS\s*\[/i.test(txt) || /\bPROJECTION\s*\[/i.test(txt)) {
    return { crs: null, customWkt: txt };
  }

  // 4. SCR géographique pur (GEOGCS WGS 84)
  if (/WGS[_\s]?84|GCS_WGS_1984|\b4326\b|CRS84/i.test(txt)) {
    return { crs: 'EPSG:4326', customWkt: null };
  }

  return { crs: null, customWkt: null };
}

async function parseShapefileBuffers(
  shpBuffer: Buffer,
  dbfBuffer?: Buffer,
  prjBuffer?: Buffer,
  cpgBuffer?: Buffer
): Promise<{
  collection: ParsedSigFeatureCollection;
  nativeCrs: SigKnownCrs | null;
  customPrjWkt: string | null;
  missingPrj: boolean;
}> {
  const encoding = dbfBuffer ? detectDbfEncoding(dbfBuffer, cpgBuffer) : 'utf-8';
  const source = await shapefile.open(shpBuffer, dbfBuffer, { encoding });
  const features: ParsedSigFeatureCollection['features'] = [];
  let idx = 0;
  while (true) {
    const result = await source.read();
    if (result.done) break;
    if (result.value?.geometry) {
      features.push({
        type: 'Feature',
        geometry: stripZCoords(result.value.geometry),
        properties: sanitizeProperties(result.value.properties, idx),
      });
      idx += 1;
    }
  }
  const prjDetected = prjBuffer ? detectProjFromPrjText(prjBuffer.toString('utf8')) : { crs: null, customWkt: null };
  return {
    collection: { type: 'FeatureCollection', features },
    nativeCrs: prjDetected.crs,
    customPrjWkt: prjDetected.customWkt,
    missingPrj: !prjBuffer,
  };
}

function applyCrsAndSenegalChecks(
  rawCollection: ParsedSigFeatureCollection,
  format: SigSourceFormat,
  baseName: string,
  nativeCrs: SigKnownCrs | null,
  crsChoice: SigCrsChoice,
  manualSwapAxes = false,
  customPrjWkt: string | null = null,
  tabularHints?: {
    isTabular?: boolean;
    detectedCoordFormat?: 'DD' | 'DMS' | 'UTM28N' | 'UTM29N' | null;
    dmsAxisSwapped?: boolean;
  },
  cadGeoref?: CadGeorefTransform | null,
  globalCadBounds?: CadLocalBoundsMeta | null
): { collection: ParsedSigFeatureCollection; meta: SigImportMeta } {
  const warnings: string[] = [];
  const first = getFirstCoord(rawCollection.features[0]?.geometry);
  let detectedCrs: SigKnownCrs =
    nativeCrs || (tabularHints?.detectedCoordFormat === 'UTM29N' ? 'EPSG:32629' : 'EPSG:4326');
  let crsSource: SigImportMeta['crsSource'] = nativeCrs ? 'native' : 'auto-detected';
  let swappedAxes = false;
  let cadUnitScale = 1;
  let cadUnitNote: string | null = null;
  let axisSwapSuggested = false;
  let axisSwapReason: string | null = null;
  let useCustomWkt: string | null = null;
  let isLocalCad = false;
  let cadGeorefApplied = false;
  const isTabular = Boolean(tabularHints?.isTabular);
  const isCadFormat = format === 'DWG' || format === 'DXF';

  // Échantillonner jusqu'à 250 entités pour ne pas dépendre uniquement de features[0] (ex: bordure ou point à 0,0)
  const sampleCoords: Array<[number, number]> = [];
  let minX = globalCadBounds ? globalCadBounds.minX : Infinity;
  let maxX = globalCadBounds ? globalCadBounds.maxX : -Infinity;
  let minY = globalCadBounds ? globalCadBounds.minY : Infinity;
  let maxY = globalCadBounds ? globalCadBounds.maxY : -Infinity;
  let detectedInsUnits: number | null = globalCadBounds?.insUnitsCode ?? null;
  const step = Math.max(1, Math.floor(rawCollection.features.length / 250));
  for (let s = 0; s < rawCollection.features.length; s += step) {
    const feat = rawCollection.features[s];
    if (detectedInsUnits === null && typeof feat?.properties?.__insUnits === 'number') {
      detectedInsUnits = feat.properties.__insUnits;
    }
    const pt = getFirstCoord(feat?.geometry);
    if (pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
      sampleCoords.push([pt[0], pt[1]]);
      if (!globalCadBounds) {
        if (pt[0] < minX) minX = pt[0];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] < minY) minY = pt[1];
        if (pt[1] > maxY) maxY = pt[1];
      }
    }
  }
  const hasRawBounds = Number.isFinite(minX) && Number.isFinite(maxX) && Number.isFinite(minY) && Number.isFinite(maxY);
  const localBoundsMeta: CadLocalBoundsMeta | null =
    isCadFormat && hasRawBounds
      ? {
          minX,
          maxX,
          minY,
          maxY,
          width: Math.max(0, maxX - minX),
          height: Math.max(0, maxY - minY),
          insUnitsCode: detectedInsUnits,
        }
      : null;

  // Mode calage / géoréférencement manuel d'un plan CAD local vers un point d'ancrage au Sénégal (métrique UTM)
  if (
    isCadFormat &&
    cadGeoref &&
    Number.isFinite(cadGeoref.anchorLat) &&
    Number.isFinite(cadGeoref.anchorLon) &&
    Number.isFinite(cadGeoref.unitMeters) &&
    cadGeoref.unitMeters > 0 &&
    hasRawBounds
  ) {
    const targetUtm: SigKnownCrs = cadGeoref.anchorLon < -12 ? 'EPSG:32628' : 'EPSG:32629';
    const anchorUtmGeom = reprojectGeometry(
      { type: 'Point', coordinates: [cadGeoref.anchorLon, cadGeoref.anchorLat] },
      'EPSG:4326',
      targetUtm
    );
    const anchorCoords = anchorUtmGeom?.coordinates;
    if (Array.isArray(anchorCoords) && Number.isFinite(anchorCoords[0]) && Number.isFinite(anchorCoords[1])) {
      const [anchorUtmX, anchorUtmY] = anchorCoords;
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const rad = ((Number(cadGeoref.rotationDeg) || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const scaleM = cadGeoref.unitMeters;

      const transformedFeatures = rawCollection.features.map((f, i) => {
        let geom = stripZCoords(f.geometry);
        geom = mapCoords(geom, (pt) => {
          const dx = (pt[0] - cx) * scaleM;
          const dy = (pt[1] - cy) * scaleM;
          const rx = dx * cos - dy * sin;
          const ry = dx * sin + dy * cos;
          return [anchorUtmX + rx, anchorUtmY + ry];
        });
        geom = reprojectGeometry(geom, targetUtm, 'EPSG:4326');
        return {
          type: 'Feature' as const,
          geometry: geom,
          properties: sanitizeProperties(f.properties, i),
        };
      });

      let outOfBoundsCount = 0;
      const geomTypeSet = new Set<string>();
      for (const f of transformedFeatures) {
        if (f.geometry?.type) geomTypeSet.add(String(f.geometry.type));
        const pt = getFirstCoord(f.geometry);
        if (!pt || !isInsideSenegal(pt[0], pt[1])) outOfBoundsCount += 1;
      }
      cadGeorefApplied = true;
      return {
        collection: { type: 'FeatureCollection', features: transformedFeatures },
        meta: {
          format,
          baseName,
          detectedCrs: targetUtm,
          appliedCrs: targetUtm,
          crsSource: 'user-override',
          swappedAxes: false,
          manualSwapAxes: false,
          axisSwapSuggested: false,
          axisSwapReason: null,
          detectedCoordFormat: targetUtm === 'EPSG:32629' ? 'UTM29N' : 'UTM28N',
          outsideSenegal: outOfBoundsCount > 0,
          outOfBoundsCount,
          featureCount: transformedFeatures.length,
          geometryTypes: Array.from(geomTypeSet),
          warnings: [],
          isLocalCad: false,
          cadGeorefApplied,
          cadLocalBounds: localBoundsMeta,
        },
      };
    }
  }

  const isImpossibleDegrees = Boolean(first && (Math.abs(first[0]) > 180 || Math.abs(first[1]) > 90));

  // Vérification par amplitude des coordonnées (obligatoire si pas de nativeCrs OU si nativeCrs=4326 est incohérent avec des coordonnées projetées en mètres)
  if (first && (!nativeCrs || (nativeCrs === 'EPSG:4326' && isImpossibleDegrees))) {
    const [a, b] = first;
    const isUtmDirect = a >= 150_000 && a <= 900_000 && b >= 1_300_000 && b <= 1_900_000;
    const isUtmSwapped = b >= 150_000 && b <= 900_000 && a >= 1_300_000 && a <= 1_900_000;
    const isWebMercatorSenegal = a <= -1_000_000 && a >= -2_500_000 && b >= 1_000_000 && b <= 2_200_000;

    if (customPrjWkt && isImpossibleDegrees) {
      try {
        const testPt = reprojectGeometry({ type: 'Point', coordinates: [a, b] }, customPrjWkt, 'EPSG:4326');
        const c = testPt?.coordinates;
        if (Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90) {
          useCustomWkt = customPrjWkt;
          detectedCrs = 'EPSG:32628';
          crsSource = 'native';
        }
      } catch {
        // fallback heuristique ci-dessous
      }
    }

    if (!useCustomWkt && isCadFormat && crsChoice === 'auto' && sampleCoords.length > 0) {
      // Tester toutes les projections courantes du Sénégal (et échelles mm/cm courantes sur AutoCAD)
      const cadCandidates: Array<{ crs: SigKnownCrs; swap: boolean; scale: number; label: string }> = [
        { crs: 'EPSG:32628', swap: false, scale: 1, label: 'UTM 28N (m)' },
        { crs: 'EPSG:32629', swap: false, scale: 1, label: 'UTM 29N (m)' },
        { crs: 'EPSG:4326', swap: false, scale: 1, label: 'WGS 84' },
        { crs: 'EPSG:3857', swap: false, scale: 1, label: 'Web Mercator' },
        { crs: 'EPSG:32628', swap: true, scale: 1, label: 'UTM 28N inversé' },
        { crs: 'EPSG:32629', swap: true, scale: 1, label: 'UTM 29N inversé' },
        { crs: 'EPSG:4326', swap: true, scale: 1, label: 'WGS 84 inversé' },
        { crs: 'EPSG:32628', swap: false, scale: 0.001, label: 'UTM 28N (millimètres convertis en mètres)' },
        { crs: 'EPSG:32629', swap: false, scale: 0.001, label: 'UTM 29N (millimètres convertis en mètres)' },
        { crs: 'EPSG:32628', swap: false, scale: 0.01, label: 'UTM 28N (centimètres convertis en mètres)' },
        { crs: 'EPSG:32629', swap: false, scale: 0.01, label: 'UTM 29N (centimètres convertis en mètres)' },
      ];
      let bestMatch: { crs: SigKnownCrs; swap: boolean; scale: number; label: string; hits: number } | null = null;
      for (const cand of cadCandidates) {
        let hits = 0;
        for (const [sx, sy] of sampleCoords) {
          const px = (cand.swap ? sy : sx) * cand.scale;
          const py = (cand.swap ? sx : sy) * cand.scale;
          if (cand.crs === 'EPSG:4326') {
            if (isInsideSenegal(px, py)) hits += 1;
          } else {
            const reproj = reprojectGeometry({ type: 'Point', coordinates: [px, py] }, cand.crs, 'EPSG:4326');
            const c = reproj?.coordinates;
            if (Array.isArray(c) && isInsideSenegal(c[0], c[1])) hits += 1;
          }
        }
        if (hits > 0 && (!bestMatch || hits > bestMatch.hits)) {
          bestMatch = { ...cand, hits };
        }
      }
      if (bestMatch) {
        detectedCrs = bestMatch.crs;
        crsSource = 'auto-detected';
        swappedAxes = bestMatch.swap && !manualSwapAxes;
        cadUnitScale = bestMatch.scale;
        if (bestMatch.scale !== 1) {
          cadUnitNote = `Unités AutoCAD détectées et converties automatiquement : ${bestMatch.label}.`;
        }
      } else {
        // Aucun SCR ne tombe au Sénégal : plan CAD local / non géoréférencé
        detectedCrs = isImpossibleDegrees ? 'EPSG:32628' : 'EPSG:4326';
        crsSource = 'auto-detected';
        isLocalCad = true;
      }
    } else if (!useCustomWkt) {
      if (isWebMercatorSenegal) {
        detectedCrs = 'EPSG:3857';
        crsSource = 'auto-detected';
      } else if (isUtmDirect || isUtmSwapped || isImpossibleDegrees) {
        detectedCrs = tabularHints?.detectedCoordFormat === 'UTM29N' ? 'EPSG:32629' : 'EPSG:32628';
        crsSource = 'auto-detected';
        if (isUtmSwapped && !manualSwapAxes) {
          if (isTabular) {
            axisSwapSuggested = true;
            axisSwapReason = `Inversion X / Y détectée en UTM (Nord ${Math.round(a)} m en X et Est ${Math.round(b)} m en Y).`;
          } else {
            swappedAxes = true;
          }
        }
      } else {
        detectedCrs = 'EPSG:4326';
        const isDegSwapped =
          (a >= 11 && a <= 17.5 && b >= -18.5 && b <= -10.5) || Boolean(tabularHints?.dmsAxisSwapped);
        if (!manualSwapAxes && isDegSwapped) {
          if (isTabular) {
            axisSwapSuggested = true;
            const fmtLabel = tabularHints?.detectedCoordFormat === 'DMS' ? 'DMS' : 'DD (WGS 84)';
            axisSwapReason = `Inversion X / Y détectée en ${fmtLabel} (Latitude ${a.toFixed(4)}° en X et Longitude ${b.toFixed(4)}° en Y).`;
          } else {
            swappedAxes = true;
          }
        }
      }
    }
  } else if (first && detectedCrs === 'EPSG:4326') {
    const [a, b] = first;
    const isDegSwapped =
      (a >= 11 && a <= 17.5 && b >= -18.5 && b <= -10.5) || Boolean(tabularHints?.dmsAxisSwapped);
    if (!manualSwapAxes && isDegSwapped) {
      if (isTabular) {
        axisSwapSuggested = true;
        const fmtLabel = tabularHints?.detectedCoordFormat === 'DMS' ? 'DMS' : 'DD (WGS 84)';
        axisSwapReason = `Inversion X / Y détectée en ${fmtLabel} (Latitude ${a.toFixed(4)}° en X et Longitude ${b.toFixed(4)}° en Y).`;
      } else {
        swappedAxes = true;
      }
    }
  }

  let appliedCrs: SigKnownCrs = detectedCrs;
  if (crsChoice !== 'auto') {
    appliedCrs = crsChoice;
    crsSource = 'user-override';
    useCustomWkt = null;
    if (!manualSwapAxes && first && (crsChoice === 'EPSG:32628' || crsChoice === 'EPSG:32629')) {
      const utmSwap = first[1] >= 150_000 && first[1] <= 900_000 && first[0] >= 1_300_000 && first[0] <= 1_900_000;
      if (utmSwap) {
        if (isTabular) {
          axisSwapSuggested = true;
          axisSwapReason = `Inversion X / Y détectée en UTM (Nord ${Math.round(first[0])} m en X et Est ${Math.round(first[1])} m en Y).`;
          swappedAxes = false;
        } else {
          swappedAxes = true;
        }
      }
    } else if (!manualSwapAxes && first && crsChoice === 'EPSG:4326') {
      const degSwap = first[0] >= 11 && first[0] <= 17.5 && first[1] >= -18.5 && first[1] <= -10.5;
      if (degSwap) {
        if (isTabular) {
          axisSwapSuggested = true;
          axisSwapReason = `Inversion X / Y détectée en DD (Latitude ${first[0].toFixed(4)}° en X et Longitude ${first[1].toFixed(4)}° en Y).`;
          swappedAxes = false;
        } else {
          swappedAxes = true;
        }
      }
    }
  }

  if (swappedAxes) {
    warnings.push(
      appliedCrs === 'EPSG:32628' || appliedCrs === 'EPSG:32629'
        ? 'Inversion automatique des colonnes UTM détectée et corrigée (Nord/Y placé avant Est/X).'
        : 'Inversion automatique Latitude/Longitude détectée et corrigée (format Google Maps converti en [Lon, Lat]).'
    );
  }
  if (cadUnitNote) {
    warnings.push(cadUnitNote);
  }

  const sourceProjForReproj = useCustomWkt || appliedCrs;

  const transformedFeatures = rawCollection.features.map((f, i) => {
    let geom = stripZCoords(f.geometry);
    if (swappedAxes) {
      geom = mapCoords(geom, (pt) => [pt[1], pt[0]]);
    }
    if (cadUnitScale !== 1) {
      geom = mapCoords(geom, (pt) => [pt[0] * cadUnitScale, pt[1] * cadUnitScale]);
    }
    if (sourceProjForReproj !== 'EPSG:4326') {
      geom = reprojectGeometry(geom, sourceProjForReproj, 'EPSG:4326');
    }
    return {
      type: 'Feature' as const,
      geometry: geom,
      properties: sanitizeProperties(f.properties, i),
    };
  });

  // Validation géographique emprise Sénégal
  let outOfBoundsCount = 0;
  const geomTypeSet = new Set<string>();
  for (const f of transformedFeatures) {
    if (f.geometry?.type) geomTypeSet.add(String(f.geometry.type));
    const pt = getFirstCoord(f.geometry);
    if (!pt || !isInsideSenegal(pt[0], pt[1])) {
      outOfBoundsCount += 1;
    }
  }
  const outsideSenegal = outOfBoundsCount > 0;
  if (outsideSenegal && !axisSwapSuggested) {
    const rawRangeHint =
      isCadFormat && hasRawBounds
        ? ` (coordonnées brutes du fichier : X de ${Math.round(minX)} à ${Math.round(maxX)}, Y de ${Math.round(minY)} à ${Math.round(maxY)})`
        : '';
    warnings.push(
      isCadFormat
        ? `${outOfBoundsCount} entité(s) sur ${transformedFeatures.length} hors emprise du Sénégal${rawRangeHint}. Ce plan DWG/DXF n'est pas géoréférencé en UTM 28N/29N du Sénégal (coordonnées locales).`
        : `${outOfBoundsCount} entité(s) sur ${transformedFeatures.length} hors emprise du Sénégal (Lon -17.6 à -11.3, Lat 12.3 à 16.7). Vérifiez le système de coordonnées ou l'ordre des colonnes.`
    );
  }

  const resolvedCoordFormat: SigImportMeta['detectedCoordFormat'] =
    tabularHints?.detectedCoordFormat ||
    (appliedCrs === 'EPSG:32628' ? 'UTM28N' : appliedCrs === 'EPSG:32629' ? 'UTM29N' : 'DD');

  return {
    collection: { type: 'FeatureCollection', features: transformedFeatures },
    meta: {
      format,
      baseName,
      detectedCrs,
      appliedCrs,
      crsSource,
      swappedAxes: swappedAxes || manualSwapAxes,
      manualSwapAxes,
      axisSwapSuggested,
      axisSwapReason,
      detectedCoordFormat: resolvedCoordFormat,
      outsideSenegal,
      outOfBoundsCount,
      featureCount: transformedFeatures.length,
      geometryTypes: Array.from(geomTypeSet),
      warnings,
      isLocalCad: isCadFormat && (isLocalCad || (outsideSenegal && outOfBoundsCount === transformedFeatures.length)),
      cadGeorefApplied,
      cadLocalBounds: localBoundsMeta,
    },
  };
}

interface RawLayerCandidate {
  layerId: string;
  name: string;
  format: SigSourceFormat;
  nativeCrs: SigKnownCrs | null;
  customPrjWkt?: string | null;
  missingPrj?: boolean;
  cadColor?: string;
  collection: ParsedSigFeatureCollection;
  csvMeta?: ParsedCsvResult | null;
}

function parseJsonBufferToCandidates(
  buffer: Buffer,
  baseName: string,
  layerPrefix: string,
  csvOptions: SigCsvOptions
): RawLayerCandidate[] {
  const raw = JSON.parse(decodeTextBufferSmart(buffer));

  // 1. TopoJSON
  if (raw?.type === 'Topology' && raw?.objects && Array.isArray(raw?.arcs)) {
    const topoLayers = parseTopoJson(raw);
    return topoLayers.map((tl, idx) => ({
      layerId: `${layerPrefix}topo:${idx}:${tl.key}`,
      name: tl.key || `${baseName} (${idx + 1})`,
      format: 'TOPOJSON' as SigSourceFormat,
      nativeCrs: 'EPSG:4326',
      collection: tl.collection,
    }));
  }

  // 2. Esri JSON
  if (isEsriJsonPayload(raw)) {
    const esri = parseEsriJson(raw);
    return [
      {
        layerId: `${layerPrefix}esri:0`,
        name: baseName,
        format: 'ESRIJSON',
        nativeCrs: esri.nativeCrs,
        collection: esri.collection,
      },
    ];
  }

  // 3. GeoJSON standard (FeatureCollection / Feature / Geometry)
  if (raw?.type === 'FeatureCollection' || raw?.type === 'Feature' || (raw?.type && (raw?.coordinates || raw?.geometries))) {
    const crsName = String(raw?.crs?.properties?.name || '');
    let nativeCrs: SigKnownCrs | null = null;
    if (/32628/.test(crsName)) nativeCrs = 'EPSG:32628';
    else if (/32629/.test(crsName)) nativeCrs = 'EPSG:32629';
    else if (/3857|102100/.test(crsName)) nativeCrs = 'EPSG:3857';
    else if (/4326|CRS84/i.test(crsName)) nativeCrs = 'EPSG:4326';
    const rawFeatures =
      raw?.type === 'FeatureCollection' && Array.isArray(raw.features)
        ? raw.features
        : raw?.type === 'Feature'
          ? [raw]
          : [{ type: 'Feature', geometry: raw, properties: {} }];
    const collection: ParsedSigFeatureCollection = {
      type: 'FeatureCollection',
      features: rawFeatures
        .filter((f: any) => f?.geometry)
        .map((f: any, i: number) => ({
          type: 'Feature' as const,
          geometry: stripZCoords(f.geometry),
          properties: sanitizeProperties(f.properties, i),
        })),
    };
    return [
      {
        layerId: `${layerPrefix}geojson:0`,
        name: baseName,
        format: 'GEOJSON',
        nativeCrs,
        collection,
      },
    ];
  }

  // 4. JSON générique / API contenant un tableau d'objets avec coordonnées
  const records = extractGenericJsonArray(raw);
  if (records) {
    const csvMeta = parseGenericJsonObjects(records, csvOptions);
    return [
      {
        layerId: `${layerPrefix}json-tab:0`,
        name: baseName,
        format: 'GEOJSON',
        nativeCrs: null,
        collection: csvMeta.collection,
        csvMeta,
      },
    ];
  }

  throw new Error('Fichier JSON non reconnu : aucun GeoJSON, TopoJSON, Esri JSON ou tableau de coordonnées détecté.');
}

function parseXlsxBufferToCandidates(
  buffer: Buffer,
  baseName: string,
  layerPrefix: string,
  csvOptions: SigCsvOptions
): RawLayerCandidate[] {
  const sheets = parseXlsxBuffer(buffer);
  if (sheets.length === 0) {
    throw new Error('Aucune feuille exploitable trouvée dans ce fichier Excel (.xlsx).');
  }
  const candidates: RawLayerCandidate[] = [];
  let firstMappingCandidate: RawLayerCandidate | null = null;

  sheets.forEach((sheet, idx) => {
    if (sheet.rows.length < 2) return;
    const headers = sheet.rows[0];
    const dataRows = sheet.rows.slice(1);
    const parsed = parseTabularRows(headers, dataRows, csvOptions);
    const sheetName = repairMojibakeString(sheet.name || `${baseName} - Feuille ${idx + 1}`).trim();
    const cand: RawLayerCandidate = {
      layerId: `${layerPrefix}xlsx:${idx}:${sheetName}`,
      name: sheets.length > 1 ? sheetName : baseName,
      format: 'XLSX',
      nativeCrs: null,
      collection: parsed.collection,
      csvMeta: parsed,
    };
    if (!firstMappingCandidate) firstMappingCandidate = cand;
    if (!parsed.needsColumnMapping && parsed.collection.features.length > 0) {
      candidates.push(cand);
    }
  });

  if (candidates.length === 0 && firstMappingCandidate) {
    return [firstMappingCandidate];
  }
  return candidates;
}

function pickDominantCadColor(feats: ParsedSigFeatureCollection['features']): string | undefined {
  const counts = new Map<string, number>();
  for (const f of feats) {
    const c = typeof f.properties?.__cadColor === 'string' ? f.properties.__cadColor : '';
    if (c) counts.set(c, (counts.get(c) || 0) + 1);
  }
  let best: string | undefined;
  let max = 0;
  counts.forEach((n, color) => {
    if (n > max) {
      max = n;
      best = color;
    }
  });
  return best;
}

function splitCadCollectionByCalque(
  collection: ParsedSigFeatureCollection,
  baseName: string,
  format: 'DXF' | 'DWG',
  layerPrefix: string
): RawLayerCandidate[] {
  if (collection.features.length === 0) return [];
  const groups = new Map<string, ParsedSigFeatureCollection['features']>();
  for (const f of collection.features) {
    const rawCalque = f.properties?.calque ?? f.properties?.Layer ?? f.properties?.layer ?? '0';
    const calque = repairMojibakeString(String(rawCalque || '0').trim()) || '0';
    const arr = groups.get(calque) || [];
    arr.push(f);
    groups.set(calque, arr);
  }
  if (groups.size <= 1) {
    return [
      {
        layerId: `${layerPrefix}${format.toLowerCase()}:0`,
        name: baseName,
        format,
        nativeCrs: null,
        cadColor: pickDominantCadColor(collection.features),
        collection,
      },
    ];
  }
  const out: RawLayerCandidate[] = [];
  let idx = 0;
  for (const [calque, feats] of groups.entries()) {
    out.push({
      layerId: `${layerPrefix}${format.toLowerCase()}:${idx}:${calque}`,
      name: `${baseName} - ${calque}`,
      format,
      nativeCrs: null,
      cadColor: pickDominantCadColor(feats),
      collection: { type: 'FeatureCollection', features: feats },
    });
    idx += 1;
    if (idx >= 30) break;
  }
  return out;
}

function gdalLayersToCandidates(
  gdalLayers: GdalExtractedLayer[],
  format: SigSourceFormat,
  baseName: string,
  layerPrefix: string
): RawLayerCandidate[] {
  const out: RawLayerCandidate[] = [];
  gdalLayers.forEach((gl, idx) => {
    const cleanedFeatures = gl.geojson.features
      .filter((f) => f && f.geometry)
      .map((f, fIdx) => ({
        type: 'Feature' as const,
        geometry: stripZCoords(f.geometry),
        properties: sanitizeProperties(f.properties, fIdx),
      }));
    if (cleanedFeatures.length === 0) return;
    if (format === 'DXF' || format === 'DWG') {
      const sub = splitCadCollectionByCalque(
        { type: 'FeatureCollection', features: cleanedFeatures },
        gdalLayers.length === 1 ? baseName : repairMojibakeString(gl.name || baseName),
        format,
        `${layerPrefix}${idx}-`
      );
      out.push(...sub);
      return;
    }
    const detectedFromWkt =
      !gl.reprojectedToWgs84 && gl.sourceWkt ? detectProjFromPrjText(gl.sourceWkt) : { crs: null, customWkt: null };
    out.push({
      layerId: `${layerPrefix}${format.toLowerCase()}:${idx}:${gl.name}`,
      name: gdalLayers.length === 1 && !gl.name ? baseName : repairMojibakeString(gl.name || baseName),
      format,
      nativeCrs: gl.reprojectedToWgs84 ? 'EPSG:4326' : detectedFromWkt.crs,
      customPrjWkt: detectedFromWkt.customWkt,
      collection: { type: 'FeatureCollection', features: cleanedFeatures },
    });
  });
  return out;
}

async function parseDxfBufferSmart(
  buffer: Buffer,
  baseName: string,
  layerPrefix: string
): Promise<RawLayerCandidate[]> {
  const nativeCol = parseDxfText(decodeTextBufferSmart(buffer));
  if (nativeCol.features.length > 0) {
    return splitCadCollectionByCalque(nativeCol, baseName, 'DXF', layerPrefix);
  }
  // Si le DXF utilise des entités avancées (ARC, CIRCLE, SPLINE, 3DPOLYLINE, INSERT), basculer sur GDAL ogr2ogr
  try {
    const gdalLayers = await convertVectorWithGdal({
      files: [{ relativePath: 'input.dxf', buffer }],
      entryRelativePath: 'input.dxf',
      defaultLayerName: baseName,
      assumeNoNativeCrs: true,
    });
    return gdalLayersToCandidates(gdalLayers, 'DXF', baseName, layerPrefix);
  } catch {
    return [];
  }
}

async function parseDwgBufferSmart(
  buffer: Buffer,
  baseName: string,
  layerPrefix: string
): Promise<RawLayerCandidate[]> {
  const converted = await convertDwgWithServerTools(buffer, baseName);
  if (converted.layers && converted.layers.length > 0) {
    return gdalLayersToCandidates(converted.layers, 'DWG', baseName, layerPrefix);
  }
  if (converted.dxfText) {
    const col = parseDxfText(converted.dxfText);
    if (col.features.length > 0) {
      return splitCadCollectionByCalque(col, baseName, 'DWG', layerPrefix);
    }
    // Repli GDAL uniquement si le DXF contient des entités complexes non prises en charge par parseDxfText
    if (converted.dxfBuffer) {
      try {
        const gdalLayers = await convertVectorWithGdal({
          files: [{ relativePath: 'converted.dxf', buffer: converted.dxfBuffer }],
          entryRelativePath: 'converted.dxf',
          defaultLayerName: baseName,
          assumeNoNativeCrs: true,
        });
        if (gdalLayers.length > 0) {
          return gdalLayersToCandidates(gdalLayers, 'DWG', baseName, layerPrefix);
        }
      } catch {
        // Aucun calque exploitable
      }
    }
  }
  return [];
}

/**
 * Parse un fichier SIG (.zip multi-couches, .shp/.dbf/.prj/.cpg, .geojson/.json/.topojson/.geojsonl/.ndjson,
 * .kml/.kmz, .csv/.tsv/.txt/.xlsx, .gpx, .gml, .dxf) avec auto-détection CRS, correction d'inversion Sénégal,
 * extraction multi-couches et validation géographique.
 */
export async function parseSigUpload(
  files: {
    file?: { originalname: string; buffer: Buffer };
    shp?: { originalname: string; buffer: Buffer };
    dbf?: { originalname: string; buffer: Buffer };
    prj?: { originalname: string; buffer: Buffer };
    cpg?: { originalname: string; buffer: Buffer };
  },
  crsChoice: SigCrsChoice = 'auto',
  csvOptions: SigCsvOptions = {}
): Promise<{
  format: SigSourceFormat;
  baseName: string;
  collection: ParsedSigFeatureCollection;
  meta: SigImportMeta;
  layers: ParsedSigLayer[];
}> {
  let baseName = 'Couche SIG';
  let candidates: RawLayerCandidate[] = [];
  const ignoredArchiveFiles: string[] = [];

  if (files.shp) {
    const cleanShpName = normalizeOriginalFilename(files.shp.originalname);
    baseName = cleanShpName.replace(/\.[^.]+$/, '') || 'Couche SHP';
    const parsedShp = await parseShapefileBuffers(
      files.shp.buffer,
      files.dbf?.buffer,
      files.prj?.buffer,
      files.cpg?.buffer
    );
    candidates = [
      {
        layerId: 'shp:0',
        name: baseName,
        format: 'SHP',
        nativeCrs: parsedShp.nativeCrs,
        customPrjWkt: parsedShp.customPrjWkt,
        missingPrj: parsedShp.missingPrj,
        collection: parsedShp.collection,
      },
    ];
  } else {
    const main = files.file;
    if (!main) {
      throw new Error(
        'Aucun fichier SIG fourni (.zip, .shp, .geojson, .json, .topojson, .ndjson, .kml, .kmz, .csv, .tsv, .xlsx, .gpx, .gml ou .dxf).'
      );
    }
    const cleanMainName = normalizeOriginalFilename(main.originalname);
    const ext = (cleanMainName.split('.').pop() || '').toLowerCase();
    baseName = cleanMainName.replace(/\.[^.]+$/, '') || 'Couche SIG';

    if (ext === 'rar' || ext === '7z') {
      throw new Error(
        `Les archives .${ext} ne sont pas activées pour préserver la légèreté de la plateforme (compressez vos couches en .zip).`
      );
    }

    if (ext === 'gpkg' || ext === 'fgb' || ext === 'sqlite' || ext === 'db' || ext === 'tab' || ext === 'mif') {
      const formatMap: Record<string, SigSourceFormat> = {
        gpkg: 'GPKG',
        fgb: 'FGB',
        sqlite: 'SPATIALITE',
        db: 'SPATIALITE',
        tab: 'MAPINFO',
        mif: 'MAPINFO',
      };
      const fmt = formatMap[ext] || 'GPKG';
      const gdalLayers = await convertVectorWithGdal({
        files: [{ relativePath: `input.${ext}`, buffer: main.buffer }],
        entryRelativePath: `input.${ext}`,
        defaultLayerName: baseName,
      });
      candidates = gdalLayersToCandidates(gdalLayers, fmt, baseName, '');
    } else if (ext === 'dwg') {
      candidates = await parseDwgBufferSmart(main.buffer, baseName, '');
    } else if (ext === 'kml') {
      candidates = [
        {
          layerId: 'kml:0',
          name: baseName,
          format: 'KML',
          nativeCrs: 'EPSG:4326',
          collection: parseKmlText(decodeTextBufferSmart(main.buffer)),
        },
      ];
    } else if (ext === 'kmz') {
      const entries = unzipEntries(main.buffer);
      const kmlEntries = Array.from(entries.entries()).filter(
        ([name]) => /\.kml$/i.test(name) && !/(^|\/)__MACOSX\//i.test(name)
      );
      if (kmlEntries.length === 0) {
        throw new Error("Archive KMZ invalide : aucun fichier .kml trouvé à l'intérieur.");
      }
      kmlEntries.forEach(([entryName, buf], idx) => {
        const stem = entryName.split('/').pop()?.replace(/\.kml$/i, '') || baseName;
        const col = parseKmlText(decodeTextBufferSmart(buf));
        if (col.features.length > 0) {
          candidates.push({
            layerId: `kmz:${idx}:${stem}`,
            name: kmlEntries.length === 1 ? baseName : stem,
            format: 'KMZ',
            nativeCrs: 'EPSG:4326',
            collection: col,
          });
        }
      });
    } else if (ext === 'zip') {
      const entries = unzipEntries(main.buffer);
      // Filtrer les fichiers système macOS (__MACOSX, ._)
      const cleanEntries = Array.from(entries.entries()).filter(
        ([name]) => !/(^|\/)__MACOSX\//i.test(name) && !/(^|\/)\._/.test(name)
      );

      // 1. Grouper tous les Shapefiles, dossiers ESRI .gdb et bundles MapInfo (.tab/.mif) par préfixe
      const shpGroups = new Map<
        string,
        { displayName: string; shp?: Buffer; dbf?: Buffer; prj?: Buffer; cpg?: Buffer }
      >();
      const gdbDirs = new Map<string, Array<{ relativePath: string; buffer: Buffer }>>();
      const mapInfoGroups = new Map<
        string,
        { entryPath: string; displayName: string; files: Array<{ relativePath: string; buffer: Buffer }> }
      >();
      const otherFiles: Array<{ name: string; ext: string; buf: Buffer }> = [];

      for (const [entryPath, buf] of cleanEntries) {
        const gdbMatch = entryPath.match(/^(.*?\.gdb)\/(.+)$/i);
        if (gdbMatch) {
          const gdbRoot = gdbMatch[1];
          const arr = gdbDirs.get(gdbRoot) || [];
          arr.push({ relativePath: entryPath, buffer: buf });
          gdbDirs.set(gdbRoot, arr);
          continue;
        }

        const fileExt = (entryPath.split('.').pop() || '').toLowerCase();
        if (['shp', 'dbf', 'prj', 'cpg'].includes(fileExt)) {
          const stemKey = entryPath.replace(/\.[^.]+$/, '').toLowerCase();
          const displayName = entryPath.split('/').pop()?.replace(/\.[^.]+$/, '') || baseName;
          const grp = shpGroups.get(stemKey) || { displayName };
          if (fileExt === 'shp') grp.shp = buf;
          else if (fileExt === 'dbf') grp.dbf = buf;
          else if (fileExt === 'prj') grp.prj = buf;
          else if (fileExt === 'cpg') grp.cpg = buf;
          shpGroups.set(stemKey, grp);
        } else if (['tab', 'dat', 'id', 'map', 'ind', 'mif', 'mid'].includes(fileExt)) {
          const stemKey = entryPath.replace(/\.[^.]+$/, '').toLowerCase();
          const displayName = entryPath.split('/').pop()?.replace(/\.[^.]+$/, '') || baseName;
          const grp = mapInfoGroups.get(stemKey) || { entryPath: '', displayName, files: [] };
          grp.files.push({ relativePath: entryPath, buffer: buf });
          if (fileExt === 'tab' || (fileExt === 'mif' && !grp.entryPath)) {
            grp.entryPath = entryPath;
          }
          mapInfoGroups.set(stemKey, grp);
        } else if (
          [
            'geojson',
            'json',
            'topojson',
            'geojsonl',
            'ndjson',
            'jsonl',
            'kml',
            'gpx',
            'gml',
            'dxf',
            'dwg',
            'gpkg',
            'fgb',
            'sqlite',
            'db',
            'csv',
            'tsv',
            'xlsx',
          ].includes(fileExt)
        ) {
          otherFiles.push({ name: entryPath, ext: fileExt, buf });
        } else if (!['shx', 'sbn', 'sbx', 'qix', 'qpj', 'fix', 'xml', 'qmd', 'sld', 'lyr', 'atx', 'freelist'].includes(fileExt)) {
          const shortName = repairMojibakeString(entryPath.split('/').pop() || entryPath);
          if (shortName) ignoredArchiveFiles.push(shortName);
        }
      }

      let layerIdx = 0;
      let gdalZipError: string | null = null;

      for (const [gdbRoot, gdbFiles] of gdbDirs.entries()) {
        const gdbName = repairMojibakeString(gdbRoot.split('/').pop()?.replace(/\.gdb$/i, '') || baseName);
        try {
          const gdalLayers = await convertVectorWithGdal({
            files: gdbFiles,
            entryRelativePath: gdbRoot,
            defaultLayerName: gdbName,
          });
          const sub = gdalLayersToCandidates(gdalLayers, 'GDB', gdbName, `zip-gdb-${layerIdx}-`);
          candidates.push(...sub);
          layerIdx += sub.length;
        } catch (err: any) {
          gdalZipError = err?.message || null;
        }
      }

      for (const [, grp] of mapInfoGroups.entries()) {
        if (!grp.entryPath) continue;
        try {
          const gdalLayers = await convertVectorWithGdal({
            files: grp.files,
            entryRelativePath: grp.entryPath,
            defaultLayerName: repairMojibakeString(grp.displayName),
          });
          const sub = gdalLayersToCandidates(gdalLayers, 'MAPINFO', repairMojibakeString(grp.displayName), `zip-mi-${layerIdx}-`);
          candidates.push(...sub);
          layerIdx += sub.length;
        } catch (err: any) {
          gdalZipError = err?.message || null;
        }
      }
      for (const [, grp] of shpGroups.entries()) {
        if (!grp.shp) continue;
        try {
          const parsedShp = await parseShapefileBuffers(grp.shp, grp.dbf, grp.prj, grp.cpg);
          if (parsedShp.collection.features.length > 0) {
            candidates.push({
              layerId: `zip-shp:${layerIdx}:${grp.displayName}`,
              name: repairMojibakeString(grp.displayName),
              format: 'SHP',
              nativeCrs: parsedShp.nativeCrs,
              customPrjWkt: parsedShp.customPrjWkt,
              missingPrj: parsedShp.missingPrj,
              collection: parsedShp.collection,
            });
            layerIdx += 1;
          }
        } catch {
          // Ignorer un shapefile corrompu si d'autres couches valides existent
        }
      }

      for (const item of otherFiles) {
        const itemBase = repairMojibakeString(item.name.split('/').pop()?.replace(/\.[^.]+$/, '') || `Couche ${layerIdx + 1}`);
        try {
          if (item.ext === 'geojson' || item.ext === 'json' || item.ext === 'topojson') {
            const sub = parseJsonBufferToCandidates(item.buf, itemBase, `zip-${layerIdx}-`, csvOptions);
            for (const c of sub) {
              if (c.collection.features.length > 0) {
                candidates.push(c);
                layerIdx += 1;
              }
            }
          } else if (item.ext === 'geojsonl' || item.ext === 'ndjson' || item.ext === 'jsonl') {
            const nd = parseNdjsonText(decodeTextBufferSmart(item.buf), csvOptions);
            if (nd.collection.features.length > 0) {
              candidates.push({
                layerId: `zip-ndjson:${layerIdx}:${itemBase}`,
                name: itemBase,
                format: 'NDJSON',
                nativeCrs: null,
                collection: nd.collection,
                csvMeta: nd.csvMeta,
              });
              layerIdx += 1;
            }
          } else if (item.ext === 'kml') {
            const col = parseKmlText(decodeTextBufferSmart(item.buf));
            if (col.features.length > 0) {
              candidates.push({
                layerId: `zip-kml:${layerIdx}:${itemBase}`,
                name: itemBase,
                format: 'KML',
                nativeCrs: 'EPSG:4326',
                collection: col,
              });
              layerIdx += 1;
            }
          } else if (item.ext === 'gpx') {
            const col = parseGpxText(decodeTextBufferSmart(item.buf));
            if (col.features.length > 0) {
              candidates.push({
                layerId: `zip-gpx:${layerIdx}:${itemBase}`,
                name: itemBase,
                format: 'GPX',
                nativeCrs: 'EPSG:4326',
                collection: col,
              });
              layerIdx += 1;
            }
          } else if (item.ext === 'gml') {
            const gmlText = decodeTextBufferSmart(item.buf);
            const col = parseGmlText(gmlText);
            if (col.features.length > 0) {
              candidates.push({
                layerId: `zip-gml:${layerIdx}:${itemBase}`,
                name: itemBase,
                format: 'GML',
                nativeCrs: /32628/.test(gmlText) ? 'EPSG:32628' : /4326/.test(gmlText) ? 'EPSG:4326' : null,
                collection: col,
              });
              layerIdx += 1;
            }
          } else if (item.ext === 'dxf') {
            const sub = await parseDxfBufferSmart(item.buf, itemBase, `zip-${layerIdx}-`);
            for (const c of sub) {
              candidates.push(c);
              layerIdx += 1;
            }
          } else if (item.ext === 'dwg') {
            try {
              const sub = await parseDwgBufferSmart(item.buf, itemBase, `zip-${layerIdx}-`);
              for (const c of sub) {
                candidates.push(c);
                layerIdx += 1;
              }
            } catch (err: any) {
              gdalZipError = err?.message || null;
              ignoredArchiveFiles.push(repairMojibakeString(item.name.split('/').pop() || item.name));
            }
          } else if (item.ext === 'gpkg' || item.ext === 'fgb' || item.ext === 'sqlite' || item.ext === 'db') {
            const fmt: SigSourceFormat =
              item.ext === 'gpkg' ? 'GPKG' : item.ext === 'fgb' ? 'FGB' : 'SPATIALITE';
            try {
              const gdalLayers = await convertVectorWithGdal({
                files: [{ relativePath: `input.${item.ext}`, buffer: item.buf }],
                entryRelativePath: `input.${item.ext}`,
                defaultLayerName: itemBase,
              });
              const sub = gdalLayersToCandidates(gdalLayers, fmt, itemBase, `zip-${layerIdx}-`);
              candidates.push(...sub);
              layerIdx += sub.length;
            } catch (err: any) {
              gdalZipError = err?.message || null;
              ignoredArchiveFiles.push(repairMojibakeString(item.name.split('/').pop() || item.name));
            }
          } else if (item.ext === 'csv' || item.ext === 'tsv') {
            const parsedCsv = parseCsvText(decodeTextBufferSmart(item.buf), csvOptions);
            if (!parsedCsv.needsColumnMapping && parsedCsv.collection.features.length > 0) {
              candidates.push({
                layerId: `zip-csv:${layerIdx}:${itemBase}`,
                name: itemBase,
                format: 'CSV',
                nativeCrs: null,
                collection: parsedCsv.collection,
                csvMeta: parsedCsv,
              });
              layerIdx += 1;
            } else {
              ignoredArchiveFiles.push(repairMojibakeString(item.name.split('/').pop() || item.name));
            }
          } else if (item.ext === 'xlsx') {
            const sub = parseXlsxBufferToCandidates(item.buf, itemBase, `zip-${layerIdx}-`, csvOptions);
            let addedAny = false;
            for (const c of sub) {
              if (!c.csvMeta?.needsColumnMapping && c.collection.features.length > 0) {
                candidates.push(c);
                layerIdx += 1;
                addedAny = true;
              }
            }
            if (!addedAny) {
              ignoredArchiveFiles.push(repairMojibakeString(item.name.split('/').pop() || item.name));
            }
          }
        } catch {
          // Ignorer les fichiers non géographiques ou corrompus dans le ZIP sans interrompre la prévisualisation
          ignoredArchiveFiles.push(repairMojibakeString(item.name.split('/').pop() || item.name));
        }
      }

      if (candidates.length === 0) {
        if (gdalZipError) throw new Error(gdalZipError);
        throw new Error(
          'Archive ZIP invalide : aucune couche SIG exploitable (.shp, .gpkg, .gdb, .fgb, .tab, .geojson, .topojson, .kml, .gpx, .dxf, .dwg, .csv ou .xlsx) détectée.'
        );
      }
    } else if (ext === 'geojson' || ext === 'json' || ext === 'topojson') {
      candidates = parseJsonBufferToCandidates(main.buffer, baseName, '', csvOptions);
    } else if (ext === 'geojsonl' || ext === 'ndjson' || ext === 'jsonl') {
      const nd = parseNdjsonText(decodeTextBufferSmart(main.buffer), csvOptions);
      candidates = [
        {
          layerId: 'ndjson:0',
          name: baseName,
          format: 'NDJSON',
          nativeCrs: null,
          collection: nd.collection,
          csvMeta: nd.csvMeta,
        },
      ];
    } else if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
      const parsedCsv = parseCsvText(decodeTextBufferSmart(main.buffer), csvOptions);
      candidates = [
        {
          layerId: 'csv:0',
          name: baseName,
          format: 'CSV',
          nativeCrs: null,
          collection: parsedCsv.collection,
          csvMeta: parsedCsv,
        },
      ];
    } else if (ext === 'xlsx') {
      candidates = parseXlsxBufferToCandidates(main.buffer, baseName, '', csvOptions);
    } else if (ext === 'gpx') {
      candidates = [
        {
          layerId: 'gpx:0',
          name: baseName,
          format: 'GPX',
          nativeCrs: 'EPSG:4326',
          collection: parseGpxText(decodeTextBufferSmart(main.buffer)),
        },
      ];
    } else if (ext === 'gml') {
      const gmlText = decodeTextBufferSmart(main.buffer);
      candidates = [
        {
          layerId: 'gml:0',
          name: baseName,
          format: 'GML',
          nativeCrs: /32628/.test(gmlText) ? 'EPSG:32628' : /4326/.test(gmlText) ? 'EPSG:4326' : null,
          collection: parseGmlText(gmlText),
        },
      ];
    } else if (ext === 'dxf') {
      candidates = await parseDxfBufferSmart(main.buffer, baseName, '');
    } else {
      throw new Error(
        'Format non pris en charge. Utilisez .zip (SHP / GDB / MapInfo / multi-couches), .shp, .gpkg, .fgb, .sqlite, .tab, .mif, .geojson, .json, .topojson, .geojsonl, .ndjson, .kml, .kmz, .csv, .tsv, .xlsx, .gpx, .gml, .dxf ou .dwg.'
      );
    }
  }

  // Cas 1 : fichier tabulaire nécessitant la correspondance de colonnes X / Y
  const singleTabular = candidates.length === 1 ? candidates[0] : null;
  if (singleTabular?.csvMeta?.needsColumnMapping) {
    const csvMeta = singleTabular.csvMeta;
    return {
      format: singleTabular.format,
      baseName,
      collection: { type: 'FeatureCollection', features: [] },
      layers: [],
      meta: {
        format: singleTabular.format,
        baseName,
        detectedCrs: 'EPSG:4326',
        appliedCrs: crsChoice !== 'auto' ? crsChoice : 'EPSG:4326',
        crsSource: 'auto-detected',
        swappedAxes: false,
        manualSwapAxes: Boolean(csvOptions.swapAxes),
        outsideSenegal: false,
        outOfBoundsCount: 0,
        featureCount: 0,
        layerCount: 0,
        geometryTypes: [],
        warnings: [
          'Détection automatique impossible pour ce tableau : sélectionnez manuellement les colonnes Champ X et Champ Y ci-dessous.',
        ],
        csvColumns: csvMeta.columns,
        csvXColumn: csvMeta.xColumn,
        csvYColumn: csvMeta.yColumn,
        csvWktColumn: csvMeta.wktColumn,
        csvGroupByColumn: csvMeta.groupByColumn,
        csvGeometryMode: csvMeta.geometryMode,
        needsColumnMapping: true,
      },
    };
  }

  // Calculer une emprise globale unifiée pour tous les calques CAD (DWG/DXF) afin que le calage/détection soit 100 % cohérent entre calques
  let globalCadBounds: CadLocalBoundsMeta | null = null;
  const hasCadCandidates = candidates.some((c) => c.format === 'DWG' || c.format === 'DXF');
  if (hasCadCandidates) {
    let gMinX = Infinity;
    let gMaxX = -Infinity;
    let gMinY = Infinity;
    let gMaxY = -Infinity;
    let gInsUnits: number | null = null;
    const walkCoord = (coords: any) => {
      if (!Array.isArray(coords) || coords.length === 0) return;
      if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
        const x = coords[0];
        const y = coords[1];
        if (Number.isFinite(x) && Number.isFinite(y)) {
          if (x < gMinX) gMinX = x;
          if (x > gMaxX) gMaxX = x;
          if (y < gMinY) gMinY = y;
          if (y > gMaxY) gMaxY = y;
        }
        return;
      }
      for (const item of coords) walkCoord(item);
    };
    for (const cand of candidates) {
      if (cand.format !== 'DWG' && cand.format !== 'DXF') continue;
      for (const feat of cand.collection.features) {
        if (gInsUnits === null && typeof feat?.properties?.__insUnits === 'number') {
          gInsUnits = feat.properties.__insUnits;
        }
        walkCoord(feat.geometry?.coordinates);
      }
    }
    if (Number.isFinite(gMinX) && Number.isFinite(gMaxX) && Number.isFinite(gMinY) && Number.isFinite(gMaxY)) {
      globalCadBounds = {
        minX: gMinX,
        maxX: gMaxX,
        minY: gMinY,
        maxY: gMaxY,
        width: Math.max(0, gMaxX - gMinX),
        height: Math.max(0, gMaxY - gMinY),
        insUnitsCode: gInsUnits,
      };
    }
  }

  // Transformer chaque couche candidate et calculer les métadonnées agrégées
  const processedLayers: ParsedSigLayer[] = [];
  const allFeatures: ParsedSigFeatureCollection['features'] = [];
  const allWarnings: string[] = [];
  const geomTypeSet = new Set<string>();
  let totalOutOfBounds = 0;
  let anyMissingPrj = false;
  let anySwapped = false;
  let anyLocalCad = false;
  let anyCadGeorefApplied = false;
  let primaryMeta: SigImportMeta | null = null;
  let primaryCsvMeta: ParsedCsvResult | null = null;

  for (const cand of candidates) {
    if (cand.collection.features.length === 0) continue;
    const isTabularCand = Boolean(cand.csvMeta);
    const { collection, meta } = applyCrsAndSenegalChecks(
      cand.collection,
      cand.format,
      cand.name,
      cand.nativeCrs,
      crsChoice,
      isTabularCand && Boolean(csvOptions.swapAxes),
      cand.customPrjWkt || null,
      isTabularCand
        ? {
            isTabular: true,
            detectedCoordFormat: cand.csvMeta?.detectedCoordFormat || null,
            dmsAxisSwapped: cand.csvMeta?.dmsAxisSwapped || false,
          }
        : undefined,
      csvOptions.cadGeoref || null,
      cand.format === 'DWG' || cand.format === 'DXF' ? globalCadBounds : null
    );
    if (meta.isLocalCad) anyLocalCad = true;
    if (meta.cadGeorefApplied) anyCadGeorefApplied = true;
    const layerWarnings = [...meta.warnings];
    if (cand.missingPrj) {
      anyMissingPrj = true;
      layerWarnings.push(
        `Fichier .prj absent pour « ${cand.name} » : projection estimée (${meta.appliedCrs}). Vérifiez le SCR si nécessaire.`
      );
    }
    processedLayers.push({
      layerId: cand.layerId,
      name: cand.name,
      format: cand.format,
      nativeCrs: cand.nativeCrs,
      appliedCrs: meta.appliedCrs,
      missingPrj: cand.missingPrj,
      cadColor: cand.cadColor,
      featureCount: collection.features.length,
      geometryTypes: meta.geometryTypes,
      warnings: layerWarnings,
      collection,
    });
    allFeatures.push(...collection.features);
    totalOutOfBounds += meta.outOfBoundsCount;
    if (meta.swappedAxes) anySwapped = true;
    meta.geometryTypes.forEach((t) => geomTypeSet.add(t));
    layerWarnings.forEach((w) => {
      // Agréger les alertes "hors emprise du Sénégal" en une seule bannière concise au lieu d'une par calque
      if (w.includes('hors emprise du Sénégal')) return;
      if (!allWarnings.includes(w)) allWarnings.push(w);
    });
    if (!primaryMeta) {
      primaryMeta = meta;
      primaryCsvMeta = cand.csvMeta || null;
    }
  }

  if (totalOutOfBounds > 0 && !primaryMeta?.axisSwapSuggested) {
    const isCad = processedLayers.some((l) => l.format === 'DXF' || l.format === 'DWG');
    const cadRawWarning = isCad
      ? processedLayers.flatMap((l) => l.warnings).find((w) => w.includes('coordonnées brutes du fichier'))
      : null;
    allWarnings.unshift(
      isCad
        ? cadRawWarning
          ? `${totalOutOfBounds} entité(s) sur ${allFeatures.length} hors emprise du Sénégal - ${cadRawWarning.replace(/^.*?hors emprise du Sénégal\s*/i, '')}`
          : `${totalOutOfBounds} entité(s) sur ${allFeatures.length} hors emprise du Sénégal (plan CAD en coordonnées locales ou SCR non géoréférencé - affiché en mode contour fidèle).`
        : `${totalOutOfBounds} entité(s) sur ${allFeatures.length} hors emprise du Sénégal (Lon -17.6 à -11.3, Lat 12.3 à 16.7). Vérifiez le système de coordonnées ou l'ordre des colonnes.`
    );
  }

  if (allFeatures.length === 0) {
    if (singleTabular?.csvMeta && singleTabular.csvMeta.columns.length > 0) {
      const csvMeta = singleTabular.csvMeta;
      return {
        format: singleTabular.format,
        baseName,
        collection: { type: 'FeatureCollection', features: [] },
        layers: [],
        meta: {
          format: singleTabular.format,
          baseName,
          detectedCrs: 'EPSG:4326',
          appliedCrs: crsChoice !== 'auto' ? crsChoice : 'EPSG:4326',
          crsSource: 'auto-detected',
          swappedAxes: false,
          manualSwapAxes: Boolean(csvOptions.swapAxes),
          outsideSenegal: false,
          outOfBoundsCount: 0,
          featureCount: 0,
          layerCount: 0,
          geometryTypes: [],
          warnings: [
            'Aucune coordonnée numérique valide trouvée dans les colonnes choisies. Vérifiez Champ X et Champ Y ci-dessous.',
          ],
          csvColumns: csvMeta.columns,
          csvXColumn: csvMeta.xColumn,
          csvYColumn: csvMeta.yColumn,
          csvWktColumn: csvMeta.wktColumn,
          csvGroupByColumn: csvMeta.groupByColumn,
          csvGeometryMode: csvMeta.geometryMode,
          needsColumnMapping: true,
        },
      };
    }
    throw new Error('Aucune géométrie exploitable trouvée dans ce fichier.');
  }

  const uniqueIgnored = Array.from(new Set(ignoredArchiveFiles));
  if (uniqueIgnored.length > 0) {
    const sample = uniqueIgnored.slice(0, 4).join(', ');
    const more = uniqueIgnored.length > 4 ? ` (+${uniqueIgnored.length - 4})` : '';
    allWarnings.push(
      `${uniqueIgnored.length} fichier(s) non-SIG ou non pris en charge ignoré(s) dans l'archive : ${sample}${more}.`
    );
  }

  const finalFormat: SigSourceFormat = processedLayers[0]?.format || 'GEOJSON';
  const finalMeta: SigImportMeta = {
    format: finalFormat,
    baseName,
    detectedCrs: primaryMeta?.detectedCrs || 'EPSG:4326',
    appliedCrs: primaryMeta?.appliedCrs || 'EPSG:4326',
    crsSource: primaryMeta?.crsSource || 'auto-detected',
    swappedAxes: anySwapped,
    manualSwapAxes: Boolean(csvOptions.swapAxes),
    axisSwapSuggested: Boolean(primaryMeta?.axisSwapSuggested),
    axisSwapReason: primaryMeta?.axisSwapReason || null,
    detectedCoordFormat: primaryMeta?.detectedCoordFormat || null,
    ignoredArchiveFiles: uniqueIgnored.length > 0 ? uniqueIgnored : undefined,
    outsideSenegal: totalOutOfBounds > 0,
    outOfBoundsCount: totalOutOfBounds,
    featureCount: allFeatures.length,
    layerCount: processedLayers.length,
    missingPrj: anyMissingPrj,
    geometryTypes: Array.from(geomTypeSet),
    warnings: allWarnings,
    isLocalCad: anyLocalCad && !anyCadGeorefApplied,
    cadGeorefApplied: anyCadGeorefApplied,
    cadLocalBounds: globalCadBounds,
  };

  if (primaryCsvMeta) {
    finalMeta.csvColumns = primaryCsvMeta.columns;
    finalMeta.csvXColumn = primaryCsvMeta.xColumn;
    finalMeta.csvYColumn = primaryCsvMeta.yColumn;
    finalMeta.csvWktColumn = primaryCsvMeta.wktColumn;
    finalMeta.csvGroupByColumn = primaryCsvMeta.groupByColumn;
    finalMeta.csvGeometryMode = primaryCsvMeta.geometryMode;
    finalMeta.needsColumnMapping = false;
  }

  return {
    format: finalFormat,
    baseName,
    collection: { type: 'FeatureCollection', features: allFeatures },
    meta: finalMeta,
    layers: processedLayers,
  };
}
