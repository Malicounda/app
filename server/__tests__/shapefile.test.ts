import { describe, expect, it } from '@jest/globals';
import {
  computeGeometryMetrics,
  detectDbfEncoding,
  repairMojibakeString,
} from '../lib/shapefileUtils.js';
import { parseDxfText, parseSigUpload } from '../lib/sigFileParser.js';

function makeMockDbfBuffer(recordBytes: Buffer): Buffer {
  const header = Buffer.alloc(64, 0);
  // Header length at offset 8 (uint16 LE) = 64
  header.writeUInt16LE(64, 8);
  return Buffer.concat([header, recordBytes]);
}

describe('Shapefile DBF encoding & geometry metrics', () => {
  it('repare le mojibake UTF-8 lu en Windows-1252 (ex: Retba, Réserve, Thiès)', () => {
    expect(repairMojibakeString('PÃ©rimetre de reboisement de Retba')).toBe(
      'Périmetre de reboisement de Retba'
    );
    expect(repairMojibakeString('RÃ‰SERVE DE FAUNE')).toBe('RÉSERVE DE FAUNE');
    expect(repairMojibakeString('ForÃªt ClassÃ©e de ThiÃ¨s')).toBe('Forêt Classée de Thiès');
    // Chaîne UTF-8 déjà propre : inchangée
    expect(repairMojibakeString('Périmètre de reboisement de Retba')).toBe(
      'Périmètre de reboisement de Retba'
    );
  });

  it('detecte UTF-8 ou Windows-1252 depuis .cpg ou depuis le binaire .dbf', () => {
    const utf8Dbf = makeMockDbfBuffer(Buffer.from('Périmètre de Retba', 'utf8'));
    const win1252Dbf = makeMockDbfBuffer(Buffer.from([0x50, 0xe9, 0x72, 0x69, 0x6d, 0xe8, 0x74, 0x72, 0x65]));

    expect(detectDbfEncoding(utf8Dbf)).toBe('utf-8');
    expect(detectDbfEncoding(win1252Dbf)).toBe('windows-1252');
    expect(detectDbfEncoding(win1252Dbf, Buffer.from('UTF-8\n', 'utf8'))).toBe('utf-8');
    expect(detectDbfEncoding(utf8Dbf, Buffer.from('ISO-8859-1', 'utf8'))).toBe('iso-8859-1');
  });

  it('calcule exactement la superficie (Ha) et le perimetre (m) en EPSG:32628', () => {
    // Carré de 1000m x 1000m à Dakar (UTM 28N) = 1 000 000 m² = 100 Ha, périmètre = 4000 m
    const squareUtm = {
      type: 'Polygon',
      coordinates: [
        [
          [240000, 1630000],
          [241000, 1630000],
          [241000, 1631000],
          [240000, 1631000],
          [240000, 1630000],
        ],
      ],
    };
    const m = computeGeometryMetrics(squareUtm, 'EPSG:32628');
    expect(m.geomType).toBe('Polygon');
    expect(m.surfaceHa).toBe(100);
    expect(m.perimeterM).toBe(4000);

    // Carré avec un trou central de 200m x 200m (4 Ha) -> surface nette = 96 Ha, périmètre = 4800 m
    const squareWithHole = {
      type: 'Polygon',
      coordinates: [
        squareUtm.coordinates[0],
        [
          [240400, 1630400],
          [240600, 1630400],
          [240600, 1630600],
          [240400, 1630600],
          [240400, 1630400],
        ],
      ],
    };
    const mh = computeGeometryMetrics(squareWithHole, 'EPSG:32628');
    expect(mh.surfaceHa).toBe(96);
    expect(mh.perimeterM).toBe(4800);
  });
});

