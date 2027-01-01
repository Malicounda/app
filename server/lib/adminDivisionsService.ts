import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import {
  AdminDepartementOption,
  AdminDivisionsPayload,
  AdminRegionOption,
  groupDepartmentsByRegion,
  normalizeAdminDivisionKey,
  slugifyAdminDivision,
} from '../../shared/adminDivisions.js';
import { repairMojibakeString } from './shapefileUtils.js';

const CACHE_TTL_MS = 5 * 60_000;

let cachedPayload: AdminDivisionsPayload | null = null;
let cachedAt = 0;
let inflightLoad: Promise<AdminDivisionsPayload> | null = null;

function extractRows<T = any>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === 'object' && Array.isArray((result as any).rows)) {
    return (result as any).rows as T[];
  }
  return [];
}

function cleanAdminName(raw: unknown): string {
  const text = repairMojibakeString(String(raw ?? '')).trim();
  return text.replace(/\s+/g, ' ');
}

export function invalidateAdminDivisionsCache(): void {
  cachedPayload = null;
  cachedAt = 0;
}

export function getCachedAdminDivisionsSync(): AdminDivisionsPayload | null {
  return cachedPayload;
}

async function queryAdminDivisionsFromDb(): Promise<AdminDivisionsPayload> {
  const [regionColsRes, depColsRes] = await Promise.all([
    db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'regions'
    `),
    db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'departements'
    `),
  ]);

  const regionCols = new Set(extractRows<{ column_name: string }>(regionColsRes).map((c) => c.column_name));
  const depCols = new Set(extractRows<{ column_name: string }>(depColsRes).map((c) => c.column_name));

  const regNomCol = regionCols.has('nom')
    ? 'nom'
    : regionCols.has('name')
      ? 'name'
      : regionCols.has('region_name')
        ? 'region_name'
        : null;
  const regCodeCol = regionCols.has('code')
    ? 'code'
    : regionCols.has('region_code')
      ? 'region_code'
      : null;

  const regionsList: AdminRegionOption[] = [];
  const regionById = new Map<number, AdminRegionOption>();
  const regionByCode = new Map<string, AdminRegionOption>();
  const regionByNorm = new Map<string, AdminRegionOption>();

  if (regNomCol) {
    const selectParts = [
      regionCols.has('id') ? 'id' : 'NULL::integer AS id',
      regCodeCol ? `"${regCodeCol}" AS code` : 'NULL::text AS code',
      `"${regNomCol}" AS nom`,
      regionCols.has('pays') ? 'pays' : 'NULL::text AS pays',
    ];
    const rows = extractRows<{ id: number | null; code: string | null; nom: string | null; pays: string | null }>(
      await db.execute(sql.raw(`SELECT ${selectParts.join(', ')} FROM regions ORDER BY "${regNomCol}" ASC`))
    );

    const seenValues = new Set<string>();
    for (const row of rows) {
      const nom = cleanAdminName(row.nom);
      if (!nom) continue;
      const value = slugifyAdminDivision(nom);
      if (!value || seenValues.has(value)) continue;
      seenValues.add(value);

      const item: AdminRegionOption = {
        id: row.id != null ? Number(row.id) : null,
        code: row.code ? String(row.code).trim() : null,
        value,
        nom,
        label: nom.toLocaleUpperCase('fr-FR'),
        pays: row.pays ? String(row.pays).trim() : null,
      };
      regionsList.push(item);
      if (item.id != null) regionById.set(item.id, item);
      if (item.code) regionByCode.set(item.code.toLowerCase(), item);
      regionByNorm.set(normalizeAdminDivisionKey(nom), item);
    }
  }

  const depNomCol = depCols.has('nom')
    ? 'nom'
    : depCols.has('name')
      ? 'name'
      : depCols.has('departement_name')
        ? 'departement_name'
        : null;
  const depCodeCol = depCols.has('code') ? 'code' : null;
  const depRegionIdCol = depCols.has('region_id') ? 'region_id' : null;
  const depCodeRegionCol = depCols.has('code_region') ? 'code_region' : null;
  const depRegionTextCol = depCols.has('region') ? 'region' : null;
  const depGeomCol = depCols.has('geom') ? 'geom' : depCols.has('geometry') ? 'geometry' : null;
  const regGeomCol = regionCols.has('geom') ? 'geom' : regionCols.has('geometry') ? 'geometry' : null;
  const canSpatialLink = Boolean(depGeomCol && regGeomCol && regNomCol && regionCols.has('id'));

  const departementsList: AdminDepartementOption[] = [];

  if (depNomCol) {
    const selectParts = [
      depCols.has('id') ? 'd.id' : 'NULL::integer AS id',
      depCodeCol ? `d."${depCodeCol}" AS code` : 'NULL::text AS code',
      `d."${depNomCol}" AS nom`,
      depRegionIdCol ? `d."${depRegionIdCol}" AS region_id` : 'NULL::integer AS region_id',
      depCodeRegionCol ? `d."${depCodeRegionCol}" AS code_region` : 'NULL::text AS code_region',
      depRegionTextCol ? `d."${depRegionTextCol}" AS region_text` : 'NULL::text AS region_text',
    ];
    let rows: Array<{
      id: number | null;
      code: string | null;
      nom: string | null;
      region_id: number | null;
      code_region: string | null;
      region_text: string | null;
      spatial_region_id?: number | null;
      spatial_region_nom?: string | null;
    }> = [];

    if (canSpatialLink) {
      const regionIdNullGuard = depRegionIdCol ? `d."${depRegionIdCol}" IS NULL AND ` : '';
      try {
        rows = extractRows(
          await db.execute(
            sql.raw(`
              SELECT
                ${selectParts.join(', ')},
                r_sp.id AS spatial_region_id,
                r_sp.nom AS spatial_region_nom
              FROM departements d
              LEFT JOIN LATERAL (
                SELECT r.id, r."${regNomCol}" AS nom
                FROM regions r
                WHERE ${regionIdNullGuard}d."${depGeomCol}" IS NOT NULL
                  AND r."${regGeomCol}" IS NOT NULL
                  AND ST_Intersects(
                    ST_PointOnSurface(ST_MakeValid(d."${depGeomCol}")),
                    CASE
                      WHEN ST_SRID(r."${regGeomCol}") = ST_SRID(d."${depGeomCol}")
                        THEN ST_MakeValid(r."${regGeomCol}")
                      ELSE ST_Transform(ST_MakeValid(r."${regGeomCol}"), ST_SRID(d."${depGeomCol}"))
                    END
                  )
                LIMIT 1
              ) r_sp ON TRUE
              ORDER BY d."${depNomCol}" ASC
            `)
          )
        );
      } catch (spatialErr) {
        console.warn('[adminDivisions] Repli spatial PostGIS indisponible, lecture attributaire simple:', (spatialErr as Error)?.message || spatialErr);
        rows = extractRows(
          await db.execute(sql.raw(`SELECT ${selectParts.join(', ')} FROM departements d ORDER BY d."${depNomCol}" ASC`))
        );
      }
    } else {
      rows = extractRows(
        await db.execute(sql.raw(`SELECT ${selectParts.join(', ')} FROM departements d ORDER BY d."${depNomCol}" ASC`))
      );
    }

    const seenPair = new Set<string>();
    for (const row of rows) {
      const nom = cleanAdminName(row.nom);
      if (!nom) continue;
      const value = slugifyAdminDivision(nom);
      if (!value) continue;

      let parent: AdminRegionOption | undefined;
      const effectiveRegionId = row.region_id ?? row.spatial_region_id ?? null;
      if (effectiveRegionId != null) {
        parent = regionById.get(Number(effectiveRegionId));
      }
      if (!parent && row.code_region) {
        parent = regionByCode.get(String(row.code_region).trim().toLowerCase());
      }
      if (!parent && row.spatial_region_nom) {
        parent = regionByNorm.get(normalizeAdminDivisionKey(cleanAdminName(row.spatial_region_nom)));
      }
      if (!parent && row.region_text) {
        parent = regionByNorm.get(normalizeAdminDivisionKey(cleanAdminName(row.region_text)));
      }

      const fallbackRegNom = row.spatial_region_nom || row.region_text;
      const regionValue = parent?.value || (fallbackRegNom ? slugifyAdminDivision(cleanAdminName(fallbackRegNom)) : '');
      const regionLabel = parent?.label || (fallbackRegNom ? cleanAdminName(fallbackRegNom).toLocaleUpperCase('fr-FR') : '');
      const pairKey = `${regionValue}::${value}`;
      if (seenPair.has(pairKey)) continue;
      seenPair.add(pairKey);

      const label = nom.toLocaleUpperCase('fr-FR');
      departementsList.push({
        id: row.id != null ? Number(row.id) : null,
        code: row.code ? String(row.code).trim() : null,
        value,
        nom,
        label,
        sectorLabel: `Secteur ${label}`,
        regionId: parent?.id ?? (effectiveRegionId != null ? Number(effectiveRegionId) : null),
        regionValue,
        regionLabel,
      });
    }
  }

  return {
    regions: regionsList,
    departements: departementsList,
    departmentsByRegion: groupDepartmentsByRegion(departementsList),
    updatedAt: new Date().toISOString(),
  };
}

export async function getAdminDivisions(forceRefresh = false): Promise<AdminDivisionsPayload> {
  const now = Date.now();
  if (!forceRefresh && cachedPayload && now - cachedAt < CACHE_TTL_MS) {
    return cachedPayload;
  }
  if (!forceRefresh && inflightLoad) {
    return inflightLoad;
  }

  inflightLoad = queryAdminDivisionsFromDb()
    .then((payload) => {
      cachedPayload = payload;
      cachedAt = Date.now();
      return payload;
    })
    .finally(() => {
      inflightLoad = null;
    });

  return inflightLoad;
}

export async function warmAdminDivisionsCache(): Promise<void> {
  try {
    await getAdminDivisions(true);
  } catch (err) {
    console.warn('[adminDivisions] Préchargement différé ignoré:', (err as Error)?.message || err);
  }
}
