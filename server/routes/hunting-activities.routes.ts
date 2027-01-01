import { Router } from 'express';
import { db } from '../db.js';
import { sql } from 'drizzle-orm';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { checkDomain } from './middlewares/domain.middleware.js';
import { resolveStoredBinary, storeBinaryMedia } from '../lib/objectStorage.js';
import { resolveSpeciesDefaultPhoto } from '../lib/speciesPhotoFallback.js';
import { sendCachedBinary } from '../lib/httpMediaCache.js';
import { resolveUserTerritorialPilotage } from '../lib/territorialPilotage.js';
import { resolveAdministrativeAreas } from '../lib/resolveAdminAreas.js';
import { emitCarnetUpdated } from '../lib/socketEvents.js';
import { generateUniqueActivityNumber } from '../lib/activityNumber.js';
import {
  applyCursorPagination,
  assignDenseSequenceNumbers,
  compareCarnetActivitiesDesc,
} from '../../shared/carnetOfflineHelpers.js';
import { extractExpectedVersion, sendVersionConflict } from '../lib/optimisticLock.js';
import { z } from 'zod';
import {
  analyzePhotoBufferWithAi,
  analyzePrelevementById,
  clearPrelevementAiQuarantine,
  deletePrelevementCorrectionLog,
  ensureAiSpeciesTables,
  enqueuePrelevementAiAnalysis,
  getAiSpeciesConfigPublic,
  getCorrectionLogPhotoBinary,
  getPrelevementCorrectionLogMeta,
  listPrelevementCorrectionLogs,
  loadAiAnalysesMapForRecords,
  recordPrelevementCorrectionLog,
} from '../lib/speciesAiService.js';

const router = Router();
router.use(isAuthenticated, checkDomain('CHASSE'));