describe('DXF/DWG AutoCAD parser (BLOCKS/INSERT, HATCH, Paper Space et calage Sénégal)', () => {
  it('deplie recursivement BLOCKS + INSERT (translation, echelle, rotation 90 degres) et extrait HATCH en ignorant Paper Space', () => {
    const dxf = [
      '0', 'SECTION',
      '2', 'HEADER',
      '9', '$INSUNITS',
      '70', '6',
      '0', 'ENDSEC',
      '0', 'SECTION',
      '2', 'BLOCKS',
      '0', 'BLOCK',
      '2', 'BATIMENT_A',
      '10', '0',
      '20', '0',
      '0', 'LINE',
      '8', '0',
      '10', '0',
      '20', '0',
      '11', '10',
      '21', '0',
      '0', 'ENDBLK',
      '0', 'ENDSEC',
      '0', 'SECTION',
      '2', 'ENTITIES',
      // INSERT à (100, 200), scale (2, 1), rotation 90° -> segment (100,200) -> (100,220)
      '0', 'INSERT',
      '8', 'PARCELLES',
      '2', 'BATIMENT_A',
      '10', '100',
      '20', '200',
      '41', '2',
      '42', '1',
      '50', '90',
      // HATCH polyligne fermée
      '0', 'HATCH',
      '8', 'ZONES_BOISEES',
      '91', '1',
      '92', '2',
      '72', '0',
      '73', '1',
      '93', '4',
      '10', '0', '20', '0',
      '10', '50', '20', '0',
      '10', '50', '20', '50',
      '10', '0', '20', '50',
      // Entité Paper Space (67=1) : doit être ignorée puisque Model Space est non vide
      '0', 'LINE',
      '8', 'CARTOUCHE',
      '67', '1',
      '10', '0', '20', '0',
      '11', '9999', '21', '9999',
      '0', 'ENDSEC',
      '0', 'EOF',
    ].join('\n');

    const col = parseDxfText(dxf);
    expect(col.features).toHaveLength(2);

    const insertedLine = col.features.find((f) => f.properties.calque === 'PARCELLES');
    expect(insertedLine?.geometry.type).toBe('LineString');
    expect(insertedLine?.geometry.coordinates[0][0]).toBeCloseTo(100, 4);
    expect(insertedLine?.geometry.coordinates[0][1]).toBeCloseTo(200, 4);
    expect(insertedLine?.geometry.coordinates[1][0]).toBeCloseTo(100, 4);
    expect(insertedLine?.geometry.coordinates[1][1]).toBeCloseTo(220, 4);

    const hatchPoly = col.features.find((f) => f.properties.calque === 'ZONES_BOISEES');
    expect(hatchPoly?.geometry.type).toBe('Polygon');
    expect(col.features.some((f) => f.properties.calque === 'CARTOUCHE')).toBe(false);
  });

  it('detecte un plan AutoCAD local (type X=113600..115030, Y=210466..211446) et le cale exactement sur le Senegal via cadGeoref', async () => {
    const localDxf = [
      '0', 'SECTION',
      '2', 'ENTITIES',
      '0', 'LWPOLYLINE',
      '8', 'P-6E306617',
      '70', '1',
      '10', '113600', '20', '210466',
      '10', '115030', '20', '210466',
      '10', '115030', '20', '211446',
      '10', '113600', '20', '211446',
      '0', 'ENDSEC',
      '0', 'EOF',
    ].join('\n');

    // 1. Sans calage : détecté comme plan CAD local (isLocalCad=true) avec ses bornes brutes
    const localParsed = await parseSigUpload(
      { file: { originalname: 'new layout 72.dxf', buffer: Buffer.from(localDxf, 'utf8') } },
      'auto'
    );
    expect(localParsed.meta.isLocalCad).toBe(true);
    expect(localParsed.meta.outsideSenegal).toBe(true);
    expect(localParsed.meta.cadLocalBounds?.width).toBeCloseTo(1430, 1);
    expect(localParsed.meta.cadLocalBounds?.height).toBeCloseTo(980, 1);

    // 2. Avec calage sur Dakar (14.7167, -17.4677) en mètres (unitMeters=1) : 100% dans le Sénégal !
    const calibrated = await parseSigUpload(
      { file: { originalname: 'new layout 72.dxf', buffer: Buffer.from(localDxf, 'utf8') } },
      'auto',
      {
        cadGeoref: {
          anchorLat: 14.7167,
          anchorLon: -17.4677,
          unitMeters: 1,
          rotationDeg: 0,
        },
      }
    );
    expect(calibrated.meta.cadGeorefApplied).toBe(true);
    expect(calibrated.meta.isLocalCad).toBe(false);
    expect(calibrated.meta.outsideSenegal).toBe(false);
    expect(calibrated.meta.outOfBoundsCount).toBe(0);
    const ring = calibrated.collection.features[0]?.geometry?.coordinates?.[0] || [];
    expect(ring.length).toBeGreaterThanOrEqual(4);
    expect(ring[0][0]).toBeGreaterThan(-17.5);
    expect(ring[0][0]).toBeLessThan(-17.4);
    expect(ring[0][1]).toBeGreaterThan(14.7);
    expect(ring[0][1]).toBeLessThan(14.74);
  });
});
