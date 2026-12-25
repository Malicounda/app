import proj4 from 'proj4';

function extractFirstCoord(geom: any): number[] | null {
  if (!geom || typeof geom !== 'object') return null;
  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    return geom.coordinates;
  }
  const walk = (arr: any): number[] | null => {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    if (typeof arr[0] === 'number' && typeof arr[1] === 'number') {
      return [arr[0], arr[1]];
    }
    for (const item of arr) {
      const found = walk(item);
      if (found) return found;
    }
    return null;
  };
  return walk(geom.coordinates);
}

// Table inverse Windows-1252 pour les caractères 0x80..0x9F (ex: ‰ -> 0x89 pour réparer Ã‰ -> É)
const WIN1252_UNICODE_TO_BYTE: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85,
  0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a,
  0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92,
  0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c,
  0x017e: 0x9e, 0x0178: 0x9f,
};

const MOJIBAKE_PATTERN =
  /Ã[\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013-\u203A\u2122]|Â[\u00A0-\u00BF]|â€[\u0080-\u00BF\u2013-\u203A\u2122]/;

const EARTH_RADIUS_M = 6371008.8;
const DEG_TO_RAD = Math.PI / 180;

/**
 * Répare une chaîne UTF-8 qui a été décodée à tort en Windows-1252 / Latin-1
 * (ex: "PÃ©rimetre" -> "Périmetre", "RÃ‰SERVE" -> "RÉSERVE").
 */
export function repairMojibakeString(input: string): string {
  if (!input || !MOJIBAKE_PATTERN.test(input)) return input;
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code <= 0xff) {
      bytes.push(code);
    } else if (WIN1252_UNICODE_TO_BYTE[code] !== undefined) {
      bytes.push(WIN1252_UNICODE_TO_BYTE[code]);
    } else {
      return input;
    }
  }
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
    if (decoded && !decoded.includes('\uFFFD')) {
      return decoded;
    }
  } catch {
    // Séquence non UTF-8 : conserver l'original
  }
  return input;
}

/**
 * Détecte de manière fiable l'encodage d'un fichier .dbf :
 * 1. Utilise le fichier .cpg s'il est fourni (ex: UTF-8, ISO-8859-1, CP1252)
 * 2. Sinon teste la validité UTF-8 stricte du contenu binaire .dbf (QGIS exporte en UTF-8)
 * 3. Repli sûr sur windows-1252 pour les anciens shapefiles ArcGIS / MapInfo
 */
export function detectDbfEncoding(dbfBuffer: Buffer, cpgBuffer?: Buffer): string {
  if (cpgBuffer && cpgBuffer.length > 0) {
    const rawCpg = cpgBuffer.toString('utf8').replace(/^\uFEFF/, '').trim().toUpperCase();
    let candidate = '';
    if (/UTF[\s_-]?8|65001/.test(rawCpg)) candidate = 'utf-8';
    else if (/8859[\s_-]?15|LATIN[\s_-]?9/.test(rawCpg)) candidate = 'iso-8859-15';
    else if (/8859[\s_-]?1|LATIN[\s_-]?1/.test(rawCpg)) candidate = 'iso-8859-1';
    else if (/1252|ANSI/.test(rawCpg)) candidate = 'windows-1252';
    else if (rawCpg) candidate = rawCpg.toLowerCase();

    if (candidate) {
      try {
        new TextDecoder(candidate);
        return candidate;
      } catch {
        // Fallback auto-détection
      }
    }
  }

  if (!dbfBuffer || dbfBuffer.length < 32) return 'utf-8';

  const headerLen = Math.min(dbfBuffer.readUInt16LE(8), dbfBuffer.length);
  const fieldsSlice = dbfBuffer.subarray(32, Math.max(32, headerLen));
  const recordsSlice = dbfBuffer.subarray(Math.max(32, headerLen));

  let hasHighByte = false;
  for (let i = 0; i < recordsSlice.length; i++) {
    if (recordsSlice[i] >= 0x80) {
      hasHighByte = true;
      break;
    }
  }
  if (!hasHighByte) {
    for (let i = 0; i < fieldsSlice.length; i++) {
      if (fieldsSlice[i] >= 0x80) {
        hasHighByte = true;
        break;
      }
    }
  }

  if (!hasHighByte) return 'utf-8';

  try {
    const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
    strictUtf8.decode(fieldsSlice);
    strictUtf8.decode(recordsSlice);
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

export function cleanFeatureProperties(props: Record<string, any> | undefined): Record<string, any> {
  if (!props || typeof props !== 'object') return {};
  const cleaned: Record<string, any> = {};
  for (const [rawKey, rawVal] of Object.entries(props)) {
    const cleanKey = repairMojibakeString(rawKey).trim();
    const cleanVal =
      typeof rawVal === 'string'
        ? repairMojibakeString(rawVal).replace(/\u0000/g, '').trim()
        : rawVal;
    cleaned[cleanKey] = cleanVal;
  }
  return cleaned;
}

export function normalizeRingCoords(ring: number[][]): number[][] {
  const pts = (Array.isArray(ring) ? ring : [])
    .filter((c) => Array.isArray(c) && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])))
    .map((c) => [Number(c[0]), Number(c[1])]);
  if (pts.length >= 3) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      pts.push([first[0], first[1]]);
    }
  }
  return pts;
}

