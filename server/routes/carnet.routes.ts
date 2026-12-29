import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { checkDomain } from './middlewares/domain.middleware.js';
import { sendCachedJson } from '../lib/httpMediaCache.js';
import {
  applyCursorPagination,
  assignDenseSequenceNumbers,
  getCarnetActivityKey,
  parseCarnetTimestampMs,
} from '../../shared/carnetOfflineHelpers.js';
import { loadAiAnalysesMapForRecords } from '../lib/speciesAiService.js';

const router = Router();
router.use(isAuthenticated, checkDomain('CHASSE'));

function extractRows(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.rows)) return res.rows;
  return [];
}

interface CarnetActorContext {
  role: 'hunter' | 'hunting-guide';
  userId: number;
  hunterId: number | null;
  guideId: number | null;
}

async function resolveActorContext(user: any): Promise<CarnetActorContext | null> {
  const userId = Number(user?.id);
  if (!Number.isFinite(userId) || userId <= 0) return null;

  const roleNorm = String(user?.role || '').toLowerCase();
  const isGuide = roleNorm === 'hunting-guide' || roleNorm === 'guide';

  if (isGuide) {
    const rawGuideId = Number(user?.guideId);
    const guideRows = extractRows(
      await db.execute(sql`
        SELECT id FROM hunting_guides
        WHERE id = ${Number.isFinite(rawGuideId) ? rawGuideId : -1} OR user_id = ${userId}
        LIMIT 1
      `)
    );
    const guideId = guideRows[0]?.id ? Number(guideRows[0].id) : Number.isFinite(rawGuideId) ? rawGuideId : null;
    return {
      role: 'hunting-guide',
      userId,
      hunterId: null,
      guideId,
    };
  }

  let hunterId: number | null = Number.isFinite(Number(user?.hunterId)) ? Number(user.hunterId) : null;
  if (!hunterId) {
    const uRows = extractRows(await db.execute(sql`SELECT hunter_id FROM users WHERE id = ${userId} LIMIT 1`));
    if (uRows[0]?.hunter_id) hunterId = Number(uRows[0].hunter_id);
  }
  return {
    role: 'hunter',
    userId,
    hunterId,
    guideId: null,
  };
}

async function loadPermitsForHunters(hunterIds: number[]): Promise<any[]> {
  if (!hunterIds.length) return [];
  const idListSql = sql.join(hunterIds.map((id) => sql`${id}`), sql`, `);
  const rows = extractRows(
    await db.execute(sql`
      SELECT
        p.id,
        p.permit_number AS "permitNumber",
        p.hunter_id AS "hunterId",
        p.issue_date AS "issueDate",
        p.expiry_date AS "expiryDate",
        p.validity_days AS "validityDays",
        p.status,
        p.type,
        p.category_id AS "categoryId",
        p.area,
        p.created_at AS "createdAt"
      FROM permits p
      WHERE p.hunter_id IN (${idListSql})
      ORDER BY p.created_at DESC
    `)
  );
  const now = new Date();
  return rows.map((p: any) => {
    const isExpired = p.expiryDate ? new Date(p.expiryDate) < now : false;
    const calculatedStatus = isExpired ? 'expired' : p.status === 'suspended' ? 'suspended' : p.status || 'active';
    return { ...p, calculatedStatus };
  });
}

async function loadTaxesForHunters(hunterIds: number[], since?: Date | null): Promise<any[]> {
  if (!hunterIds.length) return [];
  const idListSql = sql.join(hunterIds.map((id) => sql`${id}`), sql`, `);
  const sinceIso = since ? since.toISOString() : null;
  const rows = extractRows(
    await db.execute(sql`
      SELECT
        t.id,
        t.tax_number AS "taxNumber",
        t.hunter_id AS "hunterId",
        t.permit_id AS "permitId",
        t.issue_date AS "issueDate",
        t.animal_type AS "animalType",
        t.quantity,
        t.amount,
        t.created_at AS "createdAt",
        p.permit_number AS "permitNumber"
      FROM taxes t
      LEFT JOIN permits p ON t.permit_id = p.id
      WHERE t.hunter_id IN (${idListSql})
        ${sinceIso ? sql`AND t.created_at > ${sinceIso}::timestamptz` : sql``}
      ORDER BY t.created_at DESC
    `)
  );
  return rows;
}

