import shapefile from 'shapefile';
import {
  cleanFeatureProperties,
  detectDbfEncoding,
  repairMojibakeString,
  reprojectGeometry,
} from './shapefileUtils.js';
import { decodeTextBufferSmart, normalizeOriginalFilename } from './filenameEncoding.js';
import { unzipEntries } from './spreadsheetParser.js';

export interface ParsedSigFeatureCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry: any;
    properties: Record<string, any>;
  }>;
}

export type SigSourceFormat = 'SHP' | 'KML' | 'KMZ' | 'GEOJSON' | 'CSV' | 'GPX' | 'GML' | 'DXF';
export type SigCrsChoice = 'auto' | 'EPSG:4326' | 'EPSG:32628';
export type SigCsvGeometryMode = 'points' | 'polygon';

export interface SigCsvOptions {
  xColumn?: string;
  yColumn?: string;
  geometryMode?: SigCsvGeometryMode;
}

export interface SigImportMeta {
  format: SigSourceFormat;
  baseName: string;
  detectedCrs: 'EPSG:4326' | 'EPSG:32628';
  appliedCrs: 'EPSG:4326' | 'EPSG:32628';
  crsSource: 'native' | 'auto-detected' | 'user-override';
  swappedAxes: boolean;
  outsideSenegal: boolean;
  outOfBoundsCount: number;
  featureCount: number;
  geometryTypes: string[];
  warnings: string[];
  csvColumns?: string[];
  csvXColumn?: string | null;
  csvYColumn?: string | null;
  csvWktColumn?: string | null;
  csvGeometryMode?: SigCsvGeometryMode;
  needsColumnMapping?: boolean;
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

function normalizeNumberString(raw: string): number {
  const cleaned = String(raw || '')
    .trim()
    .replace(/\u00a0|\s+/g, '')
    .replace(/^["']|["']$/g, '');
  if (!cleaned) return NaN;
  // Si virgule présente sans point (Excel français ex: 14,7825) -> remplacer par point
  if (cleaned.includes(',') && !cleaned.includes('.')) {
    return Number(cleaned.replace(',', '.'));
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

  const lineMatches = Array.from(xml.matchAll(/<LineString\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>[\s\S]*?<\/LineString>/gi));
  if (lineMatches.length > 0) {
    const lines = lineMatches.map((m) => parseKmlCoordinates(m[1])).filter((l) => l.length >= 2);
    if (lines.length === 1) return { type: 'LineString', coordinates: lines[0] };
    if (lines.length > 1) return { type: 'MultiLineString', coordinates: lines };
  }

  const pointMatches = Array.from(xml.matchAll(/<Point\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>[\s\S]*?<\/Point>/gi));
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

function parseDxfText(dxfText: string): ParsedSigFeatureCollection {
  const lines = dxfText.split(/\r?\n/);
  const pairs: Array<{ code: number; val: string }> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const val = lines[i + 1].trim();
    if (Number.isFinite(code)) pairs.push({ code, val });
  }

  const features: ParsedSigFeatureCollection['features'] = [];
  let inEntities = false;
  let i = 0;
  let idx = 0;
  while (i < pairs.length) {
    const p = pairs[i];
    if (p.code === 2 && p.val.toUpperCase() === 'ENTITIES') {
      inEntities = true;
      i += 1;
      continue;
    }
    if (inEntities && p.code === 0 && p.val.toUpperCase() === 'ENDSEC') {
      break;
    }
    if (!inEntities || p.code !== 0) {
      i += 1;
      continue;
    }

    const entity = p.val.toUpperCase();
    if (entity === 'POINT') {
      let x = NaN;
      let y = NaN;
      let layer = '0';
      i += 1;
      while (i < pairs.length && pairs[i].code !== 0) {
        if (pairs[i].code === 8) layer = pairs[i].val;
        else if (pairs[i].code === 10) x = Number(pairs[i].val);
        else if (pairs[i].code === 20) y = Number(pairs[i].val);
        i += 1;
      }
      if (Number.isFinite(x) && Number.isFinite(y)) {
        idx += 1;
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [x, y] },
          properties: { nom: `Point DXF ${idx}`, calque: layer },
        });
      }
      continue;
    }

    if (entity === 'LINE') {
      let x1 = NaN, y1 = NaN, x2 = NaN, y2 = NaN, layer = '0';
      i += 1;
      while (i < pairs.length && pairs[i].code !== 0) {
        if (pairs[i].code === 8) layer = pairs[i].val;
        else if (pairs[i].code === 10) x1 = Number(pairs[i].val);
        else if (pairs[i].code === 20) y1 = Number(pairs[i].val);
        else if (pairs[i].code === 11) x2 = Number(pairs[i].val);
        else if (pairs[i].code === 21) y2 = Number(pairs[i].val);
        i += 1;
      }
      if ([x1, y1, x2, y2].every(Number.isFinite)) {
        idx += 1;
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [[x1, y1], [x2, y2]] },
          properties: { nom: `Ligne DXF ${idx}`, calque: layer },
        });
      }
      continue;
    }

    if (entity === 'LWPOLYLINE') {
      let layer = '0';
      let closed = false;
      const pts: number[][] = [];
      let curX = NaN;
      i += 1;
      while (i < pairs.length && pairs[i].code !== 0) {
        const c = pairs[i].code;
        const v = pairs[i].val;
        if (c === 8) layer = v;
        else if (c === 70) closed = (Number(v) & 1) === 1;
        else if (c === 10) curX = Number(v);
        else if (c === 20 && Number.isFinite(curX)) {
          const y = Number(v);
          if (Number.isFinite(y)) pts.push([curX, y]);
          curX = NaN;
        }
        i += 1;
      }
      if (pts.length >= 2) {
        idx += 1;
        if (closed && pts.length >= 3) {
          features.push({
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [ensureClosedRing(pts)] },
            properties: { nom: `Polygone DXF ${idx}`, calque: layer },
          });
        } else {
          features.push({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: pts },
            properties: { nom: `Polyligne DXF ${idx}`, calque: layer },
          });
        }
      }
      continue;
    }

    i += 1;
  }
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
  geometryMode: SigCsvGeometryMode;
  needsColumnMapping: boolean;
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

