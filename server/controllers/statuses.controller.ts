import { sql } from 'drizzle-orm';
import { Request, Response } from 'express';
import { db } from '../db.js';
import { invalidateGeoLayersCache } from './regions.controller.js';
const DEBUG_STATUSES = process.env.DEBUG_STATUSES === 'true';
// Define types locally to avoid module resolution issues
type RegionStatus = 'open' | 'partial' | 'closed' | 'unknown';

interface RegionStatusInfo {
  status: RegionStatus;
  color: string;
}

type RegionStatusMap = Record<string, RegionStatusInfo>;

// Drizzle is used instead of Prisma to avoid TLS issues

interface RegionStatusFromDB {
  region_name: string | null;
  status: string | null;
  color: string | null;
}

const extractRows = <T = any>(result: unknown): T[] => {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === 'object' && Array.isArray((result as any).rows)) {
    return (result as any).rows as T[];
  }
  return [];
};

export const getRegionStatuses = async (req: Request, res: Response) => {
  try {
    // Utiliser directement la table regions avec colonnes connues
    const query = sql`SELECT id, nom as region_name, statut_chasse as status, color FROM regions ORDER BY nom ASC`;
    const items = extractRows<any>(await db.execute(query));

    const formattedStatuses = items.reduce((acc: RegionStatusMap, item: any) => {
      const key = item.region_name as string | null;
      if (key) {
        const status = (['open', 'partial', 'closed', 'unknown'].includes(item.status || '')
          ? item.status
          : 'unknown') as RegionStatus;
        acc[key] = {
          status,
          color: item.color || STATUS_COLOR[status] || STATUS_COLOR.unknown,
        };
      }
      return acc;
    }, {} as RegionStatusMap);

    res.status(200).json(formattedStatuses);
  } catch (error) {
    console.error('Error fetching region statuses:', error);
    const errorMessage = error instanceof Error ? error.message : 'An unknown error occurred';
    res.status(500).json({ message: 'Failed to fetch region statuses', error: errorMessage });
  }
};

// ------------------------------
// Helpers dynamiques (globaux)
// ------------------------------
const hasColumn = async (table: string, column: string) => {
  const cols = extractRows<any>(await db.execute(sql`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table}
  ` as any));
  return cols.some((r: any) => r.column_name === column);
};

const pickNameColumn = async (table: string): Promise<string | null> => {
  const candidates = ['nom', 'name', 'libelle', 'label', 'code'];
  for (const c of candidates) {
    if (await hasColumn(table, c)) return c;
  }
  return null;
};

const pickStatusColumn = async (table: string): Promise<string | null> => {
  const candidates = ['statut_chasse', 'statuts_chasse', 'status'];
  for (const c of candidates) {
    if (await hasColumn(table, c)) return c;
  }
  return null;
};

const pickColorColumn = async (table: string): Promise<string | null> => {
  const candidates = ['color', 'couleur'];
  for (const c of candidates) {
    if (await hasColumn(table, c)) return c;
  }
  return null;
};

// Normalise un nom pour comparaison (supprime préfixe Secteur, accents, casse, tirets et espaces multiples)
const normalize = (s: string) =>
  (s || '')
    .replace(/^secteur\s+/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[-_\s]+/g, ' ')
    .trim()
    .toLowerCase();

// Palette par défaut
const STATUS_COLOR: Record<string, string> = {
  open: '#10b981',
  closed: '#ff0000',
  partial: '#fbbf24',
  unknown: '#808080',
};

// ------------------------------
// READ listes pour niveaux infra (avec résolution ID/nom + repli spatial PostGIS)
// ------------------------------
const resolveRegionId = async (regionIdParam?: string, regionNameParam?: string): Promise<number | null> => {
  const raw = (regionIdParam || regionNameParam || '').trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    const found = extractRows<{ id: number }>(await db.execute(sql`SELECT id FROM regions WHERE id = ${id} LIMIT 1`));
    if (found.length > 0) return Number(found[0].id);
  }
  const targetNorm = normalize(regionNameParam || raw);
  const allRegions = extractRows<{ id: number; nom: string }>(await db.execute(sql`SELECT id, nom FROM regions`));
  const matched = allRegions.find((r) => normalize(r.nom) === targetNorm);
  return matched ? Number(matched.id) : null;
};