async function loadLiteSpecies(): Promise<{ species: any[]; version: string }> {
  const rows = extractRows(
    await db.execute(sql`
      SELECT
        e.id,
        e.nom,
        e.nom_scientifique,
        e.groupe,
        e.chassable,
        e.taxable,
        e.photo_url,
        ((e.photo_data IS NOT NULL AND e.photo_data <> '') OR (e.photo_url IS NOT NULL AND e.photo_url <> '')) AS has_photo,
        COALESCE(octet_length(e.photo_data), octet_length(e.photo_url), 0) AS photo_size,
        e.photo_mime,
        e.photo_name,
        e.updated_at,
        COALESCE(te.prix_xof, 0) AS taxe_prix
      FROM especes e
      LEFT JOIN taxe_especes te
        ON e.id = (CASE WHEN (te.espece_id::text ~ '^[0-9]+$') THEN te.espece_id::int ELSE NULL END)
       AND (te.taxable IS DISTINCT FROM FALSE)
      WHERE e.chassable = true
      ORDER BY e.groupe, e.nom ASC
    `)
  );

  const species = rows.map((row: any) => {
    const hasPhoto = Boolean(row.has_photo);
    const rawUrl = typeof row.photo_url === 'string' ? row.photo_url.trim() : '';
    const ts = row.updated_at ? new Date(row.updated_at).getTime() : 0;
    const ver = `${Number.isFinite(ts) ? ts : 0}-${Number(row.photo_size || 0)}`;
    return {
      id: row.id,
      nom: row.nom,
      nom_scientifique: row.nom_scientifique,
      groupe: row.groupe,
      chassable: row.chassable,
      taxable: row.taxable,
      has_photo: hasPhoto,
      photo_url: hasPhoto
        ? (/^https?:\/\//i.test(rawUrl) ? rawUrl : `/api/settings/species/${row.id}/photo?format=raw&v=${ver}`)
        : null,
      photo_data: null,
      photo_mime: row.photo_mime,
      photo_name: row.photo_name,
      taxe_prix: row.taxe_prix,
    };
  });

  const version = rows
    .map(
      (r: any) =>
        `${r.id}:${r.nom || ''}:${r.nom_scientifique || ''}:${r.groupe || ''}:${r.taxable ? 1 : 0}:${r.taxe_prix}:${r.updated_at || ''}:${r.photo_url || ''}:${Number(r.photo_size || 0)}`
    )
    .join('|');

  return { species, version };
}

async function loadActivePermitCategories(): Promise<any[]> {
  const rows = extractRows(
    await db.execute(sql`
      SELECT
        id,
        key,
        label_fr AS "labelFr",
        groupe,
        genre,
        sous_categorie AS "sousCategorie",
        default_validity_days AS "defaultValidityDays",
        max_renewals AS "maxRenewals",
        is_active AS "isActive"
      FROM permit_categories
      WHERE is_active = true
      ORDER BY groupe, genre, COALESCE(display_order, 9999), label_fr
    `)
  );
  return rows;
}

async function loadHunterActivitiesRaw(hunterId: number, since?: Date | null): Promise<any[]> {
  const sinceIso = since ? since.toISOString() : null;
  const [validatedRows, pendingRows] = await Promise.all([
    db.execute(sql`
      SELECT
        ha.source_type,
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
        ha.region AS region_name,
        ha.departement AS departement_name,
        ha.arrondissement AS arrondissement_name,
        ha.commune AS commune_name,
        ha.hunting_date,
        CASE WHEN ha.photo_data IS NOT NULL THEN true ELSE false END AS has_photo,
        ha.photo_mime,
        ha.photo_name,
        LEFT(md5(COALESCE(ha.photo_name, '') || '|' || COALESCE(octet_length(ha.photo_data)::text, '0') || '|' || COALESCE(ha.species_name, '') || '|' || COALESCE(ha.created_at::text, '')), 10) AS photo_version,
        ha.created_at,
        ha.activity_number,
        'approved' AS status
      FROM hunting_activities ha
      WHERE ha.hunter_id = ${hunterId}
        ${sinceIso ? sql`AND ha.created_at > ${sinceIso}::timestamptz` : sql``}
      ORDER BY ha.created_at DESC, ha.id DESC
    `),
    db.execute(sql`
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
        de.created_at,
        CASE WHEN de.photo_data IS NOT NULL THEN true ELSE false END AS has_photo,
        de.photo_mime,
        de.photo_name,
        LEFT(md5(COALESCE(de.photo_name, '') || '|' || COALESCE(octet_length(de.photo_data)::text, '0') || '|' || COALESCE(de.nom_espece, '') || '|' || COALESCE(de.created_at::text, '')), 10) AS photo_version,
        COALESCE(de.status, 'pending') AS status,
        CASE WHEN de.guide_id IS NOT NULL THEN 'guide_declaration' ELSE 'direct_declaration' END AS source_type,
        de.id AS source_id,
        de.region AS region_name,
        de.departement AS departement_name,
        de.arrondissement AS arrondissement_name,
        de.commune AS commune_name
      FROM declaration_especes de
      WHERE de.hunter_id = ${hunterId}
        AND (de.status IS NULL OR de.status = 'pending')
        ${sinceIso ? sql`AND de.created_at > ${sinceIso}::timestamptz` : sql``}
      ORDER BY de.created_at DESC, de.id DESC
    `),
  ]);

  const validated = extractRows(validatedRows).map((row: any) => ({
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
    is_validated_activity: true,
    is_guide_declaration: String(row.source_type) === 'guide_declaration',
  }));

  const pending = extractRows(pendingRows).map((row: any) => ({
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
    created_at: row.created_at || row.hunting_date,
    activity_number: null,
    status: row.status || 'pending',
    is_validated_activity: false,
    is_guide_declaration: String(row.source_type) === 'guide_declaration',
  }));

  const combined = [...validated, ...pending];
  const aiMap = await loadAiAnalysesMapForRecords(
    combined.map((item) => ({
      recordSource: item.is_validated_activity ? 'activity' : 'declaration',
      id: Number(item.id),
    }))
  );

  return combined.map((item) => {
    const src = item.is_validated_activity ? 'activity' : 'declaration';
    const ai = aiMap.get(`${src}-${item.id}`);
    if (ai?.isAiQuarantined) {
      return {
        ...item,
        status: 'ai_pending',
        is_validated_activity: false,
      };
    }
    return item;
  });
}

async function loadGuideActivitiesRaw(guideId: number, userId: number, since?: Date | null): Promise<any[]> {
  const sinceIso = since ? since.toISOString() : null;
  const rows = extractRows(
    await db.execute(sql`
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
        de.created_at,
        CASE
          WHEN COALESCE(de.photo_data, ha.photo_data) IS NOT NULL
            OR (e.photo_data IS NOT NULL AND e.photo_data <> '')
            OR (e.photo_url IS NOT NULL AND e.photo_url <> '')
          THEN true ELSE false
        END AS has_photo,
        COALESCE(de.photo_mime, ha.photo_mime) AS photo_mime,
        COALESCE(de.photo_name, ha.photo_name) AS photo_name,
        LEFT(md5(COALESCE(de.photo_name, ha.photo_name, '') || '|' || COALESCE(octet_length(COALESCE(de.photo_data, ha.photo_data))::text, '0') || '|' || COALESCE(de.nom_espece, ha.species_name, '') || '|' || COALESCE(de.created_at::text, '')), 10) AS photo_version,
        ha.id AS linked_activity_id,
        ha.activity_number AS activity_number,
        COALESCE(NULLIF(TRIM(de.region), ''), NULLIF(TRIM(ha.region), '')) AS region_name,
        COALESCE(NULLIF(TRIM(de.departement), ''), NULLIF(TRIM(ha.departement), '')) AS departement_name,
        COALESCE(de.arrondissement, ha.arrondissement) AS arrondissement_name,
        COALESCE(de.commune, ha.commune) AS commune_name,
        COALESCE(de.status, 'pending') AS status,
        'guide_declaration' AS source_type,
        de.review_notes,
        TRIM(CONCAT(COALESCE(h.first_name, ''), ' ', COALESCE(h.last_name, ''))) AS hunter_name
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
      WHERE (
        de.guide_id = ${guideId}
        OR (de.guide_id IS NOT NULL AND de.user_id = ${userId})
      )
      ${sinceIso ? sql`AND (de.created_at > ${sinceIso}::timestamptz OR ha.created_at > ${sinceIso}::timestamptz)` : sql``}
      ORDER BY de.created_at DESC, de.id DESC
    `)
  );

  const mapped = rows.map((row: any) => {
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
      created_at: row.created_at || row.hunting_date,
      activity_number: row.activity_number || null,
      status: statusNorm,
      is_validated_activity: isValidated,
      is_guide_declaration: true,
      review_notes: row.review_notes || null,
      _linkedActivityId: row.linked_activity_id != null ? Number(row.linked_activity_id) : null,
    };
  });

  const aiRefs: Array<{ recordSource: 'activity' | 'declaration'; id: number }> = [];
  for (const item of mapped) {
    aiRefs.push({ recordSource: 'declaration', id: Number(item.id) });
    if (item._linkedActivityId) {
      aiRefs.push({ recordSource: 'activity', id: item._linkedActivityId });
    }
  }
  const aiMap = await loadAiAnalysesMapForRecords(aiRefs);

  return mapped.map(({ _linkedActivityId, ...item }) => {
    const aiDecl = aiMap.get(`declaration-${item.id}`);
    const aiAct = _linkedActivityId ? aiMap.get(`activity-${_linkedActivityId}`) : null;
    if (aiDecl?.isAiQuarantined || aiAct?.isAiQuarantined) {
      return {
        ...item,
        status: 'ai_pending',
        is_validated_activity: false,
      };
    }
    return item;
  });
}

