import { Router, type Request, type Response } from 'express';
import { sql } from 'drizzle-orm';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../db.js';
import { normalizeOriginalFilename } from '../lib/filenameEncoding.js';
import { repairMojibakeString } from '../lib/shapefileUtils.js';
import { parseSigUpload, type ParsedSigLayer, type SigCrsChoice, type SigCsvGeometryMode } from '../lib/sigFileParser.js';
import { resolveDisabledNavKeysForUser } from '../controllers/navMenuRules.controller.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 35 * 1024 * 1024 },
});

const BLOCKED_ROLES = new Set(['hunter', 'hunting-guide', 'cites-applicant']);

function extractRows(result: unknown): Record<string, any>[] {
  if (Array.isArray(result)) return result as Record<string, any>[];
  if (result && typeof result === 'object' && Array.isArray((result as any).rows)) {
    return (result as any).rows as Record<string, any>[];
  }
  return [];
}

function getSessionUser(req: Request): { id: number; role: string } | null {
  const u = (req as any).user;
  if (!u || !u.id) return null;
  return { id: Number(u.id), role: String(u.role || '').toLowerCase() };
}

function requireSigAccess(req: Request, res: Response): { id: number; role: string } | null {
  const u = getSessionUser(req);
  if (!u) {
    res.status(401).json({ message: 'Authentification requise.' });
    return null;
  }
  if (BLOCKED_ROLES.has(u.role)) {
    res.status(403).json({ message: 'Accès aux outils SIG réservé aux agents et administrateurs.' });
    return null;
  }
  return u;
}

