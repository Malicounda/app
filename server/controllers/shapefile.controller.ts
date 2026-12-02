import { sql } from 'drizzle-orm';
import { Request, Response } from 'express';
import proj4 from 'proj4';
import shapefile from 'shapefile';
import { db } from '../db.js';

// Définir les projections
proj4.defs('EPSG:32628', '+proj=utm +zone=28 +datum=WGS84 +units=m +no_defs');
proj4.defs('EPSG:4326', '+proj=longlat +datum=WGS84 +no_defs');
proj4.defs('EPSG:3857', '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs');

interface ShapefileFiles {
  shp?: Express.Multer.File[];
  shx?: Express.Multer.File[];
  dbf?: Express.Multer.File[];
  prj?: Express.Multer.File[];
}

function getPropertyCaseInsensitive(properties: Record<string, any> | undefined, candidates: string[]): any {
  if (!properties || typeof properties !== 'object') return undefined;
  const entries = Object.entries(properties);
  for (const key of candidates) {
    const exact = properties[key];
    if (exact !== undefined && exact !== null && String(exact).trim() !== '') return exact;
    const lowerKey = key.toLowerCase();
    const match = entries.find(([k, v]) => k.toLowerCase() === lowerKey && v !== undefined && v !== null && String(v).trim() !== '');
    if (match) return match[1];
  }
  return undefined;
}

function extractFeatureName(
  properties: Record<string, any> | undefined,
  priorityKeys: string[],
  fallbackLayerName: string,
  entityLabel: string,
  index: number,
): string {
  const fromProps = getPropertyCaseInsensitive(properties, [
    ...priorityKeys,
    'nom',
    'name',
    'libelle',
    'label',
    'title',
    'designation',
  ]);
  if (fromProps !== undefined && fromProps !== null) {
    const str = String(fromProps).trim();
    if (str.length > 0) return str;
  }
  const safeLayer = String(fallbackLayerName || '').trim();
  return safeLayer || `${entityLabel} ${index + 1}`;
}

function normalizeRingCoords(ring: number[][]): number[][] {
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

// Fonction pour calculer le centroïde d'une géométrie
function calculateCentroid(geometry: any): { lat: number; lon: number } {
  if (!geometry) return { lat: 0, lon: 0 };

  if (geometry.type === 'Point') {
    return { lon: Number(geometry.coordinates[0]), lat: Number(geometry.coordinates[1]) };
  }

  if (geometry.type === 'LineString' || geometry.type === 'MultiPoint') {
    const coords = (geometry.coordinates || []).filter((c: any) => Array.isArray(c) && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])));
    if (!coords.length) return { lat: 0, lon: 0 };
    const sum = coords.reduce((acc: [number, number], c: number[]) => [acc[0] + Number(c[0]), acc[1] + Number(c[1])], [0, 0]);
    return { lon: sum[0] / coords.length, lat: sum[1] / coords.length };
  }

  if (geometry.type === 'MultiLineString') {
    const allCoords = (geometry.coordinates || []).flat().filter((c: any) => Array.isArray(c) && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])));
    if (!allCoords.length) return { lat: 0, lon: 0 };
    const sum = allCoords.reduce((acc: [number, number], c: number[]) => [acc[0] + Number(c[0]), acc[1] + Number(c[1])], [0, 0]);
    return { lon: sum[0] / allCoords.length, lat: sum[1] / allCoords.length };
  }

  if (geometry.type === 'Polygon') {
    const coords = (geometry.coordinates?.[0] || []).filter((c: any) => Array.isArray(c) && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])));
    if (!coords.length) return { lat: 0, lon: 0 };
    let sumLat = 0, sumLon = 0;
    coords.forEach((coord: number[]) => {
      sumLon += Number(coord[0]);
      sumLat += Number(coord[1]);
    });
    return {
      lon: sumLon / coords.length,
      lat: sumLat / coords.length
    };
  }

  if (geometry.type === 'MultiPolygon') {
    const allCoords: number[][] = [];
    (geometry.coordinates || []).forEach((polygon: number[][][]) => {
      (polygon?.[0] || []).forEach((coord: number[]) => {
        if (Array.isArray(coord) && Number.isFinite(Number(coord[0])) && Number.isFinite(Number(coord[1]))) {
          allCoords.push(coord);
        }
      });
    });
    if (!allCoords.length) return { lat: 0, lon: 0 };
    let sumLat = 0, sumLon = 0;
    allCoords.forEach(coord => {
      sumLon += Number(coord[0]);
      sumLat += Number(coord[1]);
    });
    return {
      lon: sumLon / allCoords.length,
      lat: sumLat / allCoords.length
    };
  }

  return { lat: 0, lon: 0 };
}