/**
 * GET /api/carnet/bootstrap
 * Snapshot initial complet et léger pour l'ouverture du carnet (Web + APK).
 */
router.get('/bootstrap', async (req, res) => {
  try {
    const ctx = await resolveActorContext(req.user);
    if (!ctx) return res.status(401).json({ message: 'Non authentifié' });

    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 20));
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;

    let associatedHunters: any[] = [];
    let targetHunterIds: number[] = [];

    if (ctx.role === 'hunting-guide' && ctx.guideId) {
      associatedHunters = extractRows(
        await db.execute(sql`
          SELECT
            gha.id,
            gha.guide_id AS "guideId",
            gha.hunter_id AS "hunterId",
            gha.associated_at AS "associatedAt",
            h.first_name AS "firstName",
            h.last_name AS "lastName"
          FROM guide_hunter_associations gha
          JOIN hunters h ON h.id = gha.hunter_id
          WHERE gha.guide_id = ${ctx.guideId} AND gha.is_active = true
        `)
      ).map((r: any) => ({
        id: r.id,
        guideId: r.guideId,
        hunterId: r.hunterId,
        associatedAt: r.associatedAt,
        hunter: { firstName: r.firstName, lastName: r.lastName },
      }));
      targetHunterIds = associatedHunters.map((a) => Number(a.hunterId)).filter(Number.isFinite);
    } else if (ctx.hunterId) {
      targetHunterIds = [ctx.hunterId];
    }

    const [permits, taxes, speciesResult, permitCategories, rawActivities] = await Promise.all([
      loadPermitsForHunters(targetHunterIds),
      loadTaxesForHunters(targetHunterIds),
      loadLiteSpecies(),
      loadActivePermitCategories(),
      ctx.role === 'hunting-guide' && ctx.guideId
        ? loadGuideActivitiesRaw(ctx.guideId, ctx.userId)
        : ctx.hunterId
        ? loadHunterActivitiesRaw(ctx.hunterId)
        : Promise.resolve([]),
    ]);

    const permitsByHunter: Record<number, any[]> = {};
    for (const p of permits) {
      const hid = Number(p.hunterId);
      if (!permitsByHunter[hid]) permitsByHunter[hid] = [];
      permitsByHunter[hid].push(p);
    }

    const page = applyCursorPagination(rawActivities, limit, cursor);
    const seed = JSON.stringify({
      role: ctx.role,
      hunterId: ctx.hunterId,
      guideId: ctx.guideId,
      permits,
      taxes,
      speciesVersion: speciesResult.version,
      permitCategoriesCount: permitCategories.length,
      totalActivitiesCount: page.totalCount,
      activities: page.items.map(
        (a) =>
          `${a.source_type}-${a.id}:${a.status}:${a.hunting_date || ''}:${a.species_name || ''}:${a.quantity || 1}:${a.photo_version || ''}:${a.sequence_number || 0}:${a.activity_number || ''}`
      ),
      nextCursor: page.nextCursor,
    });

    const payload = {
      serverTime: new Date().toISOString(),
      role: ctx.role,
      hunterId: ctx.hunterId,
      guideId: ctx.guideId,
      associatedHunters,
      permits,
      permitsByHunter,
      permitCategories,
      species: speciesResult.species,
      speciesVersion: speciesResult.version,
      taxes,
      activities: page.items,
      totalActivitiesCount: page.totalCount,
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    };

    return sendCachedJson(req, res, payload, {
      etagPrefix: `carnet-boot-${ctx.userId}`,
      seed,
    });
  } catch (err) {
    console.error('[GET /api/carnet/bootstrap] Erreur:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement du carnet' });
  }
});