// Récupérer toutes les activités de chasse selon les permissions
router.get('/', async (req, res) => {
  try {
    const currentUser = req.user as any;
    const role = String(currentUser?.role || '').toLowerCase();
    const isAdmin = role.includes('admin') || Boolean(currentUser?.isSuperAdmin);

    const normalizeGeoValue = (val: unknown): string =>
      String(val || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['’\-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const sqlNormExpr = (col: any) =>
      sql`LOWER(TRIM(REGEXP_REPLACE(TRANSLATE(COALESCE(${col}, ''), 'àáâãäåçèéêëìíîïñòóôõöùúûüýÿÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝ''’-', 'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY   '), '\\s+', ' ', 'g')))`;
    
    // Détection correcte des agents régionaux et secteur (ignorer les placeholders '-' ou 'N/A')
    const isAgentGeneric = role === 'agent';
    const isSubAgent = role === 'sub-agent';
    const rawSessionDept = String(currentUser?.departement || currentUser?.zone || '').trim();
    const hasSessionDept =
      !isAgentGeneric &&
      Boolean(rawSessionDept) &&
      !/^[-—–_\s]+$/.test(rawSessionDept) &&
      rawSessionDept.toLowerCase() !== 'n/a';
    const isRegional = role.includes('regional') || (isAgentGeneric && !hasSessionDept);
    const isSector = role.includes('sector') || role.includes('secteur') || isSubAgent || (isAgentGeneric && hasSessionDept);
    
    const scope = String(req.query.scope || '').toLowerCase();
    const limit = Math.min(Number(req.query.limit) || 500, 5000);
    const pilotage =
      (req as any).territorialPilotage ||
      (await resolveUserTerritorialPilotage(Number(currentUser?.id)));
    const pilotageLevel = pilotage?.level || null;

    console.log(`[GET /hunting-activities] User: ${currentUser?.id}, role: ${role}, pilotage: ${pilotageLevel}, scope: ${scope}, region: ${currentUser?.region}, departement: ${currentUser?.departement}, isRegional: ${isRegional}, isSector: ${isSector}`);

    let whereClause = sql`TRUE`;

    if ((isAdmin && scope === 'all') || pilotageLevel === 'national') {
      // Admin scope=all ou cadre Pilotage KPI national: toutes les activités
      console.log('[GET /hunting-activities] Mode NATIONAL/ADMIN - Toutes les activités');
      whereClause = sql`TRUE`;
    } else if (pilotageLevel === 'regional' && pilotage?.region) {
      const regNorm = normalizeGeoValue(pilotage.region);
      whereClause = sql`
        ha.lat IS NOT NULL AND ha.lon IS NOT NULL
        AND (
          ${sqlNormExpr(sql`ha.region`)} = ${regNorm}
          OR ${sqlNormExpr(sql`ha.region`)} LIKE ${'%' + regNorm + '%'}
          OR EXISTS (
            SELECT 1 FROM regions r 
            WHERE ${sqlNormExpr(sql`r.nom`)} = ${regNorm}
              AND ST_Intersects(r.geom, ST_Transform(ST_SetSRID(ST_Point(ha.lon, ha.lat), 4326), ST_SRID(r.geom)))
          )
        )
      ` as any;
    } else if ((pilotageLevel === 'departemental' || pilotageLevel === 'arrondissement') && (pilotage?.departement || pilotage?.region)) {
      const regNorm = normalizeGeoValue(pilotage.region || '');
      const deptNorm = normalizeGeoValue(pilotage.departement || '');
      whereClause = deptNorm
        ? (sql`
          ha.lat IS NOT NULL AND ha.lon IS NOT NULL
          AND (
            ${sqlNormExpr(sql`ha.departement`)} = ${deptNorm}
            OR ${sqlNormExpr(sql`ha.departement`)} LIKE ${'%' + deptNorm + '%'}
            OR EXISTS (
              SELECT 1 FROM departements d 
              WHERE ${sqlNormExpr(sql`d.nom`)} = ${deptNorm}
                AND ST_Intersects(d.geom, ST_Transform(ST_SetSRID(ST_Point(ha.lon, ha.lat), 4326), ST_SRID(d.geom)))
            )
          )
        ` as any)
        : (sql`(${sqlNormExpr(sql`ha.region`)} = ${regNorm} OR ${sqlNormExpr(sql`ha.region`)} LIKE ${'%' + regNorm + '%'})` as any);
    } else if (isRegional || isSector) {
      // Agents: filtrer par circonscription (département pour secteur, région pour régional) - insensible aux accents + PostGIS
      const userRows: any[] = await db.execute(sql`
        SELECT region, departement FROM users WHERE id = ${currentUser.id} LIMIT 1
      ` as any);
      const userInfo = userRows?.[0];
      const rawRegion = String(userInfo?.region || currentUser?.region || '').trim();
      const rawDept = String(userInfo?.departement || currentUser?.departement || currentUser?.zone || '').trim();
      const regionNorm = normalizeGeoValue(rawRegion);
      const deptNorm = normalizeGeoValue(rawDept);
      console.log('[GET /hunting-activities] User info:', { region: rawRegion, departement: rawDept });

      if ((isSector || Boolean(deptNorm)) && deptNorm) {
        console.log(`[GET /hunting-activities] Filtrage SECTEUR: region=${regionNorm}, departement=${deptNorm}`);
        whereClause = sql`
          ha.lat IS NOT NULL AND ha.lon IS NOT NULL
          AND (
            ${sqlNormExpr(sql`ha.departement`)} = ${deptNorm}
            OR ${sqlNormExpr(sql`ha.departement`)} LIKE ${'%' + deptNorm + '%'}
            OR EXISTS (
              SELECT 1 FROM departements d 
              WHERE ${sqlNormExpr(sql`d.nom`)} = ${deptNorm}
                AND ST_Intersects(d.geom, ST_Transform(ST_SetSRID(ST_Point(ha.lon, ha.lat), 4326), ST_SRID(d.geom)))
            )
          )
        ` as any;
      } else if (regionNorm) {
        console.log(`[GET /hunting-activities] Filtrage REGIONAL: region=${regionNorm}`);
        whereClause = sql`
          ha.lat IS NOT NULL AND ha.lon IS NOT NULL
          AND (
            ${sqlNormExpr(sql`ha.region`)} = ${regionNorm}
            OR ${sqlNormExpr(sql`ha.region`)} LIKE ${'%' + regionNorm + '%'}
            OR EXISTS (
              SELECT 1 FROM regions r 
              WHERE ${sqlNormExpr(sql`r.nom`)} = ${regionNorm}
                AND ST_Intersects(r.geom, ST_Transform(ST_SetSRID(ST_Point(ha.lon, ha.lat), 4326), ST_SRID(r.geom)))
            )
          )
        ` as any;
      } else {
        return res.json([]);
      }
    } else {
      // Chasseurs/guides: seulement leurs propres activités
      console.log(`[GET /hunting-activities] Mode CHASSEUR/GUIDE: hunterId=${currentUser?.hunterId}`);
      if (currentUser?.hunterId) {
        whereClause = sql`ha.hunter_id = ${currentUser.hunterId}` as any;
      } else {
        return res.json([]);
      }
    }

    const rows = await db.execute(sql`
      SELECT 
        ha.id,
        ha.hunter_id,
        ha.permit_id,
        ha.permit_number,
        ha.species_id,
        ha.species_name,
        ha.scientific_name,
        ha.sex,
        ha.quantity,
        ha.location,
        ha.lat,
        ha.lon,
        ha.hunting_date,
        ha.created_at,
        ha.activity_number,
        ha.source_type,
        COALESCE(ha.region, (
          SELECT r.nom 
          FROM regions r 
          WHERE ha.lat IS NOT NULL AND ha.lon IS NOT NULL 
            AND ST_Intersects(r.geom, ST_Transform(ST_SetSRID(ST_Point(ha.lon, ha.lat), 4326), ST_SRID(r.geom)))
          LIMIT 1
        )) as region,
        COALESCE(ha.departement, (
          SELECT d.nom 
          FROM departements d 
          WHERE ha.lat IS NOT NULL AND ha.lon IS NOT NULL 
            AND ST_Intersects(d.geom, ST_Transform(ST_SetSRID(ST_Point(ha.lon, ha.lat), 4326), ST_SRID(d.geom)))
          LIMIT 1
        )) as departement,
        ha.arrondissement as arrondissement,
        ha.commune as commune
      FROM hunting_activities ha
      WHERE ${whereClause}
      ORDER BY ha.created_at DESC
      LIMIT ${limit}
    ` as any);

    const activities = (Array.isArray(rows) ? rows : []).map((row: any) => ({
      id: row.id,
      hunterId: row.hunter_id,
      permitId: row.permit_id,
      permitNumber: row.permit_number,
      speciesId: row.species_id,
      speciesName: row.species_name,
      scientificName: row.scientific_name,
      sex: row.sex,
      quantity: row.quantity || 1,
      location: row.location,
      lat: row.lat ? parseFloat(row.lat) : null,
      lon: row.lon ? parseFloat(row.lon) : null,
      huntingDate: row.hunting_date,
      createdAt: row.created_at,
      activityNumber: row.activity_number,
      sourceType: row.source_type,
      region: row.region,
      departement: row.departement,
      arrondissement: row.arrondissement,
      commune: row.commune,
    }));

    console.log(`[GET /hunting-activities] Retour de ${activities.length} activités`);
    res.json(activities);
  } catch (error: any) {
    console.error('[GET /hunting-activities] Erreur:', error);
    res.status(500).json({ message: 'Erreur serveur' });
  }
});

// === TABLEAU CONSOLIDÉ & CORRECTION DES PRÉLÈVEMENTS (ADMIN / AGENTS) ===
const canManagePrelevements = (user: any): boolean => {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  const r = String(user.role || '').toLowerCase();
  return (
    r.includes('admin') ||
    r === 'agent' ||
    r === 'sub-agent' ||
    r === 'regional_agent' ||
    r === 'sector_agent' ||
    r === 'sector-agent'
  );
};

// GET /api/hunting-activities/admin/prelevements - Tous les prélèvements (validés + en attente) avec détection zone amodiée
router.get('/admin/prelevements', async (req, res) => {
  try {
    const currentUser = req.user as any;
    if (!canManagePrelevements(currentUser)) {
      return res.status(403).json({ message: 'Accès réservé aux administrateurs et agents.' });
    }

    const role = String(currentUser?.role || '').toLowerCase();
    const isAdmin = role.includes('admin') || Boolean(currentUser?.isSuperAdmin);
    const pilotage =
      (req as any).territorialPilotage ||
      (await resolveUserTerritorialPilotage(Number(currentUser?.id)));
    const pilotageLevel = pilotage?.level || null;

    const normalizeGeo = (val: unknown): string =>
      String(val || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['’-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    let scopeRegion = '';
    let scopeDept = '';
    if (!isAdmin && pilotageLevel !== 'national') {
      if (pilotageLevel === 'regional' && pilotage?.region) {
        scopeRegion = normalizeGeo(pilotage.region);
      } else if ((pilotageLevel === 'departemental' || pilotageLevel === 'arrondissement') && (pilotage?.departement || pilotage?.region)) {
        scopeDept = normalizeGeo(pilotage.departement || '');
        scopeRegion = normalizeGeo(pilotage.region || '');
      } else {
        const uRows: any[] = (await db.execute(sql`
          SELECT region, departement FROM users WHERE id = ${currentUser.id} LIMIT 1
        `)) as any[];
        const uRegion = uRows?.[0]?.region || currentUser?.region || '';
        const uDept = uRows?.[0]?.departement || currentUser?.departement || currentUser?.zone || '';
        const isSectorRole = role === 'sub-agent' || role.includes('sector') || role.includes('secteur');
        if (isSectorRole && uDept) {
          scopeDept = normalizeGeo(String(uDept).replace(/^Secteur\s+/i, ''));
        } else if (uRegion) {
          scopeRegion = normalizeGeo(uRegion);
        }
      }
    }

    const [activitiesRaw, declarationsRaw, speciesRaw] = await Promise.all([
      db.execute(sql`
        WITH amodiee_zones AS (
          SELECT
            z.id,
            z.name,
            ST_Transform(
              ST_SetSRID(
                ST_MakeValid(ST_Force2D(z.geometry)),
                CASE WHEN ST_SRID(z.geometry) > 0 THEN ST_SRID(z.geometry) ELSE 4326 END
              ),
              4326
            ) AS geom4326
          FROM zones z
          WHERE z.geometry IS NOT NULL
            AND LOWER(COALESCE(z.type, '')) IN ('amodiee', 'amodiée', 'zone_amodiee')
        )
        SELECT
          ha.id,
          'activity'::text AS record_source,
          ha.activity_number,
          ha.hunter_id,
          ha.permit_id,
          COALESCE(NULLIF(TRIM(ha.permit_number), ''), p.permit_number) AS permit_number,
          ha.species_id,
          COALESCE(NULLIF(TRIM(ha.species_name), ''), e.nom, 'Espèce déclarée') AS species_name,
          COALESCE(NULLIF(TRIM(ha.scientific_name), ''), e.nom_scientifique) AS scientific_name,
          e.groupe AS species_category,
          ha.sex,
          COALESCE(ha.quantity, 1) AS quantity,
          ha.location,
          ha.lat,
          ha.lon,
          COALESCE(ha.hunting_date, ha.created_at) AS hunting_date,
          ha.created_at,
          (ha.photo_data IS NOT NULL) AS has_custom_photo,
          (
            ha.photo_data IS NOT NULL
            OR EXISTS (
              SELECT 1 FROM especes ef
              WHERE ef.photo_data IS NOT NULL AND ef.photo_data <> ''
                AND (
                  ef.id::text = ha.species_id::text
                  OR (NULLIF(TRIM(COALESCE(ha.species_name, '')), '') IS NOT NULL AND LOWER(TRIM(ef.nom)) = LOWER(TRIM(ha.species_name)))
                  OR (NULLIF(TRIM(COALESCE(ha.scientific_name, '')), '') IS NOT NULL AND LOWER(TRIM(COALESCE(ef.nom_scientifique, ''))) = LOWER(TRIM(ha.scientific_name)))
                )
            )
          ) AS has_photo,
          LEFT(md5(COALESCE(ha.photo_name, '') || '|' || COALESCE(octet_length(ha.photo_data)::text, '0') || '|' || COALESCE(ha.species_name, '') || '|' || COALESCE(ha.created_at::text, '')), 10) AS photo_version,
          COALESCE(ha.source_type, 'direct_declaration') AS source_type,
          ha.source_id,
          COALESCE(NULLIF(TRIM(ha.region), ''), h.region) AS region,
          COALESCE(NULLIF(TRIM(ha.departement), ''), h.departement) AS departement,
          ha.commune,
          ha.arrondissement,
          'approved'::text AS status,
          de_src.review_notes AS review_notes,
          de_src.reviewed_at AS reviewed_at,
          TRIM(CONCAT(COALESCE(h.first_name, ''), ' ', COALESCE(h.last_name, ''))) AS hunter_name,
          h.phone AS hunter_phone,
          h_u.id AS hunter_user_id,
          de_src.guide_id AS guide_id,
          hg.user_id AS guide_user_id,
          TRIM(CONCAT(COALESCE(hg.first_name, ''), ' ', COALESCE(hg.last_name, ''))) AS guide_name,
          za.id AS amodiee_zone_id,
          za.name AS amodiee_zone_name
        FROM hunting_activities ha
        LEFT JOIN hunters h ON h.id = ha.hunter_id
        LEFT JOIN LATERAL (
          SELECT u.id FROM users u WHERE u.hunter_id = ha.hunter_id ORDER BY u.id ASC LIMIT 1
        ) h_u ON TRUE
        LEFT JOIN permits p ON p.id = ha.permit_id
        LEFT JOIN especes e ON e.id::text = ha.species_id::text
        LEFT JOIN declaration_especes de_src
          ON ha.source_type = 'guide_declaration' AND ha.source_id = de_src.id
        LEFT JOIN hunting_guides hg
          ON hg.id = de_src.guide_id OR hg.user_id = de_src.guide_id
        LEFT JOIN LATERAL (
          SELECT z.id, z.name
          FROM amodiee_zones z
          WHERE ha.lat IS NOT NULL AND ha.lon IS NOT NULL
            AND ha.lat::double precision BETWEEN -90 AND 90
            AND ha.lon::double precision BETWEEN -180 AND 180
            AND z.geom4326 && ST_SetSRID(ST_MakePoint(ha.lon::double precision, ha.lat::double precision), 4326)
            AND ST_Intersects(z.geom4326, ST_SetSRID(ST_MakePoint(ha.lon::double precision, ha.lat::double precision), 4326))
          LIMIT 1
        ) za ON TRUE
        ORDER BY COALESCE(ha.hunting_date, ha.created_at) DESC, ha.id DESC
        LIMIT 3000
      `),
      db.execute(sql`
        WITH amodiee_zones AS (
          SELECT
            z.id,
            z.name,
            ST_Transform(
              ST_SetSRID(
                ST_MakeValid(ST_Force2D(z.geometry)),
                CASE WHEN ST_SRID(z.geometry) > 0 THEN ST_SRID(z.geometry) ELSE 4326 END
              ),
              4326
            ) AS geom4326
          FROM zones z
          WHERE z.geometry IS NOT NULL
            AND LOWER(COALESCE(z.type, '')) IN ('amodiee', 'amodiée', 'zone_amodiee')
        )
        SELECT
          de.id,
          'declaration'::text AS record_source,
          NULL::text AS activity_number,
          de.hunter_id,
          de.permit_id,
          COALESCE(NULLIF(TRIM(de.permit_number), ''), p.permit_number) AS permit_number,
          de.espece_id AS species_id,
          COALESCE(NULLIF(TRIM(de.nom_espece), ''), e.nom, 'Espèce déclarée') AS species_name,
          COALESCE(NULLIF(TRIM(de.nom_scientifique), ''), e.nom_scientifique) AS scientific_name,
          COALESCE(NULLIF(TRIM(de.category), ''), e.groupe) AS species_category,
          de.sexe AS sex,
          COALESCE(de.quantity, 1) AS quantity,
          de.location,
          de.lat,
          de.lon,
          de.created_at AS hunting_date,
          de.created_at,
          (de.photo_data IS NOT NULL) AS has_custom_photo,
          (
            de.photo_data IS NOT NULL
            OR EXISTS (
              SELECT 1 FROM especes ef
              WHERE ef.photo_data IS NOT NULL AND ef.photo_data <> ''
                AND (
                  ef.id::text = de.espece_id::text
                  OR (NULLIF(TRIM(COALESCE(de.nom_espece, '')), '') IS NOT NULL AND LOWER(TRIM(ef.nom)) = LOWER(TRIM(de.nom_espece)))
                  OR (NULLIF(TRIM(COALESCE(de.nom_scientifique, '')), '') IS NOT NULL AND LOWER(TRIM(COALESCE(ef.nom_scientifique, ''))) = LOWER(TRIM(de.nom_scientifique)))
                )
            )
          ) AS has_photo,
          LEFT(md5(COALESCE(de.photo_name, '') || '|' || COALESCE(octet_length(de.photo_data)::text, '0') || '|' || COALESCE(de.nom_espece, '') || '|' || COALESCE(de.created_at::text, '')), 10) AS photo_version,
          CASE WHEN de.guide_id IS NOT NULL THEN 'guide_declaration' ELSE 'direct_declaration' END AS source_type,
          de.id AS source_id,
          COALESCE(NULLIF(TRIM(de.region), ''), h.region) AS region,
          COALESCE(NULLIF(TRIM(de.departement), ''), h.departement) AS departement,
          de.commune,
          de.arrondissement,
          COALESCE(de.status, 'pending') AS status,
          de.review_notes AS review_notes,
          de.reviewed_at AS reviewed_at,
          TRIM(CONCAT(COALESCE(h.first_name, ''), ' ', COALESCE(h.last_name, ''))) AS hunter_name,
          h.phone AS hunter_phone,
          h_u.id AS hunter_user_id,
          de.guide_id AS guide_id,
          hg.user_id AS guide_user_id,
          TRIM(CONCAT(COALESCE(hg.first_name, ''), ' ', COALESCE(hg.last_name, ''))) AS guide_name,
          za.id AS amodiee_zone_id,
          za.name AS amodiee_zone_name
        FROM declaration_especes de
        LEFT JOIN hunters h ON h.id = de.hunter_id
        LEFT JOIN LATERAL (
          SELECT u.id FROM users u WHERE u.hunter_id = de.hunter_id ORDER BY u.id ASC LIMIT 1
        ) h_u ON TRUE
        LEFT JOIN permits p ON p.id = de.permit_id
        LEFT JOIN especes e ON e.id::text = de.espece_id::text
        LEFT JOIN hunting_guides hg
          ON hg.id = de.guide_id OR hg.user_id = de.guide_id
        LEFT JOIN LATERAL (
          SELECT z.id, z.name
          FROM amodiee_zones z
          WHERE de.lat IS NOT NULL AND de.lon IS NOT NULL
            AND de.lat::double precision BETWEEN -90 AND 90
            AND de.lon::double precision BETWEEN -180 AND 180
            AND z.geom4326 && ST_SetSRID(ST_MakePoint(de.lon::double precision, de.lat::double precision), 4326)
            AND ST_Intersects(z.geom4326, ST_SetSRID(ST_MakePoint(de.lon::double precision, de.lat::double precision), 4326))
          LIMIT 1
        ) za ON TRUE
        WHERE COALESCE(de.status, 'pending') <> 'approved'
          AND NOT EXISTS (
            SELECT 1 FROM hunting_activities ha2
            WHERE ha2.source_type = 'guide_declaration' AND ha2.source_id = de.id
          )
        ORDER BY de.created_at DESC, de.id DESC
        LIMIT 3000
      `),
      db.execute(sql`
        SELECT id, nom, nom_scientifique AS "nomScientifique", groupe AS categorie
        FROM especes
        ORDER BY nom ASC
      `).catch(() => [] as any[]),
    ]);

    const toArr = (v: any): any[] => (Array.isArray(v) ? v : Array.isArray(v?.rows) ? v.rows : []);
    const merged = [...toArr(activitiesRaw), ...toArr(declarationsRaw)]
      .filter((row: any) => {
        if (scopeDept) {
          const rDept = normalizeGeo(row.departement);
          return rDept === scopeDept || rDept.includes(scopeDept);
        }
        if (scopeRegion) {
          const rReg = normalizeGeo(row.region);
          return rReg === scopeRegion || rReg.includes(scopeRegion);
        }
        return true;
      })
      .map((row: any) => {
        const isGuide =
          String(row.source_type || '').toLowerCase() === 'guide_declaration' || Boolean(row.guide_id);
        const guideName = String(row.guide_name || '').trim();
        const hunterName = String(row.hunter_name || '').trim() || `Chasseur #${row.hunter_id}`;
        const hasPhoto = Boolean(row.has_photo);
        const hasCustomPhoto = Boolean(row.has_custom_photo);
        const photoVer = row.photo_version ? `?v=${encodeURIComponent(String(row.photo_version))}` : '';
        const recordSource = row.record_source === 'declaration' ? 'declaration' : 'activity';
        return {
          id: Number(row.id),
          recordSource,
          activityNumber: row.activity_number || null,
          hunterId: row.hunter_id != null ? Number(row.hunter_id) : null,
          hunterUserId: row.hunter_user_id != null ? Number(row.hunter_user_id) : null,
          hunterName,
          hunterPhone: row.hunter_phone || null,
          guideId: row.guide_id != null ? Number(row.guide_id) : null,
          guideUserId: row.guide_user_id != null ? Number(row.guide_user_id) : null,
          permitId: row.permit_id != null ? Number(row.permit_id) : null,
          permitNumber: row.permit_number || 'Sans numéro de permis',
          speciesId: row.species_id ?? null,
          speciesName: row.species_name || 'Espèce déclarée',
          scientificName: row.scientific_name || null,
          speciesCategory: row.species_category || null,
          sex: row.sex || null,
          quantity: Number(row.quantity) || 1,
          location: row.location || null,
          lat: row.lat != null && !Number.isNaN(Number(row.lat)) ? Number(row.lat) : null,
          lon: row.lon != null && !Number.isNaN(Number(row.lon)) ? Number(row.lon) : null,
          huntingDate: row.hunting_date || row.created_at,
          region: row.region || null,
          departement: row.departement || null,
          commune: row.commune || null,
          arrondissement: row.arrondissement || null,
          status: row.status || 'approved',
          reviewNotes: row.review_notes || null,
          reviewedAt: row.reviewed_at || null,
          declaredByRole: isGuide ? 'guide' : 'hunter',
          declaredByName: isGuide ? (guideName || 'Guide de chasse') : hunterName,
          createdAt: row.created_at || row.hunting_date || null,
          hasPhoto,
          hasCustomPhoto,
          photoUrl: hasPhoto
            ? (recordSource === 'declaration'
                ? `/api/hunting-reports/${row.id}/photo${photoVer}`
                : `/api/hunting-activities/${row.id}/photo${photoVer}`)
            : null,
          isInAmodieeZone: Boolean(row.amodiee_zone_id),
          amodieeZoneId: row.amodiee_zone_id != null ? Number(row.amodiee_zone_id) : null,
          amodieeZoneName: row.amodiee_zone_name || null,
        };
      })
      .sort(compareCarnetActivitiesDesc);

    // Calcul des numéros chronologiques exacts et denses (1 = plus ancien prélèvement, sans trou),
    // alignés sur le comparateur canonique partagé (hunting_date DESC, created_at DESC, id DESC)
    const hunterSeqMap = new Map<string, number>();
    const itemsByHunter = new Map<number, typeof merged>();
    for (const item of merged) {
      if (item.hunterId == null || String(item.status || '').toLowerCase() === 'rejected') continue;
      const list = itemsByHunter.get(item.hunterId) || [];
      list.push(item);
      itemsByHunter.set(item.hunterId, list);
    }
    itemsByHunter.forEach((list) => {
      const sorted = [...list].sort(compareCarnetActivitiesDesc);
      const total = sorted.length;
      sorted.forEach((item, idx) => {
        hunterSeqMap.set(`${item.recordSource}-${item.id}`, total - idx);
      });
    });

    const guideSeqMap = new Map<string, number>();
    const itemsByGuide = new Map<number, typeof merged>();
    for (const item of merged) {
      if (item.guideId == null) continue;
      const list = itemsByGuide.get(item.guideId) || [];
      list.push(item);
      itemsByGuide.set(item.guideId, list);
    }
    itemsByGuide.forEach((list) => {
      const sorted = [...list].sort(compareCarnetActivitiesDesc);
      const total = sorted.length;
      sorted.forEach((item, idx) => {
        guideSeqMap.set(`${item.recordSource}-${item.id}`, total - idx);
      });
    });

    const [aiMap, aiCfg] = await Promise.all([
      loadAiAnalysesMapForRecords(
        merged.map((m) => ({
          recordSource: m.recordSource === 'declaration' ? 'declaration' : 'activity',
          id: Number(m.id),
        }))
      ),
      getAiSpeciesConfigPublic().catch(() => null),
    ]);

    // Enrichir dynamiquement Région / Département / Arrondissement / Commune / Localité depuis GPS (cache mémoire 10 min)
    const coordKeysToResolve = new Map<string, { lat: number; lon: number }>();
    for (const item of merged) {
      if (
        item.lat != null &&
        item.lon != null &&
        (!item.region || !item.departement || !item.arrondissement || !item.commune)
      ) {
        const k = `${item.lat.toFixed(4)},${item.lon.toFixed(4)}`;
        if (!coordKeysToResolve.has(k) && coordKeysToResolve.size < 120) {
          coordKeysToResolve.set(k, { lat: item.lat, lon: item.lon });
        }
      }
    }
    const resolvedGeoByCoord = new Map<
      string,
      { region: string | null; departement: string | null; arrondissement: string | null; commune: string | null; localite: string | null }
    >();
    if (coordKeysToResolve.size > 0) {
      const entries = Array.from(coordKeysToResolve.entries());
      await Promise.all(
        entries.map(async ([k, { lat, lon }]) => {
          try {
            const areas = await resolveAdministrativeAreas(lat, lon);
            resolvedGeoByCoord.set(k, areas);
          } catch {}
        })
      );
    }

    const enrichedItems = merged.map((item) => {
      const key = `${item.recordSource}-${item.id}`;
      const ai = aiMap.get(key) ?? null;
      const geo =
        item.lat != null && item.lon != null
          ? resolvedGeoByCoord.get(`${item.lat.toFixed(4)},${item.lon.toFixed(4)}`)
          : undefined;
      const isAiQuarantined = Boolean(ai?.isAiQuarantined);
      const effectiveStatus =
        isAiQuarantined && item.status !== 'rejected' ? 'ai_pending' : item.status;
      return {
        ...item,
        region: item.region || geo?.region || null,
        departement: item.departement || geo?.departement || null,
        arrondissement: item.arrondissement || geo?.arrondissement || null,
        commune: item.commune || geo?.commune || null,
        localite: geo?.localite || null,
        status: effectiveStatus,
        aiPendingReview: isAiQuarantined,
        hunterSequenceNumber: hunterSeqMap.get(key) ?? null,
        guideSequenceNumber: guideSeqMap.get(key) ?? null,
        aiAnalysis: ai,
      };
    });

    return res.json({
      items: enrichedItems,
      speciesOptions: toArr(speciesRaw),
      aiModuleEnabled: Boolean(aiCfg?.enabled),
    });
  } catch (error: any) {
    console.error('❌ [GET /hunting-activities/admin/prelevements]', error);
    return res.status(500).json({ message: 'Échec du chargement des prélèvements.' });
  }
});

// GET /api/hunting-activities/admin/prelevements/summary-count - Compteur total rapide pour badge bouton Prélèvements
router.get('/admin/prelevements/summary-count', async (req, res) => {
  try {
    const currentUser = req.user as any;
    if (!canManagePrelevements(currentUser)) {
      return res.status(403).json({ message: 'Accès réservé aux administrateurs et agents.' });
    }
    const normalizeGeo = (v: unknown) =>
      String(v ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
    const role = String(currentUser?.role || '').toLowerCase();
    const isAdmin = role.includes('admin') || Boolean(currentUser?.isSuperAdmin);
    const scopeRegion = !isAdmin && role === 'agent' ? normalizeGeo(currentUser?.region) : '';
    const scopeDept = !isAdmin && role === 'sub-agent' ? normalizeGeo(currentUser?.departement || currentUser?.zone) : '';

    const [actRowsRaw, declRowsRaw] = await Promise.all([
      db.execute(sql`
        SELECT
          COALESCE(ha.quantity, 1) AS quantity,
          COALESCE(NULLIF(TRIM(ha.region), ''), h.region) AS region,
          COALESCE(NULLIF(TRIM(ha.departement), ''), h.departement) AS departement
        FROM hunting_activities ha
        LEFT JOIN hunters h ON h.id = ha.hunter_id
      `),
      db.execute(sql`
        SELECT
          COALESCE(de.quantity, 1) AS quantity,
          COALESCE(NULLIF(TRIM(de.region), ''), h.region) AS region,
          COALESCE(NULLIF(TRIM(de.departement), ''), h.departement) AS departement
        FROM declaration_especes de
        LEFT JOIN hunters h ON h.id = de.hunter_id
        WHERE COALESCE(de.status, 'pending') <> 'approved'
          AND NOT EXISTS (
            SELECT 1 FROM hunting_activities ha2
            WHERE ha2.source_type = 'guide_declaration' AND ha2.source_id = de.id
          )
      `),
    ]);

    const toArr = (v: any): any[] => (Array.isArray(v) ? v : Array.isArray(v?.rows) ? v.rows : []);
    const scoped = [...toArr(actRowsRaw), ...toArr(declRowsRaw)].filter((row: any) => {
      if (scopeDept) {
        const rDept = normalizeGeo(row.departement);
        return rDept === scopeDept || rDept.includes(scopeDept);
      }
      if (scopeRegion) {
        const rReg = normalizeGeo(row.region);
        return rReg === scopeRegion || rReg.includes(scopeRegion);
      }
      return true;
    });

    const totalRecords = scoped.length;
    const totalPieces = scoped.reduce((acc, r) => acc + (Number(r.quantity) || 1), 0);
    return res.json({ totalRecords, totalPieces });
  } catch (error: any) {
    console.error('❌ [GET /hunting-activities/admin/prelevements/summary-count]', error);
    return res.status(500).json({ message: 'Impossible de compter les prélèvements.' });
  }
});

const isAdminOrSuperAdminUser = (user: any): boolean => {
  if (!user) return false;
  if (Boolean(user.isSuperAdmin)) return true;
  const r = String(user.role || '').toLowerCase();
  return r === 'admin' || r === 'super-admin' || r === 'superadmin';
};

// GET /api/hunting-activities/admin/prelevements/correction-logs - Journal explicite des corrections (avant routes dynamiques)
router.get('/admin/prelevements/correction-logs', async (req, res) => {
  try {
    const currentUser = req.user as any;
    if (!canManagePrelevements(currentUser)) {
      return res.status(403).json({ message: 'Accès réservé aux administrateurs et agents.' });
    }
    const isAdminOrSuper = isAdminOrSuperAdminUser(currentUser);
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 200));
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const onlyAiAssisted = String(req.query.onlyAiAssisted || '').toLowerCase() === 'true';
    const items = await listPrelevementCorrectionLogs({
      limit,
      search,
      onlyAiAssisted,
      // Hors SuperAdmin et Admin, chaque agent ne voit que ses propres modifications
      correctedByUserId: isAdminOrSuper ? undefined : Number(currentUser?.id || 0),
    });
    return res.json({
      items: items.map((it) => ({
        ...it,
        beforePhotoUrl: `/api/hunting-activities/admin/prelevements/correction-logs/${it.id}/photo/before`,
        afterPhotoUrl: `/api/hunting-activities/admin/prelevements/correction-logs/${it.id}/photo/after`,
      })),
    });
  } catch (error: any) {
    console.error('❌ [GET /hunting-activities/admin/prelevements/correction-logs]', error);
    return res.status(500).json({ message: 'Impossible de charger le journal des corrections.' });
  }
});

// DELETE /api/hunting-activities/admin/prelevements/correction-logs/:id - Suppression d'une entrée du journal (SuperAdmin et Admin uniquement)
router.delete('/admin/prelevements/correction-logs/:id', async (req, res) => {
  try {
    const currentUser = req.user as any;
    if (!isAdminOrSuperAdminUser(currentUser)) {
      return res.status(403).json({ message: 'Suppression réservée aux administrateurs et au SuperAdmin.' });
    }
    const logId = Number(req.params.id);
    if (!Number.isInteger(logId) || logId <= 0) {
      return res.status(400).json({ message: 'Identifiant de journal invalide.' });
    }
    const deleted = await deletePrelevementCorrectionLog(logId);
    if (!deleted) {
      return res.status(404).json({ message: 'Entrée du journal introuvable.' });
    }
    return res.json({
      success: true,
      id: logId,
      message: 'Entrée supprimée définitivement du journal des corrections.',
    });
  } catch (error: any) {
    console.error('❌ [DELETE /hunting-activities/admin/prelevements/correction-logs/:id]', error);
    return res.status(500).json({ message: 'Impossible de supprimer cette entrée du journal.' });
  }
});

// GET /api/hunting-activities/admin/prelevements/correction-logs/:id/photo/:side - Aperçu Avant / Après pour Admin/Agent
router.get('/admin/prelevements/correction-logs/:id/photo/:side', async (req, res) => {
  try {
    const currentUser = req.user as any;
    if (!canManagePrelevements(currentUser)) {
      return res.status(403).json({ message: 'Accès réservé aux administrateurs et agents.' });
    }
    const logId = Number(req.params.id);
    const side = String(req.params.side || '').toLowerCase();
    if (!Number.isInteger(logId) || logId <= 0 || (side !== 'before' && side !== 'after')) {
      return res.status(400).json({ message: 'Paramètres photo invalides.' });
    }
    if (!isAdminOrSuperAdminUser(currentUser)) {
      const meta = await getPrelevementCorrectionLogMeta(logId);
      if (!meta) {
        return res.status(404).json({ message: 'Entrée du journal introuvable.' });
      }
      if (meta.correctedByUserId !== Number(currentUser?.id || 0)) {
        return res.status(403).json({ message: 'Accès non autorisé à cette correction.' });
      }
    }
    const result = await getCorrectionLogPhotoBinary(logId, side as 'before' | 'after');
    if (!result) {
      return res.status(404).json({ message: 'Photo introuvable.' });
    }
    res.setHeader('Content-Type', result.mime || 'image/webp');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.send(result.buffer);
  } catch (error: any) {
    console.error('❌ [GET /hunting-activities/admin/prelevements/correction-logs/:id/photo/:side]', error);
    return res.status(500).json({ message: 'Impossible de charger cette photo.' });
  }
});

// POST /api/hunting-activities/admin/prelevements/:recordSource/:id/approve-ai - Lever la mise en attente IA (valider officiellement)
router.post('/admin/prelevements/:recordSource/:id/approve-ai', async (req, res) => {
  try {
    const currentUser = req.user as any;
    if (!canManagePrelevements(currentUser)) {
      return res.status(403).json({ message: 'Accès réservé aux administrateurs et agents.' });
    }
    const recordSource = String(req.params.recordSource || '').toLowerCase();
    const recordId = Number(req.params.id);
    if (!['activity', 'declaration'].includes(recordSource) || !Number.isInteger(recordId) || recordId <= 0) {
      return res.status(400).json({ message: 'Paramètres de prélèvement invalides.' });
    }

    // Bloquer la validation directe si la photo actuelle est toujours classée non conforme par l'IA
    const aiCheck: any[] = (await db.execute(sql`
      SELECT match_status FROM prelevement_ai_analyses
      WHERE record_source = ${recordSource} AND record_id = ${recordId}
      LIMIT 1
    `)) as any[];
    if (String(aiCheck?.[0]?.match_status || '') === 'no_animal') {
      return res.status(400).json({
        message: "Impossible de valider une photo non conforme. Remplacez d'abord la photo par un spécimen conforme.",
      });
    }

    await clearPrelevementAiQuarantine(
      recordSource as 'activity' | 'declaration',
      recordId,
      currentUser?.id != null ? Number(currentUser.id) : null
    );

    let affectedHunterId: number | null = null;
    let affectedGuideId: number | null = null;
    if (recordSource === 'activity') {
      const r: any[] = (await db.execute(
        sql`SELECT hunter_id, source_type, source_id FROM hunting_activities WHERE id = ${recordId} LIMIT 1`
      )) as any[];
      if (r?.[0]?.hunter_id != null) affectedHunterId = Number(r[0].hunter_id);
      if (r?.[0]?.source_type === 'guide_declaration' && r?.[0]?.source_id) {
        const d: any[] = (await db.execute(
          sql`SELECT guide_id FROM declaration_especes WHERE id = ${Number(r[0].source_id)} LIMIT 1`
        )) as any[];
        if (d?.[0]?.guide_id != null) affectedGuideId = Number(d[0].guide_id);
      }
    } else {
      const d: any[] = (await db.execute(
        sql`SELECT hunter_id, guide_id FROM declaration_especes WHERE id = ${recordId} LIMIT 1`
      )) as any[];
      if (d?.[0]?.hunter_id != null) affectedHunterId = Number(d[0].hunter_id);
      if (d?.[0]?.guide_id != null) affectedGuideId = Number(d[0].guide_id);
    }

    void emitCarnetUpdated((req as any).app, {
      hunterId: affectedHunterId,
      guideId: affectedGuideId,
      action: 'approved',
      activityId: recordId,
    });

    return res.json({
      success: true,
      message: 'Prélèvement validé officiellement : mise en attente IA levée.',
    });
  } catch (error: any) {
    console.error('❌ [POST /hunting-activities/admin/prelevements/:recordSource/:id/approve-ai]', error);
    return res.status(500).json({ message: 'Impossible de valider ce prélèvement.' });
  }
});

// POST /api/hunting-activities/admin/prelevements/:recordSource/:id/ai-verify - Analyse IA à la demande (photo enregistrée ou nouvelle photo chargée avant enregistrement)
const aiVerifyOverrideBodySchema = z.object({
  photoDataUrl: z.string().max(16 * 1024 * 1024).optional(),
  photoMime: z.string().max(100).optional(),
  declaredSpeciesName: z.string().max(200).optional(),
});

router.post('/admin/prelevements/:recordSource/:id/ai-verify', async (req, res) => {
  try {
    const currentUser = req.user as any;
    if (!canManagePrelevements(currentUser)) {
      return res.status(403).json({ message: 'Accès réservé aux administrateurs et agents.' });
    }
    const recordSource = String(req.params.recordSource || '').toLowerCase();
    const recordId = Number(req.params.id);
    if (!['activity', 'declaration'].includes(recordSource) || !Number.isInteger(recordId) || recordId <= 0) {
      return res.status(400).json({ message: 'Paramètres de prélèvement invalides.' });
    }

    const parsedBody = aiVerifyOverrideBodySchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({ ok: false, message: 'Paramètres de photo invalides.' });
    }

    const rawPhotoDataUrl = parsedBody.data.photoDataUrl?.trim();
    if (rawPhotoDataUrl && rawPhotoDataUrl.startsWith('data:image/')) {
      const m = rawPhotoDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!m) {
        return res.status(400).json({ ok: false, message: 'Format de photo invalide.' });
      }
      const detectedMime = String(parsedBody.data.photoMime || m[1] || 'image/webp').trim();
      const rawBuffer = Buffer.from(m[2], 'base64');
      if (!rawBuffer || rawBuffer.length === 0 || rawBuffer.length > 12 * 1024 * 1024) {
        return res.status(400).json({ ok: false, message: 'Photo vide ou trop volumineuse (max 12 Mo).' });
      }
      const declaredName = parsedBody.data.declaredSpeciesName?.trim() || null;
      const result = await analyzePhotoBufferWithAi(rawBuffer, detectedMime, declaredName, undefined, {
        exclude: { recordSource: recordSource as 'activity' | 'declaration', recordId },
      });
      return res.json({
        ok: true,
        preview: true,
        analysis: {
          id: 0,
          recordSource,
          recordId,
          status: 'completed',
          providerUsed: result.providerUsed,
          modelUsed: result.modelUsed,
          declaredSpeciesName: declaredName,
          isUnknownDeclared: result.isUnknownDeclared,
          primarySpeciesFr: result.primarySpeciesFr,
          primaryScientificName: result.primaryScientificName,
          matchedEspeceId: result.matchedEspeceId,
          matchedEspeceNom: result.matchedEspeceNom,
          inCatalog: result.inCatalog,
          confidencePct: result.confidencePct,
          matchStatus: result.matchStatus,
          invalidCategory: result.invalidCategory,
          invalidLabelFr: result.invalidLabelFr,
          recaptureSuspect: result.recaptureSuspect,
          recaptureType: result.recaptureType,
          recaptureScorePct: result.recaptureScorePct,
          recaptureReasonFr: result.recaptureReasonFr,
          moireScorePct: result.moireScorePct,
          duplicateWarningFr: result.duplicateWarningFr ?? null,
          top3: result.top3,
          reasoningFr: result.reasoningFr,
          durationMs: result.durationMs,
          errorMessage: null,
          analyzedAt: new Date().toISOString(),
        },
      });
    }

    const analysis = await analyzePrelevementById(
      recordSource as 'activity' | 'declaration',
      recordId,
      {
        force: true,
        triggeredByUserId: currentUser?.id != null ? Number(currentUser.id) : null,
      }
    );
    return res.json({ ok: true, preview: false, analysis });
  } catch (error: any) {
    console.error('❌ [POST /hunting-activities/admin/prelevements/:recordSource/:id/ai-verify]', error);
    return res.status(400).json({
      ok: false,
      message: error?.message || "Impossible d'exécuter l'analyse IA sur ce prélèvement.",
    });
  }
});

// PATCH /api/hunting-activities/admin/prelevements/:recordSource/:id - Correction d'un prélèvement par un agent/admin
router.patch('/admin/prelevements/:recordSource/:id', async (req, res) => {
  try {
    const currentUser = req.user as any;
    if (!canManagePrelevements(currentUser)) {
      return res.status(403).json({ message: 'Accès réservé aux administrateurs et agents.' });
    }

    const recordSource = String(req.params.recordSource || '').toLowerCase();
    const recordId = Number(req.params.id);
    if (!['activity', 'declaration'].includes(recordSource) || !Number.isInteger(recordId) || recordId <= 0) {
      return res.status(400).json({ message: 'Paramètres de prélèvement invalides.' });
    }

    const {
      speciesId,
      speciesName,
      scientificName,
      quantity,
      sex,
      lat,
      lon,
      location,
      huntingDate,
      photoDataUrl,
      photoMime,
      photoName,
    } = req.body || {};

    // Traitement optionnel d'une nouvelle photo téléversée par l'agent
    let uploadedStoredPhotoData: string | undefined;
    let uploadedPhotoMime: string | undefined;
    let uploadedPhotoName: string | undefined;
    if (typeof photoDataUrl === 'string' && photoDataUrl.trim().startsWith('data:image/')) {
      const m = photoDataUrl.trim().match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!m) {
        return res.status(400).json({ message: 'Format de photo invalide.' });
      }
      const detectedMime = String(photoMime || m[1] || 'image/webp').trim();
      const rawBuffer = Buffer.from(m[2], 'base64');
      if (!rawBuffer || rawBuffer.length === 0 || rawBuffer.length > 12 * 1024 * 1024) {
        return res.status(400).json({ message: 'Photo vide ou trop volumineuse (max 12 Mo).' });
      }
      const stored = await storeBinaryMedia(rawBuffer, {
        namespace: 'harvests',
        mime: detectedMime,
        originalName: typeof photoName === 'string' && photoName.trim() ? photoName.trim() : `prelevement-${recordId}.webp`,
      });
      uploadedStoredPhotoData = stored.storedValue;
      uploadedPhotoMime = detectedMime;
      uploadedPhotoName = typeof photoName === 'string' && photoName.trim() ? photoName.trim() : `prelevement-${recordId}.webp`;
    }

    const cleanSpeciesName = speciesName !== undefined ? String(speciesName || '').trim() : undefined;
    if (cleanSpeciesName !== undefined && !cleanSpeciesName) {
      return res.status(400).json({ message: "Le nom de l'espèce ne peut pas être vide." });
    }

    const parsedQty = quantity !== undefined ? Math.round(Number(quantity)) : undefined;
    if (parsedQty !== undefined && (!Number.isFinite(parsedQty) || parsedQty < 1 || parsedQty > 10000)) {
      return res.status(400).json({ message: 'La quantité doit être un entier positif valide.' });
    }

    const parsedLat = lat === '' || lat === null ? null : lat !== undefined ? Number(lat) : undefined;
    const parsedLon = lon === '' || lon === null ? null : lon !== undefined ? Number(lon) : undefined;
    if (parsedLat !== undefined && parsedLat !== null && (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90)) {
      return res.status(400).json({ message: 'Latitude invalide (attendu entre -90 et 90).' });
    }
    if (parsedLon !== undefined && parsedLon !== null && (!Number.isFinite(parsedLon) || parsedLon < -180 || parsedLon > 180)) {
      return res.status(400).json({ message: 'Longitude invalide (attendu entre -180 et 180).' });
    }

    let resolvedAdmin: {
      region?: string | null;
      departement?: string | null;
      commune?: string | null;
      arrondissement?: string | null;
    } | null = null;
    if (parsedLat != null && parsedLon != null) {
      try {
        resolvedAdmin = await resolveAdministrativeAreas(parsedLat, parsedLon);
      } catch {}
    }

    const cleanSex = sex !== undefined ? (String(sex || '').trim() || null) : undefined;
    const cleanLocation = location !== undefined ? (String(location || '').trim() || null) : undefined;
    const cleanScientific = scientificName !== undefined ? (String(scientificName || '').trim() || null) : undefined;
    const parsedDate =
      huntingDate !== undefined && huntingDate
        ? new Date(huntingDate)
        : undefined;
    const validDateIso = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : undefined;

    let affectedHunterId: number | null = null;
    let affectedGuideId: number | null = null;
    let correctionAuditPayload: {
      permitNumber: string | null;
      region: string | null;
      photoName: string | null;
      originalPhotoData: string | null;
      originalPhotoMime: string | null;
      correctedPhotoData: string | null;
      correctedPhotoMime: string | null;
      originalAiFlagStatus: string | null;
      originalSpeciesName: string | null;
      originalScientificName: string | null;
      originalQuantity: number | null;
      originalSex: string | null;
      originalHuntingDate: string | null;
      correctedSpeciesName: string | null;
      correctedScientificName: string | null;
      correctedQuantity: number | null;
      correctedSex: string | null;
      correctedHuntingDate: string | null;
    } | null = null;

    await ensureAiSpeciesTables();

    const isPhotoOnlyUpdate = Boolean(req.body?.photoOnly) && Boolean(uploadedStoredPhotoData);

    // Capturer le verdict IA actuel complet AVANT toute suppression d'analyse obsolète
    let currentAiSnapshot: {
      primarySpeciesFr: string | null;
      primaryScientificName: string | null;
      confidencePct: number | null;
      matchStatus: string | null;
    } | null = null;
    let currentAiMatchStatus: string | null = null;
    try {
      const aiCheckRows: any[] = (await db.execute(sql`
        SELECT primary_species_fr, primary_scientific_name, confidence_pct, match_status
        FROM prelevement_ai_analyses
        WHERE record_source = ${recordSource} AND record_id = ${recordId}
        LIMIT 1
      `)) as any[];
      const aiRow = aiCheckRows?.[0];
      if (aiRow) {
        currentAiMatchStatus = aiRow.match_status ? String(aiRow.match_status) : null;
        currentAiSnapshot = {
          primarySpeciesFr: aiRow.primary_species_fr ? String(aiRow.primary_species_fr) : null,
          primaryScientificName: aiRow.primary_scientific_name ? String(aiRow.primary_scientific_name) : null,
          confidencePct: aiRow.confidence_pct != null ? Number(aiRow.confidence_pct) : null,
          matchStatus: currentAiMatchStatus,
        };
      }
    } catch {}

    if (recordSource === 'activity') {
      const existingRows: any[] = (await db.execute(sql`
        SELECT id, hunter_id, permit_number, photo_data, photo_mime, photo_name,
               initial_photo_data, initial_photo_mime, initial_photo_name, initial_photo_flag_status,
               pending_photo_prev_data, pending_photo_prev_mime, pending_photo_replaced,
               source_type, source_id, species_id, species_name, scientific_name,
               sex, quantity, lat, lon, location, hunting_date, region, departement, commune, arrondissement
        FROM hunting_activities
        WHERE id = ${recordId}
        LIMIT 1
      `)) as any[];
      const existing = existingRows?.[0];
      if (!existing) {
        return res.status(404).json({ message: 'Prélèvement introuvable.' });
      }
      affectedHunterId = existing.hunter_id != null ? Number(existing.hunter_id) : null;

      // Préservation immuable (write-once) de la toute première photo déclarée/signalée
      const shouldArchiveInitial = Boolean(uploadedStoredPhotoData) && !existing.initial_photo_data && Boolean(existing.photo_data);
      const nextInitialPhotoData = shouldArchiveInitial ? existing.photo_data : (existing.initial_photo_data || null);
      const nextInitialPhotoMime = shouldArchiveInitial ? existing.photo_mime : (existing.initial_photo_mime || null);
      const nextInitialPhotoName = shouldArchiveInitial ? existing.photo_name : (existing.initial_photo_name || null);
      const nextInitialFlagStatus = shouldArchiveInitial
        ? (currentAiMatchStatus || null)
        : (existing.initial_photo_flag_status || null);

      const nextPendingReplaced = isPhotoOnlyUpdate ? true : false;
      const nextPendingPrevData = isPhotoOnlyUpdate
        ? (existing.pending_photo_prev_data || existing.photo_data || null)
        : null;
      const nextPendingPrevMime = isPhotoOnlyUpdate
        ? (existing.pending_photo_prev_mime || existing.photo_mime || null)
        : null;

      const nextSpeciesId = speciesId !== undefined ? (speciesId ? Number(speciesId) || existing.species_id : existing.species_id) : existing.species_id;
      const nextSpeciesName = cleanSpeciesName ?? existing.species_name;
      const nextScientific = cleanScientific !== undefined ? cleanScientific : existing.scientific_name;
      const nextSex = cleanSex !== undefined ? cleanSex : existing.sex;
      const nextQty = parsedQty ?? existing.quantity ?? 1;
      const nextLat = parsedLat !== undefined ? parsedLat : existing.lat;
      const nextLon = parsedLon !== undefined ? parsedLon : existing.lon;
      const nextLocation = cleanLocation !== undefined ? cleanLocation : existing.location;
      const nextDate = validDateIso ?? existing.hunting_date;
      const nextRegion = resolvedAdmin?.region ?? existing.region;
      const nextDept = resolvedAdmin?.departement ?? existing.departement;
      const nextCommune = resolvedAdmin?.commune ?? existing.commune;
      const nextArr = resolvedAdmin?.arrondissement ?? existing.arrondissement;

      await db.execute(sql`
        UPDATE hunting_activities
        SET
          species_id = ${nextSpeciesId},
          species_name = ${nextSpeciesName},
          scientific_name = ${nextScientific},
          sex = ${nextSex},
          quantity = ${nextQty},
          lat = ${nextLat},
          lon = ${nextLon},
          location = ${nextLocation},
          hunting_date = ${nextDate},
          region = ${nextRegion},
          departement = ${nextDept},
          commune = ${nextCommune},
          arrondissement = ${nextArr},
          initial_photo_data = COALESCE(initial_photo_data, ${nextInitialPhotoData}),
          initial_photo_mime = COALESCE(initial_photo_mime, ${nextInitialPhotoMime}),
          initial_photo_name = COALESCE(initial_photo_name, ${nextInitialPhotoName}),
          initial_photo_flag_status = COALESCE(initial_photo_flag_status, ${nextInitialFlagStatus}),
          initial_photo_archived_at = CASE
            WHEN initial_photo_archived_at IS NULL AND ${nextInitialPhotoData}::text IS NOT NULL THEN NOW()
            ELSE initial_photo_archived_at
          END,
          pending_photo_replaced = ${nextPendingReplaced},
          pending_photo_prev_data = ${nextPendingPrevData},
          pending_photo_prev_mime = ${nextPendingPrevMime},
          photo_data = COALESCE(${uploadedStoredPhotoData ?? null}, photo_data),
          photo_mime = COALESCE(${uploadedPhotoMime ?? null}, photo_mime),
          photo_name = COALESCE(${uploadedPhotoName ?? null}, photo_name)
        WHERE id = ${recordId}
      `);

      if (existing.source_type === 'guide_declaration' && existing.source_id) {
        const declRows: any[] = (await db.execute(sql`
          UPDATE declaration_especes
          SET
            espece_id = ${nextSpeciesId},
            nom_espece = ${nextSpeciesName},
            nom_scientifique = ${nextScientific},
            sexe = ${nextSex},
            quantity = ${nextQty},
            lat = ${nextLat},
            lon = ${nextLon},
            location = ${nextLocation},
            region = ${nextRegion},
            departement = ${nextDept},
            commune = ${nextCommune},
            arrondissement = ${nextArr},
            initial_photo_data = COALESCE(initial_photo_data, ${nextInitialPhotoData}),
            initial_photo_mime = COALESCE(initial_photo_mime, ${nextInitialPhotoMime}),
            initial_photo_name = COALESCE(initial_photo_name, ${nextInitialPhotoName}),
            initial_photo_flag_status = COALESCE(initial_photo_flag_status, ${nextInitialFlagStatus}),
            initial_photo_archived_at = CASE
              WHEN initial_photo_archived_at IS NULL AND ${nextInitialPhotoData}::text IS NOT NULL THEN NOW()
              ELSE initial_photo_archived_at
            END,
            pending_photo_replaced = ${nextPendingReplaced},
            pending_photo_prev_data = ${nextPendingPrevData},
            pending_photo_prev_mime = ${nextPendingPrevMime},
            photo_data = COALESCE(${uploadedStoredPhotoData ?? null}, photo_data),
            photo_mime = COALESCE(${uploadedPhotoMime ?? null}, photo_mime),
            photo_name = COALESCE(${uploadedPhotoName ?? null}, photo_name)
          WHERE id = ${existing.source_id}
          RETURNING guide_id
        `)) as any[];
        if (declRows?.[0]?.guide_id != null) {
          affectedGuideId = Number(declRows[0].guide_id);
        }
      }

      const resolvedBeforePhotoData =
        nextInitialPhotoData ||
        (existing.pending_photo_replaced ? existing.pending_photo_prev_data : null) ||
        existing.photo_data ||
        null;
      const resolvedBeforePhotoMime =
        nextInitialPhotoMime ||
        (existing.pending_photo_replaced ? existing.pending_photo_prev_mime : null) ||
        existing.photo_mime ||
        null;

      correctionAuditPayload = {
        permitNumber: existing.permit_number || null,
        region: nextRegion || existing.region || null,
        photoName: uploadedPhotoName || existing.photo_name || null,
        originalPhotoData: resolvedBeforePhotoData,
        originalPhotoMime: resolvedBeforePhotoMime,
        correctedPhotoData: uploadedStoredPhotoData || existing.photo_data || null,
        correctedPhotoMime: uploadedPhotoMime || existing.photo_mime || null,
        originalAiFlagStatus: nextInitialFlagStatus || currentAiMatchStatus || null,
        originalSpeciesName: existing.species_name || null,
        originalScientificName: existing.scientific_name || null,
        originalQuantity: existing.quantity != null ? Number(existing.quantity) : null,
        originalSex: existing.sex || null,
        originalHuntingDate: existing.hunting_date ? new Date(existing.hunting_date).toISOString() : null,
        correctedSpeciesName: nextSpeciesName || null,
        correctedScientificName: nextScientific || null,
        correctedQuantity: nextQty != null ? Number(nextQty) : null,
        correctedSex: nextSex || null,
        correctedHuntingDate: nextDate ? new Date(nextDate).toISOString() : null,
      };
    } else {
      const existingRows: any[] = (await db.execute(sql`
        SELECT id, hunter_id, guide_id, permit_number, photo_data, photo_mime, photo_name,
               initial_photo_data, initial_photo_mime, initial_photo_name, initial_photo_flag_status,
               pending_photo_prev_data, pending_photo_prev_mime, pending_photo_replaced,
               espece_id, nom_espece, nom_scientifique,
               sexe, quantity, lat, lon, location, created_at, region, departement, commune, arrondissement
        FROM declaration_especes
        WHERE id = ${recordId}
        LIMIT 1
      `)) as any[];
      const existing = existingRows?.[0];
      if (!existing) {
        return res.status(404).json({ message: 'Déclaration de prélèvement introuvable.' });
      }
      affectedHunterId = existing.hunter_id != null ? Number(existing.hunter_id) : null;
      affectedGuideId = existing.guide_id != null ? Number(existing.guide_id) : null;

      // Préservation immuable (write-once) de la toute première photo déclarée/signalée
      const shouldArchiveInitial = Boolean(uploadedStoredPhotoData) && !existing.initial_photo_data && Boolean(existing.photo_data);
      const nextInitialPhotoData = shouldArchiveInitial ? existing.photo_data : (existing.initial_photo_data || null);
      const nextInitialPhotoMime = shouldArchiveInitial ? existing.photo_mime : (existing.initial_photo_mime || null);
      const nextInitialPhotoName = shouldArchiveInitial ? existing.photo_name : (existing.initial_photo_name || null);
      const nextInitialFlagStatus = shouldArchiveInitial
        ? (currentAiMatchStatus || null)
        : (existing.initial_photo_flag_status || null);

      const nextPendingReplaced = isPhotoOnlyUpdate ? true : false;
      const nextPendingPrevData = isPhotoOnlyUpdate
        ? (existing.pending_photo_prev_data || existing.photo_data || null)
        : null;
      const nextPendingPrevMime = isPhotoOnlyUpdate
        ? (existing.pending_photo_prev_mime || existing.photo_mime || null)
        : null;

      const nextSpeciesId = speciesId !== undefined ? (speciesId ? Number(speciesId) || existing.espece_id : existing.espece_id) : existing.espece_id;
      const nextSpeciesName = cleanSpeciesName ?? existing.nom_espece;
      const nextScientific = cleanScientific !== undefined ? cleanScientific : existing.nom_scientifique;
      const nextSex = cleanSex !== undefined ? cleanSex : existing.sexe;
      const nextQty = parsedQty ?? existing.quantity ?? 1;
      const nextLat = parsedLat !== undefined ? parsedLat : existing.lat;
      const nextLon = parsedLon !== undefined ? parsedLon : existing.lon;
      const nextLocation = cleanLocation !== undefined ? cleanLocation : existing.location;
      const nextDate = validDateIso ?? existing.created_at;
      const nextRegion = resolvedAdmin?.region ?? existing.region;
      const nextDept = resolvedAdmin?.departement ?? existing.departement;
      const nextCommune = resolvedAdmin?.commune ?? existing.commune;
      const nextArr = resolvedAdmin?.arrondissement ?? existing.arrondissement;

      const declVersionCheck = extractExpectedVersion(req);
      if (!declVersionCheck.ok) {
        return res.status(400).json({ code: 'INVALID_EXPECTED_VERSION', message: declVersionCheck.message });
      }
      const updatedDeclRows: any[] = (await db.execute(sql`
        UPDATE declaration_especes
        SET
          espece_id = ${nextSpeciesId},
          nom_espece = ${nextSpeciesName},
          nom_scientifique = ${nextScientific},
          sexe = ${nextSex},
          quantity = ${nextQty},
          lat = ${nextLat},
          lon = ${nextLon},
          location = ${nextLocation},
          created_at = ${nextDate},
          region = ${nextRegion},
          departement = ${nextDept},
          commune = ${nextCommune},
          arrondissement = ${nextArr},
          initial_photo_data = COALESCE(initial_photo_data, ${nextInitialPhotoData}),
          initial_photo_mime = COALESCE(initial_photo_mime, ${nextInitialPhotoMime}),
          initial_photo_name = COALESCE(initial_photo_name, ${nextInitialPhotoName}),
          initial_photo_flag_status = COALESCE(initial_photo_flag_status, ${nextInitialFlagStatus}),
          initial_photo_archived_at = CASE
            WHEN initial_photo_archived_at IS NULL AND ${nextInitialPhotoData}::text IS NOT NULL THEN NOW()
            ELSE initial_photo_archived_at
          END,
          pending_photo_replaced = ${nextPendingReplaced},
          pending_photo_prev_data = ${nextPendingPrevData},
          pending_photo_prev_mime = ${nextPendingPrevMime},
          photo_data = COALESCE(${uploadedStoredPhotoData ?? null}, photo_data),
          photo_mime = COALESCE(${uploadedPhotoMime ?? null}, photo_mime),
          photo_name = COALESCE(${uploadedPhotoName ?? null}, photo_name),
          version = COALESCE(version, 1) + 1
        WHERE id = ${recordId}
          ${declVersionCheck.expectedVersion !== null ? sql`AND COALESCE(version, 1) = ${declVersionCheck.expectedVersion}` : sql``}
        RETURNING id, version
      `)) as any[];
      if (!Array.isArray(updatedDeclRows) || updatedDeclRows.length === 0) {
        const currentDeclRows: any[] = (await db.execute(sql`
          SELECT id, status, version, nom_espece, quantity, location
          FROM declaration_especes
          WHERE id = ${recordId}
          LIMIT 1
        `)) as any[];
        if (!currentDeclRows?.[0]) {
          return res.status(404).json({ message: 'Déclaration introuvable' });
        }
        return sendVersionConflict(res, {
          entity: 'declaration_espece',
          id: recordId,
          expectedVersion: declVersionCheck.expectedVersion!,
          currentVersion: Number(currentDeclRows[0]?.version ?? 1),
          serverRecord: currentDeclRows[0],
        });
      }
      if (updatedDeclRows[0]?.version !== undefined) {
        res.setHeader('ETag', `"${updatedDeclRows[0].version}"`);
      }

      // Synchroniser immédiatement l'éventuelle entrée hunting_activities déjà liée (photo et champs)
      await db.execute(sql`
        UPDATE hunting_activities
        SET
          species_id = ${nextSpeciesId},
          species_name = ${nextSpeciesName},
          scientific_name = ${nextScientific},
          sex = ${nextSex},
          quantity = ${nextQty},
          lat = ${nextLat},
          lon = ${nextLon},
          location = ${nextLocation},
          region = ${nextRegion},
          departement = ${nextDept},
          commune = ${nextCommune},
          arrondissement = ${nextArr},
          initial_photo_data = COALESCE(initial_photo_data, ${nextInitialPhotoData}),
          initial_photo_mime = COALESCE(initial_photo_mime, ${nextInitialPhotoMime}),
          initial_photo_name = COALESCE(initial_photo_name, ${nextInitialPhotoName}),
          initial_photo_flag_status = COALESCE(initial_photo_flag_status, ${nextInitialFlagStatus}),
          initial_photo_archived_at = CASE
            WHEN initial_photo_archived_at IS NULL AND ${nextInitialPhotoData}::text IS NOT NULL THEN NOW()
            ELSE initial_photo_archived_at
          END,
          pending_photo_replaced = ${nextPendingReplaced},
          pending_photo_prev_data = ${nextPendingPrevData},
          pending_photo_prev_mime = ${nextPendingPrevMime},
          photo_data = COALESCE(${uploadedStoredPhotoData ?? null}, photo_data),
          photo_mime = COALESCE(${uploadedPhotoMime ?? null}, photo_mime),
          photo_name = COALESCE(${uploadedPhotoName ?? null}, photo_name)
        WHERE source_type = 'guide_declaration' AND source_id = ${recordId}
      `).catch(() => {});

      const resolvedBeforePhotoData =
        nextInitialPhotoData ||
        (existing.pending_photo_replaced ? existing.pending_photo_prev_data : null) ||
        existing.photo_data ||
        null;
      const resolvedBeforePhotoMime =
        nextInitialPhotoMime ||
        (existing.pending_photo_replaced ? existing.pending_photo_prev_mime : null) ||
        existing.photo_mime ||
        null;

      correctionAuditPayload = {
        permitNumber: existing.permit_number || null,
        region: nextRegion || existing.region || null,
        photoName: uploadedPhotoName || existing.photo_name || null,
        originalPhotoData: resolvedBeforePhotoData,
        originalPhotoMime: resolvedBeforePhotoMime,
        correctedPhotoData: uploadedStoredPhotoData || existing.photo_data || null,
        correctedPhotoMime: uploadedPhotoMime || existing.photo_mime || null,
        originalAiFlagStatus: nextInitialFlagStatus || currentAiMatchStatus || null,
        originalSpeciesName: existing.nom_espece || null,
        originalScientificName: existing.nom_scientifique || null,
        originalQuantity: existing.quantity != null ? Number(existing.quantity) : null,
        originalSex: existing.sexe || null,
        originalHuntingDate: existing.created_at ? new Date(existing.created_at).toISOString() : null,
        correctedSpeciesName: nextSpeciesName || null,
        correctedScientificName: nextScientific || null,
        correctedQuantity: nextQty != null ? Number(nextQty) : null,
        correctedSex: nextSex || null,
        correctedHuntingDate: nextDate ? new Date(nextDate).toISOString() : null,
      };

      // Option : valider officiellement la déclaration (rejetée ou en attente) directement après correction
      if (Boolean(req.body?.validateAfterSave)) {
        const alreadyRows: any[] = (await db.execute(sql`
          SELECT id, activity_number FROM hunting_activities
          WHERE source_type = 'guide_declaration' AND source_id = ${recordId}
          LIMIT 1
        `)) as any[];
        if (!alreadyRows?.[0]) {
          const validatorName =
            `${currentUser?.firstName || ''} ${currentUser?.lastName || ''}`.trim() ||
            currentUser?.username ||
            'Agent';
          const freshRows: any[] = (await db.execute(sql`
            SELECT
              id, hunter_id, guide_id, permit_id, permit_number,
              espece_id, nom_espece, nom_scientifique, sexe, quantity,
              location, lat, lon, region, departement, arrondissement, commune,
              photo_data, photo_mime, photo_name, created_at, review_notes
            FROM declaration_especes
            WHERE id = ${recordId}
            LIMIT 1
          `)) as any[];
          const decl = freshRows?.[0];
          if (decl) {
            const existingNote = String(decl.review_notes || '').trim();
            const agentStamp = `[Validé par agent ${validatorName}]`;
            const mergedNote = existingNote ? `${existingNote} | ${agentStamp}` : agentStamp;
            await db.execute(sql`
              UPDATE declaration_especes
              SET status = 'approved', reviewed_at = NOW(), review_notes = ${mergedNote}
              WHERE id = ${recordId}
            `);
            const activityNumber = await generateUniqueActivityNumber(Number(decl.hunter_id));
            await db.execute(sql`
              INSERT INTO hunting_activities (
                activity_number, hunter_id, permit_id, permit_number, species_id, species_name,
                scientific_name, sex, quantity, location, lat, lon,
                region, departement, arrondissement, commune,
                hunting_date, photo_data, photo_mime, photo_name,
                source_type, source_id, created_at
              ) VALUES (
                ${activityNumber}, ${decl.hunter_id}, ${decl.permit_id}, ${decl.permit_number},
                ${decl.espece_id}, ${decl.nom_espece}, ${decl.nom_scientifique},
                ${decl.sexe}, ${decl.quantity || 1}, ${decl.location},
                ${decl.lat}, ${decl.lon},
                ${decl.region || null}, ${decl.departement || null}, ${decl.arrondissement || null}, ${decl.commune || null},
                ${decl.created_at}, ${decl.photo_data}, ${decl.photo_mime}, ${decl.photo_name},
                'guide_declaration', ${recordId}, COALESCE(${decl.created_at}, NOW())
              )
            `);
          }
        }
      }
    }

    if (uploadedStoredPhotoData) {
      // Effacer l'ancienne analyse IA obsolète liée à l'ancienne photo
      await db.execute(sql`
        DELETE FROM prelevement_ai_analyses
        WHERE record_source = ${recordSource} AND record_id = ${recordId}
      `).catch(() => {});
    }

    if (correctionAuditPayload) {
      const correctorName =
        `${currentUser?.firstName || ''} ${currentUser?.lastName || ''}`.trim() ||
        currentUser?.username ||
        'Agent';
      let hunterFullName: string | null = null;
      if (affectedHunterId) {
        try {
          const hRes: any[] = (await db.execute(
            sql`SELECT first_name, last_name FROM hunters WHERE id = ${affectedHunterId} LIMIT 1`
          )) as any[];
          if (hRes?.[0]) {
            hunterFullName = `${hRes[0].first_name || ''} ${hRes[0].last_name || ''}`.trim() || null;
          }
        } catch {}
      }
      const noteValue = isPhotoOnlyUpdate
        ? 'Remplacement de la photo du prélèvement'
        : typeof req.body?.correctionNote === 'string' && req.body.correctionNote.trim()
          ? req.body.correctionNote.trim().slice(0, 500)
          : null;
      await recordPrelevementCorrectionLog({
        recordSource: recordSource as 'activity' | 'declaration',
        recordId,
        hunterId: affectedHunterId,
        hunterName: hunterFullName,
        guideId: affectedGuideId,
        permitNumber: correctionAuditPayload.permitNumber,
        region: correctionAuditPayload.region,
        photoName: correctionAuditPayload.photoName,
        originalPhotoData: correctionAuditPayload.originalPhotoData,
        originalPhotoMime: correctionAuditPayload.originalPhotoMime,
        correctedPhotoData: correctionAuditPayload.correctedPhotoData,
        correctedPhotoMime: correctionAuditPayload.correctedPhotoMime,
        originalAiFlagStatus: correctionAuditPayload.originalAiFlagStatus,
        originalSpeciesName: correctionAuditPayload.originalSpeciesName,
        originalScientificName: correctionAuditPayload.originalScientificName,
        originalQuantity: correctionAuditPayload.originalQuantity,
        originalSex: correctionAuditPayload.originalSex,
        originalHuntingDate: correctionAuditPayload.originalHuntingDate,
        correctedSpeciesName: correctionAuditPayload.correctedSpeciesName,
        correctedScientificName: correctionAuditPayload.correctedScientificName,
        correctedQuantity: correctionAuditPayload.correctedQuantity,
        correctedSex: correctionAuditPayload.correctedSex,
        correctedHuntingDate: correctionAuditPayload.correctedHuntingDate,
        aiSuggestedSpeciesFr: currentAiSnapshot?.primarySpeciesFr ?? null,
        aiSuggestedScientificName: currentAiSnapshot?.primaryScientificName ?? null,
        aiConfidencePct: currentAiSnapshot?.confidencePct ?? null,
        aiMatchStatus: currentAiSnapshot?.matchStatus ?? null,
        appliedAiSuggestion: Boolean(req.body?.appliedAiSuggestion),
        correctionNote: noteValue,
        correctedByUserId: currentUser?.id != null ? Number(currentUser.id) : null,
        correctedByName: correctorName,
        correctedByRole: String(currentUser?.role || 'agent'),
        mergeRecentPhotoOnly: !isPhotoOnlyUpdate,
      });
    }

    if (uploadedStoredPhotoData && !isPhotoOnlyUpdate) {
      enqueuePrelevementAiAnalysis(
        recordSource as 'activity' | 'declaration',
        recordId,
        correctionAuditPayload?.correctedSpeciesName ?? null,
        () => {
          void emitCarnetUpdated((req as any).app, {
            hunterId: affectedHunterId,
            guideId: affectedGuideId,
            action: 'updated',
            activityId: recordId,
          });
        }
      );
    }

    void emitCarnetUpdated((req as any).app, {
      hunterId: affectedHunterId,
      guideId: affectedGuideId,
      action: Boolean(req.body?.validateAfterSave) ? 'approved' : 'updated',
      activityId: recordId,
    });

    const freshPhotoUrl = uploadedStoredPhotoData
      ? recordSource === 'declaration'
        ? `/api/hunting-reports/${recordId}/photo?v=${Date.now()}`
        : `/api/hunting-activities/${recordId}/photo?v=${Date.now()}`
      : undefined;

    return res.json({
      success: true,
      validated: Boolean(req.body?.validateAfterSave),
      ...(freshPhotoUrl ? { photoUrl: freshPhotoUrl } : {}),
      message: isPhotoOnlyUpdate
        ? 'Nouvelle photo enregistrée en base.'
        : Boolean(req.body?.validateAfterSave)
          ? 'Prélèvement corrigé et validé officiellement.'
          : 'Prélèvement mis à jour avec succès.',
    });
  } catch (error: any) {
    console.error('❌ [PATCH /hunting-activities/admin/prelevements]', error);
    return res.status(500).json({ message: 'Erreur lors de la modification du prélèvement.' });
  }
});