// Fonction pour convertir une géométrie en WKT (Well-Known Text)
function geometryToWKT(geometry: any): string {
  if (!geometry || !geometry.type) {
    throw new Error('Géométrie manquante');
  }

  if (geometry.type === 'Point') {
    return `POINT(${Number(geometry.coordinates[0])} ${Number(geometry.coordinates[1])})`;
  }

  if (geometry.type === 'LineString') {
    const pts = (geometry.coordinates || [])
      .filter((c: any) => Array.isArray(c) && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])))
      .map((c: number[]) => `${Number(c[0])} ${Number(c[1])}`);
    if (pts.length < 2) throw new Error('LineString invalide (< 2 points)');
    return `LINESTRING(${pts.join(', ')})`;
  }

  if (geometry.type === 'MultiLineString') {
    const lines = (geometry.coordinates || [])
      .map((line: number[][]) => {
        const pts = (line || [])
          .filter((c: any) => Array.isArray(c) && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])))
          .map((c: number[]) => `${Number(c[0])} ${Number(c[1])}`);
        return pts.length >= 2 ? `(${pts.join(', ')})` : null;
      })
      .filter(Boolean);
    if (!lines.length) throw new Error('MultiLineString vide');
    return `MULTILINESTRING(${lines.join(', ')})`;
  }

  if (geometry.type === 'Polygon') {
    const rings = (geometry.coordinates || [])
      .map((ring: number[][]) => normalizeRingCoords(ring))
      .filter((ring: number[][]) => ring.length >= 4)
      .map((ring: number[][]) => {
        const coords = ring.map((coord: number[]) => `${coord[0]} ${coord[1]}`).join(', ');
        return `(${coords})`;
      });
    if (!rings.length) throw new Error('Polygon sans anneau valide');
    return `POLYGON(${rings.join(', ')})`;
  }

  if (geometry.type === 'MultiPolygon') {
    const polygons = (geometry.coordinates || [])
      .map((polygon: number[][][]) => {
        const rings = (polygon || [])
          .map((ring: number[][]) => normalizeRingCoords(ring))
          .filter((ring: number[][]) => ring.length >= 4)
          .map((ring: number[][]) => {
            const coords = ring.map((coord: number[]) => `${coord[0]} ${coord[1]}`).join(', ');
            return `(${coords})`;
          });
        return rings.length > 0 ? `(${rings.join(', ')})` : null;
      })
      .filter(Boolean);
    if (!polygons.length) throw new Error('MultiPolygon sans anneau valide');
    return `MULTIPOLYGON(${polygons.join(', ')})`;
  }

  throw new Error(`Type de géométrie non supporté: ${geometry.type}`);
}

// Fonction pour reprojeter une géométrie
function reprojectGeometry(geometry: any, fromProj: string, toProj: string): any {
  if (!geometry) return geometry;
  const reprojectCoord = (coord: number[]) => {
    const [x, y] = proj4(fromProj, toProj, [Number(coord[0]), Number(coord[1])]);
    return [x, y];
  };

  if (geometry.type === 'Point') {
    return {
      type: 'Point',
      coordinates: reprojectCoord(geometry.coordinates)
    };
  }

  if (geometry.type === 'LineString' || geometry.type === 'MultiPoint') {
    return {
      type: geometry.type,
      coordinates: (geometry.coordinates || []).map(reprojectCoord)
    };
  }

  if (geometry.type === 'MultiLineString') {
    return {
      type: 'MultiLineString',
      coordinates: (geometry.coordinates || []).map((line: number[][]) => line.map(reprojectCoord))
    };
  }

  if (geometry.type === 'Polygon') {
    return {
      type: 'Polygon',
      coordinates: geometry.coordinates.map((ring: number[][]) =>
        ring.map(reprojectCoord)
      )
    };
  }

  if (geometry.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geometry.coordinates.map((polygon: number[][][]) =>
        polygon.map((ring: number[][]) => ring.map(reprojectCoord))
      )
    };
  }

  return geometry;
}

// Heuristique: deviner la projection source (4326 vs 32628 vs 3857) à partir des coordonnées
function guessSourceProjFromGeometry(geometry: any): 'EPSG:4326' | 'EPSG:32628' | 'EPSG:3857' | null {
  try {
    const collectOne = (g: any): number[] | null => {
      if (!g) return null;
      if (g.type === 'Point') return g.coordinates as number[];
      if ((g.type === 'LineString' || g.type === 'MultiPoint') && Array.isArray(g.coordinates) && g.coordinates[0]) return g.coordinates[0];
      if ((g.type === 'Polygon' || g.type === 'MultiLineString') && Array.isArray(g.coordinates) && g.coordinates[0]?.[0]) return g.coordinates[0][0];
      if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates) && g.coordinates[0]?.[0]?.[0]) return g.coordinates[0][0][0];
      return null;
    };
    const c = collectOne(geometry);
    if (!c || !Array.isArray(c) || c.length < 2) return null;
    const x = Number(c[0]);
    const y = Number(c[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < -100000 && y > 100000) {
      return 'EPSG:3857';
    }
    // Si valeurs typiques UTM 28N (mètres): x ~ [200000..800000], y ~ [1300000..2000000]
    if (x > 100000 && y > 100000) {
      return 'EPSG:32628';
    }
    // Si valeurs typiques degrés: x in [-180..180], y in [-90..90]
    if (Math.abs(x) <= 180 && Math.abs(y) <= 90) {
      return 'EPSG:4326';
    }
    return null;
  } catch {
    return null;
  }
}

const VALID_TABLES = [
  'regions',
  'departements',
  'communes',
  'arrondissements',
  'protected_zones',
  'eco_geographie_zones',
  'zones',
] as const;

type DestTable = (typeof VALID_TABLES)[number];

interface TargetFieldSpec {
  key: string;
  label: string;
  required: boolean;
  hint: string;
  aliases: string[];
}