const resolveDepartementId = async (deptIdParam?: string, deptNameParam?: string): Promise<number | null> => {
  const raw = (deptIdParam || deptNameParam || '').trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    const found = extractRows<{ id: number }>(await db.execute(sql`SELECT id FROM departements WHERE id = ${id} LIMIT 1`));
    if (found.length > 0) return Number(found[0].id);
  }
  const targetNorm = normalize(deptNameParam || raw);
  const allDepts = extractRows<{ id: number; nom: string }>(await db.execute(sql`SELECT id, nom FROM departements`));
  const matched = allDepts.find((d) => normalize(d.nom) === targetNorm);
  return matched ? Number(matched.id) : null;
};

export const getDepartementStatuses = async (req: Request, res: Response) => {
  try {
    const regionIdParam = (req.query.regionId as string | undefined) || undefined;
    const regionNameParam = (req.query.regionName as string | undefined) || undefined;

    if (DEBUG_STATUSES) console.log(`[DEBUG] getDepartementStatuses - regionId: ${regionIdParam}, regionName: ${regionNameParam}`);

    let items: any[] = [];

    if (regionIdParam || regionNameParam) {
      const resolvedRegionId = await resolveRegionId(regionIdParam, regionNameParam);
      if (resolvedRegionId !== null) {
        items = extractRows(await db.execute(sql`
          SELECT id, nom, statut_chasse, color
          FROM departements
          WHERE region_id = ${resolvedRegionId}
          ORDER BY nom ASC
        `));

        // Repli spatial PostGIS si region_id est NULL ou non lié après import Shapefile
        if (items.length === 0) {
          try {
            items = extractRows(await db.execute(sql`
              SELECT DISTINCT d.id, d.nom, d.statut_chasse, d.color
              FROM departements d
              JOIN regions r ON r.id = ${resolvedRegionId}
              WHERE d.geom IS NOT NULL AND r.geom IS NOT NULL
                AND ST_Intersects(ST_PointOnSurface(ST_MakeValid(d.geom)), ST_MakeValid(r.geom))
              ORDER BY d.nom ASC
            `));
          } catch (spatialErr) {
            if (DEBUG_STATUSES) console.warn('[getDepartementStatuses] spatial fallback error:', spatialErr);
          }
        }
      }
    } else {
      items = extractRows(await db.execute(sql`
        SELECT id, nom, statut_chasse, color
        FROM departements
        ORDER BY nom ASC
      `));
    }

    const result = items.map((r: any) => ({
      id: r.id,
      name: r.nom,
      statut: r.statut_chasse ?? 'unknown',
      color: r.color || STATUS_COLOR[r.statut_chasse] || STATUS_COLOR.unknown
    }));

    if (DEBUG_STATUSES) console.log(`[DEBUG] Final departements result (${result.length} items)`);
    return res.status(200).json(result);
  } catch (e: any) {
    console.error('getDepartementStatuses error:', e);
    return res.status(500).json({ message: 'Failed to fetch departements statuses', error: e.message });
  }
};

export const getCommuneStatuses = async (req: Request, res: Response) => {
  try {
    const departementIdParam = (req.query.departementId as string | undefined) || undefined;
    const departementNameParam = (req.query.departementName as string | undefined) || undefined;

    if (DEBUG_STATUSES) console.log(`[DEBUG] getCommuneStatuses - departementId: ${departementIdParam}`);

    let items: any[] = [];

    if (departementIdParam || departementNameParam) {
      const resolvedDeptId = await resolveDepartementId(departementIdParam, departementNameParam);
      if (resolvedDeptId !== null) {
        items = extractRows(await db.execute(sql`
          SELECT id, nom, statut_chasse, color
          FROM communes
          WHERE departement_id = ${resolvedDeptId}
          ORDER BY nom ASC
        `));

        if (items.length === 0) {
          try {
            items = extractRows(await db.execute(sql`
              SELECT DISTINCT c.id, c.nom, c.statut_chasse, c.color
              FROM communes c
              JOIN departements d ON d.id = ${resolvedDeptId}
              WHERE c.geom IS NOT NULL AND d.geom IS NOT NULL
                AND ST_Intersects(ST_PointOnSurface(ST_MakeValid(c.geom)), ST_MakeValid(d.geom))
              ORDER BY c.nom ASC
            `));
          } catch (spatialErr) {
            if (DEBUG_STATUSES) console.warn('[getCommuneStatuses] spatial fallback error:', spatialErr);
          }
        }
      }
    } else {
      items = extractRows(await db.execute(sql`SELECT id, nom, statut_chasse, color FROM communes ORDER BY nom ASC LIMIT 50`));
    }

    const result = items.map((r: any) => {
      // statut_chasse peut être boolean (true=open, false=closed) ou string ('open','partial','closed')
      let statutStr = 'unknown';
      if (r.statut_chasse === true) statutStr = 'open';
      else if (r.statut_chasse === false) statutStr = 'closed';
      else if (typeof r.statut_chasse === 'string' && ['open', 'partial', 'closed', 'unknown'].includes(r.statut_chasse)) {
        statutStr = r.statut_chasse;
      }

      return {
        id: r.id,
        name: r.nom,
        statut: statutStr,
        color: r.color || STATUS_COLOR[statutStr] || STATUS_COLOR.unknown
      };
    });

    if (DEBUG_STATUSES) console.log(`[DEBUG] Final communes result (${result.length} items)`);
    return res.status(200).json(result);
  } catch (e: any) {
    console.error('getCommuneStatuses error:', e);
    return res.status(500).json({ message: 'Failed to fetch communes statuses', error: e.message });
  }
};