// POST /api/hunting-activities/admin/prelevements/declaration/:id/validate - Arbitrage Agent (valide un rejet ou une déclaration en attente dans les KPI et le carnet)
router.post('/admin/prelevements/declaration/:id/validate', async (req, res) => {
  try {
    const currentUser = req.user as any;
    if (!canManagePrelevements(currentUser)) {
      return res.status(403).json({ message: 'Accès réservé aux administrateurs et agents.' });
    }

    const declarationId = Number(req.params.id);
    if (!Number.isInteger(declarationId) || declarationId <= 0) {
      return res.status(400).json({ message: 'ID de déclaration invalide.' });
    }

    const rows: any[] = (await db.execute(sql`
      SELECT
        id, hunter_id, guide_id, permit_id, permit_number,
        espece_id, nom_espece, nom_scientifique, sexe, quantity,
        location, lat, lon, region, departement, arrondissement, commune,
        photo_data, photo_mime, photo_name, created_at, status, review_notes
      FROM declaration_especes
      WHERE id = ${declarationId}
      LIMIT 1
    `)) as any[];
    const decl = rows?.[0];
    if (!decl) {
      return res.status(404).json({ message: 'Déclaration introuvable.' });
    }

    const existingAct: any[] = (await db.execute(sql`
      SELECT id, activity_number FROM hunting_activities
      WHERE source_type = 'guide_declaration' AND source_id = ${declarationId}
      LIMIT 1
    `)) as any[];
    if (existingAct?.[0]) {
      await db.execute(sql`
        UPDATE declaration_especes SET status = 'approved', reviewed_at = NOW() WHERE id = ${declarationId}
      `);
      return res.json({
        success: true,
        alreadyValidated: true,
        activityId: Number(existingAct[0].id),
        activityNumber: existingAct[0].activity_number,
        message: 'Ce prélèvement est déjà validé.',
      });
    }

    const validatorName =
      `${currentUser?.firstName || ''} ${currentUser?.lastName || ''}`.trim() ||
      currentUser?.username ||
      'Agent';
    const customNote = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
    const existingNote = String(decl.review_notes || '').trim();
    const agentStamp = customNote
      ? `[Validé par agent ${validatorName} : ${customNote}]`
      : `[Validé par agent ${validatorName}]`;
    const mergedNote = existingNote ? `${existingNote} | ${agentStamp}` : agentStamp;

    await db.execute(sql`
      UPDATE declaration_especes
      SET status = 'approved', reviewed_at = NOW(), review_notes = ${mergedNote}
      WHERE id = ${declarationId}
    `);

    const activityNumber = await generateUniqueActivityNumber(Number(decl.hunter_id));
    const inserted: any[] = (await db.execute(sql`
      INSERT INTO hunting_activities (
        activity_number, hunter_id, permit_id, permit_number, species_id, species_name,
        scientific_name, sex, quantity, location, lat, lon,
        region, departement, arrondissement, commune,
        hunting_date, photo_data, photo_mime, photo_name,
        source_type, source_id, created_at
      ) VALUES (
        ${activityNumber}, ${decl.hunter_id}, ${decl.permit_id}, ${decl.permit_number},
        ${decl.espece_id}, ${decl.nom_espece}, ${decl.nom_scientifique},
        ${decl.sexe}, ${decl.quantity || 1}, ${decl.location},
        ${decl.lat}, ${decl.lon},
        ${decl.region || null}, ${decl.departement || null}, ${decl.arrondissement || null}, ${decl.commune || null},
        ${decl.created_at}, ${decl.photo_data}, ${decl.photo_mime}, ${decl.photo_name},
        'guide_declaration', ${declarationId}, COALESCE(${decl.created_at}, NOW())
      )
      RETURNING id
    `)) as any[];

    void emitCarnetUpdated((req as any).app, {
      hunterId: decl.hunter_id != null ? Number(decl.hunter_id) : null,
      guideId: decl.guide_id != null ? Number(decl.guide_id) : null,
      action: 'approved',
      activityId: inserted?.[0]?.id != null ? Number(inserted[0].id) : declarationId,
    });

    return res.json({
      success: true,
      activityId: inserted?.[0]?.id != null ? Number(inserted[0].id) : null,
      activityNumber,
      message: 'Prélèvement validé officiellement et comptabilisé dans les KPI.',
    });
  } catch (error: any) {
    console.error('❌ [POST /hunting-activities/admin/prelevements/declaration/:id/validate]', error);
    return res.status(500).json({ message: 'Erreur lors de la validation du prélèvement.' });
  }
});