const TABLE_TARGET_FIELDS: Record<DestTable, TargetFieldSpec[]> = {
  regions: [
    {
      key: 'nom',
      label: 'Nom de la région',
      required: true,
      hint: 'Nom spécifique de chaque région (ex: Saint-Louis, Dakar...)',
      aliases: ['NOM_REG', 'NOM_REGION', 'REGION', 'REG', 'NAME_1', 'ADM1_FR', 'ADM1_EN', 'ADM1_NAME', 'nom', 'name', 'libelle', 'label', 'title', 'designation'],
    },
    {
      key: 'code',
      label: 'Code région',
      required: false,
      hint: 'Code unique (ex: SN-SL, REG-01). Peut être auto-généré si absent.',
      aliases: ['CODE', 'CODE_REG', 'REGION_CODE', 'ADM1_PCODE', 'ISO', 'HASC_1', 'ID_1', 'COD_REG'],
    },
    {
      key: 'pays',
      label: 'Pays',
      required: false,
      hint: 'Nom du pays (ex: Sénégal, Côte d\'Ivoire...). Utile pour le multi-pays.',
      aliases: ['PAYS', 'COUNTRY', 'ADM0_FR', 'ADM0_EN', 'NAME_0', 'NATION', 'CNTRY'],
    },
  ],
  departements: [
    {
      key: 'nom',
      label: 'Nom du département',
      required: true,
      hint: 'Nom spécifique de chaque département (ex: Dagana, Podor...)',
      aliases: ['NOM_DEPT', 'NOM_DEP', 'DEPARTEMENT', 'DEPT', 'NAME_2', 'ADM2_FR', 'ADM2_EN', 'ADM2_NAME', 'nom', 'name', 'libelle', 'label'],
    },
    {
      key: 'code',
      label: 'Code département',
      required: false,
      hint: 'Code unique du département. Peut être auto-généré si absent.',
      aliases: ['CODE', 'CODE_DEP', 'CODE_DEPT', 'ADM2_PCODE', 'ID_2', 'COD_DEP'],
    },
    {
      key: 'region',
      label: 'Région parente',
      required: false,
      hint: 'Nom de la région. Détectée automatiquement par PostGIS si absente.',
      aliases: ['REGION', 'NOM_REG', 'NOM_REGION', 'ADM1_FR', 'NAME_1', 'REG'],
    },
    {
      key: 'pays',
      label: 'Pays',
      required: false,
      hint: 'Nom du pays (ex: Sénégal).',
      aliases: ['PAYS', 'COUNTRY', 'ADM0_FR', 'NAME_0'],
    },
  ],
  communes: [
    {
      key: 'nom',
      label: 'Nom de la commune',
      required: true,
      hint: 'Nom spécifique de chaque commune',
      aliases: ['CCRCA', 'NOM_COM', 'COMMUNE', 'COM', 'NAME_3', 'NAME_4', 'ADM3_FR', 'ADM4_FR', 'nom', 'name', 'libelle'],
    },
    {
      key: 'code',
      label: 'Code commune',
      required: false,
      hint: 'Code unique de la commune.',
      aliases: ['CODE', 'CODE_COM', 'ADM3_PCODE', 'ADM4_PCODE', 'COD_COM'],
    },
    {
      key: 'region',
      label: 'Région',
      required: false,
      hint: 'Détectée automatiquement par PostGIS si absente.',
      aliases: ['REGION', 'NOM_REG', 'ADM1_FR', 'NAME_1'],
    },
    {
      key: 'departement',
      label: 'Département',
      required: false,
      hint: 'Détecté automatiquement par PostGIS si absent.',
      aliases: ['DEPARTEMENT', 'NOM_DEPT', 'ADM2_FR', 'NAME_2'],
    },
    {
      key: 'arrondissement',
      label: 'Arrondissement',
      required: false,
      hint: 'Arrondissement parent (optionnel).',
      aliases: ['ARRONDISSEMENT', 'NOM_ARR', 'ARROND', 'CAV'],
    },
  ],
  arrondissements: [
    {
      key: 'nom',
      label: 'Nom de l\'arrondissement',
      required: true,
      hint: 'Nom spécifique de chaque arrondissement',
      aliases: ['NOM_ARR', 'ARROND', 'ARRONDISSEMENT', 'CAV', 'NAME_3', 'ADM3_FR', 'nom', 'name', 'libelle'],
    },
    {
      key: 'code',
      label: 'Code arrondissement',
      required: false,
      hint: 'Code unique de l\'arrondissement.',
      aliases: ['CODE', 'CODE_ARR', 'ADM3_PCODE', 'COD_ARR'],
    },
    {
      key: 'region',
      label: 'Région',
      required: false,
      hint: 'Détectée automatiquement par PostGIS si absente.',
      aliases: ['REGION', 'NOM_REG', 'ADM1_FR', 'NAME_1'],
    },
    {
      key: 'departement',
      label: 'Département',
      required: false,
      hint: 'Détecté automatiquement par PostGIS si absent.',
      aliases: ['DEPARTEMENT', 'NOM_DEPT', 'ADM2_FR', 'NAME_2'],
    },
  ],
  zones: [
    {
      key: 'name',
      label: 'Nom de la zone',
      required: true,
      hint: 'Nom de la zone amodiée, ZIC, etc.',
      aliases: ['NOM_ZIC', 'ZIC', 'NOM_ZONE', 'ZONE', 'AMODIEE', 'nom', 'name', 'libelle', 'designation'],
    },
    {
      key: 'region',
      label: 'Région',
      required: false,
      hint: 'Détectée automatiquement par PostGIS si absente.',
      aliases: ['region', 'NOM_REG', 'REG', 'ADM1_FR'],
    },
    {
      key: 'departement',
      label: 'Département',
      required: false,
      hint: 'Détecté automatiquement par PostGIS si absent.',
      aliases: ['departement', 'NOM_DEPT', 'DEPT', 'ADM2_FR'],
    },
    {
      key: 'commune',
      label: 'Commune',
      required: false,
      hint: 'Commune associée (optionnel).',
      aliases: ['commune', 'NOM_COM', 'COM'],
    },
  ],
  protected_zones: [
    {
      key: 'name',
      label: 'Nom de la zone protégée',
      required: true,
      hint: 'Nom de la forêt classée, parc ou réserve',
      aliases: ['FORET', 'NOM_FORET', 'PARC', 'NOM_ZP', 'ZONE', 'DESIGNATION', 'nom', 'name', 'libelle'],
    },
    {
      key: 'surface_ha',
      label: 'Superficie (Ha)',
      required: false,
      hint: 'Superficie en hectares (optionnel)',
      aliases: ['surface_ha', 'SURFACE_HA', 'superficie', 'area_ha'],
    },
    {
      key: 'perimetre_m',
      label: 'Périmètre (m)',
      required: false,
      hint: 'Périmètre en mètres (optionnel)',
      aliases: ['perimetre_m', 'PERIMETER_M', 'PERIMETRE_M', 'perimeter'],
    },
  ],
  eco_geographie_zones: [
    {
      key: 'nom',
      label: 'Nom de la zone éco-géographique',
      required: true,
      hint: 'Nom de la zone éco-géographique',
      aliases: ['NOM_ZE', 'ZONE_ECO', 'ECOZONE', 'ZONE_NAME', 'ZONAGE', 'nom', 'name', 'libelle'],
    },
    {
      key: 'zone',
      label: 'Code numérique de zone',
      required: false,
      hint: 'Identifiant numérique éventuel',
      aliases: ['zone', 'zone_id', 'code'],
    },
  ],
};

