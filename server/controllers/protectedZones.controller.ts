import { sql } from 'drizzle-orm';
import { Request, Response } from 'express';
import { db } from '../db.js';
import { TtlCache } from '../lib/ttlCache.js';

interface ProtectedZoneRecord {
  id: number;
  name: string | null;
  type: string | null;
  surface_ha: number | null;
  perimetre_m: number | null;
  geojson: string; // geometry as GeoJSON string
}

type GeomSourceMeta = {
  geomSource: 'geom' | 'zone_geo' | 'geometry' | 'geojson' | null;
  geomSourceType: string | null;
};

const protectedZonesGeoJsonCache = new TtlCache<{ type: 'FeatureCollection'; features: any[] }>(2 * 60 * 1000, 64, 'protected_zones_geojson');
const protectedZonesCountsCache = new TtlCache<Record<string, number>>(2 * 60 * 1000, 8, 'protected_zones_counts');
const protectedZonesSchemaMetaCache = new TtlCache<GeomSourceMeta>(10 * 60 * 1000, 4);

export function invalidateProtectedZonesCache(): void {
  protectedZonesGeoJsonCache.clear();
  protectedZonesCountsCache.clear();
}

export const getAllProtectedZonesAsGeoJSON = async (req: Request, res: Response) => {
  try {
    // Récupérer le paramètre de type si fourni
    const typeFilter = req.query.type as string | undefined;

    // Récupérer les informations de l'utilisateur connecté
    const user = (req as any)?.user;
    const userRole = user?.role as string | undefined;
    const userRegion = user?.region as string | undefined; // Région de l'agent
    const userDepartement = (user?.departement || user?.zone) as string | undefined; // Dépt pour agent de secteur

    // Vérifier si le filtrage régional est activé
    let regionalFilterEnabled = false;
    try {
      const settingResult = await db.execute(sql`
        SELECT setting_value FROM system_settings
        WHERE setting_key = 'regional_filter_protected_zones'
        LIMIT 1
      `);
      if (Array.isArray(settingResult) && settingResult.length > 0) {
        const value = (settingResult[0] as any).setting_value;
        regionalFilterEnabled = value === 'true' || value === '1' || value === 1 || value === true;
      }
    } catch (e) {
      console.warn('[protectedZones] Erreur lors de la récupération du paramètre de filtrage régional:', e);
    }

    // Déterminer le SRID source (32628 pour le Sénégal - UTM Zone 28N)
    const fallbackSrid = parseInt(process.env.PROTECTED_ZONES_SRID || '32628', 10);

    // Harmoniser avec les rôles du frontend pour construire la clé de cache avant d'interroger PostGIS
    const isRegionalAgentEarly = !!(userRegion && (
      userRole === 'regional-agent' ||
      (userRole === 'agent' && !userDepartement)
    ));
    const isSectorAgentEarly = !!(userDepartement && (
      userRole === 'sector-agent' ||
      userRole === 'sub-agent' ||
      (userRole === 'agent')
    ));
    const useRegionalGeomFilterEarly = regionalFilterEnabled && (isRegionalAgentEarly || isSectorAgentEarly);
    const bboxRawKey = (req.query.bbox as string | undefined)?.trim() || '';
    const cacheKey = [
      `type:${(typeFilter || '*').toLowerCase()}`,
      `rf:${useRegionalGeomFilterEarly ? '1' : '0'}`,
      useRegionalGeomFilterEarly
        ? `scope:${isSectorAgentEarly ? 'd:' + String(userDepartement || '').toLowerCase() : 'r:' + String(userRegion || '').toLowerCase()}`
        : 'scope:all',
      `bbox:${bboxRawKey}`,
    ].join('|');

    const cachedGeoJson = protectedZonesGeoJsonCache.get(cacheKey);
    if (cachedGeoJson) {
      res.setHeader('X-Cache', 'HIT');
      return res.status(200).json(cachedGeoJson);
    }

    // Détecter dynamiquement la colonne contenant la géométrie (mis en cache 10 min)
    let geomMeta = protectedZonesSchemaMetaCache.get('protected_zones');
    if (!geomMeta) {
      const cols = await db.execute(sql`
        SELECT column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'protected_zones'
      `) as unknown as { column_name: string; data_type: string }[];

      const findCol = (name: string) => cols.find(c => c.column_name === name);
      const has = (name: string) => !!findCol(name);
      let resolvedSource: 'geom' | 'zone_geo' | 'geometry' | 'geojson' | null = null;
      let resolvedType: string | null = null;
      if (has('geom')) { resolvedSource = 'geom'; resolvedType = findCol('geom')!.data_type; }
      else if (has('zone_geo')) { resolvedSource = 'zone_geo'; resolvedType = findCol('zone_geo')!.data_type; }
      else if (has('geometry')) { resolvedSource = 'geometry'; resolvedType = findCol('geometry')!.data_type; }
      else if (has('geojson')) { resolvedSource = 'geojson'; resolvedType = findCol('geojson')!.data_type; }
      geomMeta = { geomSource: resolvedSource, geomSourceType: resolvedType };
      protectedZonesSchemaMetaCache.set('protected_zones', geomMeta);
    }
    const geomSource = geomMeta.geomSource;
    const geomSourceType = geomMeta.geomSourceType;

    if (!geomSource) {
      console.warn("[protectedZones] Table 'protected_zones' existe mais aucune colonne géométrique trouvée (recherché: geom, zone_geo, geometry, geojson). Retour FeatureCollection vide.");
      return res.status(200).json({ type: 'FeatureCollection', features: [] });
    }

    // Construire la clause de sélection en fonction de la source
    // Si source geometry/json -> ST_GeomFromGeoJSON avec gestion Feature/FeatureCollection
    // Si source geom/zone_geo (déjà de type geometry) -> utiliser directement
    const buildSrcCase = (src: string, srcType: string | null) => {
      if (src === 'geom' || src === 'zone_geo') {
        return `${src} AS geom0`;
      }
      // src = 'geometry' ou 'geojson' (json/jsonb/text)
      const t = (srcType || '').toLowerCase();
      const isJson = t.includes('json');
      const isText = t.includes('char') || t.includes('text');
      if (isJson) {
        return `CASE
            WHEN ${src} IS NULL THEN NULL
            WHEN jsonb_typeof(${src}) = 'object' AND (${src}->>'type') = 'Feature' THEN ST_GeomFromGeoJSON((${src}->'geometry')::text)
            WHEN jsonb_typeof(${src}) = 'object' AND (${src}->>'type') = 'FeatureCollection' THEN ST_Collect(ARRAY(SELECT ST_GeomFromGeoJSON((feat->'geometry')::text) FROM jsonb_array_elements(${src}->'features') AS feat WHERE (feat->'geometry') IS NOT NULL))
            WHEN jsonb_typeof(${src}) = 'object' THEN ST_GeomFromGeoJSON(${src}::text)
            ELSE NULL
          END AS geom0`;
      }
      if (isText) {
        // Colonne texte contenant un GeoJSON (Feature ou geometry). Essayer direct.
        return `CASE
            WHEN ${src} IS NULL OR TRIM(${src}) = '' THEN NULL
            ELSE
              COALESCE(
                -- Tenter d'extraire la géométrie si c'est un Feature
                (
                  CASE
                    WHEN (${src} LIKE '{%\"type\":%\"Feature\"%}' OR ${src} LIKE '{%"type":%"Feature"%}') THEN
                      ST_GeomFromGeoJSON(
                        (
                          CASE
                            WHEN (${src} LIKE '{%\"geometry\":%}' OR ${src} LIKE '{%"geometry":%}') THEN
                              (regexp_replace(${src}, '.*"geometry"\s*:\s*({.*})\s*,\s*"properties".*', '\\1'))
                            ELSE ${src}
                          END
                        )
                      )
                    ELSE ST_GeomFromGeoJSON(${src})
                  END
                ),
                NULL
              )
          END AS geom0`;
      }
      // Fallback inconnu: tenter direct
      return `CASE WHEN ${src} IS NULL THEN NULL ELSE ST_GeomFromGeoJSON(${src}::text) END AS geom0`;
    };

    // Construire la clause WHERE pour le filtrage par type (paramétré)
    const whereClauseSql = typeFilter ? sql`AND type = ${typeFilter}` : sql``;

    // Construire la requête principale avec option de filtrage géométrique par région
    // 1) CTE src: lecture des colonnes et géométrie source
    // 2) CTE norm: normalisation SRID et 2D
    // 3) CTE agent_region: géométrie de la région de l'agent si applicable
    // 4) Sélection finale avec ST_Intersects si agent_region est présent; sinon, pas de filtre spatial

    // Harmoniser avec les rôles du frontend: 'agent' (régional si pas de departement), 'sub-agent' (secteur),
    // et compatibilité avec anciens rôles explicites 'regional-agent'/'sector-agent'.
    const isRegionalAgent = !!(userRegion && (
      userRole === 'regional-agent' ||
      (userRole === 'agent' && !userDepartement)
    ));
    const isSectorAgent = !!(userDepartement && (
      userRole === 'sector-agent' ||
      userRole === 'sub-agent' ||
      (userRole === 'agent')
    ));
    const useRegionalGeomFilter = regionalFilterEnabled && (isRegionalAgent || isSectorAgent);

    // Debug logs
    console.log(`[protectedZones] User: ${user?.username}, Role: ${userRole}, Region: ${userRegion}, Dept: ${userDepartement}`);
    console.log(`[protectedZones] Regional filter enabled: ${regionalFilterEnabled}`);
    console.log(`[protectedZones] Is regional agent: ${isRegionalAgent}, Is sector agent: ${isSectorAgent}`);
    console.log(`[protectedZones] Use regional geom filter: ${useRegionalGeomFilter}`);

    // Préparer des versions normalisées simples des entrées utilisateur (paramétrées via sql``)
    const normalizeStr = (s?: string) => (s || '')
      .toLowerCase()
      .trim();
    const userRegionNorm = normalizeStr(userRegion);
    const userRegionLike = `%${userRegionNorm.toUpperCase()}%`;
    const userDepNorm = normalizeStr(userDepartement);
    const userDepLike = `%${userDepNorm.toUpperCase()}%`;

    // Support optionnel: filtre par BBOX (format bbox=lon1,lat1,lon2,lat2 en WGS84)
    const bboxParam = (req.query.bbox as string | undefined)?.trim();
    let bboxCteSql = sql``;
    let bboxJoinSql = sql``;
    let hasBbox = false;
    if (bboxParam) {
      const parts = bboxParam.split(',').map(s => parseFloat(s.trim()));
      if (parts.length === 4 && parts.every(n => Number.isFinite(n))) {
        const [lon1, lat1, lon2, lat2] = parts;
        hasBbox = true;
        bboxCteSql = sql`viewport AS (SELECT ST_Transform(ST_MakeEnvelope(${lon1}, ${lat1}, ${lon2}, ${lat2}, 4326), ${fallbackSrid}) AS env)`;
        bboxJoinSql = sql`JOIN viewport v ON n.geom_set && v.env`;
      }
    }

    const srcGeomSql = sql.raw(buildSrcCase(geomSource, geomSourceType));
    const cteParts = [];
    if (useRegionalGeomFilter) {
      const regionSubquery = isRegionalAgent
        ? sql`(SELECT geom FROM regions WHERE
            lower(trim(nom)) = ${userRegionNorm}
            OR upper(trim(nom)) LIKE ${userRegionLike}
            OR replace(replace(upper(trim(nom)), chr(200), 'E'), chr(232), 'E') LIKE ${userRegionLike}
            OR translate(upper(trim(nom)), chr(200)||chr(232)||chr(201)||chr(233), 'EEEE') LIKE ${userRegionLike}
            LIMIT 1)`
        : sql`NULL`;
      const deptSubquery = isSectorAgent
        ? sql`(SELECT geom FROM departements WHERE lower(trim(nom)) = ${userDepNorm} OR upper(trim(nom)) LIKE ${userDepLike} LIMIT 1)`
        : sql`NULL`;
      cteParts.push(sql`agent_area AS (SELECT COALESCE(${regionSubquery}, ${deptSubquery}) AS geom)`);
    }
    if (hasBbox) {
      cteParts.push(bboxCteSql);
    }
    cteParts.push(sql`
      src AS (
        SELECT
          id,
          name,
          type,
          surface_ha,
          perimetre_m,
          ${srcGeomSql}
        FROM protected_zones
        WHERE 1=1 ${whereClauseSql}
      )
    `);
    cteParts.push(sql`
      norm AS (
        SELECT
          id,
          name,
          type,
          surface_ha,
          perimetre_m,
          CASE
            WHEN geom0 IS NULL THEN NULL
            WHEN ST_SRID(geom0) = 0 THEN
              ST_SetSRID(
                geom0,
                CASE
                  WHEN abs(ST_XMin(ST_Envelope(geom0))) > 180 OR abs(ST_XMax(ST_Envelope(geom0))) > 180
                    OR abs(ST_YMin(ST_Envelope(geom0))) > 90 OR abs(ST_YMax(ST_Envelope(geom0))) > 90
                  THEN ${fallbackSrid}
                  ELSE 4326
                END
              )
            ELSE geom0
          END AS geom_set
        FROM src
      )
    `);

    const regionalJoinSql = useRegionalGeomFilter
      ? sql`JOIN agent_area ar ON n.geom_set && ar.geom AND ST_Intersects(n.geom_set, ar.geom)`
      : sql``;

    const querySql = sql`
      WITH ${sql.join(cteParts, sql`, `)}
      SELECT
        n.id,
        n.name,
        n.type,
        n.surface_ha,
        n.perimetre_m,
        r.nom AS region,
        d.nom AS departement,
        ST_AsGeoJSON(
          ST_Transform(
            ST_SimplifyPreserveTopology(n.geom_set, 50.0),
            4326
          )
        ) AS geojson
      FROM norm n
      ${regionalJoinSql}
      ${bboxJoinSql}
      LEFT JOIN LATERAL (
        SELECT nom FROM regions r
        WHERE r.geom && n.geom_set AND ST_Intersects(r.geom, n.geom_set)
        LIMIT 1
      ) r ON TRUE
      LEFT JOIN LATERAL (
        SELECT nom FROM departements d
        WHERE d.geom && n.geom_set AND ST_Intersects(d.geom, n.geom_set)
        LIMIT 1
      ) d ON TRUE
      WHERE n.geom_set IS NOT NULL
    `;

    if (regionalFilterEnabled && !useRegionalGeomFilter) {
      console.warn('[protectedZones] Filtrage régional activé mais aucune aire agent déterminée (role/region/departement manquants).');
    }

    const result = await db.execute(querySql) as unknown as ProtectedZoneRecord[];

    console.log(`[protectedZones] Query executed, result count: ${result?.length || 0}`);
    if (useRegionalGeomFilter) {
      console.log(`[protectedZones] Regional filtering was applied for user: ${user?.username}`);
    }

    if (!result) {
      return res.status(404).json({ message: 'Aucune zone protégée trouvée.' });
    }

    const features = result.map(r => {
      let geometry: any = null;
      try { geometry = JSON.parse(r.geojson); } catch (e) { geometry = null; }
      return geometry ? ({
        type: 'Feature' as const,
        geometry,
        properties: {
          id: r.id,
          name: r.name,
          type: r.type,
          surface_ha: r.surface_ha,
          perimetre_m: r.perimetre_m,
          region: (r as any).region || null,
          departement: (r as any).departement || null,
        }
      }) : null;
    }).filter(Boolean);

    const featureCollection = { type: 'FeatureCollection' as const, features };
    protectedZonesGeoJsonCache.set(cacheKey, featureCollection);
    res.setHeader('X-Cache', 'MISS');
    res.status(200).json(featureCollection);
  } catch (error) {
    console.error('Erreur lors de la récupération des zones protégées:', error);
    const e = error as Error;
    res.status(500).json({ message: 'Erreur serveur lors de la récupération des zones protégées.', error: e.message });
  }
};