function parseCsvText(csvText: string, options: SigCsvOptions = {}): ParsedCsvResult {
  const lines = csvText.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error('Le fichier CSV doit contenir un en-tête et au moins une ligne de données.');
  const headLine = lines[0];
  const counts = [
    { d: ';', c: (headLine.match(/;/g) || []).length },
    { d: ',', c: (headLine.match(/,/g) || []).length },
    { d: '\t', c: (headLine.match(/\t/g) || []).length },
  ].sort((a, b) => b.c - a.c);
  const delimiter = counts[0].c > 0 ? counts[0].d : ';';

  const headers = splitCsvLine(headLine, delimiter).map((h) => repairMojibakeString(h.replace(/^["']|["']$/g, '').trim()));
  const norm = (h: string) => h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const nHeaders = headers.map(norm);
  const geometryMode: SigCsvGeometryMode = options.geometryMode === 'polygon' ? 'polygon' : 'points';

  const wktIdx = nHeaders.findIndex((h) => h === 'wkt' || h === 'geom' || h === 'geometry' || h.includes('wkt'));

  // Priorité au choix manuel de l'utilisateur s'il a sélectionné Champ X / Champ Y
  let lonIdx = options.xColumn ? headers.findIndex((h) => h === options.xColumn) : -1;
  let latIdx = options.yColumn ? headers.findIndex((h) => h === options.yColumn) : -1;

  if (lonIdx === -1) lonIdx = nHeaders.findIndex(isXHeaderName);
  if (latIdx === -1) latIdx = nHeaders.findIndex((h, idx) => idx !== lonIdx && isYHeaderName(h));

  // Fallback intelligent par analyse des valeurs numériques (UTM 28N ou WGS84 Sénégal) si les noms de colonnes sont exotiques
  if (wktIdx === -1 && (lonIdx === -1 || latIdx === -1)) {
    const sampleRows = lines.slice(1, 8).map((l) => splitCsvLine(l, delimiter));
    const colSamples = headers.map((_, ci) =>
      sampleRows.map((r) => normalizeNumberString(r[ci] || '')).filter(Number.isFinite)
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
      geometryMode,
      needsColumnMapping: true,
    };
  }

  const features: ParsedSigFeatureCollection['features'] = [];
  const orderedCoords: number[][] = [];
  const pointNames: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const vals = splitCsvLine(lines[i], delimiter);
    const props: Record<string, any> = {};
    headers.forEach((h, idx) => {
      if (h) props[h] = vals[idx] ?? '';
    });

    let geometry: any = null;
    if (useWkt && vals[wktIdx]) {
      geometry = parseWktGeometry(vals[wktIdx]);
    } else if (lonIdx >= 0 && latIdx >= 0) {
      const a = normalizeNumberString(vals[lonIdx]);
      const b = normalizeNumberString(vals[latIdx]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        geometry = { type: 'Point', coordinates: [a, b] };
        orderedCoords.push([a, b]);
      }
    }
    if (!geometry) continue;
    const autoNameKey = Object.keys(props).find((k) => /^(nom|name|matricule|matricules|borne|bornes|id|point|points|libelle|code)$/i.test(norm(k)));
    pointNames.push(autoNameKey && props[autoNameKey] ? String(props[autoNameKey]) : `P${features.length + 1}`);
    features.push({ type: 'Feature', geometry, properties: props });
  }

  if (!useWkt && geometryMode === 'polygon' && orderedCoords.length >= 3) {
    const ring = ensureClosedRing(orderedCoords);
    return {
      collection: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [ring] },
            properties: {
              nom: `Polygone (${orderedCoords.length} bornes)`,
              nb_bornes: orderedCoords.length,
              bornes: pointNames.slice(0, 20).join(', '),
            },
          },
        ],
      },
      columns: headers.filter(Boolean),
      xColumn: headers[lonIdx] || null,
      yColumn: headers[latIdx] || null,
      wktColumn: null,
      geometryMode: 'polygon',
      needsColumnMapping: false,
    };
  }

  return {
    collection: { type: 'FeatureCollection', features },
    columns: headers.filter(Boolean),
    xColumn: !useWkt && lonIdx >= 0 ? headers[lonIdx] : null,
    yColumn: !useWkt && latIdx >= 0 ? headers[latIdx] : null,
    wktColumn: useWkt ? headers[wktIdx] : null,
    geometryMode: 'points',
    needsColumnMapping: false,
  };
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

