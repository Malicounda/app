import { sql } from 'drizzle-orm';
import { Request, Response } from 'express';
import { db, pg } from '../db.js';
import { TtlCache } from '../lib/ttlCache.js';
import { invalidateAdminDivisionsCache } from '../lib/adminDivisionsService.js';

// Cache GeoJSON pré-sérialisé (Buffer UTF-8, TTL 2 min, borné à 64 entrées) :
// évite de relancer ST_AsGeoJSON + JSON.parse/stringify (~1 Mo) sur chaque chargement carte.
const geoLayersCache = new TtlCache<Buffer>(2 * 60_000, 64, 'geo_layers');

export function invalidateGeoLayersCache(): void {
  geoLayersCache.clear();
  invalidateAdminDivisionsCache();
}

export function getCachedGeoLayer(key: string): Buffer | undefined {
  return geoLayersCache.get(key);
}

export function setCachedGeoLayer(key: string, payload: unknown): Buffer {
  const buf = Buffer.from(JSON.stringify(payload), 'utf8');
  geoLayersCache.set(key, buf);
  return buf;
}

export function sendGeoJsonBuffer(res: Response, buf: Buffer): Response {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, max-age=60');
  return res.send(buf);
}

export const getRegions = async (req: Request, res: Response) => {
  try {
    const cached = geoLayersCache.get('regions');
    if (cached) {
      return sendGeoJsonBuffer(res, cached);
    }

    // Inspecter les colonnes disponibles
    const cols = await db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'regions'
    `) as unknown as { column_name: string }[];
    const has = (c: string) => cols.some(k => k.column_name === c);

    // Colonnes possibles pour les métadonnées
    const idCol = has('id') ? 'id' : null;
    const codeCol = has('code') ? 'code' : (has('region_code') ? 'region_code' : null);
    const nomCol = has('nom') ? 'nom' : (has('name') ? 'name' : (has('region_name') ? 'region_name' : null));
    const paysCol = has('pays') ? 'pays' : null;
    const surfaceCol = has('surface_ha') ? 'surface_ha' : (has('surface_km2') ? 'surface_km2' : null);
    const perimetreCol = has('perimetre_m') ? 'perimetre_m' : (has('perimetre_km') ? 'perimetre_km' : null);
    const statutCol = has('statut_chasse') ? 'statut_chasse' : (has('statuts_chasse') ? 'statuts_chasse' : (has('status') ? 'status' : null));
    const colorCol = has('color') ? 'color' : (has('couleur') ? 'couleur' : null);

    // Colonnes géométriques possibles
    const geomCol = has('geom') ? 'geom'
      : has('geometry') ? 'geometry'
      : has('zone_geo') ? 'zone_geo'
      : null;
    const centerCol = has('centre_geometrique') ? 'centre_geometrique' : (has('center') ? 'center' : null);

    // Construire dynamiquement la SELECT
    const selects: string[] = [];
    if (idCol) selects.push(`"${idCol}" as id`);
    if (codeCol) selects.push(`"${codeCol}" as code`);
    if (nomCol) selects.push(`"${nomCol}" as nom`);
    if (paysCol) selects.push(`"${paysCol}" as pays`);
    if (surfaceCol) selects.push(`"${surfaceCol}" as surface`);
    if (perimetreCol) selects.push(`"${perimetreCol}" as perimetre`);
    if (statutCol) selects.push(`"${statutCol}" as statut`);
    if (colorCol) selects.push(`"${colorCol}" as color`);
    if (centerCol) selects.push(`ST_AsGeoJSON(ST_Transform(ST_Force2D(${centerCol}), 4326)) as centre`);
    if (geomCol) selects.push(`ST_AsGeoJSON(ST_Transform(ST_Force2D(${geomCol}), 4326)) as geometry`);

    if (selects.length === 0 || !geomCol) {
      // Fallback: utiliser region_coordinates (déjà implémenté aussi dans statuses.controller)
      const fallback = await db.execute(sql`
        SELECT region_code, coordinates, status, color FROM region_coordinates
      ` as any);
      const items = Array.isArray(fallback) ? fallback as any : (fallback as any);
      const features = items.map((r: any) => {
        let feature: any = null;
        try { feature = typeof r.coordinates === 'string' ? JSON.parse(r.coordinates) : r.coordinates; } catch { feature = null; }
        const geometry = feature?.geometry ? feature.geometry : feature;
        return geometry ? {
          type: 'Feature',
          geometry,
          properties: {
            code: r.region_code,
            nom: r.region_code, // au minimum, renseigner nom avec code si nom absent
            status: r.status,
            color: r.color,
          }
        } : null;
      }).filter(Boolean);
      return res.json({ type: 'FeatureCollection', features });
    }

    const query = `SELECT ${selects.join(', ')} FROM regions`;
    const rows = await db.execute(sql.raw(query)) as any[];
    const regions = Array.isArray(rows) ? rows : (rows as any);
    const features = regions.map((region: any) => {
      const { geometry, centre, ...properties } = region;
      const nom = properties.nom ?? properties.name ?? null;
      const restProperties = { ...properties };
      return {
        type: 'Feature',
        geometry: geometry ? JSON.parse(geometry) : null,
        properties: {
          ...restProperties,
          nom,
          NOM_REGION: nom,
          centre: centre ? JSON.parse(centre) : null
        }
      };
    }).filter((f: any) => !!f.geometry);

    const buf = setCachedGeoLayer('regions', { type: 'FeatureCollection', features });
    return sendGeoJsonBuffer(res, buf);
  } catch (error) {
    console.error('Error fetching regions:', error);
    res.status(200).json({ type: 'FeatureCollection', features: [] });
  }
};

export const getDepartements = async (req: Request, res: Response) => {
  try {
    const regionParam = typeof req.query.region === 'string' ? req.query.region.trim() : '';
    const cacheKey = `departements:${regionParam.toUpperCase()}`;
    const cached = geoLayersCache.get(cacheKey);
    if (cached) {
      return sendGeoJsonBuffer(res, cached);
    }

    const cols = await db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'departements'
    `) as unknown as { column_name: string }[];
    const has = (c: string) => cols.some(k => k.column_name === c);

    const idCol = has('id') ? 'id' : null;
    const codeCol = has('code') ? 'code' : (has('code_dep') ? 'code_dep' : null);
    const nomCol = has('nom') ? 'nom' : (has('nom_dep') ? 'nom_dep' : (has('name') ? 'name' : null));
    const regionIdCol = has('region_id') ? 'region_id' : null;
    const codeRegionCol = has('code_region') ? 'code_region' : null;
    const paysCol = has('pays') ? 'pays' : null;
    const surfaceCol = has('surface_ha') ? 'surface_ha' : (has('surface_km2') ? 'surface_km2' : null);
    const perimetreCol = has('perimetre_m') ? 'perimetre_m' : (has('perimetre_km') ? 'perimetre_km' : null);
    const statutCol = has('statut_chasse') ? 'statut_chasse' : (has('statuts_chasse') ? 'statuts_chasse' : (has('status') ? 'status' : null));
    const colorCol = has('color') ? 'color' : (has('couleur') ? 'couleur' : null);

    const geomCol = has('geom') ? 'geom' : (has('geometry') ? 'geometry' : (has('zone_geo') ? 'zone_geo' : null));
    const centerCol = has('centre_geometrique') ? 'centre_geometrique' : (has('center') ? 'center' : null);

    const selects: string[] = [];
    if (idCol) selects.push(`d."${idCol}" as id`);
    if (codeCol) selects.push(`d."${codeCol}" as code`);
    if (nomCol) selects.push(`d."${nomCol}" as nom`);
    if (codeRegionCol) selects.push(`d."${codeRegionCol}" as code_region`);
    if (paysCol) selects.push(`d."${paysCol}" as pays`);
    if (surfaceCol) selects.push(`d."${surfaceCol}" as surface`);
    if (perimetreCol) selects.push(`d."${perimetreCol}" as perimetre`);
    if (statutCol) selects.push(`d."${statutCol}" as statut`);
    if (colorCol) selects.push(`d."${colorCol}" as color`);
    if (regionIdCol) selects.push(`d."${regionIdCol}" as region_id`);
    if (centerCol) selects.push(`ST_AsGeoJSON(ST_Transform(ST_Force2D(d.${centerCol}), 4326)) as centre`);
    if (geomCol) selects.push(`ST_AsGeoJSON(ST_Transform(ST_Force2D(d.${geomCol}), 4326)) as geometry`);

    if (!geomCol) {
      return res.json({ type: 'FeatureCollection', features: [] });
    }

    const joinRegionName = has('region_id');
    const selectSql = sql.raw(selects.join(', '));
    const regionNomSql = joinRegionName
      ? (has('nom') ? sql`, r.nom AS region_nom` : (has('name') ? sql`, r.name AS region_nom` : sql``))
      : sql``;
    const joinSql = joinRegionName ? sql`LEFT JOIN regions r ON r.id = d.region_id` : sql``;
    const whereSql = regionParam && joinRegionName
      ? sql`WHERE UPPER(r.nom) = UPPER(${regionParam})`
      : sql``;

    const rows = await db.execute(sql`
      SELECT ${selectSql}${regionNomSql}
      FROM departements d
      ${joinSql}
      ${whereSql}
    `) as any[];
    const departements = Array.isArray(rows) ? rows : (rows as any);
    const features = departements.map((dept: any) => {
      const { geometry, centre, ...properties } = dept;
      const nom = properties.nom ?? properties.name ?? properties.nom_dep ?? null;
      return {
        type: 'Feature',
        geometry: geometry ? JSON.parse(geometry) : null,
        properties: {
          ...properties,
          nom,
          centre: centre ? JSON.parse(centre) : null
        }
      };
    }).filter((f: any) => !!f.geometry);

    const buf = setCachedGeoLayer(cacheKey, { type: 'FeatureCollection', features });
    return sendGeoJsonBuffer(res, buf);
  } catch (error) {
    console.error('Error fetching departements:', error);
    res.status(200).json({ type: 'FeatureCollection', features: [] });
  }
};

