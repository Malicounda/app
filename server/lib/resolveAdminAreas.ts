import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { TtlCache } from './ttlCache.js';

export type AdminAreas = {
  arrondissement: string | null;
  commune: string | null;
  departement: string | null;
  region: string | null;
  localite: string | null;
};

// Cache borné par grille GPS ~11m (4 décimales) : évite de répéter les mêmes lookups PostGIS
const adminAreasCache = new TtlCache<AdminAreas>(10 * 60_000, 5_000);

// Déduit les zones administratives depuis lat/lon.
// SRIDs vérifiés en base : localites=4326 (GIST), arrondissements/departements/regions/communes=32628 (GIST).
export async function resolveAdministrativeAreas(lat: number, lon: number): Promise<AdminAreas> {
  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const cached = adminAreasCache.get(cacheKey);
  if (cached) {
    return { ...cached };
  }

  const point4326 = sql`ST_SetSRID(ST_MakePoint(${lon}::double precision, ${lat}::double precision), 4326)` as any;
  const point32628 = sql`ST_Transform(ST_SetSRID(ST_MakePoint(${lon}::double precision, ${lat}::double precision), 4326), 32628)` as any;
  const DEBUG = process.env.DEBUG_RESOLVE === '1';

  let arrondissement: string | null = null;
  let commune: string | null = null;
  let departementName: string | null = null;
  let regionName: string | null = null;
  let localite: string | null = null;
  let departementId: number | null = null;

  // 1) Localité la plus proche dans un rayon de 0.05° (~5.5 km) via index GIST (ST_DWithin + KNN <->)
  try {
    if (DEBUG) console.debug(`[resolveAdministrativeAreas] Recherche localite la plus proche pour lat=${lat}, lon=${lon}`);
    const locRows: any[] = await db.execute(sql`
      SELECT l.nom AS localite, l.commune, l.arrondissement, l.departement, l.region
      FROM public.localites l
      WHERE l.geom IS NOT NULL
        AND ST_DWithin(l.geom, ${point4326}, 0.05)
      ORDER BY l.geom <-> ${point4326}
      LIMIT 1
    ` as any);
    
    if (locRows && locRows[0]) {
      localite = locRows[0].localite || null;
      commune = locRows[0].commune || null;
      arrondissement = locRows[0].arrondissement || null;
      departementName = locRows[0].departement || null;
      regionName = locRows[0].region || null;
      if (DEBUG) console.debug(`[resolveAdministrativeAreas] Localite trouvée: ${localite} (Commune: ${commune}, Arr: ${arrondissement})`);
    }
  } catch (err) {
    if (DEBUG) console.error('[resolveAdministrativeAreas] Erreur recherche localite:', err);
  }

  // 2) Si l'arrondissement n'est pas trouvé via la localité, chercher par intersection spatiale (GIST 32628)
  if (!arrondissement) {
    if (DEBUG) console.debug(`[resolveAdministrativeAreas] Recherche arrondissement par geom pour lat=${lat}, lon=${lon}`);
    let arrRows: any[] = await db.execute(sql`
      SELECT a.id, a.nom AS arrondissement, a.departement_id
      FROM public.arrondissements a
      WHERE a.geom IS NOT NULL
        AND ST_Contains(a.geom, ${point32628})
      ORDER BY ST_Area(a.geom) ASC
      LIMIT 1
    ` as any);
    
    if (!arrRows || arrRows.length === 0) {
      if (DEBUG) console.debug(`[resolveAdministrativeAreas] Aucun arrondissement avec ST_Contains, essai avec zone tampon...`);
      arrRows = await db.execute(sql`
        SELECT a.id, a.nom AS arrondissement, a.departement_id
        FROM public.arrondissements a
        WHERE a.geom IS NOT NULL
          AND ST_DWithin(a.geom, ${point32628}, 5000)
        ORDER BY a.geom <-> ${point32628}
        LIMIT 1
      ` as any);
    }

    if (arrRows && arrRows[0]) {
      arrondissement = arrRows[0].arrondissement || null;
      departementId = arrRows[0].departement_id ?? null;
      if (DEBUG) console.debug(`[resolveAdministrativeAreas] Arrondissement trouvé spatialement: ${arrondissement}, departement_id: ${departementId}`);
    }
  }

  // 3) Déterminer département et région s'ils manquent (SRID constant 32628 -> index GIST)
  if (!departementName || !regionName) {
    if (departementId != null) {
      const deptRows: any[] = await db.execute(sql`
        SELECT d.id, d.nom AS departement, r.nom AS region
        FROM public.departements d
        LEFT JOIN public.regions r ON r.id = d.region_id
        WHERE d.id = ${departementId}
        LIMIT 1
      ` as any);
      if (deptRows && deptRows[0]) {
        departementName = departementName || deptRows[0].departement || null;
        regionName = regionName || deptRows[0].region || null;
      }
    } else {
      try {
        const deptSpatial: any[] = await db.execute(sql`
          SELECT d.id, d.nom AS departement, r.nom AS region
          FROM public.departements d
          LEFT JOIN public.regions r ON r.id = d.region_id
          WHERE d.geom IS NOT NULL AND ST_Contains(d.geom, ${point32628})
          ORDER BY ST_Area(d.geom) ASC
          LIMIT 1
        ` as any);
        if (deptSpatial && deptSpatial[0]) {
          departementId = deptSpatial[0].id ?? null;
          departementName = departementName || deptSpatial[0].departement || null;
          regionName = regionName || deptSpatial[0].region || null;
        }
      } catch (_) {
        // si la colonne geom n'existe pas dans departements
      }
    }
  }

  // 3b) Fallback spatial direct sur regions.geom si region reste vide (GIST 32628)
  if (!regionName) {
    try {
      const regSpatial: any[] = await db.execute(sql`
        SELECT r.nom AS region
        FROM public.regions r
        WHERE r.geom IS NOT NULL AND ST_Contains(r.geom, ${point32628})
        ORDER BY ST_Area(r.geom) ASC
        LIMIT 1
      ` as any);
      if (regSpatial && regSpatial[0]?.region) {
        regionName = String(regSpatial[0].region).trim() || null;
      }
    } catch (_) {
      // si regions.geom est indisponible
    }
  }

  // 4) Trouver la commune la plus proche si non trouvée via localité (KNN GIST 32628)
  if (!commune) {
    try {
      if (departementId != null) {
        const comRows: any[] = await db.execute(sql`
          SELECT c.nom AS commune
          FROM public.communes c
          WHERE c.geom IS NOT NULL AND c.departement_id = ${departementId}
          ORDER BY c.geom <-> ${point32628}
          LIMIT 1
        ` as any);
        if (comRows && comRows[0]) {
          commune = comRows[0].commune || null;
        }
      }
      if (!commune) {
        const comAny: any[] = await db.execute(sql`
          SELECT c.nom AS commune
          FROM public.communes c
          WHERE c.geom IS NOT NULL
          ORDER BY c.geom <-> ${point32628}
          LIMIT 1
        ` as any);
        if (comAny && comAny[0]) {
          commune = comAny[0].commune || null;
        }
      }
    } catch (_) {
      // communes.geom peut ne pas exister selon l'import
    }
  }

  // 5) Fallback localité sans limite de distance via index KNN GIST
  if (!localite) {
    try {
      const locRows: any[] = await db.execute(sql`
        SELECT l.nom AS localite
        FROM public.localites l
        WHERE l.geom IS NOT NULL
        ORDER BY l.geom <-> ${point4326}
        LIMIT 1
      ` as any);
      if (locRows && locRows[0]) {
        localite = locRows[0].localite || null;
      }
    } catch (err) {
      if (DEBUG) console.error('[resolveAdministrativeAreas] Erreur recherche localite fallback:', err);
    }
  }

  const cleanGeoText = (val: string | null): string | null => {
    if (!val) return null;
    const cleaned = val.replace(/[\r\n]+\S*$/g, '').trim();
    return cleaned || null;
  };

  const result: AdminAreas = {
    arrondissement: cleanGeoText(arrondissement),
    commune: cleanGeoText(commune),
    departement: cleanGeoText(departementName),
    region: cleanGeoText(regionName),
    localite: cleanGeoText(localite),
  };

  if (result.region || result.departement || result.arrondissement || result.commune || result.localite) {
    adminAreasCache.set(cacheKey, result);
  }

  return result;
}