let sigTablePromise: Promise<void> | null = null;
async function ensureSigWorkLayersTable(): Promise<void> {
  if (!sigTablePromise) {
    sigTablePromise = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS sig_work_layers (
          id SERIAL PRIMARY KEY,
          owner_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          source_format TEXT NOT NULL DEFAULT 'GEOJSON',
          operation_type TEXT,
          reference_layer_key TEXT,
          color TEXT NOT NULL DEFAULT '#dc2626',
          fill_opacity NUMERIC(4,2) NOT NULL DEFAULT 0.32,
          label_field TEXT,
          show_labels BOOLEAN NOT NULL DEFAULT false,
          is_visible BOOLEAN NOT NULL DEFAULT true,
          surface_ha NUMERIC(14,4) NOT NULL DEFAULT 0,
          perimeter_km NUMERIC(14,4) NOT NULL DEFAULT 0,
          feature_count INTEGER NOT NULL DEFAULT 0,
          geojson JSONB NOT NULL,
          geom geometry(Geometry, 4326),
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_sig_work_layers_owner ON sig_work_layers(owner_user_id)`);
    })().catch((err) => {
      sigTablePromise = null;
      throw err;
    });
  }
  return sigTablePromise;
}

// Registre strict des couches officielles interrogables via PostGIS (anti-injection SQL)
const OFFICIAL_TARGET_LAYERS: Record<
  string,
  { label: string; table: string; geomCandidates: string[]; labelExpr: string }
> = {
  protected_zones: {
    label: 'Zones protégées / Forêts',
    table: 'protected_zones',
    geomCandidates: ['geom_4326', 'geom'],
    labelExpr: `COALESCE(name, "type", 'Zone protégée')`,
  },
  regions: {
    label: 'Régions',
    table: 'regions',
    geomCandidates: ['geom', 'geometry'],
    labelExpr: `COALESCE(nom, 'Région')`,
  },
  departements: {
    label: 'Départements',
    table: 'departements',
    geomCandidates: ['geom', 'geometry'],
    labelExpr: `COALESCE(nom, 'Département')`,
  },
  communes: {
    label: 'Communes',
    table: 'communes',
    geomCandidates: ['geom', 'geometry'],
    labelExpr: `COALESCE(nom, 'Commune')`,
  },
  arrondissements: {
    label: 'Arrondissements',
    table: 'arrondissements',
    geomCandidates: ['geom', 'geometry'],
    labelExpr: `COALESCE(nom, 'Arrondissement')`,
  },
  eco_zones: {
    label: 'Zones écogéographiques',
    table: 'eco_geographie_zones',
    geomCandidates: ['geometry', 'geom'],
    labelExpr: `COALESCE(nom, 'Zone éco.')`,
  },
  hunting_zones: {
    label: 'Zones de chasse (ZIC / Amodiées)',
    table: 'zones',
    geomCandidates: ['geometry', 'geom'],
    labelExpr: `COALESCE(name, "type", 'Zone de chasse')`,
  },
};

const tableColsCache = new Map<string, Set<string>>();
async function getTableColumns(tableName: string): Promise<Set<string>> {
  const hit = tableColsCache.get(tableName);
  if (hit) return hit;
  const res = await db.execute(sql`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${tableName}
  `);
  const cols = new Set(extractRows(res).map((r) => String(r.column_name)));
  tableColsCache.set(tableName, cols);
  return cols;
}

function buildNormalizedGeomExpr(geomExpr: string): string {
  // Gère proprement 3D->2D, SRID=4326, SRID=32628 et SRID=0 (évite ST_MakeValid coûteux si la géométrie est déjà valide)
  const reprojected = `ST_Force2D(
      CASE
        WHEN ST_SRID(${geomExpr}) = 4326 THEN ${geomExpr}
        WHEN ST_SRID(${geomExpr}) = 32628 THEN ST_Transform(${geomExpr}, 4326)
        WHEN ST_XMax(${geomExpr}) > 180 THEN ST_Transform(ST_SetSRID(${geomExpr}, 32628), 4326)
        ELSE ST_SetSRID(${geomExpr}, 4326)
      END
    )`;
  return `CASE WHEN ST_IsValid(${reprojected}) THEN ${reprojected} ELSE ST_MakeValid(${reprojected}) END`;
}

function buildAreaHaExpr(alias: string): string {
  return `COALESCE(
    CASE
      WHEN GeometryType(${alias}) IN ('POLYGON', 'MULTIPOLYGON') THEN ST_Area(${alias}::geography) / 10000.0
      WHEN GeometryType(${alias}) = 'GEOMETRYCOLLECTION' THEN COALESCE(ST_Area(ST_CollectionExtract(${alias}, 3)::geography) / 10000.0, 0)
      ELSE 0
    END, 0
  )::float8`;
}

function buildPerimKmExpr(alias: string): string {
  return `COALESCE(
    CASE
      WHEN GeometryType(${alias}) IN ('POLYGON', 'MULTIPOLYGON') THEN ST_Perimeter(${alias}::geography) / 1000.0
      WHEN GeometryType(${alias}) IN ('LINESTRING', 'MULTILINESTRING') THEN ST_Length(${alias}::geography) / 1000.0
      WHEN GeometryType(${alias}) = 'GEOMETRYCOLLECTION' THEN
        COALESCE(ST_Perimeter(ST_CollectionExtract(${alias}, 3)::geography) / 1000.0, 0) +
        COALESCE(ST_Length(ST_CollectionExtract(${alias}, 2)::geography) / 1000.0, 0)
      ELSE 0
    END, 0
  )::float8`;
}

async function computeMetricsFromGeoJson(geojsonStr: string): Promise<{
  surfaceHa: number;
  perimeterKm: number;
  featureCount: number;
}> {
  let hasAnyInSenegal = false;
  let fallbackCount = 0;
  try {
    const parsed = JSON.parse(geojsonStr);
    const feats = Array.isArray(parsed?.features) ? parsed.features : [];
    fallbackCount = feats.length;
    const scanCoords = (c: any): void => {
      if (hasAnyInSenegal || !Array.isArray(c)) return;
      if (typeof c[0] === 'number' && typeof c[1] === 'number') {
        if (c[0] >= -18.5 && c[0] <= -10.5 && c[1] >= 11.5 && c[1] <= 17.5) {
          hasAnyInSenegal = true;
        }
        return;
      }
      for (const child of c) scanCoords(child);
    };
    for (const f of feats) {
      if (f?.geometry?.coordinates) scanCoords(f.geometry.coordinates);
      if (hasAnyInSenegal) break;
    }
  } catch {
    return { featureCount: 0, surfaceHa: 0, perimeterKm: 0 };
  }

  // Hors emprise Sénégal (ex. plan CAD local) : éviter ST_Area(::geography) / ST_MakeValid lents ou invalides
  if (!hasAnyInSenegal) {
    return {
      featureCount: fallbackCount,
      surfaceHa: 0,
      perimeterKm: 0,
    };
  }

  const res = await db.execute(sql`
    WITH feats AS (
      SELECT jsonb_array_elements((${geojsonStr}::jsonb)->'features') AS f
    ),
    geoms AS (
      SELECT
        CASE
          WHEN GeometryType(raw_g) IN ('POINT', 'MULTIPOINT', 'LINESTRING', 'MULTILINESTRING') THEN raw_g
          WHEN ST_IsValid(raw_g) THEN raw_g
          ELSE ST_MakeValid(raw_g)
        END AS g
      FROM (
        SELECT ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)) AS raw_g
        FROM feats
        WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
      ) s
    )
    SELECT
      COUNT(*)::int AS cnt,
      COALESCE(SUM(${sql.raw(buildAreaHaExpr('g'))}), 0)::float8 AS surface_ha,
      COALESCE(SUM(${sql.raw(buildPerimKmExpr('g'))}), 0)::float8 AS perimeter_km
    FROM geoms
  `);
  const row = extractRows(res)[0];
  return {
    featureCount: Number(row?.cnt || 0),
    surfaceHa: Number(Number(row?.surface_ha || 0).toFixed(4)),
    perimeterKm: Number(Number(row?.perimeter_km || 0).toFixed(4)),
  };
}

function stripSyntheticCsvNom(geojson: any) {
  if (!geojson || !Array.isArray(geojson.features) || geojson.features.length === 0) {
    return geojson || { type: 'FeatureCollection', features: [] };
  }
  const hasOnlySyntheticNom = geojson.features.every((f: any) => {
    const p = f?.properties || {};
    const keys = Object.keys(p);
    return keys.length > 1 && typeof p.nom === 'string' && /^Point CSV \d+$/i.test(p.nom.trim());
  });
  if (!hasOnlySyntheticNom) return geojson;
  return {
    ...geojson,
    features: geojson.features.map((f: any) => {
      const p = { ...(f?.properties || {}) };
      delete p.nom;
      return { ...f, properties: p };
    }),
  };
}

function repairFeaturePropertiesMojibake(geojson: any) {
  if (!geojson || !Array.isArray(geojson.features)) return geojson;
  return {
    ...geojson,
    features: geojson.features.map((f: any) => {
      if (!f || typeof f !== 'object' || !f.properties || typeof f.properties !== 'object') return f;
      const repairedProps: Record<string, any> = {};
      for (const [k, v] of Object.entries(f.properties)) {
        const cleanKey = repairMojibakeString(k);
        repairedProps[cleanKey] = typeof v === 'string' ? repairMojibakeString(v) : v;
      }
      return { ...f, properties: repairedProps };
    }),
  };
}

function formatWorkLayerRow(r: Record<string, any>) {
  const cleanGeo = repairFeaturePropertiesMojibake(
    stripSyntheticCsvNom(r.geojson || { type: 'FeatureCollection', features: [] })
  );
  return {
    id: Number(r.id),
    ownerUserId: r.owner_user_id ? Number(r.owner_user_id) : null,
    name: normalizeOriginalFilename(String(r.name)),
    sourceFormat: String(r.source_format || 'GEOJSON'),
    operationType: r.operation_type ? String(r.operation_type) : null,
    referenceLayerKey: r.reference_layer_key ? String(r.reference_layer_key) : null,
    color: String(r.color || '#dc2626'),
    fillOpacity: Number(r.fill_opacity ?? 0.32),
    labelField: r.label_field ? repairMojibakeString(String(r.label_field)) : null,
    showLabels: Boolean(r.show_labels),
    isVisible: r.is_visible !== false,
    surfaceHa: Number(r.surface_ha || 0),
    perimeterKm: Number(r.perimeter_km || 0),
    featureCount: Number(r.feature_count || 0),
    geojson: cleanGeo,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

router.use(isAuthenticated);

// Contrôle dynamique d'accès à l'outil SIG (configuré dans Super-Admin > Menus et Visibilité des pages)
router.use(async (req: Request, res: Response, next) => {
  try {
    const rawUser: any = (req as any).user || (req.session as any)?.user;
    if (!rawUser?.id) return next();
    const policy = await resolveDisabledNavKeysForUser({
      id: Number(rawUser.id),
      role: rawUser.role,
      isSuperAdmin: Boolean(rawUser.isSuperAdmin || rawUser.is_super_admin),
      territorialScope: rawUser.territorialScope || rawUser.territorial_scope || null,
    });
    if (policy.disabledKeys.includes('sig-workbench')) {
      return res.status(403).json({
        message: "L'accès à l'outil SIG n'est pas activé pour votre compte.",
      });
    }
    return next();
  } catch (err) {
    console.error('[SIG-WORKBENCH] nav policy check failed:', err);
    return next();
  }
});

// 1. Recherche de localité dans la base pour cibler une zone sur la carte
router.get('/search-localities', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ localities: [] });
    const like = `%${q}%`;
    const rows = extractRows(
      await db.execute(sql`
        SELECT
          id,
          nom,
          commune,
          departement,
          region,
          ST_Y(ST_Centroid(
            CASE
              WHEN ST_SRID(geom) = 4326 THEN geom
              WHEN ST_SRID(geom) = 32628 THEN ST_Transform(geom, 4326)
              WHEN ST_XMax(geom) > 180 THEN ST_Transform(ST_SetSRID(geom, 32628), 4326)
              ELSE ST_SetSRID(geom, 4326)
            END
          ))::float8 AS lat,
          ST_X(ST_Centroid(
            CASE
              WHEN ST_SRID(geom) = 4326 THEN geom
              WHEN ST_SRID(geom) = 32628 THEN ST_Transform(geom, 4326)
              WHEN ST_XMax(geom) > 180 THEN ST_Transform(ST_SetSRID(geom, 32628), 4326)
              ELSE ST_SetSRID(geom, 4326)
            END
          ))::float8 AS lon
        FROM localites
        WHERE geom IS NOT NULL
          AND (nom ILIKE ${like} OR COALESCE(commune, '') ILIKE ${like} OR COALESCE(departement, '') ILIKE ${like})
        ORDER BY nom ASC
        LIMIT 20
      `)
    );
    return res.json({
      localities: rows
        .filter((r) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lon)))
        .map((r) => ({
          id: Number(r.id),
          nom: String(r.nom || ''),
          commune: r.commune ? String(r.commune) : null,
          departement: r.departement ? String(r.departement) : null,
          region: r.region ? String(r.region) : null,
          lat: Number(r.lat),
          lon: Number(r.lon),
        })),
    });
  } catch (err) {
    console.error('[SIG-WORKBENCH] search-localities failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la recherche de localités.' });
  }
});

// 2. Liste des couches de référence officielles disponibles pour les analyses
router.get('/reference-layers', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  return res.json({
    layers: Object.entries(OFFICIAL_TARGET_LAYERS).map(([key, cfg]) => ({
      key,
      label: cfg.label,
    })),
  });
});

// 3. Liste des couches de travail sauvegardées
router.get('/layers', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    await ensureSigWorkLayersTable();
    const isAdminUser = ['admin', 'superadmin', 'super-admin'].includes(user.role);
    const [resRows, countRows] = await Promise.all([
      isAdminUser
        ? db.execute(sql`SELECT * FROM sig_work_layers ORDER BY created_at DESC, id DESC LIMIT 500`)
        : db.execute(sql`SELECT * FROM sig_work_layers WHERE owner_user_id = ${user.id} ORDER BY created_at DESC, id DESC LIMIT 500`),
      isAdminUser
        ? db.execute(sql`SELECT COUNT(*)::int AS total FROM sig_work_layers`)
        : db.execute(sql`SELECT COUNT(*)::int AS total FROM sig_work_layers WHERE owner_user_id = ${user.id}`),
    ]);
    const layers = extractRows(resRows).map(formatWorkLayerRow);
    const totalCount = Number(extractRows(countRows)[0]?.total ?? layers.length);
    return res.json({ layers, totalCount });
  } catch (err) {
    console.error('[SIG-WORKBENCH] list layers failed:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des couches de travail.' });
  }
});

// 4. Import .zip (SHP), .shp/.dbf/.prj/.cpg, .kml, .kmz ou .geojson
const sigUploadFields = upload.fields([
  { name: 'file', maxCount: 1 },
  { name: 'shp', maxCount: 1 },
  { name: 'dbf', maxCount: 1 },
  { name: 'prj', maxCount: 1 },
  { name: 'cpg', maxCount: 1 },
]);

function normalizeCrsChoice(raw: unknown): SigCrsChoice {
  const v = String(raw || '').trim().toUpperCase();
  if (v === 'EPSG:4326') return 'EPSG:4326';
  if (v === 'EPSG:32628') return 'EPSG:32628';
  if (v === 'EPSG:32629') return 'EPSG:32629';
  if (v === 'EPSG:3857') return 'EPSG:3857';
  return 'auto';
}

function extractCsvOptions(body: any) {
  const xColumn = typeof body?.xColumn === 'string' && body.xColumn.trim() ? body.xColumn.trim() : undefined;
  const yColumn = typeof body?.yColumn === 'string' && body.yColumn.trim() ? body.yColumn.trim() : undefined;
  const groupByColumn =
    typeof body?.groupByColumn === 'string' && body.groupByColumn.trim() ? body.groupByColumn.trim() : undefined;
  const rawMode = String(body?.geometryMode || '').trim().toLowerCase();
  const geometryMode: SigCsvGeometryMode =
    rawMode === 'polygon' ? 'polygon' : rawMode === 'line' ? 'line' : 'points';
  const swapAxes = body?.swapAxes === true || String(body?.swapAxes || '').toLowerCase() === 'true';
  let cadGeoref: { anchorLat: number; anchorLon: number; unitMeters: number; rotationDeg?: number } | null = null;
  if (body?.cadGeoref) {
    try {
      const parsed = typeof body.cadGeoref === 'string' ? JSON.parse(body.cadGeoref) : body.cadGeoref;
      if (parsed && typeof parsed === 'object') {
        const anchorLat = Number(parsed.anchorLat);
        const anchorLon = Number(parsed.anchorLon);
        const unitMeters = Number(parsed.unitMeters);
        const rotationDeg = parsed.rotationDeg !== undefined ? Number(parsed.rotationDeg) : 0;
        if (
          Number.isFinite(anchorLat) &&
          anchorLat >= -90 &&
          anchorLat <= 90 &&
          Number.isFinite(anchorLon) &&
          anchorLon >= -180 &&
          anchorLon <= 180 &&
          Number.isFinite(unitMeters) &&
          unitMeters >= 1e-5 &&
          unitMeters <= 10_000 &&
          Number.isFinite(rotationDeg) &&
          rotationDeg >= -360 &&
          rotationDeg <= 360
        ) {
          cadGeoref = { anchorLat, anchorLon, unitMeters, rotationDeg };
        }
      }
    } catch {
      cadGeoref = null;
    }
  }
  return { xColumn, yColumn, geometryMode, swapAxes, groupByColumn, cadGeoref };
}

function parseJsonStringArray(raw: unknown): string[] | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (Array.isArray(raw)) return raw.map((v) => String(v));
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? parsed.map((v) => String(v)) : null;
  } catch {
    return null;
  }
}

function parseJsonNumberArray(raw: unknown): number[] | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (Array.isArray(raw)) return raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n >= 0);
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed)
      ? parsed.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n >= 0)
      : null;
  } catch {
    return null;
  }
}

function extractFeatureLabel(props: Record<string, any> | null | undefined, idx: number): string {
  const p = props || {};
  const cleanNom = typeof p.nom === 'string' && /^Point CSV \d+$/i.test(p.nom.trim()) ? undefined : p.nom;
  const candidate =
    p.Points ??
    p.Point ??
    p.points ??
    p.point ??
    p.Matricules ??
    p.matricule ??
    p.Borne ??
    p.borne ??
    cleanNom ??
    p.name ??
    p.NOM ??
    p.NAME ??
    p.LIBELLE ??
    p.libelle ??
    p.title ??
    p.id ??
    p.ID ??
    p.code ??
    p.CODE;
  if (candidate !== undefined && candidate !== null && String(candidate).trim() !== '') {
    return repairMojibakeString(String(candidate).trim()).slice(0, 140);
  }
  return `Entité ${idx + 1}`;
}

function isCoordInSenegalBounds(geom: any): boolean {
  const walk = (arr: any): [number, number] | null => {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    if (typeof arr[0] === 'number' && typeof arr[1] === 'number') return [arr[0], arr[1]];
    for (const item of arr) {
      const hit = walk(item);
      if (hit) return hit;
    }
    return null;
  };
  const pt =
    geom?.type === 'GeometryCollection' && Array.isArray(geom?.geometries)
      ? walk(geom.geometries[0]?.coordinates)
      : walk(geom?.coordinates);
  if (!pt) return false;
  return pt[0] >= -17.65 && pt[0] <= -11.3 && pt[1] >= 12.25 && pt[1] <= 16.75;
}

const MULTI_LAYER_PALETTE = [
  '#dc2626',
  '#0b5d3f',
  '#2563eb',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#e11d48',
  '#16a34a',
];

function parseJsonStringRecord(raw: unknown): Record<string, string> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        out[String(k)] = String(v).trim();
      }
    }
    return out;
  }
  try {
    const parsed = JSON.parse(String(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        out[String(k)] = String(v).trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function enrichPreviewWithPostGIS(layers: ParsedSigLayer[]) {
  const flatItems: Array<{
    idx: number;
    layerId: string;
    layerName: string;
    name: string;
    geomType: string;
    outOfBounds: boolean;
    feature: { type: 'Feature'; geometry: any; properties: Record<string, any> };
  }> = [];
  const attributeColsSet = new Set<string>();

  for (const layer of layers) {
    for (const f of layer.collection.features) {
      const idx = flatItems.length;
      if (f.properties && typeof f.properties === 'object') {
        for (const k of Object.keys(f.properties)) {
          if (k && !k.startsWith('__')) attributeColsSet.add(k);
        }
      }
      flatItems.push({
        idx,
        layerId: layer.layerId,
        layerName: layer.name,
        name: extractFeatureLabel(f.properties, idx),
        geomType: String(f.geometry?.type || 'Geometry'),
        outOfBounds: !isCoordInSenegalBounds(f.geometry),
        feature: f,
      });
    }
  }

  const previewGeoJson = {
    type: 'FeatureCollection' as const,
    features: flatItems.map((it) => ({
      type: 'Feature' as const,
      geometry: it.feature.geometry,
      properties: {
        ...it.feature.properties,
        __previewIdx: it.idx,
        __layerId: it.layerId,
        __layerName: it.layerName,
      },
    })),
  };

  if (flatItems.length === 0) {
    return {
      previewGeoJson,
      layers: [],
      featuresSummary: [],
      attributeColumns: [] as string[],
      detectedRegions: [] as string[],
      detectedDepartements: [] as string[],
      totalSurfaceHa: 0,
      totalPerimeterKm: 0,
    };
  }

  const perIdxMetrics = new Map<
    number,
    {
      areaHa: number;
      perimKm: number;
      centroidLon: number | null;
      centroidLat: number | null;
      utmX: number | null;
      utmY: number | null;
      regions: string[];
      departements: string[];
    }
  >();

  try {
    // Filtrer d'abord en JS si toutes les entités sont hors emprise Sénégal (coordonnées locales CAD 0,0,0 -> 0 requête spatiale!)
    const isCoordInSenegalZone = (lon: number, lat: number) =>
      Number.isFinite(lon) && Number.isFinite(lat) && lon >= -18.5 && lon <= -10.5 && lat >= 11.5 && lat <= 17.5;
    let hasAnyInSenegal = false;
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    const scanCoords = (c: any) => {
      if (!Array.isArray(c)) return;
      if (typeof c[0] === 'number' && typeof c[1] === 'number') {
        const lon = c[0];
        const lat = c[1];
        if (isCoordInSenegalZone(lon, lat)) {
          hasAnyInSenegal = true;
          if (lon < minLon) minLon = lon;
          if (lon > maxLon) maxLon = lon;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
        return;
      }
      for (const child of c) scanCoords(child);
    };
    for (const it of flatItems.slice(0, 2500)) {
      const g: any = it.feature.geometry;
      if (g?.coordinates) scanCoords(g.coordinates);
    }

    // Limiter l'enrichissement PostGIS aux géométries raisonnables (jusqu'à 2500 entités)
    const limitedFeatures = flatItems.slice(0, 2500).map((it) => ({
      idx: it.idx,
      geometry: it.feature.geometry,
    }));
    const payloadStr = JSON.stringify(limitedFeatures);

    // Pré-filtrer régions/départements par l'emprise globale des entités dans le Sénégal
    // pour ne JAMAIS charger/transformer les 3,8 Mo de polygones admin hors zone (ou en coordonnées locales CAD)
    const envSql =
      hasAnyInSenegal && Number.isFinite(minLon) && Number.isFinite(maxLon) && Number.isFinite(minLat) && Number.isFinite(maxLat)
        ? `ST_MakeEnvelope(${minLon - 0.02}, ${minLat - 0.02}, ${maxLon + 0.02}, ${maxLat + 0.02}, 4326)`
        : null;

    if (!hasAnyInSenegal) {
      // Hors emprise Sénégal (ex. plan CAD local) : éviter d'envoyer des milliers de géométries à PostGIS
      // (gain massif de temps : ~2 ms au lieu de plusieurs secondes)
      const degToM = 111320;
      const calcRingLen = (ring: any[]): number => {
        let len = 0;
        for (let k = 1; k < ring.length; k++) {
          const a = ring[k - 1];
          const b = ring[k];
          if (Array.isArray(a) && Array.isArray(b)) {
            const dx = (Number(b[0]) - Number(a[0])) * degToM;
            const dy = (Number(b[1]) - Number(a[1])) * degToM;
            if (Number.isFinite(dx) && Number.isFinite(dy)) len += Math.hypot(dx, dy);
          }
        }
        return len;
      };
      for (const it of flatItems) {
        const g: any = it.feature.geometry;
        let perimM = 0;
        let centLon: number | null = null;
        let centLat: number | null = null;
        if (g?.type === 'Point' && Array.isArray(g.coordinates)) {
          centLon = Number(g.coordinates[0]);
          centLat = Number(g.coordinates[1]);
        } else if (g?.type === 'LineString' && Array.isArray(g.coordinates)) {
          perimM = calcRingLen(g.coordinates);
        } else if (g?.type === 'Polygon' && Array.isArray(g.coordinates?.[0])) {
          perimM = calcRingLen(g.coordinates[0]);
        }
        perIdxMetrics.set(it.idx, {
          areaHa: 0,
          perimKm: Number.isFinite(perimM) ? Number((perimM / 1000).toFixed(3)) : 0,
          centroidLon: centLon !== null && Number.isFinite(centLon) ? Number(centLon.toFixed(6)) : null,
          centroidLat: centLat !== null && Number.isFinite(centLat) ? Number(centLat.toFixed(6)) : null,
          utmX: null,
          utmY: null,
          regions: [],
          departements: [],
        });
      }
    } else {
    const [regCols, depCols] = envSql
      ? await Promise.all([getTableColumns('regions'), getTableColumns('departements')])
      : [new Set<string>(), new Set<string>()];
    const regGeomCol = envSql ? ['geom', 'geometry'].find((c) => regCols.has(c)) || null : null;
    const depGeomCol = envSql ? ['geom', 'geometry'].find((c) => depCols.has(c)) || null : null;

    const regNormCte =
      regGeomCol && envSql
        ? `reg_norm AS MATERIALIZED (
             SELECT r.nom, ST_SimplifyPreserveTopology(r.ng, 0.0005) AS g
             FROM (
               SELECT nom, ${buildNormalizedGeomExpr(regGeomCol)} AS ng
               FROM regions
               WHERE ${regGeomCol} IS NOT NULL
                 AND ${regGeomCol} && ST_Transform(${envSql}, CASE WHEN ST_SRID(${regGeomCol}) IN (32628, 32629) THEN ST_SRID(${regGeomCol}) ELSE 4326 END)
             ) r
             WHERE r.ng && ${envSql}
           )`
        : `reg_norm AS MATERIALIZED (
             SELECT NULL::text AS nom, NULL::geometry AS g WHERE false
           )`;

    const depNormCte =
      depGeomCol && envSql
        ? `dep_norm AS MATERIALIZED (
             SELECT d.nom, ST_SimplifyPreserveTopology(d.ng, 0.0005) AS g
             FROM (
               SELECT nom, ${buildNormalizedGeomExpr(depGeomCol)} AS ng
               FROM departements
               WHERE ${depGeomCol} IS NOT NULL
                 AND ${depGeomCol} && ST_Transform(${envSql}, CASE WHEN ST_SRID(${depGeomCol}) IN (32628, 32629) THEN ST_SRID(${depGeomCol}) ELSE 4326 END)
             ) d
             WHERE d.ng && ${envSql}
           )`
        : `dep_norm AS MATERIALIZED (
             SELECT NULL::text AS nom, NULL::geometry AS g WHERE false
           )`;

    const res = await db.execute(sql`
      WITH ${sql.raw(regNormCte)},
      ${sql.raw(depNormCte)},
      raw_feats AS (
        SELECT
          (elem->>'idx')::int AS idx,
          ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((elem->'geometry')::text), 4326)) AS raw_g
        FROM jsonb_array_elements(${payloadStr}::jsonb) AS elem
        WHERE elem->'geometry' IS NOT NULL AND (elem->'geometry')::text <> 'null'
      ),
      input_feats AS (
        SELECT
          idx,
          CASE
            WHEN GeometryType(raw_g) IN ('POINT', 'MULTIPOINT', 'LINESTRING', 'MULTILINESTRING') THEN raw_g
            WHEN ST_IsValid(raw_g) THEN raw_g
            ELSE ST_MakeValid(raw_g)
          END AS g
        FROM raw_feats
      ),
      with_cent AS (
        SELECT
          idx,
          g,
          CASE
            WHEN GeometryType(g) = 'POINT' THEN g
            ELSE ST_Centroid(g)
          END AS c
        FROM input_feats
      )
      SELECT
        fg.idx,
        ${sql.raw(buildAreaHaExpr('fg.g'))} AS area_ha,
        ${sql.raw(buildPerimKmExpr('fg.g'))} AS perim_km,
        ST_X(fg.c)::float8 AS cent_lon,
        ST_Y(fg.c)::float8 AS cent_lat,
        CASE
          WHEN ST_X(fg.c) BETWEEN -24 AND -6 AND ST_Y(fg.c) BETWEEN 4 AND 26
          THEN ST_X(ST_Transform(fg.c, 32628))::float8
          ELSE NULL
        END AS utm_x,
        CASE
          WHEN ST_X(fg.c) BETWEEN -24 AND -6 AND ST_Y(fg.c) BETWEEN 4 AND 26
          THEN ST_Y(ST_Transform(fg.c, 32628))::float8
          ELSE NULL
        END AS utm_y,
        COALESCE(reg.reg_names, ARRAY[]::text[]) AS regions,
        COALESCE(dep.dep_names, ARRAY[]::text[]) AS departements
      FROM with_cent fg
      LEFT JOIN LATERAL (
        SELECT ARRAY_AGG(DISTINCT r.nom ORDER BY r.nom) AS reg_names
        FROM reg_norm r
        WHERE fg.c && r.g AND ST_Intersects(fg.c, r.g)
      ) reg ON true
      LEFT JOIN LATERAL (
        SELECT ARRAY_AGG(DISTINCT d.nom ORDER BY d.nom) AS dep_names
        FROM dep_norm d
        WHERE fg.c && d.g AND ST_Intersects(fg.c, d.g)
      ) dep ON true
      ORDER BY fg.idx ASC
    `);

    for (const row of extractRows(res)) {
      const idx = Number(row.idx);
      const regionsArr = Array.isArray(row.regions)
        ? row.regions.filter(Boolean).map((s: any) => repairMojibakeString(String(s)))
        : [];
      const depsArr = Array.isArray(row.departements)
        ? row.departements.filter(Boolean).map((s: any) => repairMojibakeString(String(s)))
        : [];
      const lonNum = Number(row.cent_lon);
      const latNum = Number(row.cent_lat);
      const utmXNum = row.utm_x !== null && row.utm_x !== undefined ? Number(row.utm_x) : NaN;
      const utmYNum = row.utm_y !== null && row.utm_y !== undefined ? Number(row.utm_y) : NaN;
      perIdxMetrics.set(idx, {
        areaHa: Number(Number(row.area_ha || 0).toFixed(3)),
        perimKm: Number(Number(row.perim_km || 0).toFixed(3)),
        centroidLon: Number.isFinite(lonNum) ? Number(lonNum.toFixed(6)) : null,
        centroidLat: Number.isFinite(latNum) ? Number(latNum.toFixed(6)) : null,
        utmX: Number.isFinite(utmXNum) ? Number(utmXNum.toFixed(2)) : null,
        utmY: Number.isFinite(utmYNum) ? Number(utmYNum.toFixed(2)) : null,
        regions: regionsArr,
        departements: depsArr,
      });
    }
    }
  } catch (err) {
    console.warn('[SIG-WORKBENCH] PostGIS preview enrichment fallback:', (err as any)?.message || err);
  }

  const allRegions = new Set<string>();
  const allDepartements = new Set<string>();
  let totalSurfaceHa = 0;
  let totalPerimeterKm = 0;

  const featuresSummary = flatItems.map((it) => {
    const m = perIdxMetrics.get(it.idx) || {
      areaHa: 0,
      perimKm: 0,
      centroidLon: null,
      centroidLat: null,
      utmX: null,
      utmY: null,
      regions: [],
      departements: [],
    };
    m.regions.forEach((r) => allRegions.add(r));
    m.departements.forEach((d) => allDepartements.add(d));
    totalSurfaceHa += m.areaHa;
    totalPerimeterKm += m.perimKm;
    return {
      idx: it.idx,
      layerId: it.layerId,
      layerName: it.layerName,
      name: it.name,
      geomType: it.geomType,
      areaHa: m.areaHa,
      perimKm: m.perimKm,
      centroidLon: m.centroidLon,
      centroidLat: m.centroidLat,
      utmX: m.utmX,
      utmY: m.utmY,
      regions: m.regions,
      departements: m.departements,
      outOfBounds: it.outOfBounds,
    };
  });

  const layersSummary = layers.map((layer) => {
    const layerFeats = featuresSummary.filter((f) => f.layerId === layer.layerId);
    const layerRegions = new Set<string>();
    let areaHa = 0;
    let perimKm = 0;
    for (const f of layerFeats) {
      areaHa += f.areaHa;
      perimKm += f.perimKm;
      f.regions.forEach((r) => layerRegions.add(r));
    }
    return {
      layerId: layer.layerId,
      name: layer.name,
      format: layer.format,
      appliedCrs: layer.appliedCrs,
      missingPrj: Boolean(layer.missingPrj),
      cadColor: layer.cadColor,
      featureCount: layer.featureCount,
      geometryTypes: layer.geometryTypes,
      warnings: layer.warnings,
      areaHa: Number(areaHa.toFixed(3)),
      perimKm: Number(perimKm.toFixed(3)),
      regions: Array.from(layerRegions).sort(),
    };
  });

  return {
    previewGeoJson,
    layers: layersSummary,
    featuresSummary,
    attributeColumns: Array.from(attributeColsSet),
    detectedRegions: Array.from(allRegions).sort(),
    detectedDepartements: Array.from(allDepartements).sort(),
    totalSurfaceHa: Number(totalSurfaceHa.toFixed(3)),
    totalPerimeterKm: Number(totalPerimeterKm.toFixed(3)),
  };
}

router.post('/preview', sigUploadFields, async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const crsChoice = normalizeCrsChoice(req.body?.crs);
    const csvOptions = extractCsvOptions(req.body);
    const parsed = await parseSigUpload(
      {
        file: filesMap.file?.[0],
        shp: filesMap.shp?.[0],
        dbf: filesMap.dbf?.[0],
        prj: filesMap.prj?.[0],
        cpg: filesMap.cpg?.[0],
      },
      crsChoice,
      csvOptions
    );
    if (parsed.meta?.needsColumnMapping || parsed.layers.length === 0) {
      return res.json({
        meta: parsed.meta,
        layers: [],
        previewGeoJson: { type: 'FeatureCollection', features: [] },
        featuresSummary: [],
        detectedRegions: [],
        detectedDepartements: [],
        totalSurfaceHa: 0,
        totalPerimeterKm: 0,
      });
    }
    const enriched = await enrichPreviewWithPostGIS(parsed.layers);
    return res.json({
      meta: parsed.meta,
      ...enriched,
    });
  } catch (err: any) {
    return res.status(400).json({ message: err?.message || "Impossible d'analyser ce fichier SIG." });
  }
});

router.post('/import', sigUploadFields, async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    await ensureSigWorkLayersTable();
    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const crsChoice = normalizeCrsChoice(req.body?.crs);
    const csvOptions = extractCsvOptions(req.body);
    const parsed = await parseSigUpload(
      {
        file: filesMap.file?.[0],
        shp: filesMap.shp?.[0],
        dbf: filesMap.dbf?.[0],
        prj: filesMap.prj?.[0],
        cpg: filesMap.cpg?.[0],
      },
      crsChoice,
      csvOptions
    );
    if (parsed.meta?.needsColumnMapping || parsed.collection.features.length === 0) {
      return res.status(400).json({ message: 'Sélectionnez les colonnes Champ X et Champ Y valides avant importation.' });
    }

    const selectedLayerIdsArr = parseJsonStringArray(req.body?.selectedLayerIds);
    const selectedFeatureIndicesArr = parseJsonNumberArray(req.body?.selectedFeatureIndices);
    const excludedColumnsArr = parseJsonStringArray(req.body?.excludedColumns) || [];
    const addedColumnsArr = parseJsonStringArray(req.body?.addedColumns) || [];
    const renamedColumns = parseJsonStringRecord(req.body?.renamedColumns);
    const featureNameOverrides = parseJsonStringRecord(req.body?.featureNameOverrides);
    let editedPropertiesByIdx: Record<string, Record<string, any>> = {};
    if (req.body?.editedPropertiesByIdx) {
      try {
        const parsedEdits =
          typeof req.body.editedPropertiesByIdx === 'string'
            ? JSON.parse(req.body.editedPropertiesByIdx)
            : req.body.editedPropertiesByIdx;
        if (parsedEdits && typeof parsedEdits === 'object' && !Array.isArray(parsedEdits)) {
          editedPropertiesByIdx = parsedEdits;
        }
      } catch {
        editedPropertiesByIdx = {};
      }
    }
    const includeMetrics = req.body?.includeMetrics === true || String(req.body?.includeMetrics || '').toLowerCase() === 'true';
    const includeCoords = req.body?.includeCoords === true || String(req.body?.includeCoords || '').toLowerCase() === 'true';
    const selectedLayerSet = selectedLayerIdsArr ? new Set(selectedLayerIdsArr) : null;
    const selectedFeatureSet = selectedFeatureIndicesArr ? new Set(selectedFeatureIndicesArr) : null;
    const excludedColsSet = new Set(excludedColumnsArr);
    const featureColorsMap = parseJsonStringRecord(req.body?.featureColors);
    let featureFillOpacitiesMap: Record<string, number> = {};
    if (req.body?.featureFillOpacities) {
      try {
        const parsedFop =
          typeof req.body.featureFillOpacities === 'string'
            ? JSON.parse(req.body.featureFillOpacities)
            : req.body.featureFillOpacities;
        if (parsedFop && typeof parsedFop === 'object' && !Array.isArray(parsedFop)) {
          for (const [k, v] of Object.entries(parsedFop)) {
            const num = Number(v);
            if (Number.isFinite(num)) featureFillOpacitiesMap[String(k)] = Math.max(0, Math.min(1, num));
          }
        }
      } catch {
        featureFillOpacitiesMap = {};
      }
    }

    let enrichedByIdx: Map<number, { areaHa: number; perimKm: number; centroidLon: number | null; centroidLat: number | null; utmX: number | null; utmY: number | null }> | null = null;
    if (includeMetrics || includeCoords) {
      const enriched = await enrichPreviewWithPostGIS(parsed.layers);
      enrichedByIdx = new Map(
        enriched.featuresSummary.map((s) => [
          s.idx,
          {
            areaHa: s.areaHa,
            perimKm: s.perimKm,
            centroidLon: s.centroidLon,
            centroidLat: s.centroidLat,
            utmX: s.utmX,
            utmY: s.utmY,
          },
        ])
      );
    }

    const splitPerFeature =
      req.body?.splitPerFeature === true ||
      String(req.body?.splitPerFeature || '').toLowerCase() === 'true';

    // Reconstruire les couches filtrées en respectant exactement les index globaux de /preview
    const layersToInsert: Array<{ layerId: string; name: string; format: string; collection: typeof parsed.collection }> = [];
    const MAX_SPLIT_LAYERS = 100;
    let globalIdx = 0;
    for (const layer of parsed.layers) {
      const keptFeatures: typeof parsed.collection.features = [];
      for (const feat of layer.collection.features) {
        const idx = globalIdx;
        globalIdx += 1;
        if (selectedLayerSet && !selectedLayerSet.has(layer.layerId)) continue;
        if (selectedFeatureSet && !selectedFeatureSet.has(idx)) continue;

        const nextProps: Record<string, any> = {};
        for (const [k, v] of Object.entries(feat.properties || {})) {
          const finalKey = renamedColumns[k] || k;
          if (!excludedColsSet.has(k) && !excludedColsSet.has(finalKey)) {
            nextProps[finalKey] = v;
          }
        }
        for (const addedCol of addedColumnsArr) {
          if (addedCol && !excludedColsSet.has(addedCol) && !(addedCol in nextProps)) {
            nextProps[addedCol] = '';
          }
        }
        const overriddenName = featureNameOverrides[String(idx)];
        if (overriddenName) {
          nextProps.nom = overriddenName;
        }
        const extra = enrichedByIdx?.get(idx);
        if (includeMetrics && extra) {
          nextProps.surface_ha = extra.areaHa;
          nextProps.perimetre_km = extra.perimKm;
        }
        if (includeCoords && extra) {
          if (extra.utmX !== null) nextProps.utm_x = extra.utmX;
          if (extra.utmY !== null) nextProps.utm_y = extra.utmY;
          if (extra.centroidLon !== null) nextProps.longitude = extra.centroidLon;
          if (extra.centroidLat !== null) nextProps.latitude = extra.centroidLat;
        }
        // Appliquer les cellules éditées manuellement dans la table attributaire d'aperçu
        const cellEdits = editedPropertiesByIdx[String(idx)];
        if (cellEdits && typeof cellEdits === 'object') {
          for (const [ek, ev] of Object.entries(cellEdits)) {
            if (ek && !ek.startsWith('__') && !excludedColsSet.has(ek)) {
              nextProps[ek] = ev;
            }
          }
        }
        // Conserver la coloration et la transparence spécifiques à chaque entité si définies
        const customFeatColor = featureColorsMap[String(idx)];
        if (customFeatColor && /^#[0-9a-fA-F]{6}$/.test(customFeatColor)) {
          nextProps.__sigColor = customFeatColor;
        }
        if (String(idx) in featureFillOpacitiesMap) {
          nextProps.__sigFillOpacity = featureFillOpacitiesMap[String(idx)];
        }
        keptFeatures.push({
          ...feat,
          properties: nextProps,
        });
      }
      if (keptFeatures.length > 0) {
        if (splitPerFeature && keptFeatures.length <= MAX_SPLIT_LAYERS) {
          for (let fi = 0; fi < keptFeatures.length; fi++) {
            const singleFeat = keptFeatures[fi];
            const fp = singleFeat.properties || {};
            const inferredName = [
              fp.nom,
              fp.name,
              fp.NOM,
              fp.NAME,
              fp.Nom,
              fp.Name,
              fp.libelle,
              fp.LIBELLE,
              fp.label,
              fp.title,
              fp.Points,
              fp.Point,
              fp.Matricules,
              fp.Borne,
              fp.identifiant,
              fp.ID,
              fp.id,
            ].find((v) => v !== null && v !== undefined && String(v).trim() !== '');
            const entityLayerName = inferredName
              ? normalizeOriginalFilename(String(inferredName).trim())
              : `${normalizeOriginalFilename(layer.name || parsed.baseName)} #${fi + 1}`;
            layersToInsert.push({
              layerId: layer.layerId,
              name: entityLayerName,
              format: layer.format,
              collection: { type: 'FeatureCollection', features: [singleFeat] },
            });
          }
        } else {
          layersToInsert.push({
            layerId: layer.layerId,
            name: layer.name,
            format: layer.format,
            collection: { type: 'FeatureCollection', features: keptFeatures },
          });
        }
      }
    }

    if (layersToInsert.length === 0) {
      return res.status(400).json({ message: 'Sélectionnez au moins une entité ou une couche à importer.' });
    }

    const customName = req.body?.name ? normalizeOriginalFilename(String(req.body.name)) : '';
    const baseColor = /^#[0-9a-fA-F]{6}$/.test(String(req.body?.color || '')) ? String(req.body.color) : '#dc2626';
    const rawFillOpacity = Number(req.body?.fillOpacity);
    const baseFillOpacity = Number.isFinite(rawFillOpacity) ? Math.max(0, Math.min(1, rawFillOpacity)) : 0.32;
    const layerColorsMap = parseJsonStringRecord(req.body?.layerColors);
    let layerFillOpacitiesMap: Record<string, number> = {};
    if (req.body?.layerFillOpacities) {
      try {
        const parsedOp =
          typeof req.body.layerFillOpacities === 'string'
            ? JSON.parse(req.body.layerFillOpacities)
            : req.body.layerFillOpacities;
        if (parsedOp && typeof parsedOp === 'object' && !Array.isArray(parsedOp)) {
          for (const [k, v] of Object.entries(parsedOp)) {
            const num = Number(v);
            if (Number.isFinite(num)) layerFillOpacitiesMap[String(k)] = Math.max(0, Math.min(1, num));
          }
        }
      } catch {
        layerFillOpacitiesMap = {};
      }
    }
    const createdRows: ReturnType<typeof formatWorkLayerRow>[] = [];

    for (let i = 0; i < layersToInsert.length; i++) {
      const target = layersToInsert[i];
      const layerName = (
        splitPerFeature
          ? normalizeOriginalFilename(target.name || customName || parsed.baseName)
          : layersToInsert.length === 1
            ? customName || normalizeOriginalFilename(target.name || parsed.baseName)
            : normalizeOriginalFilename(target.name)
      ).slice(0, 120);
      const customLayerColor = layerColorsMap[target.layerId];
      const keptCustomColors = Array.from(
        new Set(
          target.collection.features
            .map((f: any) => f?.properties?.__sigColor)
            .filter((c: any): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c))
        )
      );
      const allShareCustomColor =
        keptCustomColors.length === 1 &&
        target.collection.features.every((f: any) => f?.properties?.__sigColor === keptCustomColors[0]);
      const color = allShareCustomColor
        ? keptCustomColors[0]
        : customLayerColor && /^#[0-9a-fA-F]{6}$/.test(customLayerColor)
          ? customLayerColor
          : layersToInsert.length === 1
            ? baseColor
            : MULTI_LAYER_PALETTE[i % MULTI_LAYER_PALETTE.length];

      const keptCustomFillOps = target.collection.features
        .map((f: any) => f?.properties?.__sigFillOpacity)
        .filter((v: any): v is number => typeof v === 'number' && Number.isFinite(v));
      const allShareCustomFillOp =
        keptCustomFillOps.length === target.collection.features.length &&
        keptCustomFillOps.length > 0 &&
        keptCustomFillOps.every((v) => v === keptCustomFillOps[0]);
      const fillOpacity = allShareCustomFillOp
        ? keptCustomFillOps[0]
        : target.layerId in layerFillOpacitiesMap
          ? layerFillOpacitiesMap[target.layerId]
          : layersToInsert.length === 1
            ? baseFillOpacity
            : 0.32;
      const geojsonStr = JSON.stringify(target.collection);
      const metrics = await computeMetricsFromGeoJson(geojsonStr);

      const firstProps = target.collection.features[0]?.properties || {};
      const defaultLabelField =
        ['Points', 'Point', 'Matricules', 'Borne', 'nom', 'name', 'NOM', 'NAME', 'libelle', 'label'].find((k) => k in firstProps) ||
        Object.keys(firstProps).find((k) => !k.startsWith('__')) ||
        null;

      const ins = await db.execute(sql`
        INSERT INTO sig_work_layers (
          owner_user_id, name, source_format, color, fill_opacity, label_field, show_labels, is_visible,
          surface_ha, perimeter_km, feature_count, geojson, geom
        )
        SELECT
          ${user.id},
          ${layerName},
          ${target.format},
          ${color},
          ${fillOpacity},
          ${defaultLabelField},
          false,
          true,
          ${metrics.surfaceHa},
          ${metrics.perimeterKm},
          ${metrics.featureCount},
          ${geojsonStr}::jsonb,
          (
            SELECT ST_Collect(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))
            FROM jsonb_array_elements((${geojsonStr}::jsonb)->'features') AS f
            WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
          )
        RETURNING *
      `);
      createdRows.push(formatWorkLayerRow(extractRows(ins)[0]));
    }

    return res.status(201).json({
      layer: createdRows[0],
      layers: createdRows,
      meta: parsed.meta,
    });
  } catch (err: any) {
    console.error('[SIG-WORKBENCH] import failed:', err);
    return res.status(400).json({ message: err?.message || "Impossible d'importer ce fichier SIG." });
  }
});