// DELETE /api/protected-zones/:id
export const deleteProtectedZone = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const idNum = Number(id);
    if (!id || !Number.isInteger(idNum) || idNum <= 0) {
      return res.status(400).json({ message: 'ID invalide' });
    }

    // Vérifier si la zone existe (paramétré)
    const existing = await db.execute(sql`SELECT id FROM protected_zones WHERE id = ${idNum}`) as unknown as { id: number }[];

    if (!existing || existing.length === 0) {
      return res.status(404).json({ message: 'Zone protégée non trouvée' });
    }

    // Supprimer la zone (paramétré)
    await db.execute(sql`DELETE FROM protected_zones WHERE id = ${idNum}`);
    invalidateProtectedZonesCache();

    res.status(200).json({ message: 'Zone protégée supprimée avec succès' });
  } catch (error) {
    console.error('Erreur lors de la suppression de la zone protégée:', error);
    const e = error as Error;
    res.status(500).json({ message: 'Erreur serveur lors de la suppression de la zone protégée.', error: e.message });
  }
};

// PUT /api/protected-zones/:id
export const updateProtectedZone = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { name, type } = req.body;

    const idNum = Number(id);
    if (!id || !Number.isInteger(idNum) || idNum <= 0) {
      return res.status(400).json({ message: 'ID invalide' });
    }

    // Vérifier si la zone existe (paramétré)
    const existing = await db.execute(sql`SELECT id FROM protected_zones WHERE id = ${idNum}`) as unknown as { id: number }[];

    if (!existing || existing.length === 0) {
      return res.status(404).json({ message: 'Zone protégée non trouvée' });
    }

    // Construire la requête de mise à jour (paramétrée)
    const setParts = [];
    if (name !== undefined) setParts.push(sql`name = ${String(name)}`);
    if (type !== undefined) setParts.push(sql`type = ${String(type)}`);

    if (setParts.length === 0) {
      return res.status(400).json({ message: 'Aucune donnée à mettre à jour' });
    }

    const result = await db.execute(sql`
      UPDATE protected_zones
      SET ${sql.join(setParts, sql`, `)}, updated_at = NOW()
      WHERE id = ${idNum}
      RETURNING id, name, type, surface_ha, perimetre_m
    `) as unknown as ProtectedZoneRecord[];
    invalidateProtectedZonesCache();

    res.status(200).json({
      message: 'Zone protégée mise à jour avec succès',
      zone: result[0]
    });
  } catch (error) {
    console.error('Erreur lors de la mise à jour de la zone protégée:', error);
    const e = error as Error;
    res.status(500).json({ message: 'Erreur serveur lors de la mise à jour de la zone protégée.', error: e.message });
  }
};

// GET /api/protected-zones/counts - Compteurs légers par type (mis en cache 2 min)
export const getProtectedZonesCounts = async (req: Request, res: Response) => {
  try {
    const cached = protectedZonesCountsCache.get('counts');
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      return res.status(200).json(cached);
    }
    const q = sql`SELECT lower(type) as type, COUNT(*)::int as count FROM protected_zones WHERE type IS NOT NULL GROUP BY lower(type)`;
    const rows = await db.execute(q) as unknown as { type: string; count: number }[];
    const counts: Record<string, number> = {};
    let total = 0;
    for (const r of rows || []) {
      counts[r.type] = r.count;
      total += r.count;
    }
    counts.total = total;
    protectedZonesCountsCache.set('counts', counts);
    res.setHeader('X-Cache', 'MISS');
    res.status(200).json(counts);
  } catch (error) {
    res.status(500).json({ message: 'Erreur lors du comptage des zones protégées.' });
  }
};
