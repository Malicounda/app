/**
 * Nettoie récursivement une géométrie ou FeatureCollection GeoJSON avant de la passer
 * à Leaflet (`L.geoJSON`) afin d'éviter tout crash `Cannot read properties of null (reading 'length')`
 * dans `coordsToLatLngs` (ex. anneaux `null`, coordonnées `[null, null]`, NaN ou géométries vides
 * issus de fichiers `.shp`, `.dxf`, `.dwg`, `.gpkg` ou GeoJSON imparfaits).
 */

function isValidPosition(pos: unknown): pos is [number, number, ...number[]] {
  return (
    Array.isArray(pos) &&
    pos.length >= 2 &&
    typeof pos[0] === 'number' &&
    typeof pos[1] === 'number' &&
    Number.isFinite(pos[0]) &&
    Number.isFinite(pos[1])
  );
}

function sanitizeLine(coords: unknown, minPoints: number): number[][] | null {
  if (!Array.isArray(coords)) return null;
  const cleaned: number[][] = [];
  for (const pt of coords) {
    if (isValidPosition(pt)) {
      cleaned.push(pt);
    }
  }
  return cleaned.length >= minPoints ? cleaned : null;
}

function sanitizePolygonRings(rings: unknown): number[][][] | null {
  if (!Array.isArray(rings)) return null;
  const cleanedRings: number[][][] = [];
  for (const ring of rings) {
    const cleaned = sanitizeLine(ring, 3);
    if (cleaned) {
      cleanedRings.push(cleaned);
    }
  }
  return cleanedRings.length > 0 ? cleanedRings : null;
}

export function sanitizeGeoJsonGeometry<T = any>(geometry: T): T | null {
  if (!geometry || typeof geometry !== 'object') return null;
  const geom = geometry as any;
  const type = geom.type;
  if (typeof type !== 'string') return null;

  switch (type) {
    case 'Point': {
      return isValidPosition(geom.coordinates) ? geom : null;
    }
    case 'MultiPoint': {
      const pts = sanitizeLine(geom.coordinates, 1);
      return pts ? ({ ...geom, coordinates: pts } as T) : null;
    }
    case 'LineString': {
      const line = sanitizeLine(geom.coordinates, 2);
      return line ? ({ ...geom, coordinates: line } as T) : null;
    }
    case 'MultiLineString': {
      if (!Array.isArray(geom.coordinates)) return null;
      const lines: number[][][] = [];
      for (const rawLine of geom.coordinates) {
        const line = sanitizeLine(rawLine, 2);
        if (line) lines.push(line);
      }
      return lines.length > 0 ? ({ ...geom, coordinates: lines } as T) : null;
    }
    case 'Polygon': {
      const rings = sanitizePolygonRings(geom.coordinates);
      return rings ? ({ ...geom, coordinates: rings } as T) : null;
    }
    case 'MultiPolygon': {
      if (!Array.isArray(geom.coordinates)) return null;
      const polys: number[][][][] = [];
      for (const rawPoly of geom.coordinates) {
        const rings = sanitizePolygonRings(rawPoly);
        if (rings) polys.push(rings);
      }
      return polys.length > 0 ? ({ ...geom, coordinates: polys } as T) : null;
    }
    case 'GeometryCollection': {
      if (!Array.isArray(geom.geometries)) return null;
      const geoms = geom.geometries
        .map((g: any) => sanitizeGeoJsonGeometry(g))
        .filter((g: any) => g !== null);
      return geoms.length > 0 ? ({ ...geom, geometries: geoms } as T) : null;
    }
    default:
      return null;
  }
}

export function sanitizeFeatureCollectionForLeaflet<T extends { type: string; features?: any[] }>(
  fc: T | null | undefined
): { type: 'FeatureCollection'; features: any[] } {
  if (!fc || !Array.isArray(fc.features)) {
    return { type: 'FeatureCollection', features: [] };
  }
  const features: any[] = [];
  for (const feat of fc.features) {
    if (!feat || typeof feat !== 'object') continue;
    const cleanGeom = sanitizeGeoJsonGeometry(feat.geometry);
    if (!cleanGeom) continue;
    features.push({
      ...feat,
      type: 'Feature',
      geometry: cleanGeom,
    });
  }
  return { type: 'FeatureCollection', features };
}