export const getCommunes = async (req: Request, res: Response) => {
  try {
    const departementIdParam = req.query.departementId as string | undefined;
    const withArrondissementParam = req.query.withArrondissement as string | undefined;
    const withArrondissement = withArrondissementParam === '1' || String(withArrondissementParam || '').toLowerCase() === 'true';
    const cacheKey = `communes:${departementIdParam || ''}:${withArrondissement ? '1' : '0'}`;
    const cached = geoLayersCache.get(cacheKey);
    if (cached) {
      return sendGeoJsonBuffer(res, cached);
    }

    const cols = await db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'communes'
    `) as unknown as { column_name: string }[];
    const has = (c: string) => cols.some(k => k.column_name === c);

    const idCol = has('id') ? 'id' : null;
    const codeCol = has('code') ? 'code'
      : has('code_commune') ? 'code_commune'
      : has('code_com') ? 'code_com'
      : null;
    const nomCol = has('nom') ? 'nom'
      : has('name') ? 'name'
      : has('libelle') ? 'libelle'
      : null;
    const departementIdCol = has('departement_id') ? 'departement_id'
      : has('dept_id') ? 'dept_id'
      : has('departementid') ? 'departementid'
      : null;
    const regionIdCol = has('region_id') ? 'region_id' : null;
    const statutCol = has('statut_chasse') ? 'statut_chasse'
      : has('statuts_chasse') ? 'statuts_chasse'
      : has('status') ? 'status'
      : null;
    const colorCol = has('color') ? 'color'
      : has('couleur') ? 'couleur'
      : null;
    const surfaceCol = has('surface_ha') ? 'surface_ha'
      : has('surface_km2') ? 'surface_km2'
      : null;
    const perimetreCol = has('perimetre_m') ? 'perimetre_m'
      : has('perimetre_km') ? 'perimetre_km'
      : null;

    const geomCol = has('geom') ? 'geom'
      : has('geometry') ? 'geometry'
      : has('zone_geo') ? 'zone_geo'
      : has('shape') ? 'shape'
      : null;
    const centerCol = has('centre_geometrique') ? 'centre_geometrique'
      : has('center') ? 'center'
      : null;

    if (!geomCol) {
      return res.json({ type: 'FeatureCollection', features: [] });
    }

    const selects: string[] = [];
    if (idCol) selects.push(`c."${idCol}" as id`);
    if (codeCol) selects.push(`c."${codeCol}" as code`);
    if (nomCol) selects.push(`c."${nomCol}" as nom`);
    if (departementIdCol) selects.push(`c."${departementIdCol}" as departement_id`);
    if (regionIdCol) selects.push(`c."${regionIdCol}" as region_id`);
    if (statutCol) selects.push(`c."${statutCol}" as statut`);
    if (colorCol) selects.push(`c."${colorCol}" as color`);
    if (surfaceCol) selects.push(`c."${surfaceCol}" as surface`);
    if (perimetreCol) selects.push(`c."${perimetreCol}" as perimetre`);
    if (centerCol) selects.push(`ST_AsGeoJSON(ST_Transform(ST_Force2D(c.${centerCol}), 4326)) as centre`);
    selects.push(`ST_AsGeoJSON(ST_Transform(ST_Force2D(c.${geomCol}), 4326)) as geometry`);

    const selectSql = sql.raw(selects.join(', '));
    const arrSelectSql = withArrondissement ? sql`, a.nom AS arrondissement_nom` : sql``;
    const arrJoinSql = withArrondissement
      ? sql`LEFT JOIN arrondissements a ON a.geom IS NOT NULL ${departementIdCol ? sql`AND a.departement_id = c.${sql.identifier(departementIdCol)}` : sql``} AND ST_Intersects(a.geom, ST_Transform(ST_PointOnSurface(c.${sql.identifier(geomCol)}), ST_SRID(a.geom)))`
      : sql``;
    const depIdNum = departementIdParam && departementIdCol ? Number(departementIdParam) : NaN;
    const whereSql = Number.isFinite(depIdNum) && departementIdCol
      ? sql`WHERE c.${sql.identifier(departementIdCol)} = ${depIdNum}`
      : sql``;

    const rows = await db.execute(sql`
      SELECT ${selectSql}${arrSelectSql}
      FROM communes c
      ${arrJoinSql}
      ${whereSql}
    `) as any[];
    const communes = Array.isArray(rows) ? rows : (rows as any);
    const features = communes.map((commune: any) => {
      const { geometry, centre, ...properties } = commune;
      const nom = properties.nom ?? properties.name ?? properties.libelle ?? null;
      return {
        type: 'Feature',
        geometry: geometry ? JSON.parse(geometry) : null,
        properties: {
          ...properties,
          nom,
          centre: centre ? JSON.parse(centre) : null,
        }
      };
    }).filter((f: any) => !!f.geometry);

    const buf = setCachedGeoLayer(cacheKey, { type: 'FeatureCollection', features });
    return sendGeoJsonBuffer(res, buf);
  } catch (error) {
    console.error('Error fetching communes:', error);
    res.status(200).json({ type: 'FeatureCollection', features: [] });
  }
};

export const getArrondissements = async (req: Request, res: Response) => {
  try {
    const departementIdParam = req.query.departementId as string | undefined;
    const cacheKey = `arrondissements:${departementIdParam || ''}`;
    const cached = geoLayersCache.get(cacheKey);
    if (cached) {
      return sendGeoJsonBuffer(res, cached);
    }

    const cols = await db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'arrondissements'
    `) as unknown as { column_name: string }[];
    const has = (c: string) => cols.some(k => k.column_name === c);

    const idCol = has('id') ? 'id' : null;
    const codeCol = has('code') ? 'code'
      : has('code_arrondissement') ? 'code_arrondissement'
      : has('code_arr') ? 'code_arr'
      : null;
    const nomCol = has('nom') ? 'nom'
      : has('name') ? 'name'
      : has('libelle') ? 'libelle'
      : null;
    const departementIdCol = has('departement_id') ? 'departement_id'
      : has('dept_id') ? 'dept_id'
      : has('departementid') ? 'departementid'
      : null;
    const statutCol = has('statut_chasse') ? 'statut_chasse'
      : has('statuts_chasse') ? 'statuts_chasse'
      : has('status') ? 'status'
      : null;
    const colorCol = has('color') ? 'color'
      : has('couleur') ? 'couleur'
      : null;
    const surfaceCol = has('surface_ha') ? 'surface_ha'
      : has('surface_km2') ? 'surface_km2'
      : null;
    const perimetreCol = has('perimetre_m') ? 'perimetre_m'
      : has('perimetre_km') ? 'perimetre_km'
      : null;

    const geomCol = has('geom') ? 'geom'
      : has('geometry') ? 'geometry'
      : has('zone_geo') ? 'zone_geo'
      : has('shape') ? 'shape'
      : null;
    const centerCol = has('centre_geometrique') ? 'centre_geometrique'
      : has('center') ? 'center'
      : null;

    if (!geomCol) {
      return res.json({ type: 'FeatureCollection', features: [] });
    }

    const selects: string[] = [];
    if (idCol) selects.push(`a."${idCol}" as id`);
    if (codeCol) selects.push(`a."${codeCol}" as code`);
    if (nomCol) selects.push(`a."${nomCol}" as nom`);
    if (departementIdCol) selects.push(`a."${departementIdCol}" as departement_id`);
    if (statutCol) selects.push(`a."${statutCol}" as statut`);
    if (colorCol) selects.push(`a."${colorCol}" as color`);
    if (surfaceCol) selects.push(`a."${surfaceCol}" as surface`);
    if (perimetreCol) selects.push(`a."${perimetreCol}" as perimetre`);
    if (centerCol) selects.push(`ST_AsGeoJSON(ST_Transform(ST_Force2D(a.${centerCol}), 4326)) as centre`);
    selects.push(`ST_AsGeoJSON(ST_Transform(ST_Force2D(a.${geomCol}), 4326)) as geometry`);

    const selectSql = sql.raw(selects.join(', '));
    const depIdNum = departementIdParam && departementIdCol ? Number(departementIdParam) : NaN;
    const whereSql = Number.isFinite(depIdNum) && departementIdCol
      ? sql`WHERE a.${sql.identifier(departementIdCol)} = ${depIdNum}`
      : sql``;

    const rows = await db.execute(sql`
      SELECT ${selectSql}
      FROM arrondissements a
      ${whereSql}
    `) as any[];
    const arrondissements = Array.isArray(rows) ? rows : (rows as any);
    const features = arrondissements.map((arrond: any) => {
      const { geometry, centre, ...properties } = arrond;
      const nom = properties.nom ?? properties.name ?? properties.libelle ?? null;
      return {
        type: 'Feature',
        geometry: geometry ? JSON.parse(geometry) : null,
        properties: {
          ...properties,
          nom,
          centre: centre ? JSON.parse(centre) : null,
        }
      };
    }).filter((f: any) => !!f.geometry);

    const buf = setCachedGeoLayer(cacheKey, { type: 'FeatureCollection', features });
    return sendGeoJsonBuffer(res, buf);
  } catch (error) {
    console.error('Error fetching arrondissements:', error);
    res.status(200).json({ type: 'FeatureCollection', features: [] });
  }
};

