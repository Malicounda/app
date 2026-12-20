import { describe, expect, it } from '@jest/globals';
import {
  computeGeometryMetrics,
  detectDbfEncoding,
  repairMojibakeString,
} from '../lib/shapefileUtils.js';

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