// DELETE /api/hunting-activities/admin/prelevements/:recordSource/:id - Suppression définitive (déduit du carnet mobile du chasseur)
router.delete('/admin/prelevements/:recordSource/:id', async (req, res) => {
  try {
    const currentUser = req.user as any;
    if (!canManagePrelevements(currentUser)) {
      return res.status(403).json({ message: 'Accès réservé aux administrateurs et agents.' });
    }

    const recordSource = String(req.params.recordSource || '').toLowerCase();
    const recordId = Number(req.params.id);
    if (!['activity', 'declaration'].includes(recordSource) || !Number.isInteger(recordId) || recordId <= 0) {
      return res.status(400).json({ message: 'Paramètres de prélèvement invalides.' });
    }

    let affectedHunterId: number | null = null;
    let affectedGuideId: number | null = null;
    let affectedGuideUserId: number | null = null;

    if (recordSource === 'activity') {
      const existingRows: any[] = (await db.execute(sql`
        SELECT id, hunter_id, source_type, source_id
        FROM hunting_activities
        WHERE id = ${recordId}
        LIMIT 1
      `)) as any[];
      const existing = existingRows?.[0];
      if (!existing) {
        return res.status(404).json({ message: 'Prélèvement introuvable.' });
      }
      affectedHunterId = existing.hunter_id != null ? Number(existing.hunter_id) : null;

      await db.execute(sql`DELETE FROM hunting_activities WHERE id = ${recordId}`);
      if (
        (existing.source_type === 'guide_declaration' || existing.source_type === 'direct_declaration') &&
        existing.source_id
      ) {
        const deletedDecl: any[] = (await db.execute(sql`
          DELETE FROM declaration_especes WHERE id = ${existing.source_id} RETURNING guide_id, user_id
        `)) as any[];
        if (deletedDecl?.[0]?.guide_id != null) {
          affectedGuideId = Number(deletedDecl[0].guide_id);
          if (deletedDecl[0]?.user_id != null) {
            affectedGuideUserId = Number(deletedDecl[0].user_id);
          }
        }
      }
    } else {
      const existingRows: any[] = (await db.execute(sql`
        SELECT id, hunter_id, guide_id, user_id
        FROM declaration_especes
        WHERE id = ${recordId}
        LIMIT 1
      `)) as any[];
      const existing = existingRows?.[0];
      if (!existing) {
        return res.status(404).json({ message: 'Déclaration de prélèvement introuvable.' });
      }
      affectedHunterId = existing.hunter_id != null ? Number(existing.hunter_id) : null;
      affectedGuideId = existing.guide_id != null ? Number(existing.guide_id) : null;
      affectedGuideUserId =
        existing.guide_id != null && existing.user_id != null ? Number(existing.user_id) : null;

      await db.execute(sql`DELETE FROM declaration_especes WHERE id = ${recordId}`);
      await db.execute(sql`
        DELETE FROM hunting_activities
        WHERE source_type IN ('guide_declaration', 'direct_declaration') AND source_id = ${recordId}
      `);
    }

    void emitCarnetUpdated((req as any).app, {
      userId: affectedGuideUserId,
      hunterId: affectedHunterId,
      guideId: affectedGuideId,
      action: 'deleted',
      activityId: recordId,
    });

    return res.json({
      success: true,
      message: 'Prélèvement supprimé et déduit du carnet du chasseur.',
    });
  } catch (error: any) {
    console.error('❌ [DELETE /hunting-activities/admin/prelevements]', error);
    return res.status(500).json({ message: 'Erreur lors de la suppression du prélèvement.' });
  }
});