function ringShoelaceArea(ring: number[][]): number {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const x1 = Number(ring[i][0]);
    const y1 = Number(ring[i][1]);
    const x2 = Number(ring[i + 1][0]);
    const y2 = Number(ring[i + 1][1]);
    if (Number.isFinite(x1) && Number.isFinite(y1) && Number.isFinite(x2) && Number.isFinite(y2)) {
      sum += x1 * y2 - x2 * y1;
    }
  }
  return Math.abs(sum) / 2;
}

function ringPlanarPerimeter(ring: number[][]): number {
  if (!Array.isArray(ring) || ring.length < 2) return 0;
  let perim = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const dx = Number(ring[i + 1][0]) - Number(ring[i][0]);
    const dy = Number(ring[i + 1][1]) - Number(ring[i][1]);
    if (Number.isFinite(dx) && Number.isFinite(dy)) {
      perim += Math.hypot(dx, dy);
    }
  }
  return perim;
}

function ringSphericalAreaM2(ring: number[][]): number {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const lon1 = Number(ring[i][0]) * DEG_TO_RAD;
    const lat1 = Number(ring[i][1]) * DEG_TO_RAD;
    const lon2 = Number(ring[i + 1][0]) * DEG_TO_RAD;
    const lat2 = Number(ring[i + 1][1]) * DEG_TO_RAD;
    if (Number.isFinite(lon1) && Number.isFinite(lat1) && Number.isFinite(lon2) && Number.isFinite(lat2)) {
      total += (lon2 - lon1) * (2 + Math.sin(lat1) + Math.sin(lat2));
    }
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

function ringHaversinePerimeterM(ring: number[][]): number {
  if (!Array.isArray(ring) || ring.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const lon1 = Number(ring[i][0]) * DEG_TO_RAD;
    const lat1 = Number(ring[i][1]) * DEG_TO_RAD;
    const lon2 = Number(ring[i + 1][0]) * DEG_TO_RAD;
    const lat2 = Number(ring[i + 1][1]) * DEG_TO_RAD;
    const dLat = lat2 - lat1;
    const dLon = lon2 - lon1;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    total += 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  }
  return total;
}

// Définir les projections utiles pour les calculs géométriques autonomes
proj4.defs('EPSG:32628', '+proj=utm +zone=28 +datum=WGS84 +units=m +no_defs');
proj4.defs('EPSG:32629', '+proj=utm +zone=29 +datum=WGS84 +units=m +no_defs');
proj4.defs('EPSG:4326', '+proj=longlat +datum=WGS84 +no_defs');
proj4.defs('EPSG:3857', '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs');

export function reprojectGeometry(geometry: any, fromProj: string, toProj: string): any {
  if (!geometry) return geometry;
  const reprojectCoord = (coord: number[]) => {
    const [x, y] = proj4(fromProj, toProj, [Number(coord[0]), Number(coord[1])]);
    return [x, y];
  };

  if (geometry.type === 'Point') {
    return { type: 'Point', coordinates: reprojectCoord(geometry.coordinates) };
  }
  if (geometry.type === 'LineString' || geometry.type === 'MultiPoint') {
    return { type: geometry.type, coordinates: (geometry.coordinates || []).map(reprojectCoord) };
  }
  if (geometry.type === 'MultiLineString') {
    return {
      type: 'MultiLineString',
      coordinates: (geometry.coordinates || []).map((line: number[][]) => line.map(reprojectCoord)),
    };
  }
  if (geometry.type === 'Polygon') {
    return {
      type: 'Polygon',
      coordinates: geometry.coordinates.map((ring: number[][]) => ring.map(reprojectCoord)),
    };
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geometry.coordinates.map((polygon: number[][][]) =>
        polygon.map((ring: number[][]) => ring.map(reprojectCoord))
      ),
    };
  }
  if (geometry.type === 'GeometryCollection' && Array.isArray(geometry.geometries)) {
    return {
      type: 'GeometryCollection',
      geometries: geometry.geometries.map((g: any) => reprojectGeometry(g, fromProj, toProj)),
    };
  }
  return geometry;
}