/**
 * GET /api/carnet/sync?since=<iso>&cursor=<ts|id>&limit=20
 * Synchronisation delta : renvoie 304 Not Modified ou payload minimal si rien n'a changé.
 */
router.get('/sync', async (req, res) => {
  try {
    const ctx = await resolveActorContext(req.user);
    if (!ctx) return res.status(401).json({ message: 'Non authentifié' });

    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 20));
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const rawSince = typeof req.query.since === 'string' ? req.query.since.trim() : '';
    const parsedSince = rawSince ? new Date(rawSince) : null;
    const sinceDate = parsedSince && !Number.isNaN(parsedSince.getTime()) ? parsedSince : null;

    // Si pagination curseur historique demandée (scroll "charger plus"), renvoyer page précédente
    if (cursor) {
      const rawActivities =
        ctx.role === 'hunting-guide' && ctx.guideId
          ? await loadGuideActivitiesRaw(ctx.guideId, ctx.userId)
          : ctx.hunterId
          ? await loadHunterActivitiesRaw(ctx.hunterId)
          : [];
      const page = applyCursorPagination(rawActivities, limit, cursor);
      return sendCachedJson(
        req,
        res,
        {
          changed: page.items.length > 0,
          mode: 'history_page',
          serverTime: new Date().toISOString(),
          deltaActivities: page.items,
          totalActivitiesCount: page.totalCount,
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
        },
        {
          etagPrefix: `carnet-page-${ctx.userId}`,
          seed: JSON.stringify(
            page.items.map(
              (a) =>
                `${a.source_type}-${a.id}:${a.status}:${a.sequence_number || 0}:${a.hunting_date || ''}:${a.photo_version || ''}`
            )
          ),
        }
      );
    }

    let targetHunterIds: number[] = [];
    if (ctx.role === 'hunting-guide' && ctx.guideId) {
      const assocRows = extractRows(
        await db.execute(sql`
          SELECT hunter_id AS "hunterId" FROM guide_hunter_associations
          WHERE guide_id = ${ctx.guideId} AND is_active = true
        `)
      );
      targetHunterIds = assocRows.map((a: any) => Number(a.hunterId)).filter(Number.isFinite);
    } else if (ctx.hunterId) {
      targetHunterIds = [ctx.hunterId];
    }

    const rawKnownCount = req.query.knownCount;
    const knownCount =
      typeof rawKnownCount === 'string' && rawKnownCount.trim() !== '' && /^\d+$/.test(rawKnownCount.trim())
        ? Number(rawKnownCount.trim())
        : null;

    const [allActivitiesRaw, deltaTaxes, speciesMetaRows, permitMetaRows] = await Promise.all([
      ctx.role === 'hunting-guide' && ctx.guideId
        ? loadGuideActivitiesRaw(ctx.guideId, ctx.userId)
        : ctx.hunterId
        ? loadHunterActivitiesRaw(ctx.hunterId)
        : Promise.resolve([]),
      loadTaxesForHunters(targetHunterIds, sinceDate),
      db.execute(sql`SELECT MAX(updated_at) AS max_ts, COUNT(*) FILTER (WHERE chassable = true)::int AS cnt FROM especes`),
      targetHunterIds.length
        ? db.execute(sql`
            SELECT MAX(created_at) AS max_ts, COUNT(*)::int AS cnt
            FROM permits WHERE hunter_id IN (${sql.join(targetHunterIds.map((id) => sql`${id}`), sql`, `)})
          `)
        : Promise.resolve([]),
    ]);

    const fullOrdered = assignDenseSequenceNumbers(allActivitiesRaw);
    const liveActivitiesCount = fullOrdered.length;
    if (knownCount !== null && liveActivitiesCount !== knownCount) {
      return sendCachedJson(
        req,
        res,
        {
          changed: true,
          mode: 'bootstrap_required',
          serverTime: new Date().toISOString(),
          activitiesCount: liveActivitiesCount,
          deltaActivities: [],
          hasMore: false,
          nextCursor: null,
        },
        {
          etagPrefix: `carnet-sync-${ctx.userId}`,
          seed: `bootstrap_required:${liveActivitiesCount}:${knownCount}`,
        }
      );
    }

    const speciesMeta = extractRows(speciesMetaRows)[0] || {};
    const permitMeta = extractRows(permitMetaRows)[0] || {};

    const speciesChanged =
      !sinceDate || (speciesMeta.max_ts && new Date(speciesMeta.max_ts).getTime() > sinceDate.getTime());
    const permitsChanged =
      !sinceDate || (permitMeta.max_ts && new Date(permitMeta.max_ts).getTime() > sinceDate.getTime());

    const page = applyCursorPagination(allActivitiesRaw, limit, null);
    const liveActivityKeys = fullOrdered.map((a) => getCarnetActivityKey(a));
    const sequenceOverrides: Record<string, number> = {};
    for (const item of fullOrdered) {
      if (typeof item.sequence_number === 'number' && item.sequence_number > 0) {
        sequenceOverrides[getCarnetActivityKey(item)] = item.sequence_number;
      }
    }

    const seed = JSON.stringify({
      cnt: liveActivitiesCount,
      actState: fullOrdered.map(
        (a) =>
          `${a.source_type}-${a.id}:${a.status}:${a.hunting_date || ''}:${a.species_name || ''}:${a.quantity || 1}:${a.photo_version || ''}:${a.sequence_number || 0}:${a.activity_number || ''}`
      ),
      taxIds: deltaTaxes.map((t) => t.id),
      sp: `${speciesMeta.max_ts || ''}:${speciesMeta.cnt || 0}`,
      pm: `${permitMeta.max_ts || ''}:${permitMeta.cnt || 0}`,
    });

    const hasIfNoneMatch = Boolean(req.headers['if-none-match']);
    const hasRecentActivity =
      !sinceDate ||
      fullOrdered.some(
        (a) =>
          parseCarnetTimestampMs(a.created_at) > sinceDate.getTime() ||
          parseCarnetTimestampMs(a.hunting_date) > sinceDate.getTime()
      );
    const changed =
      hasIfNoneMatch ||
      hasRecentActivity ||
      deltaTaxes.length > 0 ||
      Boolean(speciesChanged) ||
      Boolean(permitsChanged);

    if (!changed) {
      return sendCachedJson(
        req,
        res,
        {
          changed: false,
          serverTime: new Date().toISOString(),
          activitiesCount: liveActivitiesCount,
          totalActivitiesCount: liveActivitiesCount,
          deltaActivities: [],
          liveActivityKeys,
          sequenceOverrides,
          hasMore: false,
          nextCursor: null,
        },
        { etagPrefix: `carnet-sync-${ctx.userId}`, seed }
      );
    }

    const [permits, speciesRes] = await Promise.all([
      permitsChanged ? loadPermitsForHunters(targetHunterIds) : Promise.resolve(undefined),
      speciesChanged ? loadLiteSpecies() : Promise.resolve(undefined),
    ]);

    return sendCachedJson(
      req,
      res,
      {
        changed: true,
        serverTime: new Date().toISOString(),
        activitiesCount: liveActivitiesCount,
        totalActivitiesCount: liveActivitiesCount,
        deltaActivities: page.items,
        liveActivityKeys,
        sequenceOverrides,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        ...(deltaTaxes.length > 0 ? { deltaTaxes } : {}),
        ...(permits ? { permits } : {}),
        ...(speciesRes ? { species: speciesRes.species, speciesVersion: speciesRes.version } : {}),
      },
      { etagPrefix: `carnet-sync-${ctx.userId}`, seed }
    );
  } catch (err) {
    console.error('[GET /api/carnet/sync] Erreur:', err);
    return res.status(500).json({ message: 'Erreur lors de la synchronisation du carnet' });
  }
});

export default router;
