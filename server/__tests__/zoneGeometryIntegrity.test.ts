import { jest } from '@jest/globals';

jest.unstable_mockModule('../db.js', () => ({
  db: { execute: jest.fn() },
  pg: null,
}));

const {
  detectShapefileProjection,
  extractFirstCoordFromGeometry,
  normalizeGeoName,
} = await import('../lib/zoneGeometryIntegrity.js');

describe('zoneGeometryIntegrity - projection detection & canonical geo names', () => {
  test('détecte UTM Zone 28N dans un .prj ESRI avec underscores (WGS_1984_UTM_Zone_28N)', () => {
    const esriPrj =
      'PROJCS["WGS_1984_UTM_Zone_28N",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]]]]';
    expect(detectShapefileProjection(esriPrj, [385412.5, 1564210.2])).toBe('EPSG:32628');
  });

  test('corrige un .prj WGS84 erroné si les coordonnées réelles sont en mètres UTM 28N (cas KOLORE)', () => {
    const misleadingPrj = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"]]';
    expect(detectShapefileProjection(misleadingPrj, [415000, 1560000])).toBe('EPSG:32628');
  });

  test('détecte Web Mercator (EPSG:3857) si coordonnées hors bornes UTM Sénégal', () => {
    expect(detectShapefileProjection(null, [-1780000, 1650000])).toBe('EPSG:3857');
  });

  test('conserve EPSG:4326 pour des coordonnées degrés Sénégal valides', () => {
    expect(detectShapefileProjection(null, [-16.07, 14.15])).toBe('EPSG:4326');
  });

  test('extractFirstCoordFromGeometry extrait un sommet de Polygon et MultiPolygon', () => {
    expect(
      extractFirstCoordFromGeometry({
        type: 'MultiPolygon',
        coordinates: [[[[410000, 1550000], [412000, 1550000]]]],
      })
    ).toEqual([410000, 1550000]);
  });

  test('normalizeGeoName unifie tirets, espaces, casse et accents (SAINT-LOUIS vs SAINT LOUIS)', () => {
    expect(normalizeGeoName('SAINT-LOUIS')).toBe(normalizeGeoName('SAINT LOUIS'));
    expect(normalizeGeoName('Saint_Louis')).toBe(normalizeGeoName('SAINT-LOUIS'));
    expect(normalizeGeoName('Thiès')).toBe(normalizeGeoName('THIES'));
    expect(normalizeGeoName('Kédougou')).toBe(normalizeGeoName('KEDOUGOU'));
  });
});