// 4b. Enregistrer directement un GeoJSON (ex: promouvoir une couche temporaire en travail persistant)
router.post('/layers', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    await ensureSigWorkLayersTable();
    const body = req.body || {};
    const name = normalizeOriginalFilename(String(body.name || 'Couche de travail')).slice(0, 120);
    const color = /^#[0-9a-fA-F]{6}$/.test(String(body.color || '')) ? String(body.color) : '#f59e0b';
    const geojson = body.geojson;
    if (!geojson || geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features) || geojson.features.length === 0) {
      return res.status(400).json({ message: 'GeoJSON valide requis.' });
    }
    const geojsonStr = JSON.stringify(geojson);
    const metrics = await computeMetricsFromGeoJson(geojsonStr);
    const ins = await db.execute(sql`
      INSERT INTO sig_work_layers (
        owner_user_id, name, source_format, operation_type, color, fill_opacity,
        label_field, show_labels, is_visible, surface_ha, perimeter_km, feature_count, geojson, geom
      )
      SELECT
        ${user.id}, ${name}, 'RESULT', ${body.operationType ? String(body.operationType) : null},
        ${color}, 0.42, 'nom', false, true, ${metrics.surfaceHa}, ${metrics.perimeterKm}, ${metrics.featureCount},
        ${geojsonStr}::jsonb,
        (
          SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))
          FROM jsonb_array_elements((${geojsonStr}::jsonb)->'features') AS f
          WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
        )
      RETURNING *
    `);
    return res.status(201).json({ layer: formatWorkLayerRow(extractRows(ins)[0]) });
  } catch (err) {
    console.error('[SIG-WORKBENCH] save layer failed:', err);
    return res.status(500).json({ message: "Impossible d'enregistrer ce travail." });
  }
});