/**
 * Calcule la superficie (Ha) et le périmètre (m) réels d'une géométrie.
 * Utilise la projection métrique EPSG:32628 (cohérente avec PostGIS SCODI) sur la bande UTM 28N,
 * et un calcul géodésique sphérique WGS84 pour les géométries hors bande UTM 28N.
 */
export function computeGeometryMetrics(
  geometry: any,
  sourceProj: string
): { geomType: string; surfaceHa: number | null; perimeterM: number | null } {
  const geomType = String(geometry?.type || 'Unknown');
  if (!geometry) return { geomType, surfaceHa: null, perimeterM: null };
  if (geomType === 'Point' || geomType === 'MultiPoint') {
    return { geomType, surfaceHa: null, perimeterM: null };
  }

  try {
    const geom4326 = sourceProj === 'EPSG:4326' ? geometry : reprojectGeometry(geometry, sourceProj, 'EPSG:4326');
    const first = extractFirstCoord(geom4326);
    const useUtm28 = Boolean(first && first[0] >= -24 && first[0] <= -6 && first[1] >= 4 && first[1] <= 26);

    const calcGeom = useUtm28
      ? sourceProj === 'EPSG:32628'
        ? geometry
        : reprojectGeometry(geometry, sourceProj, 'EPSG:32628')
      : geom4326;

    const areaFn = useUtm28 ? ringShoelaceArea : ringSphericalAreaM2;
    const perimFn = useUtm28 ? ringPlanarPerimeter : ringHaversinePerimeterM;

    if (geomType === 'LineString') {
      const len = perimFn(calcGeom.coordinates || []);
      return { geomType, surfaceHa: null, perimeterM: Number(len.toFixed(2)) };
    }
    if (geomType === 'MultiLineString') {
      const len = (calcGeom.coordinates || []).reduce((acc: number, line: number[][]) => acc + perimFn(line), 0);
      return { geomType, surfaceHa: null, perimeterM: Number(len.toFixed(2)) };
    }

    const measurePolygon = (rings: number[][][]) => {
      if (!Array.isArray(rings) || rings.length === 0) return { area: 0, perim: 0 };
      const normalized = rings.map((r) => normalizeRingCoords(r)).filter((r) => r.length >= 4);
      if (normalized.length === 0) return { area: 0, perim: 0 };
      let area = areaFn(normalized[0]);
      let perim = perimFn(normalized[0]);
      for (let i = 1; i < normalized.length; i++) {
        area = Math.max(0, area - areaFn(normalized[i]));
        perim += perimFn(normalized[i]);
      }
      return { area, perim };
    };

    let totalAreaM2 = 0;
    let totalPerimM = 0;

    if (geomType === 'Polygon') {
      const m = measurePolygon(calcGeom.coordinates || []);
      totalAreaM2 = m.area;
      totalPerimM = m.perim;
    } else if (geomType === 'MultiPolygon') {
      for (const poly of calcGeom.coordinates || []) {
        const m = measurePolygon(poly || []);
        totalAreaM2 += m.area;
        totalPerimM += m.perim;
      }
    } else {
      return { geomType, surfaceHa: null, perimeterM: null };
    }

    return {
      geomType,
      surfaceHa: Number((totalAreaM2 / 10000).toFixed(3)),
      perimeterM: Number(totalPerimM.toFixed(2)),
    };
  } catch {
    return { geomType, surfaceHa: null, perimeterM: null };
  }
}
