import { sql } from 'drizzle-orm';
import { db } from '../db.js';

export function normalizeGeoName(value?: string | null): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[-_/'’]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractFirstCoordFromGeometry(geom: any): number[] | null {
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

/**
 * Détecte de façon fiable le système de coordonnées d'un shapefile/GeoJSON :
 * - Supporte .prj ESRI (ex: WGS_1984_UTM_Zone_28N avec underscores, UTM 29N, EPSG:3857, WGS84)
 * - Vérifie TOUJOURS les bornes réelles des coordonnées afin d'empêcher qu'un fichier UTM en mètres
 *   ne soit jamais interprété en degrés WGS84 (cause des superficies aberrantes en milliards d'ha).
 */
export function detectShapefileProjection(
  prjText?: string | null,
  sampleCoords?: number[] | null,
  hint?: string | null
): string {
  let detected = 'EPSG:4326';

  if (prjText && prjText.trim().length > 0) {
    if ((/UTM/i.test(prjText) && /zone[\s_-]*28/i.test(prjText)) || /32628/.test(prjText)) {
      detected = 'EPSG:32628';
    } else if ((/UTM/i.test(prjText) && /zone[\s_-]*29/i.test(prjText)) || /32629/.test(prjText)) {
      detected = 'EPSG:32629';
    } else if (/Pseudo[\s_-]*Mercator|Popular Visualisation|3857|900913/i.test(prjText)) {
      detected = 'EPSG:3857';
    } else if (/WGS[\s_-]*(?:19)?84/i.test(prjText) || /4326/.test(prjText)) {
      detected = 'EPSG:4326';
    }
  } else if (hint && hint.trim().length > 0) {
    detected = hint.trim();
  }

  // Garde-fou absolu basé sur les coordonnées réelles du polygone
  if (sampleCoords && sampleCoords.length >= 2) {
    const x = Number(sampleCoords[0]);
    const y = Number(sampleCoords[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const looksLikeProjected = Math.abs(x) > 180 || Math.abs(y) > 90;
      const looksLikeSenegalDegrees = x >= -25 && x <= -5 && y >= 8 && y <= 22;

      if (looksLikeProjected && detected === 'EPSG:4326') {
        if (x >= 100_000 && x <= 950_000 && y >= 1_000_000 && y <= 2_300_000) {
          detected = 'EPSG:32628';
        } else {
          detected = 'EPSG:3857';
        }
      } else if (looksLikeSenegalDegrees && detected !== 'EPSG:4326') {
        detected = 'EPSG:4326';
      }
    }
  }

  return detected;
}

/**
 * Expression SQL PostGIS de superficie sûre (km²) pour une colonne géométrie 4326 :
 * - Force SRID 4326 si SRID = 0 afin de ne jamais lever d'erreur sur ST_Transform
 * - Pour le Sénégal (emprise lon [-22..-8], lat [10..20]) : projection métrique officielle UTM 28N (EPSG:32628)
 * - Si coordonnées inversées (lat/lon échangées : X in [10..20], Y in [-22..-8]) : ST_FlipCoordinates puis UTM 28N
 * - Ailleurs : LEAST(CCW, CW) sur Geography(ST_MakeValid(...)) -> impossible de calculer le complément terrestre en milliards d'ha
 */
export function buildSafeZoneAreaKm2Sql(geomCol = 'geometry') {
  const g4326 = `(CASE WHEN ST_SRID(${geomCol}) = 0 THEN ST_SetSRID(ST_Force2D(${geomCol}), 4326) ELSE ST_Force2D(${geomCol}) END)`;
  return sql.raw(`
    CASE
      WHEN ${geomCol} IS NULL OR ST_IsEmpty(${geomCol}) THEN NULL
      WHEN ST_XMin(${geomCol}) >= -22 AND ST_XMax(${geomCol}) <= -8 AND ST_YMin(${geomCol}) >= 10 AND ST_YMax(${geomCol}) <= 20
        THEN ST_Area(ST_Transform(ST_MakeValid(${g4326}), 32628)) / 1000000.0
      WHEN ST_XMin(${geomCol}) >= 10 AND ST_XMax(${geomCol}) <= 20 AND ST_YMin(${geomCol}) >= -22 AND ST_YMax(${geomCol}) <= -8
        THEN ST_Area(ST_Transform(ST_MakeValid(ST_FlipCoordinates(${g4326})), 32628)) / 1000000.0
      WHEN ST_XMin(${geomCol}) >= -180 AND ST_XMax(${geomCol}) <= 180 AND ST_YMin(${geomCol}) >= -90 AND ST_YMax(${geomCol}) <= 90
        THEN LEAST(
          ST_Area(Geography(ST_ForcePolygonCCW(ST_MakeValid(${g4326})))),
          ST_Area(Geography(ST_ForcePolygonCW(ST_MakeValid(${g4326}))))
        ) / 1000000.0
      ELSE NULL
    END
  `);
}

export function buildSafeZoneAreaHaSql(geomCol = 'geometry') {
  const g4326 = `(CASE WHEN ST_SRID(${geomCol}) = 0 THEN ST_SetSRID(ST_Force2D(${geomCol}), 4326) ELSE ST_Force2D(${geomCol}) END)`;
  return sql.raw(`
    CASE
      WHEN ${geomCol} IS NULL OR ST_IsEmpty(${geomCol}) THEN NULL
      WHEN ST_XMin(${geomCol}) >= -22 AND ST_XMax(${geomCol}) <= -8 AND ST_YMin(${geomCol}) >= 10 AND ST_YMax(${geomCol}) <= 20
        THEN ST_Area(ST_Transform(ST_MakeValid(${g4326}), 32628)) / 10000.0
      WHEN ST_XMin(${geomCol}) >= 10 AND ST_XMax(${geomCol}) <= 20 AND ST_YMin(${geomCol}) >= -22 AND ST_YMax(${geomCol}) <= -8
        THEN ST_Area(ST_Transform(ST_MakeValid(ST_FlipCoordinates(${g4326})), 32628)) / 10000.0
      WHEN ST_XMin(${geomCol}) >= -180 AND ST_XMax(${geomCol}) <= 180 AND ST_YMin(${geomCol}) >= -90 AND ST_YMax(${geomCol}) <= 90
        THEN LEAST(
          ST_Area(Geography(ST_ForcePolygonCCW(ST_MakeValid(${g4326})))),
          ST_Area(Geography(ST_ForcePolygonCW(ST_MakeValid(${g4326}))))
        ) / 10000.0
      ELSE NULL
    END
  `);
}

export function buildNormalizedGeom4326Sql(geomExpr: ReturnType<typeof sql>) {
  return sql`ST_ForcePolygonCCW(ST_MakeValid(ST_Force2D(${geomExpr})))`;
}

function asRows(res: any): any[] {
  return Array.isArray(res) ? res : (res?.rows || []);
}

export interface DbLocationCatalog {
  regions: Array<{ id?: number; nom: string; code?: string }>;
  departements: Array<{ id?: number; nom: string; code?: string; regionId?: number; regionNom?: string }>;
}

export async function getDbLocationsCatalog(): Promise<DbLocationCatalog> {
  const [regColsRes, depColsRes] = await Promise.all([
    db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'regions'
    `),
    db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'departements'
    `),
  ]);

  const regCols = asRows(regColsRes).map((c) => c.column_name);
  const depCols = asRows(depColsRes).map((c) => c.column_name);

  const regIdCol = regCols.includes('id') ? 'id' : null;
  const regNomCol = regCols.includes('nom') ? 'nom' : regCols.includes('name') ? 'name' : null;
  const regCodeCol = regCols.includes('code') ? 'code' : regCols.includes('region_code') ? 'region_code' : null;

  const depIdCol = depCols.includes('id') ? 'id' : null;
  const depNomCol = depCols.includes('nom') ? 'nom' : depCols.includes('nom_dep') ? 'nom_dep' : depCols.includes('name') ? 'name' : null;
  const depCodeCol = depCols.includes('code') ? 'code' : depCols.includes('code_dep') ? 'code_dep' : null;
  const depRegIdCol = depCols.includes('region_id') ? 'region_id' : null;

  const regHasGeom = regCols.includes('geom');
  const depHasGeom = depCols.includes('geom');

  const regions = regNomCol
    ? asRows(
        await db.execute(
          sql.raw(
            `SELECT ${regIdCol ? `"${regIdCol}" AS id,` : ''} "${regNomCol}" AS nom${regCodeCol ? `, "${regCodeCol}" AS code` : ''} FROM regions WHERE "${regNomCol}" IS NOT NULL AND TRIM("${regNomCol}") <> '' ORDER BY "${regNomCol}" ASC`
          )
        )
      )
    : [];

  let departements: Array<{ id?: number; nom: string; code?: string; regionId?: number; regionNom?: string }> = [];
  if (depNomCol) {
    if (regHasGeom && depHasGeom && regNomCol) {
      try {
        // Relier chaque département à sa région via region_id OU par comparaison géométrique spatiale en base
        const spatialQuery = `
          WITH r_norm AS (
            SELECT
              ${regIdCol ? `"${regIdCol}" AS id,` : 'NULL::int AS id,'}
              "${regNomCol}" AS nom,
              ST_MakeValid(
                CASE
                  WHEN ST_SRID(geom) = 32628 THEN ST_Force2D(geom)
                  WHEN ST_SRID(geom) = 0 THEN ST_SetSRID(ST_Force2D(geom), 32628)
                  ELSE ST_Transform(ST_Force2D(geom), 32628)
                END
              ) AS g
            FROM regions
            WHERE geom IS NOT NULL AND "${regNomCol}" IS NOT NULL AND TRIM("${regNomCol}") <> ''
          ),
          d_norm AS (
            SELECT
              ${depIdCol ? `d."${depIdCol}" AS id,` : 'NULL::int AS id,'}
              d."${depNomCol}" AS nom,
              ${depCodeCol ? `d."${depCodeCol}" AS code,` : 'NULL::text AS code,'}
              ${depRegIdCol ? `d."${depRegIdCol}" AS region_id,` : 'NULL::int AS region_id,'}
              ${depRegIdCol && regIdCol ? `r_fk."${regNomCol}" AS fk_region_nom,` : 'NULL::text AS fk_region_nom,'}
              CASE
                WHEN d.geom IS NULL THEN NULL
                WHEN ST_SRID(d.geom) = 32628 THEN ST_MakeValid(ST_Force2D(d.geom))
                WHEN ST_SRID(d.geom) = 0 THEN ST_MakeValid(ST_SetSRID(ST_Force2D(d.geom), 32628))
                ELSE ST_MakeValid(ST_Transform(ST_Force2D(d.geom), 32628))
              END AS dg
            FROM departements d
            ${depRegIdCol && regIdCol ? `LEFT JOIN regions r_fk ON r_fk."${regIdCol}" = d."${depRegIdCol}"` : ''}
            WHERE d."${depNomCol}" IS NOT NULL AND TRIM(d."${depNomCol}") <> ''
          )
          SELECT
            dn.id,
            dn.nom,
            dn.code,
            COALESCE(dn.region_id, rs.id) AS "regionId",
            COALESCE(NULLIF(TRIM(dn.fk_region_nom), ''), rs.nom) AS "regionNom"
          FROM d_norm dn
          LEFT JOIN LATERAL (
            SELECT rn.id, rn.nom
            FROM r_norm rn
            WHERE dn.dg IS NOT NULL
              AND (ST_Intersects(rn.g, ST_PointOnSurface(dn.dg)) OR ST_Intersects(rn.g, dn.dg))
            ORDER BY
              CASE WHEN ST_Intersects(rn.g, ST_PointOnSurface(dn.dg)) THEN 0 ELSE 1 END ASC,
              ST_Area(ST_Intersection(rn.g, dn.dg)) DESC
            LIMIT 1
          ) rs ON TRUE
          ORDER BY dn.nom ASC
        `;
        departements = asRows(await db.execute(sql.raw(spatialQuery)));
      } catch (err) {
        console.warn('[getDbLocationsCatalog] Fallback non-spatial departements:', err);
      }
    }

    if (departements.length === 0) {
      departements = asRows(
        await db.execute(
          sql.raw(
            `SELECT ${depIdCol ? `d."${depIdCol}" AS id,` : ''} d."${depNomCol}" AS nom${depCodeCol ? `, d."${depCodeCol}" AS code` : ''}${depRegIdCol ? `, d."${depRegIdCol}" AS "regionId"` : ''}${depRegIdCol && regNomCol ? `, r."${regNomCol}" AS "regionNom"` : ''} FROM departements d ${depRegIdCol && regIdCol ? `LEFT JOIN regions r ON r."${regIdCol}" = d."${depRegIdCol}"` : ''} WHERE d."${depNomCol}" IS NOT NULL AND TRIM(d."${depNomCol}") <> '' ORDER BY d."${depNomCol}" ASC`
          )
        )
      );
    }
  }

  return { regions, departements };
}

/**
 * Résout canoniquement (region, departement) depuis les tables spatiales `regions` et `departements`
 * pour une ligne existante de `zones` (par plus grande intersection surfacique, puis plus proche voisin <= 25 km).
 */
export async function resolveCanonicalZoneAdminById(zoneId: number): Promise<{ region: string | null; departement: string | null }> {
  try {
    const depRows = asRows(
      await db.execute(sql`
        WITH z AS (
          SELECT ST_Transform(ST_MakeValid(ST_Force2D(geometry)), 32628) AS g
          FROM zones
          WHERE id = ${zoneId}
            AND geometry IS NOT NULL
            AND NOT ST_IsEmpty(geometry)
            AND ST_XMin(geometry) >= -22 AND ST_XMax(geometry) <= -8
            AND ST_YMin(geometry) >= 10 AND ST_YMax(geometry) <= 20
        ),
        d_norm AS (
          SELECT
            d.id,
            d.nom AS dept_nom,
            r.nom AS region_nom,
            ST_MakeValid(
              CASE
                WHEN ST_SRID(d.geom) = 32628 THEN ST_Force2D(d.geom)
                WHEN ST_SRID(d.geom) = 0 THEN ST_SetSRID(ST_Force2D(d.geom), 32628)
                ELSE ST_Transform(ST_Force2D(d.geom), 32628)
              END
            ) AS dg
          FROM departements d
          LEFT JOIN regions r ON r.id = d.region_id
          WHERE d.geom IS NOT NULL
        )
        SELECT
          d_norm.dept_nom,
          d_norm.region_nom,
          CASE WHEN ST_Intersects(d_norm.dg, z.g) THEN ST_Area(ST_Intersection(d_norm.dg, z.g)) ELSE 0 END AS overlap_area,
          ST_Distance(d_norm.dg, z.g) AS dist_m
        FROM z, d_norm
        WHERE ST_Intersects(d_norm.dg, z.g) OR ST_DWithin(d_norm.dg, z.g, 25000)
        ORDER BY overlap_area DESC, dist_m ASC
        LIMIT 1
      `)
    );

    let departement: string | null = depRows[0]?.dept_nom || null;
    let region: string | null = depRows[0]?.region_nom || null;

    if (!region) {
      const regRows = asRows(
        await db.execute(sql`
          WITH z AS (
            SELECT ST_Transform(ST_MakeValid(ST_Force2D(geometry)), 32628) AS g
            FROM zones
            WHERE id = ${zoneId}
              AND geometry IS NOT NULL
              AND NOT ST_IsEmpty(geometry)
              AND ST_XMin(geometry) >= -22 AND ST_XMax(geometry) <= -8
              AND ST_YMin(geometry) >= 10 AND ST_YMax(geometry) <= 20
          ),
          r_norm AS (
            SELECT
              r.nom AS region_nom,
              ST_MakeValid(
                CASE
                  WHEN ST_SRID(r.geom) = 32628 THEN ST_Force2D(r.geom)
                  WHEN ST_SRID(r.geom) = 0 THEN ST_SetSRID(ST_Force2D(r.geom), 32628)
                  ELSE ST_Transform(ST_Force2D(r.geom), 32628)
                END
              ) AS rg
            FROM regions r
            WHERE r.geom IS NOT NULL
          )
          SELECT
            r_norm.region_nom,
            CASE WHEN ST_Intersects(r_norm.rg, z.g) THEN ST_Area(ST_Intersection(r_norm.rg, z.g)) ELSE 0 END AS overlap_area,
            ST_Distance(r_norm.rg, z.g) AS dist_m
          FROM z, r_norm
          WHERE ST_Intersects(r_norm.rg, z.g) OR ST_DWithin(r_norm.rg, z.g, 25000)
          ORDER BY overlap_area DESC, dist_m ASC
          LIMIT 1
        `)
      );
      region = regRows[0]?.region_nom || null;
    }

    return { region, departement };
  } catch (err) {
    console.warn('[zoneGeometryIntegrity] Erreur résolution spatiale zone', zoneId, err);
    return { region: null, departement: null };
  }
}

/**
 * Répare et synchronise une zone précise (géométrie valide CCW, superficie métrique exacte,
 * centroïde, et région/département canoniques issus de la base).
 */
export async function syncZoneMetricsAndAdmin(zoneId: number): Promise<void> {
  try {
    // 1. Si des coordonnées UTM 28N brutes ont été enregistrées en 4326, les reprojeter proprement
    await db.execute(sql`
      UPDATE zones
      SET geometry = ST_ForcePolygonCCW(ST_MakeValid(ST_Transform(ST_SetSRID(ST_Force2D(geometry), 32628), 4326)))
      WHERE id = ${zoneId}
        AND geometry IS NOT NULL
        AND ST_XMin(geometry) > 100000 AND ST_XMax(geometry) < 950000
        AND ST_YMin(geometry) > 1000000 AND ST_YMax(geometry) < 2300000
    `);

    await db.execute(sql`
      UPDATE zones
      SET geometry = ST_ForcePolygonCCW(ST_MakeValid(ST_Transform(ST_SetSRID(ST_Force2D(geometry), 3857), 4326)))
      WHERE id = ${zoneId}
        AND geometry IS NOT NULL
        AND (ABS(ST_XMin(geometry)) > 950000 OR ABS(ST_XMax(geometry)) > 950000 OR ABS(ST_YMin(geometry)) > 2300000 OR ABS(ST_YMax(geometry)) > 2300000)
    `);

    // 2. Normaliser la géométrie + recalculer superficie exacte et centroïde
    await db.execute(sql`
      UPDATE zones
      SET
        geometry = ST_ForcePolygonCCW(ST_MakeValid(ST_Force2D(geometry))),
        area_sq_km = ${buildSafeZoneAreaKm2Sql('ST_ForcePolygonCCW(ST_MakeValid(ST_Force2D(geometry)))')},
        centroid_lat = ST_Y(ST_PointOnSurface(ST_MakeValid(ST_Force2D(geometry)))),
        centroid_lon = ST_X(ST_PointOnSurface(ST_MakeValid(ST_Force2D(geometry))))
      WHERE id = ${zoneId}
        AND geometry IS NOT NULL
        AND NOT ST_IsEmpty(geometry)
    `);

    // 3. Déduire région et département officiels depuis les tables spatiales DB
    const spatial = await resolveCanonicalZoneAdminById(zoneId);
    if (spatial.region || spatial.departement) {
      await db.execute(sql`
        UPDATE zones
        SET
          region = COALESCE(${spatial.region}, region),
          departement = COALESCE(${spatial.departement}, departement)
        WHERE id = ${zoneId}
      `);
    }
  } catch (err) {
    console.warn('[zoneGeometryIntegrity] Échec syncZoneMetricsAndAdmin pour zone', zoneId, err);
  }
}

let integrityPromise: Promise<void> | null = null;

/**
 * Réparation idempotente unique au démarrage/premier accès :
 * - Corrige toutes les zones existantes ayant des coordonnées UTM stockées en 4326 (ex: KOLORE)
 * - Recalcule toute superficie aberrante (> 200 000 km², nulle, ou géométrie invalide)
 * - Aligne région et département strictement sur les noms canoniques des tables DB `regions` et `departements`
 */
export function ensureZonesGeometryAndAdminIntegrity(): Promise<void> {
  if (integrityPromise) return integrityPromise;
  integrityPromise = (async () => {
    try {
      // Phase A: Normaliser les SRID = 0, reprojeter les coordonnées UTM / WebMercator, corriger lat/lon inversées
      try {
        await db.execute(sql`
          UPDATE zones
          SET geometry = ST_SetSRID(ST_Force2D(geometry), 4326)
          WHERE geometry IS NOT NULL AND ST_SRID(geometry) = 0
            AND ST_XMin(geometry) >= -180 AND ST_XMax(geometry) <= 180
            AND ST_YMin(geometry) >= -90 AND ST_YMax(geometry) <= 90
        `);
      } catch (e) {
        console.warn('[zoneGeometryIntegrity] Phase A0 (SRID 0):', e);
      }

      try {
        await db.execute(sql`
          UPDATE zones
          SET geometry = ST_ForcePolygonCCW(ST_MakeValid(ST_Transform(ST_SetSRID(ST_Force2D(geometry), 32628), 4326)))
          WHERE geometry IS NOT NULL
            AND ST_XMin(geometry) > 100000 AND ST_XMax(geometry) < 950000
            AND ST_YMin(geometry) > 1000000 AND ST_YMax(geometry) < 2300000
        `);
      } catch (e) {
        console.warn('[zoneGeometryIntegrity] Phase A1 (UTM 32628):', e);
      }

      try {
        await db.execute(sql`
          UPDATE zones
          SET geometry = ST_ForcePolygonCCW(ST_MakeValid(ST_Transform(ST_SetSRID(ST_Force2D(geometry), 3857), 4326)))
          WHERE geometry IS NOT NULL
            AND (ABS(ST_XMin(geometry)) > 950000 OR ABS(ST_XMax(geometry)) > 950000 OR ABS(ST_YMin(geometry)) > 2300000 OR ABS(ST_YMax(geometry)) > 2300000)
        `);
      } catch (e) {
        console.warn('[zoneGeometryIntegrity] Phase A2 (WebMercator 3857):', e);
      }

      try {
        await db.execute(sql`
          UPDATE zones
          SET geometry = ST_ForcePolygonCCW(ST_MakeValid(ST_FlipCoordinates(ST_SetSRID(ST_Force2D(geometry), 4326))))
          WHERE geometry IS NOT NULL
            AND ST_XMin(geometry) >= 10 AND ST_XMax(geometry) <= 20
            AND ST_YMin(geometry) >= -22 AND ST_YMax(geometry) <= -8
        `);
      } catch (e) {
        console.warn('[zoneGeometryIntegrity] Phase A3 (Flip lat/lon):', e);
      }

      // Phase B: Réparation des géométries invalides / inversées et recalcul exact des surfaces aberrantes
      try {
        await db.execute(sql`
          UPDATE zones
          SET
            geometry = ST_ForcePolygonCCW(ST_MakeValid(ST_SetSRID(ST_Force2D(geometry), 4326))),
            area_sq_km = ${buildSafeZoneAreaKm2Sql('ST_ForcePolygonCCW(ST_MakeValid(ST_SetSRID(ST_Force2D(geometry), 4326)))')},
            centroid_lat = ST_Y(ST_PointOnSurface(ST_MakeValid(ST_SetSRID(ST_Force2D(geometry), 4326)))),
            centroid_lon = ST_X(ST_PointOnSurface(ST_MakeValid(ST_SetSRID(ST_Force2D(geometry), 4326))))
          WHERE geometry IS NOT NULL
            AND NOT ST_IsEmpty(geometry)
            AND (
              NOT ST_IsValid(geometry)
              OR area_sq_km IS NULL
              OR area_sq_km <= 0
              OR area_sq_km > 200000
              OR centroid_lat IS NULL
              OR centroid_lon IS NULL
              OR ABS(centroid_lat) > 90
              OR ABS(centroid_lon) > 180
            )
        `);
      } catch (e) {
        console.warn('[zoneGeometryIntegrity] Phase B (recalc area):', e);
      }

      // Phase C: Aligner region / departement sur les noms officiels de la base (spatial + canonisation)
      const catalog = await getDbLocationsCatalog();
      const validRegSet = new Set(catalog.regions.map((r) => r.nom));
      const validDepSet = new Set(catalog.departements.map((d) => d.nom));
      const regByNorm = new Map(catalog.regions.map((r) => [normalizeGeoName(r.nom), r.nom]));
      const depByNorm = new Map(catalog.departements.map((d) => [normalizeGeoName(d.nom), d.nom]));

      const zonesRows = asRows(
        await db.execute(sql`
          SELECT id, region, departement, (geometry IS NOT NULL AND NOT ST_IsEmpty(geometry)) AS has_geom
          FROM zones
        `)
      );

      for (const z of zonesRows) {
        const curReg = String(z.region || '').trim();
        const curDep = String(z.departement || '').trim();
        const regMissingOrNonCanonical = !curReg || curReg === '-' || (validRegSet.size > 0 && !validRegSet.has(curReg));
        const depMissingOrNonCanonical = !curDep || curDep === '-' || (validDepSet.size > 0 && !validDepSet.has(curDep));

        if (!regMissingOrNonCanonical && !depMissingOrNonCanonical) continue;

        let nextReg = curReg && curReg !== '-' ? (regByNorm.get(normalizeGeoName(curReg)) || null) : null;
        let nextDep = curDep && curDep !== '-' ? (depByNorm.get(normalizeGeoName(curDep)) || null) : null;

        if ((!nextReg || !nextDep) && z.has_geom) {
          const spatial = await resolveCanonicalZoneAdminById(Number(z.id));
          if (!nextReg && spatial.region) nextReg = spatial.region;
          if (!nextDep && spatial.departement) nextDep = spatial.departement;
        }

        if ((nextReg && nextReg !== curReg) || (nextDep && nextDep !== curDep)) {
          await db.execute(sql`
            UPDATE zones
            SET
              region = COALESCE(${nextReg}, region),
              departement = COALESCE(${nextDep}, departement)
            WHERE id = ${Number(z.id)}
          `);
        }
      }
    } catch (err) {
      console.warn('[zoneGeometryIntegrity] Erreur durant ensureZonesGeometryAndAdminIntegrity:', err);
      // Permettre une nouvelle tentative si la DB n'était pas encore prête
      integrityPromise = null;
    }
  })();
  return integrityPromise;
}