export const getArrondissementStatuses = async (req: Request, res: Response) => {
  try {
    const departementIdParam = (req.query.departementId as string | undefined) || undefined;
    const departementNameParam = (req.query.departementName as string | undefined) || undefined;

    if (DEBUG_STATUSES) console.log(`[DEBUG] getArrondissementStatuses - departementId: ${departementIdParam}`);

    let items: any[] = [];

    if (departementIdParam || departementNameParam) {
      const resolvedDeptId = await resolveDepartementId(departementIdParam, departementNameParam);
      if (resolvedDeptId !== null) {
        items = extractRows(await db.execute(sql`
          SELECT id, nom, statut_chasse, color
          FROM arrondissements
          WHERE departement_id = ${resolvedDeptId}
          ORDER BY nom ASC
        `));

        if (items.length === 0) {
          try {
            items = extractRows(await db.execute(sql`
              SELECT DISTINCT a.id, a.nom, a.statut_chasse, a.color
              FROM arrondissements a
              JOIN departements d ON d.id = ${resolvedDeptId}
              WHERE a.geom IS NOT NULL AND d.geom IS NOT NULL
                AND ST_Intersects(ST_PointOnSurface(ST_MakeValid(a.geom)), ST_MakeValid(d.geom))
              ORDER BY a.nom ASC
            `));
          } catch (spatialErr) {
            if (DEBUG_STATUSES) console.warn('[getArrondissementStatuses] spatial fallback error:', spatialErr);
          }
        }
      }
    } else {
      items = extractRows(await db.execute(sql`SELECT id, nom, statut_chasse, color FROM arrondissements ORDER BY nom ASC LIMIT 50`));
    }

    const result = items.map((r: any) => ({
      id: r.id,
      name: r.nom,
      statut: r.statut_chasse ?? 'unknown',
      color: r.color || STATUS_COLOR[r.statut_chasse] || STATUS_COLOR.unknown
    }));

    if (DEBUG_STATUSES) console.log(`[DEBUG] Final arrondissements result (${result.length} items)`);
    return res.status(200).json(result);
  } catch (e: any) {
    console.error('getArrondissementStatuses error:', e);
    return res.status(500).json({ message: 'Failed to fetch arrondissements statuses', error: e.message });
  }
};

// ------------------------------
// UPDATE
// ------------------------------
export const putRegionStatus = async (req: Request, res: Response) => {
  try {
    const { id, name, status, color } = (req.body || {}) as { id?: string | number; name?: string; status?: string; color?: string };
    const targetColor = color || STATUS_COLOR[status || 'unknown'] || STATUS_COLOR.unknown;

    // Update par id si numérique, sinon par nom
    if (id && String(id).match(/^\d+$/)) {
      const query = sql`UPDATE regions SET statut_chasse = ${status}, color = ${targetColor} WHERE id = ${Number(id)}`;
      await db.execute(query);
    } else if (name) {
      const query = sql`UPDATE regions SET statut_chasse = ${status}, color = ${targetColor} WHERE LOWER(nom) = LOWER(${name})`;
      await db.execute(query);
    } else {
      return res.status(400).json({ message: 'Provide id (numeric) or name' });
    }

    invalidateGeoLayersCache();
    return res.status(200).json({ ok: true });
  } catch (e: any) {
    console.error('putRegionStatus error:', e);
    return res.status(500).json({ message: 'Failed to update region status' });
  }
};