// Récupérer toutes les activités de chasse d'un chasseur (déclarations + activités validées)
router.get('/hunter/:hunterId', async (req, res) => {
  try {
    const hunterId = Number(req.params.hunterId);
    
    if (Number.isNaN(hunterId)) {
      return res.status(400).json({ message: 'ID de chasseur invalide' });
    }

    // Vérifier les permissions
    const currentUser = req.user as any;
    const role = String(currentUser?.role || '');
    const roleLc = role.toLowerCase();
    const isAgent = ['admin', 'agent', 'sub-agent'].includes(roleLc);
    const isSameHunter = Number(currentUser?.hunterId) === hunterId;
    const isGuideRole = roleLc === 'guide' || roleLc === 'hunting-guide' || roleLc.includes('guide');

    if (!isAgent && !isSameHunter) {
      if (isGuideRole) {
        // Vérifier l'association active guide ↔ chasseur
        try {
          const rows: any[] = await db.execute(sql`
            SELECT 1
            FROM guide_hunter_associations gha
            JOIN hunting_guides hg ON gha.guide_id = hg.id
            WHERE gha.is_active = true
              AND gha.hunter_id = ${hunterId}
              AND hg.user_id = ${currentUser?.id}
            LIMIT 1
          ` as any);
          const allowed = Array.isArray(rows) && rows.length > 0;
          if (!allowed) {
            console.log(`❌ Permission guide refusée: user_id=${currentUser?.id} non associé à hunterId=${hunterId}`);
            return res.status(403).json({ message: 'Non autorisé' });
          }
        } catch (e) {
          console.log('❌ Vérification association guide échouée:', e);
          return res.status(403).json({ message: 'Non autorisé' });
        }
      } else {
        console.log(`❌ Permission refusée: role=${role}, user.hunterId=${currentUser?.hunterId}, requested hunterId=${hunterId}`);
        return res.status(403).json({ message: 'Non autorisé' });
      }
    }

    console.log(`🔍 Récupération des activités pour chasseur ID: ${hunterId}`);
    console.log(`👤 Utilisateur connecté: ID=${currentUser?.id}, hunterId=${currentUser?.hunterId}, role=${currentUser?.role}`);

    // Récupérer UNIQUEMENT les activités validées depuis hunting_activities pour ce chasseur
    const validatedRows = await db.execute(sql`
      SELECT 
        ha.source_type as source_type,
        ha.source_id,
        ha.id,
        ha.hunter_id,
        ha.permit_id,
        ha.permit_number,
        ha.species_id,
        ha.species_name,
        ha.scientific_name,
        ha.sex,
        ha.quantity,
        ha.location,
        ha.lat,
        ha.lon,
        COALESCE(ha.region, (
          SELECT r.nom 
          FROM regions r 
          WHERE ha.lat IS NOT NULL AND ha.lon IS NOT NULL 
            AND ST_Intersects(
              r.geom,
              ST_Transform(ST_SetSRID(ST_Point(ha.lon, ha.lat), 4326), ST_SRID(r.geom))
            )
          LIMIT 1
        )) as region_name,
        COALESCE(ha.departement, (
          SELECT d.nom 
          FROM departements d 
          WHERE ha.lat IS NOT NULL AND ha.lon IS NOT NULL 
            AND ST_Intersects(
              d.geom,
              ST_Transform(ST_SetSRID(ST_Point(ha.lon, ha.lat), 4326), ST_SRID(d.geom))
            )
          LIMIT 1
        )) as departement_name,
        ha.arrondissement as arrondissement_name,
        ha.commune as commune_name,
        ha.hunting_date,
        CASE WHEN ha.photo_data IS NOT NULL THEN true ELSE false END as has_photo,
        ha.photo_mime,
        ha.photo_name,
        LEFT(md5(COALESCE(ha.photo_name, '') || '|' || COALESCE(octet_length(ha.photo_data)::text, '0') || '|' || COALESCE(ha.species_name, '') || '|' || COALESCE(ha.created_at::text, '')), 10) AS photo_version,
        ha.created_at,
        ha.activity_number,
        true as from_validated,
        'approved' as status
      FROM hunting_activities ha
      WHERE ha.hunter_id = ${hunterId}
      ORDER BY ha.created_at DESC
    `);

    const allRows = Array.isArray(validatedRows) ? validatedRows : [];
    console.log(`📊 Résultats trouvés (hunting_activities uniquement): ${allRows.length}`);

    const validatedActivities = allRows.map((row: any) => {
      const mapped = {
      id: row.id,
      source_type: row.source_type,
      source_id: row.source_id,
      hunter_id: row.hunter_id,
      permit_id: row.permit_id,
      permit_number: row.permit_number,
      species_id: row.species_id,
      species_name: row.species_name,
      scientific_name: row.scientific_name,
      sex: row.sex,
      quantity: row.quantity || 1,
      location: row.location,
      lat: row.lat ? parseFloat(row.lat) : null,
      lon: row.lon ? parseFloat(row.lon) : null,
      hunting_date: row.hunting_date,
      region_name: row.region_name,
      departement_name: row.departement_name,
      arrondissement_name: row.arrondissement_name,
      commune_name: row.commune_name,
      photo_data: row.has_photo,
      photo_mime: row.photo_mime,
      photo_name: row.photo_name,
      photo_version: row.photo_version || null,
      created_at: row.created_at,
      activity_number: row.activity_number,
      status: row.status,
      // Indicateurs
      is_validated_activity: true,
      is_guide_declaration: String(row.source_type) === 'guide_declaration'
      };
      console.log(`[hunting-activities] Mapping row id=${row.id}, source_type=${row.source_type}, from_validated=${row.from_validated}, is_validated_activity=${mapped.is_validated_activity}`);
      return mapped;
    });

    // Récupérer également les déclarations en attente (et rejetées pour la vue Agent/Admin) depuis declaration_especes
    const includeRejectedForCarnet = canManagePrelevements(currentUser);
    const pendingRows = await db.execute(sql`
      SELECT 
        de.id,
        de.hunter_id,
        de.permit_id,
        de.permit_number,
        de.espece_id AS species_id,
        de.nom_espece AS species_name,
        de.nom_scientifique AS scientific_name,
        de.sexe AS sex,
        COALESCE(de.quantity, 1) AS quantity,
        de.location,
        de.lat,
        de.lon,
        de.created_at AS hunting_date,
        CASE WHEN de.photo_data IS NOT NULL THEN true ELSE false END as has_photo,
        de.photo_mime,
        de.photo_name,
        LEFT(md5(COALESCE(de.photo_name, '') || '|' || COALESCE(octet_length(de.photo_data)::text, '0') || '|' || COALESCE(de.nom_espece, '') || '|' || COALESCE(de.created_at::text, '')), 10) AS photo_version,
        COALESCE(de.status, 'pending') AS status,
        de.review_notes,
        de.reviewed_at,
        CASE WHEN de.guide_id IS NOT NULL THEN 'guide_declaration' ELSE 'direct_declaration' END AS source_type,
        de.id AS source_id,
        COALESCE(de.region, (
          SELECT r.nom 
          FROM regions r 
          WHERE de.lat IS NOT NULL AND de.lon IS NOT NULL 
            AND ST_Intersects(
              r.geom,
              ST_Transform(ST_SetSRID(ST_Point(de.lon, de.lat), 4326), ST_SRID(r.geom))
            )
          LIMIT 1
        )) as region_name,
        COALESCE(de.departement, (
          SELECT d.nom 
          FROM departements d 
          WHERE de.lat IS NOT NULL AND de.lon IS NOT NULL 
            AND ST_Intersects(
              d.geom,
              ST_Transform(ST_SetSRID(ST_Point(de.lon, de.lat), 4326), ST_SRID(d.geom))
            )
          LIMIT 1
        )) as departement_name,
        de.arrondissement as arrondissement_name,
        de.commune as commune_name,
        (
          SELECT CONCAT(u.first_name, ' ', u.last_name)
          FROM hunting_guides hg
          JOIN users u ON u.id = hg.user_id
          WHERE hg.id = de.guide_id
        ) AS guide_name
      FROM declaration_especes de
      WHERE de.hunter_id = ${hunterId}
        AND ${includeRejectedForCarnet
          ? sql`COALESCE(de.status, 'pending') <> 'approved'`
          : sql`(de.status IS NULL OR de.status = 'pending')`}
      ORDER BY de.created_at DESC
    `);

    const pendingArray = Array.isArray(pendingRows) ? pendingRows : [];
    console.log(`📥 Déclarations en attente/rejetées trouvées: ${pendingArray.length}`);

    const pendingActivities = pendingArray.map((row: any) => ({
      id: row.id,
      source_type: row.source_type, // 'guide_declaration' | 'direct_declaration'
      source_id: row.source_id,
      hunter_id: row.hunter_id,
      permit_id: row.permit_id,
      permit_number: row.permit_number,
      species_id: row.species_id,
      species_name: row.species_name,
      scientific_name: row.scientific_name,
      sex: row.sex,
      quantity: row.quantity || 1,
      location: row.location,
      lat: row.lat ? parseFloat(row.lat) : null,
      lon: row.lon ? parseFloat(row.lon) : null,
      hunting_date: row.hunting_date,
      region_name: row.region_name,
      departement_name: row.departement_name,
      arrondissement_name: row.arrondissement_name,
      commune_name: row.commune_name,
      photo_data: row.has_photo,
      photo_mime: row.photo_mime,
      photo_name: row.photo_name,
      photo_version: row.photo_version || null,
      created_at: row.hunting_date,
      activity_number: null,
      status: row.status || 'pending',
      review_notes: row.review_notes || null,
      reviewed_at: row.reviewed_at || null,
      // Indicateurs
      is_validated_activity: false,
      is_guide_declaration: String(row.source_type) === 'guide_declaration',
      guide_name: row.guide_name || null,
    }));

    // Fusionner validées + en attente avec tri canonique et numérotation dense 1..N
    const combinedRaw = [...validatedActivities, ...pendingActivities];
    const aiQuarantineMap = await loadAiAnalysesMapForRecords(
      combinedRaw.map((a) => ({
        recordSource: a.is_validated_activity ? 'activity' : 'declaration',
        id: Number(a.id),
      }))
    );
    const withAiQuarantine = combinedRaw.map((a) => {
      const src = a.is_validated_activity ? 'activity' : 'declaration';
      const ai = aiQuarantineMap.get(`${src}-${a.id}`);
      if (ai?.isAiQuarantined) {
        return {
          ...a,
          record_source: src,
          status: 'ai_pending',
          is_validated_activity: false,
        };
      }
      return {
        ...a,
        record_source: src,
      };
    });
    const allActivities = assignDenseSequenceNumbers(withAiQuarantine);

    const rawLimit = req.query.limit ? Number(req.query.limit) : null;
    const rawCursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const paginatedFlag = String(req.query.paginated || '').toLowerCase() === 'true';

    if ((rawLimit && Number.isFinite(rawLimit)) || rawCursor || paginatedFlag) {
      const page = applyCursorPagination(allActivities, rawLimit || 20, rawCursor);
      res.setHeader('X-Next-Cursor', page.nextCursor || '');
      res.setHeader('X-Has-More', page.hasMore ? 'true' : 'false');
      return res.json(paginatedFlag ? page : page.items);
    }

    console.log(`✅ Retour de ${allActivities.length} activités (validated + pending)`);
    
    res.json(allActivities);
  } catch (error: any) {
    console.error('❌ Erreur lors de la récupération des activités:', error);
    res.status(500).json({ 
      message: 'Échec de la récupération des activités',
      error: process.env.NODE_ENV === 'development' ? error?.message : undefined
    });
  }
});