// 5. Modifier style / nom / visibilité / étiquettes / table attributaire (geojson) d'une couche de travail
const updateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  fillOpacity: z.coerce.number().min(0).max(1).optional(),
  labelField: z.string().trim().max(80).nullable().optional(),
  showLabels: z.boolean().optional(),
  isVisible: z.boolean().optional(),
  geojson: z
    .object({
      type: z.literal('FeatureCollection'),
      features: z.array(z.any()),
    })
    .optional(),
});

router.patch('/layers/:id', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    await ensureSigWorkLayersTable();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Identifiant invalide.' });
    const parsed = updateSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: 'Paramètres invalides.' });
    const d = parsed.data;
    const isAdminUser = ['admin', 'superadmin', 'super-admin'].includes(user.role);

    if (d.geojson) {
      const geojsonStr = JSON.stringify(d.geojson);
      const metrics = await computeMetricsFromGeoJson(geojsonStr);
      const updWithGeom = await db.execute(sql`
        UPDATE sig_work_layers
        SET name = COALESCE(${d.name ?? null}, name),
            color = COALESCE(${d.color ?? null}, color),
            fill_opacity = COALESCE(${d.fillOpacity ?? null}, fill_opacity),
            label_field = CASE WHEN ${Object.prototype.hasOwnProperty.call(req.body || {}, 'labelField')} THEN ${d.labelField ?? null} ELSE label_field END,
            show_labels = COALESCE(${typeof d.showLabels === 'boolean' ? d.showLabels : null}, show_labels),
            is_visible = COALESCE(${typeof d.isVisible === 'boolean' ? d.isVisible : null}, is_visible),
            geojson = ${geojsonStr}::jsonb,
            surface_ha = ${metrics.surfaceHa},
            perimeter_km = ${metrics.perimeterKm},
            feature_count = ${metrics.featureCount},
            geom = (
              SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326))))))
              FROM jsonb_array_elements((${geojsonStr}::jsonb)->'features') AS f
              WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
            ),
            updated_at = NOW()
        WHERE id = ${id}
          AND (${isAdminUser} OR owner_user_id = ${user.id})
        RETURNING *
      `);
      const row = extractRows(updWithGeom)[0];
      if (!row) return res.status(404).json({ message: 'Couche de travail introuvable.' });
      return res.json({ layer: formatWorkLayerRow(row), geojsonUpdated: true });
    }

    const upd = await db.execute(sql`
      UPDATE sig_work_layers
      SET name = COALESCE(${d.name ?? null}, name),
          color = COALESCE(${d.color ?? null}, color),
          fill_opacity = COALESCE(${d.fillOpacity ?? null}, fill_opacity),
          label_field = CASE WHEN ${Object.prototype.hasOwnProperty.call(req.body || {}, 'labelField')} THEN ${d.labelField ?? null} ELSE label_field END,
          show_labels = COALESCE(${typeof d.showLabels === 'boolean' ? d.showLabels : null}, show_labels),
          is_visible = COALESCE(${typeof d.isVisible === 'boolean' ? d.isVisible : null}, is_visible),
          updated_at = NOW()
      WHERE id = ${id}
        AND (${isAdminUser} OR owner_user_id = ${user.id})
      RETURNING *
    `);
    const row = extractRows(upd)[0];
    if (!row) return res.status(404).json({ message: 'Couche de travail introuvable.' });
    return res.json({ layer: formatWorkLayerRow(row) });
  } catch (err) {
    console.error('[SIG-WORKBENCH] update layer failed:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour.' });
  }
});