export const putRegionStatusByParam = async (req: Request, res: Response) => {
  try {
    const key = req.params.idOrName;
    const { status, color, name } = (req.body || {}) as { status?: string; color?: string; name?: string };
    return putRegionStatus({ ...req, body: { id: key, name, status, color } } as any, res);
  } catch (e: any) {
    console.error('putRegionStatusByParam error:', e);
    return res.status(500).json({ message: 'Failed to update region status' });
  }
};

const updateEntityGeneric = async (table: string, id: string | number, status: string, color?: string) => {
  const statusCol = await pickStatusColumn(table);
  const colorCol = await pickColorColumn(table);
  if (!statusCol) throw new Error(`No status column for ${table}`);
  const targetColor = color || STATUS_COLOR[String(status || 'unknown')] || STATUS_COLOR.unknown;
  const q = sql.raw(`UPDATE ${table} SET "${statusCol}" = $1${colorCol ? `, "${colorCol}" = $2` : ''} WHERE id = $3`);
  return db.execute((q as any).params(status, targetColor, Number(id)));
};

export const putDepartementStatus = async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const { statut_chasse, status, color } = (req.body || {}) as any;
    const finalStatus = status ?? statut_chasse;
    const targetColor = color || STATUS_COLOR[finalStatus] || STATUS_COLOR.unknown;

    const query = sql`UPDATE departements SET statut_chasse = ${finalStatus}, color = ${targetColor} WHERE id = ${Number(id)}`;
    await db.execute(query);

    invalidateGeoLayersCache();
    return res.status(200).json({ ok: true });
  } catch (e: any) {
    console.error('putDepartementStatus error:', e);
    return res.status(500).json({ message: 'Failed to update departement status' });
  }
};

export const putCommuneStatus = async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const { statut_chasse, status, color } = (req.body || {}) as any;
    const finalStatus = status ?? statut_chasse;

    // Convertir string vers boolean pour communes
    let booleanStatus: boolean;
    if (finalStatus === 'open') booleanStatus = true;
    else if (finalStatus === 'closed') booleanStatus = false;
    else booleanStatus = false; // défaut = fermé

    const targetColor = color || STATUS_COLOR[finalStatus] || STATUS_COLOR.unknown;

    const query = sql`UPDATE communes SET statut_chasse = ${booleanStatus}, color = ${targetColor} WHERE id = ${Number(id)}`;
    await db.execute(query);

    invalidateGeoLayersCache();
    return res.status(200).json({ ok: true });
  } catch (e: any) {
    console.error('putCommuneStatus error:', e);
    return res.status(500).json({ message: 'Failed to update commune status', error: e.message });
  }
};

export const putArrondissementStatus = async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const { statut_chasse, status, color } = (req.body || {}) as any;
    const finalStatus = status ?? statut_chasse;
    const targetColor = color || STATUS_COLOR[finalStatus] || STATUS_COLOR.unknown;

    const query = sql`UPDATE arrondissements SET statut_chasse = ${finalStatus}, color = ${targetColor} WHERE id = ${Number(id)}`;
    await db.execute(query);

    invalidateGeoLayersCache();
    return res.status(200).json({ ok: true });
  } catch (e: any) {
    console.error('putArrondissementStatus error:', e);
    return res.status(500).json({ message: 'Failed to update arrondissement status', error: e.message });
  }
};

