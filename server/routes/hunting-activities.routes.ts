import { Router } from 'express';
import { db } from '../db.js';
import { sql } from 'drizzle-orm';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { checkDomain } from './middlewares/domain.middleware.js';
import { resolveStoredBinary } from '../lib/objectStorage.js';
import { resolveSpeciesDefaultPhoto } from '../lib/speciesPhotoFallback.js';
import { sendCachedBinary } from '../lib/httpMediaCache.js';
import { resolveUserTerritorialPilotage } from '../lib/territorialPilotage.js';
import { applyCursorPagination } from '../../shared/carnetOfflineHelpers.js';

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
    
    // Détection correcte des agents régionaux et secteur
    const isAgentGeneric = role === 'agent';
    const isSubAgent = role === 'sub-agent';
    const hasSessionDept = Boolean(currentUser?.departement || currentUser?.zone);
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

    // Récupérer également les déclarations en attente (pending ou NULL) depuis declaration_especes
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
        COALESCE(de.status, 'pending') AS status,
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
        AND (de.status IS NULL OR de.status = 'pending')
      ORDER BY de.created_at DESC
    `);

    const pendingArray = Array.isArray(pendingRows) ? pendingRows : [];
    console.log(`📥 Déclarations en attente trouvées: ${pendingArray.length}`);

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
      created_at: row.hunting_date,
      activity_number: null,
      status: row.status || 'pending',
      // Indicateurs
      is_validated_activity: false,
      is_guide_declaration: String(row.source_type) === 'guide_declaration',
      guide_name: row.guide_name || null,
    }));

    // Fusionner validées + en attente
    const allActivities = [...validatedActivities, ...pendingActivities];

    // Trier par date (plus récent en premier)
    allActivities.sort((a, b) => new Date(b.created_at || b.hunting_date).getTime() - new Date(a.created_at || a.hunting_date).getTime());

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
        CASE WHEN COALESCE(de.photo_data, ha.photo_data) IS NOT NULL THEN true ELSE false END as has_photo,
        COALESCE(de.photo_mime, ha.photo_mime) AS photo_mime,
        COALESCE(de.photo_name, ha.photo_name) AS photo_name,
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
      LEFT JOIN especes e ON e.id::text = de.espece_id::text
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

    // Trier par date
    activities.sort((a, b) => new Date(b.created_at || new Date()).getTime() - new Date(a.created_at || new Date()).getTime());

    const rawLimit = req.query.limit ? Number(req.query.limit) : null;
    const rawCursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const paginatedFlag = String(req.query.paginated || '').toLowerCase() === 'true';

    if ((rawLimit && Number.isFinite(rawLimit)) || rawCursor || paginatedFlag) {
      const page = applyCursorPagination(activities, rawLimit || 20, rawCursor);
      res.setHeader('X-Next-Cursor', page.nextCursor || '');
      res.setHeader('X-Has-More', page.hasMore ? 'true' : 'false');
      return res.json(paginatedFlag ? page : page.items);
    }

    console.log(`✅ Retour de ${activities.length} activités pour le guide ${resolvedGuideId}`);
    res.json(activities);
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
    const status = req.query.status as string;
    const isValidated = req.query.is_validated as string;
    
    if (Number.isNaN(activityId)) {
      return res.status(400).json({ message: 'ID d\'activité invalide' });
    }

    let searchInValidated = false;
    let searchInPending = false;

    if (isValidated === 'true' || status === 'approved') {
      searchInValidated = true;
      if (sourceType === 'guide_declaration') {
        searchInPending = true;
      }
    } else if (isValidated === 'false' || status === 'pending' || status === 'rejected') {
      searchInPending = true;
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
      const activityResult = await db.execute(sql`
        SELECT photo_data, photo_mime, photo_name, species_id, species_name, scientific_name, source_type, source_id
        FROM hunting_activities 
        WHERE id = ${activityId}
           OR (source_type = 'guide_declaration' AND source_id = ${activityId})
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

    const declarationLookupId = !foundValidatedActivity ? activityId : guideSourceId;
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

    // Si l'activité provenait d'une déclaration de guide, on supprime aussi la déclaration d'espèce correspondante
    if (existingActivity.source_type === 'guide_declaration' && existingActivity.source_id) {
      await db.execute(sql`
        DELETE FROM declaration_especes
        WHERE id = ${existingActivity.source_id}
      `);
    }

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