// 6. Suppression groupée de couches de travail (ex: vider un import DWG multi-couches)
router.post('/layers/bulk-delete', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    await ensureSigWorkLayersTable();
    const isAdminUser = ['admin', 'superadmin', 'super-admin'].includes(user.role);
    const deleteAll = req.body?.deleteAll === true;
    if (deleteAll) {
      const del = await db.execute(sql`
        DELETE FROM sig_work_layers
        WHERE (${isAdminUser} OR owner_user_id = ${user.id})
        RETURNING id
      `);
      return res.json({ success: true, deletedCount: extractRows(del).length });
    }
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids = Array.from(
      new Set(
        rawIds
          .map((v: any) => Number(v))
          .filter((n: number) => Number.isInteger(n) && n > 0)
      )
    ) as number[];
    if (ids.length === 0) {
      return res.status(400).json({ message: 'Aucune couche valide sélectionnée.' });
    }
    const idListSql = sql.join(ids.map((id) => sql`${id}`), sql`, `);
    const del = await db.execute(sql`
      DELETE FROM sig_work_layers
      WHERE id IN (${idListSql}) AND (${isAdminUser} OR owner_user_id = ${user.id})
      RETURNING id
    `);
    return res.json({ success: true, deletedCount: extractRows(del).length });
  } catch (err) {
    console.error('[SIG-WORKBENCH] bulk delete layers failed:', err);
    return res.status(500).json({ message: 'Impossible de supprimer ces couches.' });
  }
});

// 6b. Supprimer une couche de travail
router.delete('/layers/:id', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    await ensureSigWorkLayersTable();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Identifiant invalide.' });
    const isAdminUser = ['admin', 'superadmin', 'super-admin'].includes(user.role);
    const del = await db.execute(sql`
      DELETE FROM sig_work_layers
      WHERE id = ${id} AND (${isAdminUser} OR owner_user_id = ${user.id})
      RETURNING id
    `);
    if (extractRows(del).length === 0) {
      return res.status(404).json({ message: 'Couche introuvable ou suppression non autorisée.' });
    }
    return res.json({ success: true, deletedId: id });
  } catch (err) {
    console.error('[SIG-WORKBENCH] delete layer failed:', err);
    return res.status(500).json({ message: 'Impossible de supprimer cette couche.' });
  }
});

// 7. Recalcul exact PostGIS surface (ha) et périmètre (km) par entité et global
router.post('/layers/:id/recalculate', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    await ensureSigWorkLayersTable();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Identifiant invalide.' });
    const found = extractRows(await db.execute(sql`SELECT * FROM sig_work_layers WHERE id = ${id} LIMIT 1`))[0];
    if (!found) return res.status(404).json({ message: 'Couche introuvable.' });

    const rawGeo = found.geojson || { type: 'FeatureCollection', features: [] };
    const geojsonStr = JSON.stringify(rawGeo);
    const perFeatRes = extractRows(
      await db.execute(sql`
        WITH feats AS (
          SELECT ordinality::int - 1 AS idx, value AS f
          FROM jsonb_array_elements((${geojsonStr}::jsonb)->'features') WITH ORDINALITY
        ),
        geoms AS (
          SELECT idx, ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)) AS g
          FROM feats
          WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
        )
        SELECT
          idx,
          COALESCE(CASE WHEN GeometryType(g) IN ('POLYGON', 'MULTIPOLYGON') THEN ST_Area(g::geography) / 10000.0 ELSE 0 END, 0)::float8 AS area_ha,
          COALESCE(
            CASE
              WHEN GeometryType(g) IN ('POLYGON', 'MULTIPOLYGON') THEN ST_Perimeter(g::geography) / 1000.0
              WHEN GeometryType(g) IN ('LINESTRING', 'MULTILINESTRING') THEN ST_Length(g::geography) / 1000.0
              ELSE 0
            END, 0
          )::float8 AS perim_km
        FROM geoms
        ORDER BY idx ASC
      `)
    );
    const metricByIdx = new Map<number, { areaHa: number; perimKm: number }>();
    let totalHa = 0;
    let totalKm = 0;
    for (const row of perFeatRes) {
      const a = Number(Number(row.area_ha || 0).toFixed(4));
      const p = Number(Number(row.perim_km || 0).toFixed(4));
      metricByIdx.set(Number(row.idx), { areaHa: a, perimKm: p });
      totalHa += a;
      totalKm += p;
    }
    const updatedGeo = {
      type: 'FeatureCollection',
      features: (Array.isArray(rawGeo.features) ? rawGeo.features : []).map((f: any, idx: number) => {
        const m = metricByIdx.get(idx);
        return {
          ...f,
          properties: {
            ...(f?.properties || {}),
            ...(m ? { surface_ha: m.areaHa, perimetre_km: m.perimKm } : {}),
          },
        };
      }),
    };
    const updatedStr = JSON.stringify(updatedGeo);
    const metrics = {
      surfaceHa: Number(totalHa.toFixed(4)),
      perimeterKm: Number(totalKm.toFixed(4)),
      featureCount: updatedGeo.features.length,
    };

    const upd = await db.execute(sql`
      UPDATE sig_work_layers
      SET geojson = ${updatedStr}::jsonb,
          surface_ha = ${metrics.surfaceHa},
          perimeter_km = ${metrics.perimeterKm},
          feature_count = ${metrics.featureCount},
          updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `);
    return res.json({ layer: formatWorkLayerRow(extractRows(upd)[0]), metrics });
  } catch (err) {
    console.error('[SIG-WORKBENCH] recalculate failed:', err);
    return res.status(500).json({ message: 'Erreur lors du recalcul PostGIS.' });
  }
});

// 7b. Recalcul exact PostGIS surface (ha) et périmètre (km) sur un GeoJSON en mémoire (couche Temp)
router.post('/recalculate-geojson', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    const rawGeo = req.body?.geojson;
    if (!rawGeo || rawGeo.type !== 'FeatureCollection' || !Array.isArray(rawGeo.features)) {
      return res.status(400).json({ message: 'GeoJSON FeatureCollection valide requis.' });
    }
    const geojsonStr = JSON.stringify(rawGeo);
    const perFeatRes = extractRows(
      await db.execute(sql`
        WITH feats AS (
          SELECT ordinality::int - 1 AS idx, value AS f
          FROM jsonb_array_elements((${geojsonStr}::jsonb)->'features') WITH ORDINALITY
        ),
        geoms AS (
          SELECT idx, ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)) AS g
          FROM feats
          WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
        )
        SELECT
          idx,
          COALESCE(CASE WHEN GeometryType(g) IN ('POLYGON', 'MULTIPOLYGON') THEN ST_Area(g::geography) / 10000.0 ELSE 0 END, 0)::float8 AS area_ha,
          COALESCE(
            CASE
              WHEN GeometryType(g) IN ('POLYGON', 'MULTIPOLYGON') THEN ST_Perimeter(g::geography) / 1000.0
              WHEN GeometryType(g) IN ('LINESTRING', 'MULTILINESTRING') THEN ST_Length(g::geography) / 1000.0
              ELSE 0
            END, 0
          )::float8 AS perim_km
        FROM geoms
        ORDER BY idx ASC
      `)
    );
    const metricByIdx = new Map<number, { areaHa: number; perimKm: number }>();
    let totalHa = 0;
    let totalKm = 0;
    for (const row of perFeatRes) {
      const a = Number(Number(row.area_ha || 0).toFixed(4));
      const p = Number(Number(row.perim_km || 0).toFixed(4));
      metricByIdx.set(Number(row.idx), { areaHa: a, perimKm: p });
      totalHa += a;
      totalKm += p;
    }
    const updatedGeo = {
      type: 'FeatureCollection',
      features: rawGeo.features.map((f: any, idx: number) => {
        const m = metricByIdx.get(idx);
        return {
          ...f,
          properties: {
            ...(f?.properties || {}),
            ...(m ? { surface_ha: m.areaHa, perimetre_km: m.perimKm } : {}),
          },
        };
      }),
    };
    return res.json({
      geojson: updatedGeo,
      metrics: {
        surfaceHa: Number(totalHa.toFixed(4)),
        perimeterKm: Number(totalKm.toFixed(4)),
        featureCount: updatedGeo.features.length,
      },
    });
  } catch (err) {
    console.error('[SIG-WORKBENCH] recalculate-geojson failed:', err);
    return res.status(500).json({ message: 'Erreur lors du recalcul PostGIS.' });
  }
});

// 8. Analyse spatiale multi-couches (couches actives carte + couches travail DB ou Temp)
const geoJsonFcSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(z.any()),
});