// Récupérer toutes les activités de chasse déclarées par un guide
router.get('/guide/:guideId', async (req, res) => {
  try {
    const rawGuideId = Number(req.params.guideId);

    if (Number.isNaN(rawGuideId)) {
      return res.status(400).json({ message: 'ID de guide invalide' });
    }

    const currentUser = req.user as any;
    const gRows: any[] = await db.execute(sql`
      SELECT id, user_id
      FROM hunting_guides
      WHERE id = ${rawGuideId} OR user_id = ${rawGuideId}
      LIMIT 1
    ` as any);
    const resolvedGuideId = gRows?.[0]?.id ? Number(gRows[0].id) : rawGuideId;
    const guideUserId = gRows?.[0]?.user_id ? Number(gRows[0].user_id) : null;

    const currentRole = String(currentUser?.role || '').toLowerCase();
    const isAdmin = currentRole === 'admin';
    const isOwnByGuideId = currentUser?.guideId && Number(currentUser.guideId) === resolvedGuideId;
    const isOwnByUserId =
      (guideUserId !== null && Number(currentUser?.id) === guideUserId) ||
      Number(currentUser?.id) === rawGuideId;

    if (!isAdmin && !isOwnByGuideId && !isOwnByUserId) {
      return res.status(403).json({ message: 'Non autorisé' });
    }

    // Récupérer toutes les déclarations du guide (en attente, approuvées/validées ou rejetées)
    // En gérant les anciens enregistrements où guide_id contenait soit hunting_guides.id soit users.id
    const guideRows = await db.execute(sql`
      SELECT 
        de.id,
        de.hunter_id,
        de.permit_id,
        de.permit_number,
        de.espece_id AS species_id,
        COALESCE(NULLIF(TRIM(de.nom_espece), ''), NULLIF(TRIM(ha.species_name), ''), e.nom, 'Espèce déclarée') AS species_name,
        COALESCE(NULLIF(TRIM(de.nom_scientifique), ''), NULLIF(TRIM(ha.scientific_name), ''), e.nom_scientifique) AS scientific_name,
        de.sexe AS sex,
        COALESCE(de.quantity, 1) AS quantity,
        de.location,
        de.lat,
        de.lon,
        de.created_at AS hunting_date,
        CASE
          WHEN COALESCE(de.photo_data, ha.photo_data) IS NOT NULL
            OR (e.photo_data IS NOT NULL AND e.photo_data <> '')
            OR (e.photo_url IS NOT NULL AND e.photo_url <> '')
          THEN true ELSE false
        END as has_photo,
        COALESCE(de.photo_mime, ha.photo_mime) AS photo_mime,
        COALESCE(de.photo_name, ha.photo_name) AS photo_name,
        LEFT(md5(COALESCE(de.photo_name, ha.photo_name, '') || '|' || COALESCE(octet_length(COALESCE(de.photo_data, ha.photo_data))::text, '0') || '|' || COALESCE(de.nom_espece, ha.species_name, '') || '|' || COALESCE(de.created_at::text, '')), 10) AS photo_version,
        ha.activity_number AS activity_number,
        COALESCE(
          NULLIF(NULLIF(NULLIF(TRIM(de.region), ''), 'Régions du Sénégal'), 'Regions du Senegal'),
          NULLIF(NULLIF(NULLIF(TRIM(ha.region), ''), 'Régions du Sénégal'), 'Regions du Senegal'),
          (
            SELECT r.nom
            FROM regions r
            WHERE COALESCE(de.lat, ha.lat) IS NOT NULL AND COALESCE(de.lon, ha.lon) IS NOT NULL
              AND r.geom IS NOT NULL AND ST_SRID(r.geom) > 0
              AND ST_Intersects(
                r.geom,
                ST_Transform(
                  ST_SetSRID(ST_Point(COALESCE(de.lon, ha.lon)::double precision, COALESCE(de.lat, ha.lat)::double precision), 4326),
                  ST_SRID(r.geom)
                )
              )
            LIMIT 1
          )
        ) AS region_name,
        COALESCE(
          NULLIF(NULLIF(NULLIF(TRIM(de.departement), ''), 'Départements'), 'Departements'),
          NULLIF(NULLIF(NULLIF(TRIM(ha.departement), ''), 'Départements'), 'Departements'),
          (
            SELECT d.nom
            FROM departements d
            WHERE COALESCE(de.lat, ha.lat) IS NOT NULL AND COALESCE(de.lon, ha.lon) IS NOT NULL
              AND d.geom IS NOT NULL AND ST_SRID(d.geom) > 0
              AND ST_Intersects(
                d.geom,
                ST_Transform(
                  ST_SetSRID(ST_Point(COALESCE(de.lon, ha.lon)::double precision, COALESCE(de.lat, ha.lat)::double precision), 4326),
                  ST_SRID(d.geom)
                )
              )
            LIMIT 1
          )
        ) AS departement_name,
        COALESCE(de.arrondissement, ha.arrondissement) AS arrondissement_name,
        COALESCE(de.commune, ha.commune) AS commune_name,
        COALESCE(de.status, 'pending') AS status,
        'guide_declaration' AS source_type,
        de.review_notes,
        TRIM(CONCAT(COALESCE(h.first_name, ''), ' ', COALESCE(h.last_name, ''))) AS hunter_name,
        (
          SELECT CONCAT(hg.first_name, ' ', hg.last_name)
          FROM hunting_guides hg
          WHERE hg.id = de.guide_id OR hg.user_id = de.guide_id
          LIMIT 1
        ) AS guide_name
      FROM declaration_especes de
      LEFT JOIN hunters h ON h.id = de.hunter_id
      LEFT JOIN hunting_activities ha ON ha.source_type = 'guide_declaration' AND ha.source_id = de.id
      LEFT JOIN LATERAL (
        SELECT sp.nom, sp.nom_scientifique, sp.photo_data, sp.photo_url
        FROM especes sp
        WHERE sp.id::text = de.espece_id::text
           OR (NULLIF(TRIM(COALESCE(de.nom_espece, ha.species_name, '')), '') IS NOT NULL
               AND LOWER(TRIM(sp.nom)) = LOWER(TRIM(COALESCE(de.nom_espece, ha.species_name, ''))))
        ORDER BY CASE WHEN sp.id::text = de.espece_id::text THEN 0 ELSE 1 END, sp.id ASC
        LIMIT 1
      ) e ON TRUE
      WHERE de.guide_id = ${resolvedGuideId}
         ${guideUserId !== null ? sql`OR de.guide_id = ${guideUserId} OR (de.guide_id IS NOT NULL AND de.user_id = ${guideUserId})` : sql``}
         OR (de.guide_id IS NOT NULL AND de.user_id = ${Number(currentUser.id)})
    `);

    const resultRows = Array.isArray(guideRows) ? guideRows : [];

    const activities = resultRows.map((row: any) => {
      const statusNorm = String(row.status || 'pending').toLowerCase();
      const isValidated = statusNorm === 'approved' || Boolean(row.activity_number);
      return {
        id: row.id,
        source_id: row.id,
        source_type: row.source_type,
        hunter_id: row.hunter_id,
        hunter_name: row.hunter_name || null,
        permit_id: row.permit_id,
        permit_number: row.permit_number,
        species_id: row.species_id ?? row.id,
        species_name: row.species_name || 'Espèce déclarée',
        scientific_name: row.scientific_name,
        sex: row.sex,
        quantity: row.quantity || 1,
        location: row.location,
        lat: row.lat ? parseFloat(row.lat) : null,
        lon: row.lon ? parseFloat(row.lon) : null,
        hunting_date: row.hunting_date,
        region_name: row.region_name || null,
        departement_name: row.departement_name || null,
        arrondissement_name: row.arrondissement_name || null,
        commune_name: row.commune_name || null,
        photo_data: row.has_photo,
        photo_mime: row.photo_mime,
        photo_name: row.photo_name,
        photo_version: row.photo_version || null,
        created_at: row.hunting_date,
        activity_number: row.activity_number || null,
        status: statusNorm,
        // Indicateurs
        is_validated_activity: isValidated,
        is_guide_declaration: true,
        guide_name: row.guide_name || null,
        review_notes: row.review_notes || null,
      };
    });

    // Tri canonique et numérotation dense 1..N
    const orderedActivities = assignDenseSequenceNumbers(activities);

    const rawLimit = req.query.limit ? Number(req.query.limit) : null;
    const rawCursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const paginatedFlag = String(req.query.paginated || '').toLowerCase() === 'true';

    if ((rawLimit && Number.isFinite(rawLimit)) || rawCursor || paginatedFlag) {
      const page = applyCursorPagination(orderedActivities, rawLimit || 20, rawCursor);
      res.setHeader('X-Next-Cursor', page.nextCursor || '');
      res.setHeader('X-Has-More', page.hasMore ? 'true' : 'false');
      return res.json(paginatedFlag ? page : page.items);
    }

    console.log(`✅ Retour de ${orderedActivities.length} activités pour le guide ${resolvedGuideId}`);
    res.json(orderedActivities);
  } catch (error: any) {
    console.error('❌ Erreur lors de la récupération des activités du guide:', error);
    res.status(500).json({ 
      message: 'Échec de la récupération des activités',
      error: process.env.NODE_ENV === 'development' ? error?.message : undefined
    });
  }
});