// New: Serve regions geometry from region_coordinates as a GeoJSON FeatureCollection
export const getRegionsGeoJSONFromDB = async (req: Request, res: Response) => {
  try {
    const query = sql`SELECT region_code, coordinates, status, color FROM region_coordinates`;
    const rows = await db.execute(query as any);
    const items: Array<{ region_code: string | null; coordinates: any; status: string | null; color: string | null; }> = Array.isArray(rows) ? (rows as any) : (rows as any);

    const features = items
      .filter(r => !!r.coordinates)
      .map((r) => {
        // coordinates column stores a GeoJSON Feature (or geometry). Try to parse.
        let feature: any = null;
        try {
          feature = typeof r.coordinates === 'string' ? JSON.parse(r.coordinates) : r.coordinates;
        } catch {
          feature = null;
        }
        // Normalize to Feature structure
        if (!feature) return null;
        let geometry = feature.geometry ? feature.geometry : feature;
        const properties = feature.properties || {};
        const status = (['open', 'partial', 'closed', 'unknown'] as const).includes((r.status || '') as any) ? r.status : 'unknown';
        return {
          type: 'Feature',
          geometry,
          properties: {
            ...properties,
            code: r.region_code || properties.code || properties.code_region || null,
            status,
            color: r.color || properties.color || null,
          },
        };
      })
      .filter(Boolean);

    res.status(200).json({ type: 'FeatureCollection', features });
  } catch (error) {
    console.error('Error building regions GeoJSON from DB:', error);
    const errorMessage = error instanceof Error ? error.message : 'An unknown error occurred';
    res.status(500).json({ message: 'Failed to build regions GeoJSON from DB', error: errorMessage });
  }
};

// New: Detect region from point coordinates using PostGIS
export const detectRegionFromPoint = async (req: Request, res: Response) => {
  try {
    const { latitude, longitude } = req.query;

    // Validation des paramètres
    if (!latitude || !longitude) {
      return res.status(400).json({
        message: 'Les paramètres latitude et longitude sont requis',
        error: 'Missing parameters'
      });
    }

    const lat = parseFloat(latitude as string);
    const lon = parseFloat(longitude as string);

    // Validation des valeurs
    if (isNaN(lat) || isNaN(lon)) {
      return res.status(400).json({
        message: 'Les coordonnées doivent être des nombres valides',
        error: 'Invalid coordinates'
      });
    }

    // Validation des plages (Sénégal approximatif)
    if (lat < 12 || lat > 17 || lon < -18 || lon > -11) {
      console.warn(`Coordonnées hors du Sénégal: lat=${lat}, lon=${lon}`);
    }

    console.log(`[DEBUG] detectRegionFromPoint - lat: ${lat}, lon: ${lon}`);

    // Normalisations communes
    const point4326 = sql`ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)`;
    const regionGeom4326 = sql`(
      CASE
        WHEN ST_SRID(geom) = 0 THEN ST_SetSRID(geom, 4326)
        ELSE ST_Transform(geom, 4326)
      END
    )`;

    // 1) Tentative stricte: intersection avec un buffer de 50m autour du point
    const qIntersect = sql`
      SELECT id, nom
      FROM regions
      WHERE ST_Intersects(
        ST_MakeValid(${regionGeom4326}::geometry),
        (ST_Buffer((${point4326})::geography, 50)::geometry)
      )
      LIMIT 1
    `;
    const r1 = await db.execute(qIntersect) as any[];
    const A = Array.isArray(r1) ? r1 : [r1];
    if (A.length > 0 && A[0]) {
      const region = A[0] as any;
      console.log(`✅ Région (intersects+buffer 50m): ${region.nom} (ID: ${region.id})`);
      return res.status(200).json({ success: true, region: { id: region.id, nom: region.nom } });
    }

    // 2) Tolérance élargie: ST_DWithin 500m
    const qWithin500 = sql`
      SELECT id, nom
      FROM regions
      WHERE ST_DWithin(
        (${regionGeom4326})::geography,
        (${point4326})::geography,
        500
      )
      LIMIT 1
    `;
    const r2 = await db.execute(qWithin500) as any[];
    const B = Array.isArray(r2) ? r2 : [r2];
    if (B.length > 0 && B[0]) {
      const region = B[0] as any;
      console.log(`✅ Région (dwithin 500m): ${region.nom} (ID: ${region.id})`);
      return res.status(200).json({ success: true, region: { id: region.id, nom: region.nom } });
    }

    // 3) Fallback le plus proche: nearest by distance (limité à 10km pour éviter un mauvais appariement)
    const qNearest = sql`
      SELECT id, nom,
             ST_Distance((${regionGeom4326})::geography, (${point4326})::geography) AS dist_m
      FROM regions
      ORDER BY dist_m ASC
      LIMIT 1
    `;
    const r3 = await db.execute(qNearest) as any[];
    const C = Array.isArray(r3) ? r3 : [r3];
    if (C.length > 0 && C[0]) {
      const region = C[0] as any;
      if (typeof region.dist_m === 'number' && region.dist_m <= 10000) {
        console.log(`✅ Région (nearest ${Math.round(region.dist_m)}m): ${region.nom} (ID: ${region.id})`);
        return res.status(200).json({ success: true, nearest: true, distance_m: Math.round(region.dist_m), region: { id: region.id, nom: region.nom } });
      } else {
        console.warn(`Nearest region trop loin: ~${Math.round(region.dist_m)}m`);
      }
    }

    // Fallback: détecter le département, puis remonter à la région par la FK region_id
    console.log(`[DEBUG] Region not found, trying departement fallback for lat=${lat}, lon=${lon}`);
    const depQuery = sql`
      SELECT d.id, d.nom, d.region_id, r.nom AS region_nom
      FROM departements d
      JOIN regions r ON r.id = d.region_id
      WHERE ST_Intersects(
        ST_MakeValid((CASE WHEN ST_SRID(d.geom) = 0 THEN ST_SetSRID(d.geom, 4326) ELSE ST_Transform(d.geom, 4326) END)::geometry),
        (ST_Buffer((${point4326})::geography, 50)::geometry)
      )
      LIMIT 1
    `;
    const depRows = await db.execute(depQuery) as any[];
    const depItems = Array.isArray(depRows) ? depRows : [depRows];
    if (depItems.length > 0 && depItems[0]) {
      const dep = depItems[0] as any;
      console.log(`✅ Fallback via département: ${dep.nom} (region: ${dep.region_nom})`);
      return res.status(200).json({ success: true, region: { id: dep.region_id, nom: dep.region_nom } });
    }

    console.log(`⚠️ Aucune région trouvée (même via fallback) pour lat=${lat}, lon=${lon}`);
    return res.status(404).json({ success: false, message: 'Aucune région trouvée pour ces coordonnées', region: null });
  } catch (error) {
    console.error('Error detecting region from point:', error);
    const errorMessage = error instanceof Error ? error.message : 'An unknown error occurred';
    return res.status(500).json({
      success: false,
      message: 'Erreur lors de la détection de la région',
      error: errorMessage
    });
  }
};