const analyzeSchema = z.object({
  workLayerId: z.coerce.number().int().optional(),
  sourceGeoJson: geoJsonFcSchema.optional(),
  sourceName: z.string().trim().max(120).optional(),
  targetLayers: z.array(z.string()).min(1, 'Sélectionnez au moins une couche cible active ou téléversée.'),
  targetLabels: z.record(z.string()).optional(),
  inlineTargets: z.record(geoJsonFcSchema).optional(),
  operation: z.enum(['encroachment', 'intersection', 'clip', 'difference', 'sym_difference']).default('encroachment'),
  outputColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  saveResult: z.boolean().optional(),
  resultName: z.string().trim().max(120).optional(),
});

function sanitizeTypeSlug(input: string): string {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

router.post('/analyze', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    await ensureSigWorkLayersTable();
    const parsed = analyzeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || "Requête d'analyse invalide." });
    }
    const {
      workLayerId,
      sourceGeoJson,
      sourceName,
      targetLayers,
      targetLabels = {},
      inlineTargets = {},
      operation,
      outputColor = '#f59e0b',
      saveResult = false,
      resultName,
    } = parsed.data;

    let baseLayerName = sourceName || 'Couche source';
    let baseAreaHa = 0;
    let sourceGeoStr: string | null = null;

    if (sourceGeoJson && sourceGeoJson.features.length > 0) {
      sourceGeoStr = JSON.stringify(sourceGeoJson);
      const metrics = await computeMetricsFromGeoJson(sourceGeoStr);
      baseAreaHa = metrics.surfaceHa;
    } else if (workLayerId && workLayerId > 0) {
      const baseLayer = extractRows(await db.execute(sql`SELECT * FROM sig_work_layers WHERE id = ${workLayerId} LIMIT 1`))[0];
      if (!baseLayer) return res.status(404).json({ message: 'Couche de travail introuvable.' });
      baseLayerName = String(baseLayer.name || baseLayerName);
      baseAreaHa = Number(baseLayer.surface_ha || 0);
      sourceGeoStr = JSON.stringify(baseLayer.geojson || { type: 'FeatureCollection', features: [] });
    } else {
      return res.status(400).json({ message: 'Couche source requise pour cette analyse.' });
    }

    const overlaps: Array<{
      layerKey: string;
      layerLabel: string;
      featureName: string;
      overlapHa: number;
      overlapPercent: number;
      perimeterKm: number;
    }> = [];
    const resultFeatures: any[] = [];

    for (const rawKey of targetLayers) {
      const inlineTargetFc = inlineTargets[rawKey];
      if (inlineTargetFc && Array.isArray(inlineTargetFc.features) && inlineTargetFc.features.length > 0) {
        const displayLabel = targetLabels[rawKey] || rawKey;
        const targetGeoStr = JSON.stringify(inlineTargetFc);
        if (operation === 'difference' || operation === 'sym_difference') {
          const diffRes = extractRows(
            await db.execute(
              operation === 'sym_difference'
                ? sql`
                    WITH work AS (
                      SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))) AS g
                      FROM jsonb_array_elements((${sourceGeoStr}::jsonb)->'features') AS f
                      WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
                    ),
                    refs AS (
                      SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))) AS g
                      FROM jsonb_array_elements((${targetGeoStr}::jsonb)->'features') AS f
                      WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
                    ),
                    parts AS (
                      SELECT 'source_only' AS part_kind, ST_MakeValid(CASE WHEN r.g IS NULL THEN w.g ELSE ST_Difference(w.g, r.g) END) AS g
                      FROM work w LEFT JOIN refs r ON true
                      WHERE w.g IS NOT NULL
                      UNION ALL
                      SELECT 'target_only' AS part_kind, ST_MakeValid(CASE WHEN w.g IS NULL THEN r.g ELSE ST_Difference(r.g, w.g) END) AS g
                      FROM refs r LEFT JOIN work w ON true
                      WHERE r.g IS NOT NULL
                    )
                    SELECT
                      part_kind,
                      ST_AsGeoJSON(g) AS geojson,
                      ${sql.raw(buildAreaHaExpr('g'))} AS area_ha,
                      ${sql.raw(buildPerimKmExpr('g'))} AS perim_km
                    FROM parts
                    WHERE g IS NOT NULL AND NOT ST_IsEmpty(g)
                  `
                : sql`
                    WITH work AS (
                      SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))) AS g
                      FROM jsonb_array_elements((${sourceGeoStr}::jsonb)->'features') AS f
                      WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
                    ),
                    refs AS (
                      SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))) AS g
                      FROM jsonb_array_elements((${targetGeoStr}::jsonb)->'features') AS f
                      WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
                    ),
                    diff AS (
                      SELECT 'source_only' AS part_kind, ST_MakeValid(CASE WHEN r.g IS NULL THEN w.g ELSE ST_Difference(w.g, r.g) END) AS g
                      FROM work w LEFT JOIN refs r ON true
                      WHERE w.g IS NOT NULL
                    )
                    SELECT
                      part_kind,
                      ST_AsGeoJSON(g) AS geojson,
                      ${sql.raw(buildAreaHaExpr('g'))} AS area_ha,
                      ${sql.raw(buildPerimKmExpr('g'))} AS perim_km
                    FROM diff
                    WHERE g IS NOT NULL AND NOT ST_IsEmpty(g)
                  `
            )
          );
          for (const r of diffRes) {
            if (!r.geojson) continue;
            const areaHa = Number(Number(r.area_ha || 0).toFixed(4));
            const perimKm = Number(Number(r.perim_km || 0).toFixed(4));
            const isTargetOnly = String(r.part_kind) === 'target_only';
            const partLabel = isTargetOnly
              ? `${displayLabel} hors ${baseLayerName}`
              : `${baseLayerName} hors ${displayLabel}`;
            resultFeatures.push({
              type: 'Feature',
              geometry: JSON.parse(String(r.geojson)),
              properties: {
                nom: partLabel,
                origine: isTargetOnly ? displayLabel : baseLayerName,
                couche_cible: displayLabel,
                surface_ha: areaHa,
                perimetre_km: perimKm,
              },
            });
            overlaps.push({
              layerKey: rawKey,
              layerLabel: displayLabel,
              featureName: partLabel,
              overlapHa: areaHa,
              overlapPercent: baseAreaHa > 0 && !isTargetOnly ? Number(((areaHa / baseAreaHa) * 100).toFixed(2)) : 0,
              perimeterKm: perimKm,
            });
          }
        } else if (operation === 'clip') {
          // Couper (Clip QGIS) : découpe chaque entité de la couche source selon le masque (contour) de la couche cible
          const clipRes = extractRows(
            await db.execute(sql`
              WITH sfeats AS (
                SELECT
                  COALESCE(f->'properties'->>'nom', f->'properties'->>'name', f->'properties'->>'NOM', f->'properties'->>'NAME', ${baseLayerName}) AS feat_name,
                  COALESCE(f->'properties', '{}'::jsonb) AS feat_props,
                  ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326))) AS g
                FROM jsonb_array_elements((${sourceGeoStr}::jsonb)->'features') AS f
                WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
              ),
              mask AS (
                SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))) AS g
                FROM jsonb_array_elements((${targetGeoStr}::jsonb)->'features') AS f
                WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
              ),
              clipped AS (
                SELECT
                  s.feat_name,
                  s.feat_props,
                  ST_MakeValid(ST_Intersection(s.g, m.g)) AS cg
                FROM sfeats s, mask m
                WHERE s.g IS NOT NULL AND m.g IS NOT NULL AND ST_Intersects(s.g, m.g)
              )
              SELECT
                feat_name,
                feat_props,
                ST_AsGeoJSON(cg) AS geojson,
                ${sql.raw(buildAreaHaExpr('cg'))} AS area_ha,
                ${sql.raw(buildPerimKmExpr('cg'))} AS perim_km
              FROM clipped
              WHERE cg IS NOT NULL AND NOT ST_IsEmpty(cg)
              ORDER BY area_ha DESC
              LIMIT 200
            `)
          );
          for (const r of clipRes) {
            if (!r.geojson) continue;
            const areaHa = Number(Number(r.area_ha || 0).toFixed(4));
            const perimKm = Number(Number(r.perim_km || 0).toFixed(4));
            const srcProps = r.feat_props && typeof r.feat_props === 'object' ? (r.feat_props as Record<string, any>) : {};
            const featLabel = String(r.feat_name || baseLayerName);
            resultFeatures.push({
              type: 'Feature',
              geometry: JSON.parse(String(r.geojson)),
              properties: {
                ...srcProps,
                nom: featLabel,
                masque_coupe: displayLabel,
                surface_ha: areaHa,
                perimetre_km: perimKm,
              },
            });
            overlaps.push({
              layerKey: rawKey,
              layerLabel: displayLabel,
              featureName: featLabel,
              overlapHa: areaHa,
              overlapPercent: baseAreaHa > 0 ? Number(((areaHa / baseAreaHa) * 100).toFixed(2)) : 0,
              perimeterKm: perimKm,
            });
          }
        } else {
          const interRes = extractRows(
            await db.execute(sql`
              WITH work AS (
                SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))) AS g
                FROM jsonb_array_elements((${sourceGeoStr}::jsonb)->'features') AS f
                WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
              ),
              tfeats AS (
                SELECT
                  COALESCE(f->'properties'->>'nom', f->'properties'->>'name', f->'properties'->>'NOM', f->'properties'->>'NAME', ${displayLabel}) AS feat_name,
                  ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326))) AS g
                FROM jsonb_array_elements((${targetGeoStr}::jsonb)->'features') AS f
                WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
              ),
              inters AS (
                SELECT
                  t.feat_name,
                  ST_MakeValid(ST_Intersection(w.g, t.g)) AS ig
                FROM tfeats t, work w
                WHERE w.g IS NOT NULL AND t.g IS NOT NULL AND ST_Intersects(w.g, t.g)
              )
              SELECT
                feat_name,
                ST_AsGeoJSON(ig) AS geojson,
                ${sql.raw(buildAreaHaExpr('ig'))} AS area_ha,
                ${sql.raw(buildPerimKmExpr('ig'))} AS perim_km
              FROM inters
              WHERE ig IS NOT NULL AND NOT ST_IsEmpty(ig)
              ORDER BY area_ha DESC
              LIMIT 100
            `)
          );
          for (const r of interRes) {
            const areaHa = Number(Number(r.area_ha || 0).toFixed(4));
            const perimKm = Number(Number(r.perim_km || 0).toFixed(4));
            if (areaHa <= 0.0001 && !r.geojson) continue;
            const pct = baseAreaHa > 0 ? Number(((areaHa / baseAreaHa) * 100).toFixed(2)) : 0;
            overlaps.push({
              layerKey: rawKey,
              layerLabel: displayLabel,
              featureName: String(r.feat_name || displayLabel),
              overlapHa: areaHa,
              overlapPercent: pct,
              perimeterKm: perimKm,
            });
            if (r.geojson) {
              resultFeatures.push({
                type: 'Feature',
                geometry: JSON.parse(String(r.geojson)),
                properties: {
                  nom: String(r.feat_name || displayLabel),
                  couche_cible: displayLabel,
                  surface_ha: areaHa,
                  ratio_pct: pct,
                  perimetre_km: perimKm,
                },
              });
            }
          }
        }
        continue;
      }

      let tableName = '';
      let geomExpr = '';
      let notNullExpr = '';
      let labelExpr = '';
      let extraWhere = '1=1';
      let displayLabel = targetLabels[rawKey] || rawKey;

      if (rawKey.startsWith('work_layer:')) {
        const otherId = Number(rawKey.slice('work_layer:'.length));
        if (!Number.isInteger(otherId) || otherId <= 0 || otherId === workLayerId) continue;
        const otherRow = extractRows(await db.execute(sql`SELECT id, name FROM sig_work_layers WHERE id = ${otherId} LIMIT 1`))[0];
        if (!otherRow) continue;
        tableName = 'sig_work_layers';
        geomExpr = 't.geom';
        notNullExpr = 't.geom IS NOT NULL';
        labelExpr = `COALESCE(t.name, 'Couche #${otherId}')`;
        extraWhere = `t.id = ${otherId}`;
        displayLabel = targetLabels[rawKey] || String(otherRow.name);
      } else if (rawKey.startsWith('protected_type:')) {
        const typeSlug = sanitizeTypeSlug(rawKey.slice('protected_type:'.length));
        if (!typeSlug) continue;
        const cols = await getTableColumns('protected_zones');
        const has4326 = cols.has('geom_4326');
        const hasGeom = cols.has('geom');
        if (!has4326 && !hasGeom) continue;
        tableName = 'protected_zones';
        geomExpr = has4326 && hasGeom ? 'COALESCE(t.geom_4326, t.geom)' : has4326 ? 't.geom_4326' : 't.geom';
        notNullExpr = has4326 && hasGeom ? '(t.geom_4326 IS NOT NULL OR t.geom IS NOT NULL)' : `${geomExpr} IS NOT NULL`;
        labelExpr = `COALESCE(t.name, t."type", 'Zone protégée')`;
        extraWhere = `trim(both '_' from regexp_replace(lower(translate(COALESCE(t."type", ''), 'éèêëàâäîïôöùûüçÉÈÊËÀÂÄÎÏÔÖÙÛÜÇ', 'eeeeaaaiioouuucEEEEAAAIIOOUUUC')), '[^a-z0-9]+', '_', 'g')) = '${typeSlug}'`;
        displayLabel = targetLabels[rawKey] || typeSlug;
      } else if (rawKey.startsWith('hunting_type:')) {
        const typeSlug = sanitizeTypeSlug(rawKey.slice('hunting_type:'.length));
        if (!typeSlug) continue;
        const cols = await getTableColumns('zones');
        const geomCol = ['geometry', 'geom'].find((c) => cols.has(c)) || '';
        if (!geomCol) continue;
        tableName = 'zones';
        geomExpr = `t.${geomCol}`;
        notNullExpr = `t.${geomCol} IS NOT NULL`;
        labelExpr = `COALESCE(t.name, t."type", 'Zone de chasse')`;
        extraWhere = `trim(both '_' from regexp_replace(lower(translate(COALESCE(t."type", ''), 'éèêëàâäîïôöùûüçÉÈÊËÀÂÄÎÏÔÖÙÛÜÇ', 'eeeeaaaiioouuucEEEEAAAIIOOUUUC')), '[^a-z0-9]+', '_', 'g')) = '${typeSlug}'`;
        displayLabel = targetLabels[rawKey] || typeSlug;
      } else {
        const cfg = OFFICIAL_TARGET_LAYERS[rawKey];
        if (!cfg) continue;
        const cols = await getTableColumns(cfg.table);
        const geomCol = cfg.geomCandidates.find((c) => cols.has(c)) || '';
        if (!geomCol) continue;
        tableName = cfg.table;
        if (cfg.table === 'protected_zones' && cols.has('geom_4326') && cols.has('geom')) {
          geomExpr = 'COALESCE(t.geom_4326, t.geom)';
          notNullExpr = '(t.geom_4326 IS NOT NULL OR t.geom IS NOT NULL)';
        } else {
          geomExpr = `t.${geomCol}`;
          notNullExpr = `t.${geomCol} IS NOT NULL`;
        }
        labelExpr = cfg.labelExpr.replace(/\b(name|nom|"type")\b/g, 't.$1');
        displayLabel = targetLabels[rawKey] || cfg.label;
      }

      const normGeom = buildNormalizedGeomExpr(geomExpr);

      if (operation === 'difference' || operation === 'sym_difference') {
        const diffRes = extractRows(
          await db.execute(
            operation === 'sym_difference'
              ? sql`
                  WITH work AS (
                    SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))) AS g
                    FROM jsonb_array_elements((${sourceGeoStr}::jsonb)->'features') AS f
                    WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
                  ),
                  refs AS (
                    SELECT ST_UnaryUnion(ST_Collect(${sql.raw(normGeom)})) AS g
                    FROM ${sql.raw(tableName)} t, work w
                    WHERE ${sql.raw(notNullExpr)} AND (${sql.raw(extraWhere)}) AND w.g IS NOT NULL AND ST_Intersects(${sql.raw(normGeom)}, w.g)
                  ),
                  parts AS (
                    SELECT 'source_only' AS part_kind, ST_MakeValid(CASE WHEN r.g IS NULL THEN w.g ELSE ST_Difference(w.g, r.g) END) AS g
                    FROM work w LEFT JOIN refs r ON true
                    WHERE w.g IS NOT NULL
                    UNION ALL
                    SELECT 'target_only' AS part_kind, ST_MakeValid(CASE WHEN w.g IS NULL THEN r.g ELSE ST_Difference(r.g, w.g) END) AS g
                    FROM refs r LEFT JOIN work w ON true
                    WHERE r.g IS NOT NULL
                  )
                  SELECT
                    part_kind,
                    ST_AsGeoJSON(g) AS geojson,
                    ${sql.raw(buildAreaHaExpr('g'))} AS area_ha,
                    ${sql.raw(buildPerimKmExpr('g'))} AS perim_km
                  FROM parts
                  WHERE g IS NOT NULL AND NOT ST_IsEmpty(g)
                `
              : sql`
                  WITH work AS (
                    SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))) AS g
                    FROM jsonb_array_elements((${sourceGeoStr}::jsonb)->'features') AS f
                    WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
                  ),
                  refs AS (
                    SELECT ST_UnaryUnion(ST_Collect(${sql.raw(normGeom)})) AS g
                    FROM ${sql.raw(tableName)} t, work w
                    WHERE ${sql.raw(notNullExpr)} AND (${sql.raw(extraWhere)}) AND w.g IS NOT NULL AND ST_Intersects(${sql.raw(normGeom)}, w.g)
                  ),
                  diff AS (
                    SELECT 'source_only' AS part_kind, ST_MakeValid(CASE WHEN r.g IS NULL THEN w.g ELSE ST_Difference(w.g, r.g) END) AS g
                    FROM work w LEFT JOIN refs r ON true
                    WHERE w.g IS NOT NULL
                  )
                  SELECT
                    part_kind,
                    ST_AsGeoJSON(g) AS geojson,
                    ${sql.raw(buildAreaHaExpr('g'))} AS area_ha,
                    ${sql.raw(buildPerimKmExpr('g'))} AS perim_km
                  FROM diff
                  WHERE g IS NOT NULL AND NOT ST_IsEmpty(g)
                `
          )
        );
        for (const r of diffRes) {
          if (!r.geojson) continue;
          const areaHa = Number(Number(r.area_ha || 0).toFixed(4));
          const perimKm = Number(Number(r.perim_km || 0).toFixed(4));
          const isTargetOnly = String(r.part_kind) === 'target_only';
          const partLabel = isTargetOnly
            ? `${displayLabel} hors ${baseLayerName}`
            : `${baseLayerName} hors ${displayLabel}`;
          resultFeatures.push({
            type: 'Feature',
            geometry: JSON.parse(String(r.geojson)),
            properties: {
              nom: partLabel,
              origine: isTargetOnly ? displayLabel : baseLayerName,
              couche_cible: displayLabel,
              surface_ha: areaHa,
              perimetre_km: perimKm,
            },
          });
          overlaps.push({
            layerKey: rawKey,
            layerLabel: displayLabel,
            featureName: partLabel,
            overlapHa: areaHa,
            overlapPercent: baseAreaHa > 0 && !isTargetOnly ? Number(((areaHa / baseAreaHa) * 100).toFixed(2)) : 0,
            perimeterKm: perimKm,
          });
        }
      } else if (operation === 'clip') {
        // Couper (Clip QGIS) : garde la portion de chaque entité source située à l'intérieur du contour de la cible
        const clipRes = extractRows(
          await db.execute(sql`
            WITH sfeats AS (
              SELECT
                COALESCE(f->'properties'->>'nom', f->'properties'->>'name', f->'properties'->>'NOM', f->'properties'->>'NAME', ${baseLayerName}) AS feat_name,
                COALESCE(f->'properties', '{}'::jsonb) AS feat_props,
                ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326))) AS g
              FROM jsonb_array_elements((${sourceGeoStr}::jsonb)->'features') AS f
              WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
            ),
            work AS (
              SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(g))) AS g FROM sfeats
            ),
            mask AS (
              SELECT ST_UnaryUnion(ST_Collect(${sql.raw(normGeom)})) AS g
              FROM ${sql.raw(tableName)} t, work w
              WHERE ${sql.raw(notNullExpr)} AND (${sql.raw(extraWhere)}) AND w.g IS NOT NULL AND ST_Intersects(${sql.raw(normGeom)}, w.g)
            ),
            clipped AS (
              SELECT
                s.feat_name,
                s.feat_props,
                ST_MakeValid(ST_Intersection(s.g, m.g)) AS cg
              FROM sfeats s, mask m
              WHERE s.g IS NOT NULL AND m.g IS NOT NULL AND ST_Intersects(s.g, m.g)
            )
            SELECT
              feat_name,
              feat_props,
              ST_AsGeoJSON(cg) AS geojson,
              ${sql.raw(buildAreaHaExpr('cg'))} AS area_ha,
              ${sql.raw(buildPerimKmExpr('cg'))} AS perim_km
            FROM clipped
            WHERE cg IS NOT NULL AND NOT ST_IsEmpty(cg)
            ORDER BY area_ha DESC
            LIMIT 200
          `)
        );
        for (const r of clipRes) {
          if (!r.geojson) continue;
          const areaHa = Number(Number(r.area_ha || 0).toFixed(4));
          const perimKm = Number(Number(r.perim_km || 0).toFixed(4));
          const srcProps = r.feat_props && typeof r.feat_props === 'object' ? (r.feat_props as Record<string, any>) : {};
          const featLabel = String(r.feat_name || baseLayerName);
          resultFeatures.push({
            type: 'Feature',
            geometry: JSON.parse(String(r.geojson)),
            properties: {
              ...srcProps,
              nom: featLabel,
              masque_coupe: displayLabel,
              surface_ha: areaHa,
              perimetre_km: perimKm,
            },
          });
          overlaps.push({
            layerKey: rawKey,
            layerLabel: displayLabel,
            featureName: featLabel,
            overlapHa: areaHa,
            overlapPercent: baseAreaHa > 0 ? Number(((areaHa / baseAreaHa) * 100).toFixed(2)) : 0,
            perimeterKm: perimKm,
          });
        }
      } else {
        const interRes = extractRows(
          await db.execute(sql`
            WITH work AS (
              SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))) AS g
              FROM jsonb_array_elements((${sourceGeoStr}::jsonb)->'features') AS f
              WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
            ),
            inters AS (
              SELECT
                ${sql.raw(labelExpr)} AS feat_name,
                ST_MakeValid(ST_Intersection(w.g, ${sql.raw(normGeom)})) AS ig
              FROM ${sql.raw(tableName)} t, work w
              WHERE ${sql.raw(notNullExpr)}
                AND w.g IS NOT NULL
                AND (${sql.raw(extraWhere)})
                AND ST_Intersects(w.g, ${sql.raw(normGeom)})
            )
            SELECT
              feat_name,
              ST_AsGeoJSON(ig) AS geojson,
              ${sql.raw(buildAreaHaExpr('ig'))} AS area_ha,
              ${sql.raw(buildPerimKmExpr('ig'))} AS perim_km
            FROM inters
            WHERE ig IS NOT NULL AND NOT ST_IsEmpty(ig)
            ORDER BY area_ha DESC
            LIMIT 100
          `)
        );
        for (const r of interRes) {
          const areaHa = Number(Number(r.area_ha || 0).toFixed(4));
          const perimKm = Number(Number(r.perim_km || 0).toFixed(4));
          if (areaHa <= 0.0001 && !r.geojson) continue;
          const pct = baseAreaHa > 0 ? Number(((areaHa / baseAreaHa) * 100).toFixed(2)) : 0;
          overlaps.push({
            layerKey: rawKey,
            layerLabel: displayLabel,
            featureName: String(r.feat_name || displayLabel),
            overlapHa: areaHa,
            overlapPercent: pct,
            perimeterKm: perimKm,
          });
          if (r.geojson) {
            resultFeatures.push({
              type: 'Feature',
              geometry: JSON.parse(String(r.geojson)),
              properties: {
                nom: String(r.feat_name || displayLabel),
                couche_cible: displayLabel,
                surface_ha: areaHa,
                ratio_pct: pct,
                perimetre_km: perimKm,
              },
            });
          }
        }
      }
    }

    let savedLayer: Record<string, any> | null = null;
    if (saveResult && resultFeatures.length > 0) {
      const resultCollection = { type: 'FeatureCollection', features: resultFeatures };
      const geojsonStr = JSON.stringify(resultCollection);
      const metrics = await computeMetricsFromGeoJson(geojsonStr);
      const opLabel =
        operation === 'clip'
          ? 'Couper'
          : operation === 'difference' || operation === 'sym_difference'
            ? 'Différence'
            : operation === 'intersection'
              ? 'Intersection'
              : 'Empiètement';
      const finalName = (resultName?.trim() || `${opLabel} - ${baseLayerName}`).slice(0, 120);

      const ins = await db.execute(sql`
        INSERT INTO sig_work_layers (
          owner_user_id, name, source_format, operation_type, reference_layer_key, color, fill_opacity,
          label_field, show_labels, is_visible, surface_ha, perimeter_km, feature_count, geojson, geom
        )
        SELECT
          ${user.id},
          ${finalName},
          'RESULT',
          ${operation.toUpperCase()},
          ${targetLayers.join(',')},
          ${outputColor},
          0.45,
          'nom',
          true,
          true,
          ${metrics.surfaceHa},
          ${metrics.perimeterKm},
          ${metrics.featureCount},
          ${geojsonStr}::jsonb,
          (
            SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326)))))
            FROM jsonb_array_elements((${geojsonStr}::jsonb)->'features') AS f
            WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
          )
        RETURNING *
      `);
      savedLayer = formatWorkLayerRow(extractRows(ins)[0]);
    }

    const totalOverlapHa = Number(overlaps.reduce((acc, o) => acc + o.overlapHa, 0).toFixed(4));
    const totalPerimKm = Number(overlaps.reduce((acc, o) => acc + o.perimeterKm, 0).toFixed(4));
    return res.json({
      operation,
      baseLayerName,
      baseAreaHa,
      totalOverlapHa,
      totalPerimKm,
      overlaps,
      resultGeoJson: { type: 'FeatureCollection', features: resultFeatures },
      savedLayer,
    });
  } catch (err: any) {
    console.error('[SIG-WORKBENCH] analyze failed:', err);
    return res.status(500).json({ message: err?.message || "Erreur lors de l'analyse spatiale PostGIS." });
  }
});