// Récupérer une activité spécifique avec sa photo
router.get('/:id/photo', async (req, res) => {
  try {
    const activityId = Number(req.params.id);
    const sourceType = req.query.source_type as string;
    const recordSource = String(req.query.record_source || '').trim().toLowerCase();
    const status = req.query.status as string;
    const isValidated = req.query.is_validated as string;
    
    if (Number.isNaN(activityId)) {
      return res.status(400).json({ message: 'ID d\'activité invalide' });
    }

    let searchInValidated = false;
    let searchInPending = false;

    if (recordSource === 'activity') {
      searchInValidated = true;
      if (sourceType === 'guide_declaration') {
        searchInPending = true;
      }
    } else if (recordSource === 'declaration') {
      searchInPending = true;
      if (sourceType === 'guide_declaration') {
        searchInValidated = true;
      }
    } else if (status === 'ai_pending') {
      // Un prélèvement en attente de vérification IA peut résider dans hunting_activities
      // (déclaration directe / guide validée) ou dans declaration_especes.
      searchInValidated = true;
      searchInPending = true;
    } else if (isValidated === 'true' || status === 'approved') {
      searchInValidated = true;
      if (sourceType === 'guide_declaration') {
        searchInPending = true;
      }
    } else if (isValidated === 'false' || status === 'pending' || status === 'rejected') {
      searchInPending = true;
      if (sourceType === 'direct_declaration') {
        searchInValidated = true;
      }
    } else {
      // Fallback si pas d'indicateur explicite
      if (sourceType === 'direct_declaration') {
        searchInValidated = true;
      } else if (sourceType === 'guide_declaration') {
        searchInValidated = true;
        searchInPending = true;
      } else {
        searchInValidated = true;
        searchInPending = true;
      }
    }

    let fallbackSpeciesId: unknown = null;
    let fallbackSpeciesName: string | null = null;
    let fallbackScientificName: string | null = null;
    let foundValidatedActivity = false;
    let guideSourceId: number | null = null;

    if (searchInValidated) {
      const activityResult = sourceType === 'guide_declaration'
        ? await db.execute(sql`
            SELECT photo_data, photo_mime, photo_name, species_id, species_name, scientific_name, source_type, source_id
            FROM hunting_activities
            WHERE (source_type = 'guide_declaration' AND source_id = ${activityId})
               OR id = ${activityId}
            ORDER BY CASE WHEN source_type = 'guide_declaration' AND source_id = ${activityId} THEN 0 ELSE 1 END
            LIMIT 1
          `)
        : await db.execute(sql`
            SELECT photo_data, photo_mime, photo_name, species_id, species_name, scientific_name, source_type, source_id
            FROM hunting_activities
            WHERE id = ${activityId}
               OR (source_type = 'guide_declaration' AND source_id = ${activityId})
            ORDER BY CASE WHEN id = ${activityId} THEN 0 ELSE 1 END
            LIMIT 1
          `);
      const activityPhoto = Array.isArray(activityResult) ? activityResult[0] : activityResult;

      if (activityPhoto) {
        foundValidatedActivity = true;
        if (activityPhoto.source_type === 'guide_declaration' && activityPhoto.source_id != null) {
          const parsedSourceId = Number(activityPhoto.source_id);
          if (Number.isFinite(parsedSourceId) && parsedSourceId > 0) {
            guideSourceId = parsedSourceId;
          }
        }
        fallbackSpeciesId = activityPhoto.species_id ?? fallbackSpeciesId;
        if (typeof activityPhoto.species_name === 'string') fallbackSpeciesName = activityPhoto.species_name;
        if (typeof activityPhoto.scientific_name === 'string') fallbackScientificName = activityPhoto.scientific_name;
      }

      if (activityPhoto?.photo_data) {
        const binary = await resolveStoredBinary(activityPhoto.photo_data);
        if (binary && binary.length > 0) {
          return sendCachedBinary(req, res, binary, {
            mime: String(activityPhoto.photo_mime || 'image/jpeg'),
            filename: activityPhoto.photo_name ? String(activityPhoto.photo_name) : null,
            disposition: 'inline',
            etagPrefix: `ha-${activityId}`,
          });
        }
      }
    }

    const declarationLookupId =
      sourceType === 'guide_declaration'
        ? (guideSourceId ?? activityId)
        : (!foundValidatedActivity ? activityId : guideSourceId);
    if (searchInPending && declarationLookupId !== null) {
      const declarationResult = await db.execute(sql`
        SELECT photo_data, photo_mime, photo_name, espece_id, nom_espece, nom_scientifique
        FROM declaration_especes 
        WHERE id = ${declarationLookupId}
        LIMIT 1
      `);
      const declarationPhoto = Array.isArray(declarationResult) ? declarationResult[0] : declarationResult;

      if (declarationPhoto) {
        fallbackSpeciesId = fallbackSpeciesId ?? declarationPhoto.espece_id;
        if (!fallbackSpeciesName && typeof declarationPhoto.nom_espece === 'string') {
          fallbackSpeciesName = declarationPhoto.nom_espece;
        }
        if (!fallbackScientificName && typeof declarationPhoto.nom_scientifique === 'string') {
          fallbackScientificName = declarationPhoto.nom_scientifique;
        }
      }

      if (declarationPhoto?.photo_data) {
        const binary = await resolveStoredBinary(declarationPhoto.photo_data);
        if (binary && binary.length > 0) {
          return sendCachedBinary(req, res, binary, {
            mime: String(declarationPhoto.photo_mime || 'image/jpeg'),
            filename: declarationPhoto.photo_name ? String(declarationPhoto.photo_name) : null,
            disposition: 'inline',
            etagPrefix: `de-${declarationLookupId}`,
          });
        }
      }
    }

    // Fallback sur la photo d'illustration par défaut de l'espèce (`especes`)
    const speciesFallback = await resolveSpeciesDefaultPhoto({
      speciesId: fallbackSpeciesId,
      speciesName: fallbackSpeciesName,
      scientificName: fallbackScientificName,
    });
    if (speciesFallback) {
      return sendCachedBinary(req, res, speciesFallback.binary, {
        mime: speciesFallback.mime,
        filename: speciesFallback.filename,
        disposition: 'inline',
        etagPrefix: speciesFallback.etagPrefix,
      });
    }

    return res.status(404).json({ message: 'Photo non trouvée' });
  } catch (error: any) {
    console.error('❌ Erreur lors de la récupération de la photo:', error);
    res.status(500).json({ message: 'Échec de la récupération de la photo' });
  }
});