function parseJsonObject<T = Record<string, any>>(raw: any): T {
  if (!raw) return {} as T;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as T;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as T;
    } catch {}
  }
  return {} as T;
}

async function parseShapefileInput(files: ShapefileFiles, projectionHint?: string) {
  const shpBuffer = files.shp![0].buffer;
  const dbfBuffer = files.dbf![0].buffer;
  const source = await shapefile.open(shpBuffer, dbfBuffer);
  const features: any[] = [];
  let result = await source.read();
  while (!result.done) {
    features.push(result.value);
    result = await source.read();
  }

  let sourceProj = 'EPSG:4326';
  try {
    const prjBuf = files.prj?.[0]?.buffer;
    if (prjBuf && prjBuf.length > 0) {
      const prjText = prjBuf.toString('utf8');
      if (/UTM/i.test(prjText) && /zone[\s_]*28/i.test(prjText)) {
        sourceProj = 'EPSG:32628';
      } else if (/WGS[\s_]*84.*Pseudo[\s_-]*Mercator|EPSG["']?,["']?3857|Popular Visualisation CRS/i.test(prjText)) {
        sourceProj = 'EPSG:3857';
      } else if (/WGS[\s_]*84/i.test(prjText)) {
        sourceProj = 'EPSG:4326';
      }
    } else if (typeof projectionHint === 'string' && projectionHint.trim().length > 0) {
      sourceProj = projectionHint.trim();
    }
  } catch {
    console.warn('[shapefile] Impossible de lire le .prj, fallback 4326');
  }

  try {
    const firstGeomFeature = features.find((f) => f?.geometry);
    if (sourceProj === 'EPSG:4326' && firstGeomFeature) {
      const guess = guessSourceProjFromGeometry(firstGeomFeature.geometry);
      if (guess && guess !== sourceProj) {
        sourceProj = guess;
      }
    }
  } catch {}

  return { features, sourceProj };
}

function suggestMappingForColumns(destTable: DestTable, dbfColumns: string[]): Record<string, string> {
  const specs = TABLE_TARGET_FIELDS[destTable] || [];
  const lowerToOriginal = new Map<string, string>();
  for (const col of dbfColumns) {
    lowerToOriginal.set(col.toLowerCase(), col);
  }
  const mapping: Record<string, string> = {};
  for (const spec of specs) {
    for (const alias of spec.aliases) {
      const matched = lowerToOriginal.get(alias.toLowerCase());
      if (matched) {
        mapping[spec.key] = matched;
        break;
      }
    }
  }
  return mapping;
}

export async function previewShapefile(req: Request, res: Response) {
  try {
    const files = req.files as ShapefileFiles;
    const { destTable, projection } = req.body as { destTable?: string; projection?: string };

    if (!files?.shp?.[0] || !files?.shx?.[0] || !files?.dbf?.[0]) {
      return res.status(400).json({ ok: false, error: 'Fichiers manquants. Requis: .shp, .shx, .dbf' });
    }
    if (!destTable || !VALID_TABLES.includes(destTable as DestTable)) {
      return res.status(400).json({ ok: false, error: 'Table de destination invalide ou manquante.' });
    }

    const { features, sourceProj } = await parseShapefileInput(files, projection);
    const validFeatures = features.filter((f) => Boolean(f?.geometry));

    const colsSet = new Set<string>();
    for (const f of validFeatures.slice(0, 100)) {
      if (f?.properties && typeof f.properties === 'object') {
        for (const k of Object.keys(f.properties)) {
          colsSet.add(k);
        }
      }
    }
    const dbfColumns = Array.from(colsSet);
    const sampleRows = validFeatures.slice(0, 500).map((f, idx) => ({
      __rowIndex: idx,
      ...(f.properties || {}),
    }));

    const targetSchema = TABLE_TARGET_FIELDS[destTable as DestTable].map(({ key, label, required, hint }) => ({
      key,
      label,
      required,
      hint,
    }));
    const suggestedMapping = suggestMappingForColumns(destTable as DestTable, dbfColumns);

    res.json({
      ok: true,
      totalFeatures: validFeatures.length,
      dbfColumns,
      sampleRows,
      sourceProj,
      targetSchema,
      suggestedMapping,
    });
  } catch (error: any) {
    console.error('❌ Erreur preview shapefile:', error);
    res.status(500).json({ ok: false, error: error?.message || 'Impossible de lire le fichier shapefile' });
  }
}

export async function uploadShapefile(req: Request, res: Response) {
  try {
    const files = req.files as ShapefileFiles;
    const { destTable, layerName, projection, protectedZoneType, autoGenerateCode } = req.body;
    const safeLayerName = typeof layerName === 'string' ? layerName.trim() : '';
    const columnMapping = parseJsonObject<Record<string, string>>(req.body.columnMapping);
    const defaultValues = parseJsonObject<Record<string, string>>(req.body.defaultValues);
    const rowOverrides = parseJsonObject<Record<string, Record<string, string>>>(req.body.rowOverrides);
    const shouldAutoGenCode = String(autoGenerateCode ?? 'true') !== 'false';

    console.log('📁 Upload shapefile - Table:', destTable, 'Couche:', layerName, 'Projection:', projection);

    // Validation des fichiers requis
    if (!files?.shp?.[0] || !files?.shx?.[0] || !files?.dbf?.[0]) {
      return res.status(400).json({
        ok: false,
        error: 'Fichiers manquants. Requis: .shp, .shx, .dbf'
      });
    }

    // Validation de la table de destination
    if (!VALID_TABLES.includes(destTable as DestTable)) {
      return res.status(400).json({
        ok: false,
        error: `Table de destination invalide: "${destTable}". Tables acceptées: ${VALID_TABLES.join(', ')}`
      });
    }

    const { features, sourceProj } = await parseShapefileInput(files, projection);
    console.log(`📊 ${features.length} entités lues depuis le shapefile (CRS: ${sourceProj})`);

    // Inspecter les colonnes disponibles de la table cible (pour insérer code, pays, region, etc. proprement)
    const tableColsRes = (await db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ${destTable}
    `)) as unknown as { column_name: string }[];
    const tableCols = new Set((Array.isArray(tableColsRes) ? tableColsRes : (tableColsRes as any)?.rows || []).map((c: any) => c.column_name));
    const ecoCols = destTable === 'eco_geographie_zones' ? tableCols : new Set<string>();

    const resolveMappedField = (
      fieldKey: string,
      rowIdx: number,
      properties: Record<string, any>,
      legacyKeys: string[],
      fallback = ''
    ): string => {
      const overrideVal = rowOverrides?.[String(rowIdx)]?.[fieldKey];
      if (overrideVal !== undefined && overrideVal !== null && String(overrideVal).trim() !== '') {
        return String(overrideVal).trim();
      }
      const mappedCol = columnMapping?.[fieldKey];
      if (mappedCol && mappedCol !== '__none__') {
        const direct = getPropertyCaseInsensitive(properties, [mappedCol]);
        if (direct !== undefined && direct !== null && String(direct).trim() !== '') {
          return String(direct).trim();
        }
      } else if (!mappedCol) {
        // Rétrocompatibilité si appelé sans columnMapping
        const legacy = getPropertyCaseInsensitive(properties, [...legacyKeys, 'nom', 'name', 'libelle', 'label', 'title', 'designation']);
        if (legacy !== undefined && legacy !== null && String(legacy).trim() !== '') {
          return String(legacy).trim();
        }
      }
      const defVal = defaultValues?.[fieldKey];
      if (defVal !== undefined && defVal !== null && String(defVal).trim() !== '') {
        return String(defVal).trim();
      }
      return fallback;
    };

    const resolveUniqueCode = (
      rowIdx: number,
      properties: Record<string, any>,
      legacyKeys: string[],
      prefix: string
    ): string | null => {
      const explicit = resolveMappedField('code', rowIdx, properties, legacyKeys, '');
      if (explicit) return explicit;
      if (!shouldAutoGenCode) return null;
      const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
      return `${prefix}-${String(rowIdx + 1).padStart(3, '0')}-${suffix}`;
    };

    const resolveSpatialParentRegion = async (lon: number, lat: number): Promise<{ id: number | null; nom: string | null }> => {
      try {
        const resReg: any = await db.execute(sql`
          SELECT id, nom FROM regions
          WHERE geom IS NOT NULL
            AND ST_Contains(geom, ST_Transform(ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326), 32628))
          LIMIT 1
        `);
        const rows = Array.isArray(resReg) ? resReg : resReg?.rows || [];
        if (rows[0]) return { id: Number(rows[0].id) || null, nom: rows[0].nom || null };
      } catch {}
      return { id: null, nom: null };
    };

    const resolveSpatialParentDept = async (lon: number, lat: number): Promise<{ id: number | null; nom: string | null }> => {
      try {
        const resDep: any = await db.execute(sql`
          SELECT id, nom FROM departements
          WHERE geom IS NOT NULL
            AND ST_Contains(geom, ST_Transform(ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326), 32628))
          LIMIT 1
        `);
        const rows = Array.isArray(resDep) ? resDep : resDep?.rows || [];
        if (rows[0]) return { id: Number(rows[0].id) || null, nom: rows[0].nom || null };
      } catch {}
      return { id: null, nom: null };
    };

    // Projection cible: UTM 28N (SRID 32628)
    const targetProj = 'EPSG:32628';

    const buildPolygonGeom32628Sql = (wkt: string, gType?: string) => {
      const isArea = gType === 'Polygon' || gType === 'MultiPolygon';
      if (isArea) {
        return sql`ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Force2D(ST_GeomFromText(${wkt}, 32628))), 3))`;
      }
      return sql`ST_MakeValid(ST_Force2D(ST_GeomFromText(${wkt}, 32628)))`;
    };

    // Traiter chaque entité
    let insertedCount = 0;
    let firstInsertError: string | null = null;
    let validFeatureIdx = -1;

    for (let featureIdx = 0; featureIdx < features.length; featureIdx++) {
      const feature = features[featureIdx];
      if (!feature?.geometry) {
        continue;
      }
      validFeatureIdx++;
      try {
        // Reprojeter la géométrie vers UTM 28N seulement si nécessaire
        let geometry = feature.geometry;
        if (sourceProj !== targetProj) {
          geometry = reprojectGeometry(geometry, sourceProj, targetProj);
        }

        // Calculer le centroïde (en WGS84 pour l'affichage)
        const geometryWGS84 = reprojectGeometry(geometry, targetProj, 'EPSG:4326');
        const centroid = calculateCentroid(geometryWGS84);

        // Convertir la géométrie en WKT
        const wkt = geometryToWKT(geometry);
        const geom32628Sql = buildPolygonGeom32628Sql(wkt, geometry?.type);

        // Préparer les données selon la table
        const properties = feature.properties || {};

        if (destTable === 'regions') {
          const regionName = resolveMappedField(
            'nom',
            validFeatureIdx,
            properties,
            ['NOM_REG', 'NOM_REGION', 'REGION', 'REG', 'NAME_1', 'ADM1_FR'],
            safeLayerName || `Région ${insertedCount + 1}`
          );
          const regionCode = resolveUniqueCode(validFeatureIdx, properties, ['CODE', 'CODE_REG', 'ADM1_PCODE'], 'REG');
          const regionPays = resolveMappedField('pays', validFeatureIdx, properties, ['PAYS', 'COUNTRY', 'ADM0_FR'], '');

          if (tableCols.has('code') && tableCols.has('pays')) {
            await db.execute(sql`
              INSERT INTO regions (nom, code, pays, geom, centre_geometrique)
              VALUES (
                ${regionName},
                ${regionCode},
                ${regionPays || null},
                ${geom32628Sql},
                ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628)
              )
            `);
          } else if (tableCols.has('code')) {
            await db.execute(sql`
              INSERT INTO regions (nom, code, geom, centre_geometrique)
              VALUES (
                ${regionName},
                ${regionCode},
                ${geom32628Sql},
                ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628)
              )
            `);
          } else {
            await db.execute(sql`
              INSERT INTO regions (nom, geom, centre_geometrique)
              VALUES (
                ${regionName},
                ${geom32628Sql},
                ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628)
              )
            `);
          }
        } else if (destTable === 'departements') {
          const deptName = resolveMappedField(
            'nom',
            validFeatureIdx,
            properties,
            ['NOM_DEPT', 'NOM_DEP', 'DEPARTEMENT', 'DEPT', 'NAME_2', 'ADM2_FR'],
            safeLayerName || `Département ${insertedCount + 1}`
          );
          const deptCode = resolveUniqueCode(validFeatureIdx, properties, ['CODE', 'CODE_DEP', 'ADM2_PCODE'], 'DEP');
          const explicitRegion = resolveMappedField('region', validFeatureIdx, properties, ['REGION', 'NOM_REG', 'ADM1_FR', 'NAME_1'], '');
          const spatialParent = !explicitRegion ? await resolveSpatialParentRegion(centroid.lon, centroid.lat) : { id: null, nom: null };
          const parentRegionId = spatialParent.id;

          if (tableCols.has('code') && tableCols.has('region_id')) {
            await db.execute(sql`
              INSERT INTO departements (nom, code, region_id, geom, centre_geometrique)
              VALUES (
                ${deptName},
                ${deptCode},
                ${parentRegionId},
                ${geom32628Sql},
                ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628)
              )
            `);
          } else {
            await db.execute(sql`
              INSERT INTO departements (nom, geom, centre_geometrique)
              VALUES (
                ${deptName},
                ${geom32628Sql},
                ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628)
              )
            `);
          }
        } else if (destTable === 'protected_zones') {
          if (!protectedZoneType || (typeof protectedZoneType === 'string' && protectedZoneType.trim().length === 0)) {
            return res.status(400).json({ ok: false, error: 'Le champ "Type de zone protégée" est requis' });
          }
          const toNumberOrNull = (v: any) => {
            if (v === undefined || v === null || v === '') return null;
            if (typeof v === 'number' && Number.isFinite(v)) return v;
            if (typeof v === 'string') {
              const normalized = v.replace(/,/g, '.');
              const n = Number(normalized);
              return Number.isFinite(n) ? n : null;
            }
            return null;
          };
          const rawSurface = resolveMappedField('surface_ha', validFeatureIdx, properties, ['surface_ha', 'SURFACE_HA', 'superficie', 'area_ha'], '');
          const rawPerim = resolveMappedField('perimetre_m', validFeatureIdx, properties, ['perimetre_m', 'PERIMETER_M', 'PERIMETRE_M', 'perimeter'], '');
          const surfaceHa = toNumberOrNull(rawSurface);
          const perimetreM = toNumberOrNull(rawPerim);
          const zoneLabel = resolveMappedField(
            'name',
            validFeatureIdx,
            properties,
            ['FORET', 'NOM_FORET', 'PARC', 'NOM_ZP', 'ZONE', 'DESIGNATION'],
            safeLayerName || `Zone protégée ${insertedCount + 1}`
          );
          await db.execute(sql`
            INSERT INTO protected_zones (name, "type", geom, geom_4326, bbox_4326, surface_ha, perimetre_m, centre_geometrique, created_at, updated_at)
            VALUES (
              ${zoneLabel},
              ${protectedZoneType},
              ${geom32628Sql},
              ST_Transform(${geom32628Sql}, 4326),
              ST_Envelope(ST_Transform(${geom32628Sql}, 4326)),
              ${surfaceHa},
              ${perimetreM},
              ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628),
              NOW(),
              NOW()
            )
          `);
        } else if (destTable === 'zones') {
          if (!protectedZoneType || (typeof protectedZoneType === 'string' && protectedZoneType.trim().length === 0)) {
            return res.status(400).json({ ok: false, error: 'Le champ "Type" est requis' });
          }
          const createdBy = (req as any)?.user?.username || 'system';
          const exploitationName = resolveMappedField(
            'name',
            validFeatureIdx,
            properties,
            ['NOM_ZIC', 'ZIC', 'NOM_ZONE', 'ZONE', 'AMODIEE'],
            safeLayerName || `Zone ${insertedCount + 1}`
          );
          let propRegion = resolveMappedField('region', validFeatureIdx, properties, ['region', 'NOM_REG', 'REG'], '');
          let propDept = resolveMappedField('departement', validFeatureIdx, properties, ['departement', 'NOM_DEPT', 'DEPT'], '');
          const propCommune = resolveMappedField('commune', validFeatureIdx, properties, ['commune', 'NOM_COM', 'COM'], '');
          if (!propRegion) propRegion = (await resolveSpatialParentRegion(centroid.lon, centroid.lat)).nom || '';
          if (!propDept) propDept = (await resolveSpatialParentDept(centroid.lon, centroid.lat)).nom || '';

          await db.execute(sql`
            INSERT INTO zones (
              name, "type", status,
              geometry, region, departement, commune,
              centroid_lat, centroid_lon, area_sq_km, created_by, created_at, updated_at
            ) VALUES (
              ${exploitationName},
              ${protectedZoneType},
              'active',
              ST_Transform(${geom32628Sql}, 4326),
              ${propRegion || null},
              ${propDept || null},
              ${propCommune || null},
              ${centroid.lat},
              ${centroid.lon},
              ST_Area(Geography(ST_Transform(${geom32628Sql}, 4326)))/1000000.0,
              ${createdBy},
              NOW(),
              NOW()
            )
          `);
        } else if (destTable === 'communes') {
          const communeName = resolveMappedField(
            'nom',
            validFeatureIdx,
            properties,
            ['CCRCA', 'NOM_COM', 'COMMUNE', 'COM', 'NAME_3', 'NAME_4', 'ADM3_FR'],
            safeLayerName || `Commune ${insertedCount + 1}`
          );
          const communeCode = resolveUniqueCode(validFeatureIdx, properties, ['CODE', 'CODE_COM', 'ADM3_PCODE'], 'COM');
          let propRegion = resolveMappedField('region', validFeatureIdx, properties, ['REGION', 'NOM_REG', 'ADM1_FR'], '');
          let propDept = resolveMappedField('departement', validFeatureIdx, properties, ['DEPARTEMENT', 'NOM_DEPT', 'ADM2_FR'], '');
          const propArrond = resolveMappedField('arrondissement', validFeatureIdx, properties, ['ARRONDISSEMENT', 'NOM_ARR', 'CAV'], '');
          const spReg = !propRegion ? await resolveSpatialParentRegion(centroid.lon, centroid.lat) : { id: null, nom: propRegion };
          const spDep = !propDept ? await resolveSpatialParentDept(centroid.lon, centroid.lat) : { id: null, nom: propDept };
          if (!propRegion && spReg.nom) propRegion = spReg.nom;
          if (!propDept && spDep.nom) propDept = spDep.nom;

          if (tableCols.has('code') && tableCols.has('region') && tableCols.has('departement')) {
            await db.execute(sql`
              INSERT INTO communes (nom, code, region, departement, arrondissement, region_id, departement_id, geom, centre_geometrique)
              VALUES (
                ${communeName},
                ${communeCode},
                ${propRegion || null},
                ${propDept || null},
                ${propArrond || null},
                ${spReg.id},
                ${spDep.id},
                ${geom32628Sql},
                ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628)
              )
            `);
          } else {
            await db.execute(sql`
              INSERT INTO communes (nom, geom, centre_geometrique)
              VALUES (
                ${communeName},
                ${geom32628Sql},
                ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628)
              )
            `);
          }
        } else if (destTable === 'arrondissements') {
          const arrondName = resolveMappedField(
            'nom',
            validFeatureIdx,
            properties,
            ['NOM_ARR', 'ARROND', 'ARRONDISSEMENT', 'CAV', 'NAME_3', 'ADM3_FR'],
            safeLayerName || `Arrondissement ${insertedCount + 1}`
          );
          const arrCode = resolveUniqueCode(validFeatureIdx, properties, ['CODE', 'CODE_ARR', 'ADM3_PCODE'], 'ARR');
          let propRegion = resolveMappedField('region', validFeatureIdx, properties, ['REGION', 'NOM_REG', 'ADM1_FR'], '');
          let propDept = resolveMappedField('departement', validFeatureIdx, properties, ['DEPARTEMENT', 'NOM_DEPT', 'ADM2_FR'], '');
          const spReg = !propRegion ? await resolveSpatialParentRegion(centroid.lon, centroid.lat) : { id: null, nom: propRegion };
          const spDep = !propDept ? await resolveSpatialParentDept(centroid.lon, centroid.lat) : { id: null, nom: propDept };
          if (!propRegion && spReg.nom) propRegion = spReg.nom;
          if (!propDept && spDep.nom) propDept = spDep.nom;

          if (tableCols.has('code') && tableCols.has('region') && tableCols.has('departement')) {
            await db.execute(sql`
              INSERT INTO arrondissements (nom, code, region, departement, region_id, departement_id, geom, centre_geometrique)
              VALUES (
                ${arrondName},
                ${arrCode},
                ${propRegion || null},
                ${propDept || null},
                ${spReg.id},
                ${spDep.id},
                ${geom32628Sql},
                ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628)
              )
            `);
          } else {
            await db.execute(sql`
              INSERT INTO arrondissements (nom, geom, centre_geometrique)
              VALUES (
                ${arrondName},
                ${geom32628Sql},
                ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628)
              )
            `);
          }
        } else if (destTable === 'eco_geographie_zones') {
          const ecoName = resolveMappedField(
            'nom',
            validFeatureIdx,
            properties,
            ['NOM_ZE', 'ZONE_ECO', 'ECOZONE', 'ZONE_NAME', 'ZONAGE'],
            safeLayerName || `Zone éco ${insertedCount + 1}`
          );
          const rawZoneNum = resolveMappedField('zone', validFeatureIdx, properties, ['zone', 'zone_id', 'code'], '');
          const zoneInt = rawZoneNum !== '' && Number.isInteger(Number(rawZoneNum)) ? Number(rawZoneNum) : null;

          if (ecoCols.has('geometry')) {
            await db.execute(sql`
              INSERT INTO eco_geographie_zones (nom, area, perimeter, zone, geometry)
              VALUES (
                ${ecoName},
                ST_Area(${geom32628Sql}),
                ST_Perimeter(${geom32628Sql}),
                ${zoneInt},
                ${geom32628Sql}
              )
            `);
          } else {
            await db.execute(sql`
              INSERT INTO eco_geographie_zones (nom, geom, centre_geometrique)
              VALUES (
                ${ecoName},
                ${geom32628Sql},
                ST_Transform(ST_SetSRID(ST_MakePoint(${centroid.lon}, ${centroid.lat}), 4326), 32628)
              )
            `);
          }
        }

        insertedCount++;
      } catch (error: any) {
        if (!firstInsertError) {
          firstInsertError = error?.message ? String(error.message) : String(error);
        }
        const wktPreview = (() => {
          try {
            const w = geometryToWKT(feature?.geometry ?? {});
            return (typeof w === 'string' ? w.substring(0, 200) : String(w)).replace(/\s+/g, ' ');
          } catch {
            return 'WKT non disponible';
          }
        })();
        const safeCentroid = (() => {
          try {
            const geom = feature?.geometry;
            if (!geom) return null;
            const geomWGS84 = reprojectGeometry(
              reprojectGeometry(geom, sourceProj, targetProj),
              targetProj,
              'EPSG:4326'
            );
            return calculateCentroid(geomWGS84);
          } catch {
            return null;
          }
        })();
        console.error('[shapefile] Détails échec insertion:', {
          destTable,
          safeLayerName,
          protectedZoneType,
          sourceProj,
          centroid: safeCentroid,
          wktPreview
        });
        console.error('❌ Erreur insertion entité:', error);
      }
    }

    console.log(`✅ ${insertedCount} entités insérées dans ${destTable}`);

    if (insertedCount === 0) {
      return res.status(400).json({
        ok: false,
        error: `Aucune entité n'a pu être insérée dans ${destTable}.${firstInsertError ? ` Détail: ${firstInsertError}` : ' Vérifiez le format et la validité des géométries du shapefile.'}`
      });
    }

    res.json({
      ok: true,
      count: insertedCount,
      message: `${insertedCount} entités importées avec succès dans ${destTable}`
    });

  } catch (error: any) {
    console.error('❌ Erreur upload shapefile:', error);
    res.status(500).json({
      ok: false,
      error: error.message || 'Erreur lors du traitement du shapefile'
    });
  }
}