// 8b. Fusion multi-couches (2 ou plusieurs couches : regroupement d'entités ou dissolution PostGIS ST_UnaryUnion)
const mergeSchema = z.object({
  sources: z
    .array(
      z.object({
        kind: z.enum(['work_layer', 'temp_layer', 'official']),
        id: z.number().int().optional(),
        key: z.string().optional(),
        name: z.string().min(1).max(160),
        geojson: z.any().optional(),
      })
    )
    .min(2),
  dissolve: z.boolean().optional().default(false),
  resultName: z.string().max(120).optional(),
  outputColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#0b5d3f'),
});

router.post('/merge', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    await ensureSigWorkLayersTable();
    const parsed = mergeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Sélectionnez au moins 2 couches à fusionner.' });
    }
    const { sources, dissolve, resultName } = parsed.data;
    const isAdminUser = ['admin', 'superadmin', 'super-admin'].includes(user.role);

    const collectedFeatures: Array<{ type: 'Feature'; geometry: any; properties: Record<string, any> }> = [];
    const mergedNames: string[] = [];

    for (const src of sources) {
      const cleanSrcName = normalizeOriginalFilename(src.name);
      if (src.kind === 'temp_layer') {
        const feats = Array.isArray(src.geojson?.features) ? src.geojson.features : [];
        if (feats.length === 0) continue;
        mergedNames.push(cleanSrcName);
        for (const f of feats) {
          if (!f?.geometry) continue;
          const props = { ...(f.properties || {}) };
          if (!props.couche_source) props.couche_source = cleanSrcName;
          collectedFeatures.push({ type: 'Feature', geometry: f.geometry, properties: props });
        }
      } else if (src.kind === 'work_layer' && src.id && src.id > 0) {
        const row = extractRows(await db.execute(sql`SELECT * FROM sig_work_layers WHERE id = ${src.id} LIMIT 1`))[0];
        if (!row) continue;
        if (!isAdminUser && Number(row.owner_user_id) !== user.id) continue;
        const formatted = formatWorkLayerRow(row);
        const feats = Array.isArray(formatted.geojson?.features) ? formatted.geojson.features : [];
        if (feats.length === 0) continue;
        mergedNames.push(formatted.name);
        for (const f of feats) {
          if (!f?.geometry) continue;
          const props = { ...(f.properties || {}) };
          if (!props.couche_source) props.couche_source = formatted.name;
          collectedFeatures.push({ type: 'Feature', geometry: f.geometry, properties: props });
        }
      } else if (src.kind === 'official' && src.key) {
        const rawKey = src.key;
        let tableName = '';
        let geomExpr = '';
        let notNullExpr = '';
        let labelExpr = '';
        let extraWhere = '1=1';

        if (rawKey.startsWith('protected_type:')) {
          const typeSlug = sanitizeTypeSlug(rawKey.slice('protected_type:'.length));
          if (!typeSlug) continue;
          const cols = await getTableColumns('protected_zones');
          const has4326 = cols.has('geom_4326');
          const hasGeom = cols.has('geom');
          if (!has4326 && !hasGeom) continue;
          tableName = 'protected_zones';
          geomExpr = has4326 && hasGeom ? 'COALESCE(t.geom_4326, t.geom)' : has4326 ? 't.geom_4326' : 't.geom';
          notNullExpr = has4326 && hasGeom ? '(t.geom_4326 IS NOT NULL OR t.geom IS NOT NULL)' : `${geomExpr} IS NOT NULL`;
          labelExpr = `COALESCE(t.name, t."type", 'Zone protégée')`;
          extraWhere = `LOWER(REGEXP_REPLACE(COALESCE(t."type", ''), '[^a-zA-Z0-9]+', '_', 'g')) = '${typeSlug}'`;
        } else if (rawKey.startsWith('hunting_type:')) {
          const typeSlug = sanitizeTypeSlug(rawKey.slice('hunting_type:'.length));
          if (!typeSlug) continue;
          const cols = await getTableColumns('hunting_zones');
          const has4326 = cols.has('geom_4326');
          const hasGeom = cols.has('geom');
          if (!has4326 && !hasGeom) continue;
          tableName = 'hunting_zones';
          geomExpr = has4326 && hasGeom ? 'COALESCE(t.geom_4326, t.geom)' : has4326 ? 't.geom_4326' : 't.geom';
          notNullExpr = has4326 && hasGeom ? '(t.geom_4326 IS NOT NULL OR t.geom IS NOT NULL)' : `${geomExpr} IS NOT NULL`;
          labelExpr = `COALESCE(t.name, t.nom, 'Zone de chasse')`;
          extraWhere = `LOWER(REGEXP_REPLACE(COALESCE(t."type", t.zone_type, ''), '[^a-zA-Z0-9]+', '_', 'g')) = '${typeSlug}'`;
        } else {
          const cfg = OFFICIAL_TARGET_LAYERS[rawKey];
          if (!cfg) continue;
          const cols = await getTableColumns(cfg.table);
          const foundGeom = cfg.geomCandidates.find((c) => cols.has(c));
          if (!foundGeom) continue;
          tableName = cfg.table;
          geomExpr = `t.${foundGeom}`;
          notNullExpr = `t.${foundGeom} IS NOT NULL`;
          labelExpr = cfg.labelExpr.replace(/\b(nom|name|"type")\b/g, 't.$1');
        }

        const normGeomExpr = buildNormalizedGeomExpr(geomExpr);
        const offRows = extractRows(
          await db.execute(sql`
            SELECT
              ${sql.raw(labelExpr)} AS feat_name,
              ST_AsGeoJSON(${sql.raw(normGeomExpr)}) AS geom_json
            FROM ${sql.raw(tableName)} t
            WHERE ${sql.raw(notNullExpr)} AND ${sql.raw(extraWhere)}
            LIMIT 400
          `)
        );
        if (offRows.length === 0) continue;
        mergedNames.push(cleanSrcName);
        for (const r of offRows) {
          if (!r.geom_json) continue;
          collectedFeatures.push({
            type: 'Feature',
            geometry: JSON.parse(String(r.geom_json)),
            properties: {
              nom: repairMojibakeString(String(r.feat_name || cleanSrcName)),
              couche_source: cleanSrcName,
            },
          });
        }
      }
    }

    if (collectedFeatures.length === 0) {
      return res.status(400).json({ message: 'Aucune géométrie valide trouvée dans les couches sélectionnées.' });
    }

    const finalName = normalizeOriginalFilename(
      resultName?.trim() || `fusion_${mergedNames.slice(0, 2).join('_')}`
    ).slice(0, 120);

    const rawCollection = { type: 'FeatureCollection', features: collectedFeatures };
    const rawGeoStr = JSON.stringify(rawCollection);

    if (dissolve) {
      const dissolvedRows = extractRows(
        await db.execute(sql`
          WITH feats AS (
            SELECT ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON((f->'geometry')::text), 4326))) AS g
            FROM jsonb_array_elements((${rawGeoStr}::jsonb)->'features') AS f
            WHERE f->'geometry' IS NOT NULL AND (f->'geometry')::text <> 'null'
          ),
          unioned AS (
            SELECT ST_MakeValid(ST_UnaryUnion(ST_Collect(g))) AS g
            FROM feats
            WHERE g IS NOT NULL AND NOT ST_IsEmpty(g)
          )
          SELECT
            ST_AsGeoJSON(g) AS geom_json,
            ${sql.raw(buildAreaHaExpr('g'))}::float8 AS area_ha,
            ${sql.raw(buildPerimKmExpr('g'))}::float8 AS perim_km
          FROM unioned
          WHERE g IS NOT NULL AND NOT ST_IsEmpty(g)
        `)
      );
      const dRow = dissolvedRows[0];
      if (!dRow?.geom_json) {
        return res.status(400).json({ message: 'Impossible de dissoudre les géométries sélectionnées.' });
      }
      const areaHa = Number(Number(dRow.area_ha || 0).toFixed(4));
      const perimKm = Number(Number(dRow.perim_km || 0).toFixed(4));
      const dissolvedCollection = {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: JSON.parse(String(dRow.geom_json)),
            properties: {
              nom: finalName,
              couches_fusionnees: mergedNames.join(', '),
              nombre_sources: mergedNames.length,
              surface_ha: areaHa,
              perimetre_km: perimKm,
            },
          },
        ],
      };
      return res.json({
        operation: 'merge',
        dissolve: true,
        resultName: finalName,
        mergedSourcesCount: mergedNames.length,
        totalSurfaceHa: areaHa,
        totalPerimKm: perimKm,
        featureCount: 1,
        resultGeoJson: dissolvedCollection,
      });
    }

    const metrics = await computeMetricsFromGeoJson(rawGeoStr);
    return res.json({
      operation: 'merge',
      dissolve: false,
      resultName: finalName,
      mergedSourcesCount: mergedNames.length,
      totalSurfaceHa: metrics.surfaceHa,
      totalPerimKm: metrics.perimeterKm,
      featureCount: collectedFeatures.length,
      resultGeoJson: rawCollection,
    });
  } catch (err: any) {
    console.error('[SIG-WORKBENCH] merge failed:', err);
    return res.status(500).json({ message: err?.message || 'Erreur lors de la fusion des couches PostGIS.' });
  }
});