// Supprimer une activité de chasse
router.delete('/:id', async (req, res) => {
  try {
    const activityId = Number(req.params.id);

    if (Number.isNaN(activityId)) {
      return res.status(400).json({ message: 'ID d\'activité invalide' });
    }

    // Récupérer l'activité pour vérification des droits et cascade
    const [existingActivity]: any[] = await db.execute(sql`
      SELECT id, hunter_id, source_type, source_id FROM hunting_activities
      WHERE id = ${activityId}
    `);

    if (!existingActivity) {
      return res.status(404).json({ message: 'Activité non trouvée' });
    }

    // Vérifier les permissions (chasseur concerné ou admin/agent)
    const isOwner = req.user?.hunterId === existingActivity.hunter_id;
    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'regional_agent' || req.user?.role === 'sector_agent' || req.user?.role === 'agent' || req.user?.role === 'sub-agent';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({ message: 'Non autorisé à supprimer cette activité' });
    }

    // Supprimer l'activité
    await db.execute(sql`
      DELETE FROM hunting_activities
      WHERE id = ${activityId}
    `);

    // Si l'activité provenait d'une déclaration liée, on supprime aussi la déclaration d'espèce correspondante
    let affectedGuideId: number | null = null;
    let affectedGuideUserId: number | null = null;
    if (
      (existingActivity.source_type === 'guide_declaration' || existingActivity.source_type === 'direct_declaration') &&
      existingActivity.source_id
    ) {
      const deletedDecl: any[] = (await db.execute(sql`
        DELETE FROM declaration_especes
        WHERE id = ${existingActivity.source_id}
        RETURNING guide_id, user_id
      `)) as any[];
      if (deletedDecl?.[0]?.guide_id != null) {
        affectedGuideId = Number(deletedDecl[0].guide_id);
        if (deletedDecl[0]?.user_id != null) {
          affectedGuideUserId = Number(deletedDecl[0].user_id);
        }
      }
    }

    void emitCarnetUpdated((req as any).app, {
      userId: affectedGuideUserId,
      hunterId: existingActivity.hunter_id != null ? Number(existingActivity.hunter_id) : null,
      guideId: affectedGuideId,
      action: 'deleted',
      activityId,
    });

    console.log(`✅ Activité de chasse #${activityId} supprimée avec succès`);

    res.json({
      message: 'Activité supprimée avec succès'
    });
  } catch (error: any) {
    console.error('❌ Erreur lors de la suppression de l\'activité:', error);
    res.status(500).json({ 
      message: 'Échec de la suppression de l\'activité',
      error: process.env.NODE_ENV === 'development' ? error?.message : undefined
    });
  }
});

export default router;