function sqlNormalizeGeoText(expr: string): string {
  return `REGEXP_REPLACE(LOWER(TRIM(TRANSLATE(COALESCE(${expr}, ''), 'àáâãäåçèéêëìíîïñòóôõöùúûüýÿÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝ', 'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY'))), '[^a-z0-9]+', '', 'g')`;
}

/**
 * GET /api/localites
 * Charge les localités (GeoJSON Point) filtrées automatiquement selon le périmètre territorial
 * de l'utilisateur connecté (SuperAdmin/National = tout, IREF/Région = région, Secteur = département,
 * Sous-Secteur/Brigade/Triage = arrondissement/commune ou département).
 */
export const getLocalites = async (req: Request, res: Response) => {
  try {
    const reqUser = (req as any).user || (req as any).session?.user || null;
    const userId = reqUser?.id ? Number(reqUser.id) : null;

    let isSuperAdmin = Boolean(reqUser?.isSuperAdmin);
    let role = String(reqUser?.role || '').toLowerCase();
    let userRegion = String(reqUser?.region || '').trim();
    let userDepartement = String(reqUser?.departement || reqUser?.zone || '').trim();
    let userArrondissement = String(reqUser?.arrondissement || '').trim();
    let userCommune = String(reqUser?.commune || '').trim();
    let serviceLocation = String(reqUser?.serviceLocation || '').toLowerCase();
    let territorialScope = String(reqUser?.territorialScope || '').toUpperCase().trim();

    // Enrichir depuis PostgreSQL pour toujours disposer du périmètre exact à jour
    if (userId && Number.isFinite(userId)) {
      try {
        const uRes = await pg.query(
          `
          SELECT
            u.role,
            u.region,
            u.departement,
            u.arrondissement,
            u.commune,
            u.service_location,
            EXISTS(SELECT 1 FROM super_admins sa WHERE sa.user_id = u.id) AS is_super_admin,
            (
              SELECT rm.territorial_scope
              FROM agents ag
              LEFT JOIN affectations af ON af.agent_id = ag.id_agent AND af.active = true
              LEFT JOIN roles_metier rm ON rm.id = COALESCE(af.role_metier_id, ag.role_metier_id)
              WHERE ag.user_id = u.id
              ORDER BY af.date_affectation DESC NULLS LAST, af.id DESC NULLS LAST
              LIMIT 1
            ) AS territorial_scope
          FROM users u
          WHERE u.id = $1
          LIMIT 1
          `,
          [userId]
        );
        const u = uRes.rows[0];
        if (u) {
          isSuperAdmin = Boolean(u.is_super_admin) || isSuperAdmin;
          role = String(u.role || role).toLowerCase();
          userRegion = String(u.region || userRegion || '').trim();
          userDepartement = String(u.departement || userDepartement || '').trim();
          userArrondissement = String(u.arrondissement || userArrondissement || '').trim();
          userCommune = String(u.commune || userCommune || '').trim();
          serviceLocation = String(u.service_location || serviceLocation || '').toLowerCase();
          territorialScope = String(u.territorial_scope || territorialScope || '').toUpperCase().trim();
        }
      } catch (lookupErr) {
        console.warn('[getLocalites] Fallback sur req.user:', lookupErr);
      }
    }

    // Paramètres optionnels explicites (ex: pour filtres d'un admin national)
    const qRegion = typeof req.query.region === 'string' ? req.query.region.trim() : '';
    const qDept = typeof req.query.departement === 'string' ? req.query.departement.trim() : '';
    const qCommune = typeof req.query.commune === 'string' ? req.query.commune.trim() : '';

    // Nettoyer les valeurs sentinelles globales ("national", "toutes", "all", "senegal")
    const isGlobalSentinel = (val: string): boolean => {
      const n = val
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      return !n || n === 'national' || n === 'nationale' || n === 'toutes' || n === 'tous' || n === 'all' || n === 'senegal';
    };
    if (isGlobalSentinel(userRegion)) userRegion = '';
    if (isGlobalSentinel(userDepartement)) userDepartement = '';
    if (isGlobalSentinel(userArrondissement)) userArrondissement = '';
    if (isGlobalSentinel(userCommune)) userCommune = '';

    // Détermination de la portée territoriale effective :
    // - Admins & SuperAdmins & cadres NATIONAUX : voient TOUTES les localités (sauf filtre explicite)
    // - Agents régionaux / secteur / sous-secteur / brigade / triage : filtrés selon leur circonscription
    const isNational =
      isSuperAdmin ||
      role === 'admin' ||
      role === 'superadmin' ||
      territorialScope === 'NATIONAL';

    let scopeLevel: 'national' | 'region' | 'departement' | 'arrondissement' | 'commune' = 'national';
    let filterRegion = '';
    let filterDept = '';
    let filterArr = '';
    let filterCommune = '';

    if (isNational) {
      if (qCommune) {
        scopeLevel = 'commune';
        filterCommune = qCommune;
        filterDept = qDept;
      } else if (qDept) {
        scopeLevel = 'departement';
        filterDept = qDept;
      } else if (qRegion) {
        scopeLevel = 'region';
        filterRegion = qRegion;
      } else {
        scopeLevel = 'national';
      }
    } else if (
      territorialScope === 'REGIONAL' ||
      role === 'regional-agent' ||
      role === 'regional' ||
      (role === 'agent' && userRegion && !userDepartement)
    ) {
      scopeLevel = 'region';
      filterRegion = userRegion;
    } else {
      const isSubSectorLike =
        serviceLocation.includes('sous-secteur') ||
        serviceLocation.includes('sous secteur') ||
        serviceLocation.includes('brigade') ||
        serviceLocation.includes('triage') ||
        serviceLocation.includes('poste');

      if (isSubSectorLike && userCommune) {
        scopeLevel = 'commune';
        filterCommune = userCommune;
        filterDept = userDepartement;
        filterRegion = userRegion;
      } else if (isSubSectorLike && userArrondissement) {
        scopeLevel = 'arrondissement';
        filterArr = userArrondissement;
        filterDept = userDepartement;
        filterRegion = userRegion;
      } else if (userDepartement) {
        scopeLevel = 'departement';
        filterDept = userDepartement;
        filterRegion = userRegion;
      } else if (userRegion) {
        scopeLevel = 'region';
        filterRegion = userRegion;
      } else {
        scopeLevel = 'national';
      }
    }

    const cacheKey = `localites:v3:${scopeLevel}:${filterRegion.toLowerCase()}:${filterDept.toLowerCase()}:${filterArr.toLowerCase()}:${filterCommune.toLowerCase()}`;
    const cached = geoLayersCache.get(cacheKey);
    if (cached) {
      return sendGeoJsonBuffer(res, cached);
    }

    const runQuery = async (whereSql: string, params: any[]) => {
      const sqlText = `
        SELECT
          l.id,
          l.nom,
          l.region,
          l.departement,
          l.commune,
          l.arrondissement,
          COALESCE(
            l.longitude::double precision,
            CASE WHEN l.geom IS NOT NULL THEN ST_X(ST_Transform(ST_Force2D(l.geom), 4326)) ELSE NULL END
          ) AS lon,
          COALESCE(
            l.latitude::double precision,
            CASE WHEN l.geom IS NOT NULL THEN ST_Y(ST_Transform(ST_Force2D(l.geom), 4326)) ELSE NULL END
          ) AS lat
        FROM localites l
        WHERE (
          (l.longitude IS NOT NULL AND l.latitude IS NOT NULL)
          OR l.geom IS NOT NULL
        )
        ${whereSql ? `AND (${whereSql})` : ''}
        ORDER BY l.nom ASC
      `;
      const result = await pg.query(sqlText, params);
      return result.rows || [];
    };

    const runSpatialQuery = async (polyTable: 'communes' | 'arrondissements' | 'departements' | 'regions', targetName: string) => {
      const sqlText = `
        SELECT DISTINCT ON (l.id)
          l.id,
          l.nom,
          COALESCE(NULLIF(TRIM(l.region), ''), ${polyTable === 'regions' ? 'p.nom' : 'NULL'}) AS region,
          COALESCE(NULLIF(TRIM(l.departement), ''), ${polyTable === 'departements' ? 'p.nom' : 'NULL'}) AS departement,
          COALESCE(NULLIF(TRIM(l.commune), ''), ${polyTable === 'communes' ? 'p.nom' : 'NULL'}) AS commune,
          COALESCE(NULLIF(TRIM(l.arrondissement), ''), ${polyTable === 'arrondissements' ? 'p.nom' : 'NULL'}) AS arrondissement,
          COALESCE(
            l.longitude::double precision,
            CASE WHEN l.geom IS NOT NULL THEN ST_X(ST_Transform(ST_Force2D(l.geom), 4326)) ELSE NULL END
          ) AS lon,
          COALESCE(
            l.latitude::double precision,
            CASE WHEN l.geom IS NOT NULL THEN ST_Y(ST_Transform(ST_Force2D(l.geom), 4326)) ELSE NULL END
          ) AS lat
        FROM localites l
        INNER JOIN ${polyTable} p
          ON l.geom IS NOT NULL
          AND p.geom IS NOT NULL
          AND ${sqlNormalizeGeoText('p.nom')} = ${sqlNormalizeGeoText('$1')}
          AND ST_Intersects(p.geom, ST_Transform(ST_Force2D(l.geom), ST_SRID(p.geom)))
        ORDER BY l.id, l.nom ASC
      `;
      const result = await pg.query(sqlText, [targetName]);
      return result.rows || [];
    };

    let rows: any[] = [];
    if (scopeLevel === 'commune' && filterCommune) {
      rows = await runQuery(`${sqlNormalizeGeoText('l.commune')} = ${sqlNormalizeGeoText('$1')}`, [filterCommune]);
      if (rows.length === 0) rows = await runSpatialQuery('communes', filterCommune);
      if (rows.length === 0 && filterDept) {
        rows = await runQuery(`${sqlNormalizeGeoText('l.departement')} = ${sqlNormalizeGeoText('$1')}`, [filterDept]);
        if (rows.length === 0) rows = await runSpatialQuery('departements', filterDept);
      }
    } else if (scopeLevel === 'arrondissement' && filterArr) {
      rows = await runQuery(`${sqlNormalizeGeoText('l.arrondissement')} = ${sqlNormalizeGeoText('$1')}`, [filterArr]);
      if (rows.length === 0) rows = await runSpatialQuery('arrondissements', filterArr);
      if (rows.length === 0 && filterDept) {
        rows = await runQuery(`${sqlNormalizeGeoText('l.departement')} = ${sqlNormalizeGeoText('$1')}`, [filterDept]);
        if (rows.length === 0) rows = await runSpatialQuery('departements', filterDept);
      }
    } else if (scopeLevel === 'departement' && filterDept) {
      rows = await runQuery(`${sqlNormalizeGeoText('l.departement')} = ${sqlNormalizeGeoText('$1')}`, [filterDept]);
      if (rows.length === 0) rows = await runSpatialQuery('departements', filterDept);
      if (rows.length === 0 && filterRegion) {
        rows = await runQuery(`${sqlNormalizeGeoText('l.region')} = ${sqlNormalizeGeoText('$1')}`, [filterRegion]);
        if (rows.length === 0) rows = await runSpatialQuery('regions', filterRegion);
      }
    } else if (scopeLevel === 'region' && filterRegion) {
      rows = await runQuery(`${sqlNormalizeGeoText('l.region')} = ${sqlNormalizeGeoText('$1')}`, [filterRegion]);
      if (rows.length === 0) rows = await runSpatialQuery('regions', filterRegion);
    } else {
      rows = await runQuery('', []);
    }

    const features = rows
      .filter((r) => Number.isFinite(Number(r.lon)) && Number.isFinite(Number(r.lat)))
      .map((r) => {
        const lon = Number(r.lon);
        const lat = Number(r.lat);
        return {
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: [lon, lat],
          },
          properties: {
            id: r.id,
            nom: r.nom || 'Localité',
            region: r.region || null,
            departement: r.departement || null,
            commune: r.commune || null,
            arrondissement: r.arrondissement || null,
            latitude: lat,
            longitude: lon,
          },
        };
      });

    const payload = {
      type: 'FeatureCollection',
      scope: {
        level: scopeLevel,
        region: filterRegion || null,
        departement: filterDept || null,
        arrondissement: filterArr || null,
        commune: filterCommune || null,
      },
      features,
    };

    const buf = setCachedGeoLayer(cacheKey, payload);
    return sendGeoJsonBuffer(res, buf);
  } catch (error) {
    console.error('[getLocalites] Erreur lors du chargement des localités:', error);
    return res.status(200).json({ type: 'FeatureCollection', features: [] });
  }
};