// New: Detect departement from point coordinates using PostGIS
export const detectDepartementFromPoint = async (req: Request, res: Response) => {
  try {
    const { latitude, longitude } = req.query;

    if (!latitude || !longitude) {
      return res.status(400).json({
        message: 'Les paramètres latitude et longitude sont requis',
        error: 'Missing parameters'
      });
    }

    const lat = parseFloat(latitude as string);
    const lon = parseFloat(longitude as string);

    if (isNaN(lat) || isNaN(lon)) {
      return res.status(400).json({
        message: 'Les coordonnées doivent être des nombres valides',
        error: 'Invalid coordinates'
      });
    }

    console.log(`[DEBUG] detectDepartementFromPoint - lat: ${lat}, lon: ${lon}`);

    // Requête PostGIS SRID-agnostique + tolérance 100m pour département
    const query = sql`
      SELECT id, nom, region_id
      FROM departements
      WHERE ST_DWithin(
        (
          CASE
            WHEN ST_SRID(geom) = 0 THEN ST_SetSRID(geom, 4326)
            ELSE ST_Transform(geom, 4326)
          END
        )::geography,
        ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)::geography,
        100
      )
      LIMIT 1
    `;

    const rows = await db.execute(query) as any[];
    const items = Array.isArray(rows) ? rows : [rows];

    if (items.length > 0 && items[0]) {
      const departement = items[0] as any;
      console.log(`✅ Département trouvé: ${departement.nom} (ID: ${departement.id})`);

      return res.status(200).json({
        success: true,
        departement: {
          id: departement.id,
          nom: departement.nom,
          region_id: departement.region_id
        }
      });
    } else {
      console.log(`⚠️ Aucun département trouvé pour le point: lat=${lat}, lon=${lon}`);

      return res.status(404).json({
        success: false,
        message: 'Aucun département trouvé pour ces coordonnées',
        departement: null
      });
    }
  } catch (error) {
    console.error('Error detecting departement from point:', error);
    const errorMessage = error instanceof Error ? error.message : 'An unknown error occurred';
    return res.status(500).json({
      success: false,
      message: 'Erreur lors de la détection du département',
      error: errorMessage
    });
  }
};