function detectProjFromPrjText(prjText: string): 'EPSG:4326' | 'EPSG:32628' | null {
  if (/UTM/i.test(prjText) && /zone\s*28/i.test(prjText)) return 'EPSG:32628';
  if (/WGS[_\s]?84|GCS_WGS_1984/i.test(prjText)) return 'EPSG:4326';
  return null;
}

async function parseShapefileBuffers(
  shpBuffer: Buffer,
  dbfBuffer?: Buffer,
  prjBuffer?: Buffer,
  cpgBuffer?: Buffer
): Promise<{ collection: ParsedSigFeatureCollection; nativeCrs: 'EPSG:4326' | 'EPSG:32628' | null }> {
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
        geometry: result.value.geometry,
        properties: sanitizeProperties(result.value.properties, idx),
      });
      idx += 1;
    }
  }
  const nativeCrs = prjBuffer ? detectProjFromPrjText(prjBuffer.toString('utf8')) : null;
  return { collection: { type: 'FeatureCollection', features }, nativeCrs };
}

function applyCrsAndSenegalChecks(
  rawCollection: ParsedSigFeatureCollection,
  format: SigSourceFormat,
  baseName: string,
  nativeCrs: 'EPSG:4326' | 'EPSG:32628' | null,
  crsChoice: SigCrsChoice
): { collection: ParsedSigFeatureCollection; meta: SigImportMeta } {
  const warnings: string[] = [];
  const first = getFirstCoord(rawCollection.features[0]?.geometry);
  let detectedCrs: 'EPSG:4326' | 'EPSG:32628' = nativeCrs || 'EPSG:4326';
  let crsSource: SigImportMeta['crsSource'] = nativeCrs ? 'native' : 'auto-detected';
  let swappedAxes = false;

  if (!nativeCrs && first) {
    const [a, b] = first;
    const isUtmDirect = a >= 150_000 && a <= 900_000 && b >= 1_300_000 && b <= 1_900_000;
    const isUtmSwapped = b >= 150_000 && b <= 900_000 && a >= 1_300_000 && a <= 1_900_000;
    if (isUtmDirect || isUtmSwapped || Math.abs(a) > 180 || Math.abs(b) > 90) {
      detectedCrs = 'EPSG:32628';
      if (isUtmSwapped) swappedAxes = true;
    } else {
      detectedCrs = 'EPSG:4326';
      // Au Sénégal : Latitude ~12.3..16.7 (positive) et Longitude ~-17.6..-11.3 (négative)
      if (a >= 11 && a <= 17.5 && b >= -18.5 && b <= -10.5) {
        swappedAxes = true;
      }
    }
  } else if (first && detectedCrs === 'EPSG:4326') {
    const [a, b] = first;
    if (a >= 11 && a <= 17.5 && b >= -18.5 && b <= -10.5) {
      swappedAxes = true;
    }
  }

  let appliedCrs: 'EPSG:4326' | 'EPSG:32628' = detectedCrs;
  if (crsChoice === 'EPSG:4326' || crsChoice === 'EPSG:32628') {
    appliedCrs = crsChoice;
    crsSource = 'user-override';
    if (first && crsChoice === 'EPSG:32628') {
      swappedAxes = first[1] >= 150_000 && first[1] <= 900_000 && first[0] >= 1_300_000 && first[0] <= 1_900_000;
    } else if (first && crsChoice === 'EPSG:4326') {
      swappedAxes = first[0] >= 11 && first[0] <= 17.5 && first[1] >= -18.5 && first[1] <= -10.5;
    }
  }

  if (swappedAxes) {
    warnings.push(
      appliedCrs === 'EPSG:32628'
        ? 'Inversion automatique des colonnes UTM détectée et corrigée (Nord/Y placé avant Est/X).'
        : 'Inversion automatique Latitude/Longitude détectée et corrigée (format Google Maps converti en [Lon, Lat]).'
    );
  }

  const transformedFeatures = rawCollection.features.map((f, i) => {
    let geom = f.geometry;
    if (swappedAxes) {
      geom = mapCoords(geom, (pt) => [pt[1], pt[0]]);
    }
    if (appliedCrs !== 'EPSG:4326') {
      geom = reprojectGeometry(geom, appliedCrs, 'EPSG:4326');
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
  if (outsideSenegal) {
    warnings.push(
      `${outOfBoundsCount} entité(s) sur ${transformedFeatures.length} hors emprise du Sénégal (Lon -17.6 à -11.3, Lat 12.3 à 16.7). Vérifiez le système de coordonnées ou l'ordre des colonnes.`
    );
  }

  return {
    collection: { type: 'FeatureCollection', features: transformedFeatures },
    meta: {
      format,
      baseName,
      detectedCrs,
      appliedCrs,
      crsSource,
      swappedAxes,
      outsideSenegal,
      outOfBoundsCount,
      featureCount: transformedFeatures.length,
      geometryTypes: Array.from(geomTypeSet),
      warnings,
    },
  };
}

/**
 * Parse un fichier SIG (.zip Shapefile, .shp/.dbf/.prj/.cpg, .kml, .kmz, .geojson, .csv, .gpx, .gml, .dxf)
 * avec auto-détection CRS, correction d'inversion Sénégal et validation géographique.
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
}> {
  let format: SigSourceFormat = 'GEOJSON';
  let baseName = 'Couche SIG';
  let rawCollection: ParsedSigFeatureCollection = { type: 'FeatureCollection', features: [] };
  let nativeCrs: 'EPSG:4326' | 'EPSG:32628' | null = null;
  let csvMeta: ParsedCsvResult | null = null;

  if (files.shp) {
    format = 'SHP';
    const cleanShpName = normalizeOriginalFilename(files.shp.originalname);
    baseName = cleanShpName.replace(/\.[^.]+$/, '') || 'Couche SHP';
    const parsedShp = await parseShapefileBuffers(
      files.shp.buffer,
      files.dbf?.buffer,
      files.prj?.buffer,
      files.cpg?.buffer
    );
    rawCollection = parsedShp.collection;
    nativeCrs = parsedShp.nativeCrs;
  } else {
    const main = files.file;
    if (!main) {
      throw new Error('Aucun fichier SIG fourni (.zip, .shp, .kml, .kmz, .geojson, .csv, .gpx, .gml ou .dxf).');
    }
    const cleanMainName = normalizeOriginalFilename(main.originalname);
    const ext = (cleanMainName.split('.').pop() || '').toLowerCase();
    baseName = cleanMainName.replace(/\.[^.]+$/, '') || 'Couche SIG';

    if (ext === 'dwg') {
      throw new Error('Le format binaire propriétaire .dwg nécessite une conversion préalable en .dxf (AutoCAD / QGIS) avant import.');
    }
    if (ext === 'gpkg' || ext === 'fgb') {
      throw new Error(`Le format binaire .${ext} n'est pas encore activé sur ce serveur (convertissez-le en .zip Shapefile, .geojson ou .kml depuis QGIS).`);
    }

    if (ext === 'kml') {
      format = 'KML';
      nativeCrs = 'EPSG:4326';
      rawCollection = parseKmlText(decodeTextBufferSmart(main.buffer));
    } else if (ext === 'kmz') {
      format = 'KMZ';
      nativeCrs = 'EPSG:4326';
      const entries = unzipEntries(main.buffer);
      let kmlBuf: Buffer | undefined;
      for (const [name, buf] of entries.entries()) {
        if (/\.kml$/i.test(name)) {
          kmlBuf = buf;
          if (/doc\.kml$/i.test(name)) break;
        }
      }
      if (!kmlBuf) throw new Error("Archive KMZ invalide : aucun fichier .kml trouvé à l'intérieur.");
      rawCollection = parseKmlText(decodeTextBufferSmart(kmlBuf));
    } else if (ext === 'zip') {
      const entries = unzipEntries(main.buffer);
      let shpBuf: Buffer | undefined;
      let dbfBuf: Buffer | undefined;
      let prjBuf: Buffer | undefined;
      let cpgBuf: Buffer | undefined;
      let kmlBuf: Buffer | undefined;
      for (const [name, buf] of entries.entries()) {
        if (/\.shp$/i.test(name) && !shpBuf) shpBuf = buf;
        else if (/\.dbf$/i.test(name) && !dbfBuf) dbfBuf = buf;
        else if (/\.prj$/i.test(name) && !prjBuf) prjBuf = buf;
        else if (/\.cpg$/i.test(name) && !cpgBuf) cpgBuf = buf;
        else if (/\.kml$/i.test(name) && !kmlBuf) kmlBuf = buf;
      }
      if (shpBuf) {
        format = 'SHP';
        const parsedShp = await parseShapefileBuffers(shpBuf, dbfBuf, prjBuf, cpgBuf);
        rawCollection = parsedShp.collection;
        nativeCrs = parsedShp.nativeCrs;
      } else if (kmlBuf) {
        format = 'KMZ';
        nativeCrs = 'EPSG:4326';
        rawCollection = parseKmlText(decodeTextBufferSmart(kmlBuf));
      } else {
        throw new Error('Archive ZIP invalide : aucun fichier .shp ni .kml détecté.');
      }
    } else if (ext === 'geojson' || ext === 'json') {
      format = 'GEOJSON';
      const raw = JSON.parse(decodeTextBufferSmart(main.buffer));
      const crsName = String(raw?.crs?.properties?.name || '');
      if (/32628/.test(crsName)) nativeCrs = 'EPSG:32628';
      else if (/4326|CRS84/i.test(crsName)) nativeCrs = 'EPSG:4326';
      const rawFeatures =
        raw?.type === 'FeatureCollection' && Array.isArray(raw.features)
          ? raw.features
          : raw?.type === 'Feature'
            ? [raw]
            : raw?.type && raw?.coordinates
              ? [{ type: 'Feature', geometry: raw, properties: {} }]
              : [];
      rawCollection = {
        type: 'FeatureCollection',
        features: rawFeatures
          .filter((f: any) => f?.geometry)
          .map((f: any, i: number) => ({
            type: 'Feature',
            geometry: f.geometry,
            properties: sanitizeProperties(f.properties, i),
          })),
      };
    } else if (ext === 'csv' || ext === 'txt') {
      format = 'CSV';
      csvMeta = parseCsvText(decodeTextBufferSmart(main.buffer), csvOptions);
      rawCollection = csvMeta.collection;
    } else if (ext === 'gpx') {
      format = 'GPX';
      nativeCrs = 'EPSG:4326';
      rawCollection = parseGpxText(decodeTextBufferSmart(main.buffer));
    } else if (ext === 'gml') {
      format = 'GML';
      const gmlText = decodeTextBufferSmart(main.buffer);
      if (/32628/.test(gmlText)) nativeCrs = 'EPSG:32628';
      else if (/4326/.test(gmlText)) nativeCrs = 'EPSG:4326';
      rawCollection = parseGmlText(gmlText);
    } else if (ext === 'dxf') {
      format = 'DXF';
      rawCollection = parseDxfText(decodeTextBufferSmart(main.buffer));
    } else {
      throw new Error('Format non pris en charge. Utilisez .zip (SHP), .shp, .kml, .kmz, .geojson, .csv, .gpx, .gml ou .dxf.');
    }
  }

  if (csvMeta?.needsColumnMapping) {
    return {
      format,
      baseName,
      collection: { type: 'FeatureCollection', features: [] },
      meta: {
        format,
        baseName,
        detectedCrs: 'EPSG:4326',
        appliedCrs: crsChoice === 'EPSG:32628' ? 'EPSG:32628' : 'EPSG:4326',
        crsSource: 'auto-detected',
        swappedAxes: false,
        outsideSenegal: false,
        outOfBoundsCount: 0,
        featureCount: 0,
        geometryTypes: [],
        warnings: [
          'Détection automatique impossible pour ce CSV : sélectionnez manuellement les colonnes Champ X et Champ Y ci-dessous.',
        ],
        csvColumns: csvMeta.columns,
        csvXColumn: csvMeta.xColumn,
        csvYColumn: csvMeta.yColumn,
        csvWktColumn: csvMeta.wktColumn,
        csvGeometryMode: csvMeta.geometryMode,
        needsColumnMapping: true,
      },
    };
  }

  if (rawCollection.features.length === 0) {
    if (csvMeta && csvMeta.columns.length > 0) {
      return {
        format,
        baseName,
        collection: { type: 'FeatureCollection', features: [] },
        meta: {
          format,
          baseName,
          detectedCrs: 'EPSG:4326',
          appliedCrs: crsChoice === 'EPSG:32628' ? 'EPSG:32628' : 'EPSG:4326',
          crsSource: 'auto-detected',
          swappedAxes: false,
          outsideSenegal: false,
          outOfBoundsCount: 0,
          featureCount: 0,
          geometryTypes: [],
          warnings: [
            'Aucune coordonnée numérique valide trouvée dans les colonnes choisies. Vérifiez Champ X et Champ Y ci-dessous.',
          ],
          csvColumns: csvMeta.columns,
          csvXColumn: csvMeta.xColumn,
          csvYColumn: csvMeta.yColumn,
          csvWktColumn: csvMeta.wktColumn,
          csvGeometryMode: csvMeta.geometryMode,
          needsColumnMapping: true,
        },
      };
    }
    throw new Error('Aucune géométrie exploitable trouvée dans ce fichier.');
  }

  const { collection, meta } = applyCrsAndSenegalChecks(rawCollection, format, baseName, nativeCrs, crsChoice);
  if (csvMeta) {
    meta.csvColumns = csvMeta.columns;
    meta.csvXColumn = csvMeta.xColumn;
    meta.csvYColumn = csvMeta.yColumn;
    meta.csvWktColumn = csvMeta.wktColumn;
    meta.csvGeometryMode = csvMeta.geometryMode;
    meta.needsColumnMapping = false;
  }
  return { format, baseName, collection, meta };
}