// 9. Proxy de tuiles cartographiques strictement whitelisté (évite le blocage CORS lors de l'export PNG/PDF)
router.get('/tile-proxy', async (req: Request, res: Response) => {
  const user = requireSigAccess(req, res);
  if (!user) return;
  try {
    const basemap = String(req.query.basemap || 'osm').trim();
    const z = Number(req.query.z);
    const x = Number(req.query.x);
    const y = Number(req.query.y);
    if (
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 0 ||
      z > 20 ||
      x < 0 ||
      y < 0 ||
      x >= Math.pow(2, z) ||
      y >= Math.pow(2, z)
    ) {
      return res.status(400).json({ message: 'Coordonnées de tuile invalides.' });
    }

    const sub = String((x + y) % 4);
    const osmSub = ['a', 'b', 'c'][(x + y) % 3];
    let tileUrl = '';
    if (basemap === 'google_hybrid' || basemap === 'google-hybrid') {
      tileUrl = `https://mt${sub}.google.com/vt/lyrs=y&x=${x}&y=${y}&z=${z}`;
    } else if (basemap === 'google_satellite' || basemap === 'google-satellite') {
      tileUrl = `https://mt${sub}.google.com/vt/lyrs=s&x=${x}&y=${y}&z=${z}`;
    } else if (basemap === 'google_plan' || basemap === 'google-plan') {
      tileUrl = `https://mt${sub}.google.com/vt/lyrs=m&x=${x}&y=${y}&z=${z}`;
    } else if (basemap === 'satellite' || basemap === 'esri_satellite' || basemap === 'esri-satellite') {
      tileUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
    } else if (basemap === 'topo') {
      tileUrl = `https://${osmSub}.tile.opentopomap.org/${z}/${x}/${y}.png`;
    } else if (basemap === 'osm') {
      tileUrl = `https://${osmSub}.tile.openstreetmap.org/${z}/${x}/${y}.png`;
    } else {
      return res.status(400).json({ message: 'Fond de carte non autorisé.' });
    }

    const upstream = await fetch(tileUrl, {
      headers: {
        'User-Agent': 'SYSCoDi-MapComposer/1.0 (+https://syscodi.org)',
        Accept: 'image/png,image/jpeg,image/webp,*/*',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!upstream.ok) {
      return res.status(502).end();
    }
    const contentType = upstream.headers.get('content-type') || 'image/png';
    const arrBuf = await upstream.arrayBuffer();
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(Buffer.from(arrBuf));
  } catch {
    return res.status(502).end();
  }
});

export default router;
