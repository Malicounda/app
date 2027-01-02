import { and, count, desc, eq, or, sql } from 'drizzle-orm';
import { Router } from 'express';
import {
    alerts,
    history,
    hunters,
    permitRequests,
    permits,
    taxes,
    userDomains,
    users
} from '../../shared/schema.js';
import { db } from '../db.js';
import { resolveAdministrativeAreas } from '../lib/resolveAdminAreas.js';
import { listChasseArchives } from './archives.routes.js';
import { computeAmodiataireCampaignAnalytics } from '../lib/amodiataireCampaignAnalytics.js';
import { isAdmin, isAuthenticated } from './middlewares/auth.middleware.js';

const router = Router();

const CANONICAL_REGION_LABELS: Record<string, string> = {
  national: 'DEFCCS',
  defccs: 'DEFCCS',
  dakar: 'DAKAR',
  thies: 'THIÈS',
  saintlouis: 'SAINT-LOUIS',
  louga: 'LOUGA',
  fatick: 'FATICK',
  kaolack: 'KAOLACK',
  kaffrine: 'KAFFRINE',
  matam: 'MATAM',
  tambacounda: 'TAMBACOUNDA',
  kedougou: 'KÉDOUGOU',
  kolda: 'KOLDA',
  sedhiou: 'SÉDHIOU',
  ziguinchor: 'ZIGUINCHOR',
  diourbel: 'DIOURBEL',
};

function normalizeRegionKey(raw: string | null | undefined): string {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[-_\s]+/g, '');
  if (s === 'defccs') return 'national';
  return s || 'nondefini';
}

function canonicalRegionName(raw: string | null | undefined): string {
  const key = normalizeRegionKey(raw);
  if (CANONICAL_REGION_LABELS[key]) return CANONICAL_REGION_LABELS[key];
  const cleaned = String(raw || '').trim();
  return cleaned ? cleaned.toUpperCase() : 'Non défini';
}

// GET /api/stats - Récupérer les statistiques générales
router.get('/', isAuthenticated, async (req, res) => {
  try {
    // Récupérer les statistiques de base
    const [
      huntersCount,
      permitsCount,
      activePermitsCount,
      pendingRequestsCount,
      guidesCount,
      agentsCount,
      usersTotalCount,
      taxesCount,
      alertsCount
    ] = await Promise.all([
      db.select({ count: count() }).from(hunters as any),
      db.select({ count: count() }).from(permits as any),
      db.select({ count: count() }).from(permits as any).where(eq(permits.status as any, 'active')),
      db.select({ count: count() }).from(permitRequests as any).where(eq(permitRequests.status as any, 'pending')),
      db.select({ count: count() }).from(users as any).where(eq(users.role as any, 'hunting-guide')),
      db.select({ count: count() }).from(users as any).where(or(eq(users.role as any, 'agent'), eq(users.role as any, 'sub-agent'))),
      db.select({ count: count() }).from(users as any),
      db.select({ count: count() }).from(taxes as any),
      db.select({ count: count() }).from(alerts as any),
    ]);

    // Construire l'objet de statistiques
    const stats = {
      hunters: huntersCount[0]?.count || 0,
      permits: permitsCount[0]?.count || 0,
      activePermits: activePermitsCount[0]?.count || 0,
      pendingRequests: pendingRequestsCount[0]?.count || 0,
      guides: guidesCount[0]?.count || 0,
      agents: agentsCount[0]?.count || 0,
      usersTotal: usersTotalCount[0]?.count || 0,
      taxCount: taxesCount[0]?.count || 0,
      alertsCount: alertsCount[0]?.count || 0,
    };

    return res.json(stats);
  } catch (error: any) {
    console.error('Erreur lors de la récupération des statistiques:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des statistiques', debug: error?.message || String(error), stack: error?.stack });
  }
});

// GET /api/stats/national/permit-categories-breakdown
router.get('/national/permit-categories-breakdown', isAuthenticated, async (req, res) => {
  try {
    const region = typeof req.query.region === 'string' ? req.query.region.trim() : '';

    const rows: Array<{
      groupe: string | null;
      genre: string | null;
      sous_categorie: string | null;
      category_key: string;
      label_fr: string;
      display_order: number | null;
      hunters_count: number;
      permits_count: number;
      total_amount: number;
    }> = await db.execute(
      sql`SELECT
            pc.groupe,
            pc.genre,
            pc.sous_categorie,
            pc.key AS category_key,
            pc.label_fr,
            pc.display_order,
            COALESCE(COUNT(DISTINCT p.hunter_id), 0) AS hunters_count,
            COALESCE(COUNT(p.id), 0) AS permits_count,
            COALESCE(SUM((p.price)::numeric), 0) AS total_amount
          FROM permit_categories pc
          LEFT JOIN permits p ON p.category_id = pc.key
          LEFT JOIN users u ON u.id = p.created_by
          ${region && region.toLowerCase() !== 'toutes' && region.toLowerCase() !== 'all'
            ? sql`WHERE LOWER(TRIM(u.region)) = LOWER(TRIM(${region}))`
            : sql``}
          GROUP BY pc.groupe, pc.genre, pc.sous_categorie, pc.key, pc.label_fr, pc.display_order
          ORDER BY pc.groupe, pc.genre, COALESCE(pc.display_order, 9999), pc.label_fr` as any
    ) as any;

    const data = (rows || []).map(r => ({
      groupe: r.groupe || 'autre',
      genre: r.genre || null,
      sousCategorie: r.sous_categorie,
      categoryKey: r.category_key,
      labelFr: r.label_fr,
      displayOrder: r.display_order == null ? undefined : Number(r.display_order),
      huntersCount: Number(r.hunters_count || 0),
      permitsCount: Number(r.permits_count || 0),
      totalAmount: Number(r.total_amount || 0),
    }));

    return res.json(data);
  } catch (error: any) {
    console.error('Erreur /api/stats/national/permit-categories-breakdown:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération de la répartition par catégories', debug: error?.message || String(error) });
  }
});

// GET /api/stats/national/hunters-by-category - Chasseurs par région et catégorie (national, lieu d'enregistrement)
router.get('/national/hunters-by-category', isAuthenticated, async (_req, res) => {
  try {
    const raw = await db.execute(sql`
      SELECT
        LOWER(TRIM(COALESCE(
          NULLIF(TRIM(u_c.region), ''),
          NULLIF(TRIM(u_hist.region), ''),
          NULLIF(TRIM(u_h.region), ''),
          NULLIF(TRIM(h.region), '')
        ))) AS region,
        h.category AS category,
        COUNT(*)::int AS count
      FROM hunters h
      LEFT JOIN users u_h ON u_h.hunter_id = h.id
      LEFT JOIN users u_c ON u_c.id = h.created_by_user_id
      LEFT JOIN LATERAL (
        SELECT u_hi.region
        FROM history hi
        INNER JOIN users u_hi ON u_hi.id = hi.user_id
        WHERE hi.entity_type = 'hunter'
          AND hi.operation = 'create_hunter'
          AND hi.entity_id = h.id
        ORDER BY hi.id ASC
        LIMIT 1
      ) u_hist ON true
      WHERE COALESCE(h.is_active, true) = true
      GROUP BY 1, h.category
    ` as any);
    const data = Array.isArray(raw) ? raw : ((raw as any)?.rows || []);

    return res.json(
      (data || []).map((h: any) => ({
        region: canonicalRegionName(h.region),
        category: h.category || 'non défini',
        count: Number(h.count || 0),
      }))
    );
  } catch (error) {
    console.error('Erreur /api/stats/national/hunters-by-category:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des chasseurs par catégorie (national)' });
  }
});

// GET /api/stats/national/permits-by-category-by-region - Permis par région et catégorie avec durée moyenne
router.get('/national/permits-by-category-by-region', isAuthenticated, async (_req, res) => {
  try {
    const rows = await db
      .select({
        region: sql<string>`LOWER(TRIM(COALESCE(NULLIF(TRIM(${users.region}), ''), ${hunters.region})))`,
        categoryId: permits.categoryId,
        permitType: permits.type,
        count: count(),
        avgDurationDays: sql<number>`COALESCE(AVG((DATE_PART('day', ${permits.expiryDate}::timestamp - ${permits.issueDate}::timestamp))), 0)`,
      })
      .from(permits)
      .leftJoin(users, eq(permits.createdBy, users.id))
      .leftJoin(hunters, eq(permits.hunterId, hunters.id))
      .groupBy(
        sql`LOWER(TRIM(COALESCE(NULLIF(TRIM(${users.region}), ''), ${hunters.region})))`,
        permits.categoryId,
        permits.type
      );

    const merged = new Map<string, { region: string; categoryId: string; permitType: string; count: number; totalDays: number }>();
    for (const r of rows || []) {
      const regKey = normalizeRegionKey(r.region);
      const regLabel = canonicalRegionName(r.region);
      const cat = r.categoryId || r.permitType || 'non défini';
      const pType = r.permitType || r.categoryId || '';
      const key = `${regKey}::${cat}::${pType}`;
      const cnt = Number(r.count || 0);
      const avg = Number(r.avgDurationDays || 0);
      const prev = merged.get(key) || { region: regLabel, categoryId: cat, permitType: pType, count: 0, totalDays: 0 };
      prev.count += cnt;
      prev.totalDays += avg * cnt;
      merged.set(key, prev);
    }

    return res.json(
      Array.from(merged.values()).map((r) => ({
        region: r.region,
        categoryId: r.categoryId,
        permitType: r.permitType,
        count: r.count,
        avgDurationDays: r.count > 0 ? r.totalDays / r.count : 0,
      }))
    );
  } catch (error) {
    console.error('Erreur /api/stats/national/permits-by-category-by-region:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des permis par région et catégorie (national)' });
  }
});

// GET /api/stats/national/species-by-region - Somme des quantités par espèce et par région (déclarations)
router.get('/national/species-by-region', isAuthenticated, async (req, res) => {
  try {
    const rows: Array<{
      region: string;
      departement: string | null;
      arrondissement: string | null;
      commune: string | null;
      species_id: string;
      nom_espece: string | null;
      nom_scientifique: string | null;
      quantity: number;
      lat: string | number | null;
      lon: string | number | null;
      permit_number: string | null;
      declared_by: string | null;
      category: string | null;
      hunter_reg_region: string | null;
      hunter_reg_dept: string | null;
      hunter_reg_arr: string | null;
      hunter_reg_com: string | null;
    }> = await db.execute(
      sql`SELECT
            COALESCE(LOWER(TRIM(x.region)), 'nondefini') AS region,
            NULLIF(TRIM(x.departement), '') AS departement,
            NULLIF(TRIM(x.arrondissement), '') AS arrondissement,
            NULLIF(TRIM(x.commune), '') AS commune,
            x.species_id,
            COALESCE(x.nom_espece, '') AS nom_espece,
            COALESCE(x.nom_scientifique, '') AS nom_scientifique,
            COALESCE(x.quantity, 0) AS quantity,
            x.lat,
            x.lon,
            COALESCE(x.permit_number, '') AS permit_number,
            COALESCE(x.declared_by, 'Chasseur') AS declared_by,
            COALESCE(
              NULLIF(TRIM(e.groupe), ''),
              NULLIF(TRIM(x.category), ''),
              NULLIF(TRIM(p.type), ''),
              NULLIF(TRIM(p.category_id), ''),
              ''
            ) AS category,
            COALESCE(
              NULLIF(TRIM(u_hc.region), ''),
              NULLIF(TRIM(u_hhist.region), ''),
              NULLIF(TRIM(u_hu.region), ''),
              NULLIF(TRIM(h_reg.region), '')
            ) AS hunter_reg_region,
            COALESCE(
              NULLIF(TRIM(u_hc.departement), ''),
              NULLIF(TRIM(u_hhist.departement), ''),
              NULLIF(TRIM(u_hu.departement), ''),
              NULLIF(TRIM(h_reg.departement), '')
            ) AS hunter_reg_dept,
            COALESCE(
              NULLIF(TRIM(u_hc.arrondissement), ''),
              NULLIF(TRIM(u_hhist.arrondissement), ''),
              NULLIF(TRIM(u_hu.arrondissement), '')
            ) AS hunter_reg_arr,
            COALESCE(
              NULLIF(TRIM(u_hc.commune), ''),
              NULLIF(TRIM(u_hhist.commune), ''),
              NULLIF(TRIM(u_hu.commune), '')
            ) AS hunter_reg_com
          FROM (
            SELECT
              COALESCE(
                NULLIF(TRIM(d.region), ''),
                NULLIF(TRIM(u.region), ''),
                NULLIF(TRIM(h_d.region), '')
              ) AS region,
              COALESCE(
                NULLIF(TRIM(d.departement), ''),
                NULLIF(TRIM(u.departement), ''),
                NULLIF(TRIM(h_d.departement), ''),
                CASE
                  WHEN d.location IS NOT NULL
                    AND d.location !~* '^\\s*gps\\s*:'
                    AND d.location !~ '^\\s*-?\\d+(\\.\\d+)?\\s*[,;]\\s*-?\\d+(\\.\\d+)?\\s*$'
                  THEN NULLIF(TRIM(d.location), '')
                  ELSE NULL
                END
              ) AS departement,
              COALESCE(NULLIF(TRIM(d.arrondissement), ''), NULLIF(TRIM(u.arrondissement), '')) AS arrondissement,
              COALESCE(NULLIF(TRIM(d.commune), ''), NULLIF(TRIM(u.commune), '')) AS commune,
              d.espece_id AS species_id,
              d.nom_espece,
              d.nom_scientifique,
              d.quantity,
              d.lat,
              d.lon,
              d.hunter_id,
              d.permit_id,
              d.permit_number,
              d.category,
              CASE
                WHEN d.guide_id IS NOT NULL OR LOWER(COALESCE(u.role::text, '')) = 'hunting-guide' THEN 'Guide'
                ELSE 'Chasseur'
              END AS declared_by
            FROM declaration_especes d
            LEFT JOIN users u ON u.id = d.user_id
            LEFT JOIN hunters h_d ON h_d.id = d.hunter_id
            WHERE (d.status IS NULL OR d.status = 'pending')

            UNION ALL

            SELECT
              COALESCE(
                NULLIF(TRIM(ha.region), ''),
                NULLIF(TRIM(d_src.region), ''),
                NULLIF(TRIM(u_src.region), ''),
                NULLIF(TRIM(h_ha.region), '')
              ) AS region,
              COALESCE(
                NULLIF(TRIM(d_src.departement), ''),
                NULLIF(TRIM(u_src.departement), ''),
                NULLIF(TRIM(h_ha.departement), ''),
                CASE
                  WHEN ha.location IS NOT NULL
                    AND ha.location !~* '^\\s*gps\\s*:'
                    AND ha.location !~ '^\\s*-?\\d+(\\.\\d+)?\\s*[,;]\\s*-?\\d+(\\.\\d+)?\\s*$'
                  THEN NULLIF(TRIM(ha.location), '')
                  ELSE NULL
                END
              ) AS departement,
              COALESCE(NULLIF(TRIM(d_src.arrondissement), ''), NULLIF(TRIM(u_src.arrondissement), '')) AS arrondissement,
              COALESCE(NULLIF(TRIM(d_src.commune), ''), NULLIF(TRIM(u_src.commune), '')) AS commune,
              ha.species_id,
              ha.species_name AS nom_espece,
              ha.scientific_name AS nom_scientifique,
              ha.quantity,
              ha.lat,
              ha.lon,
              COALESCE(ha.hunter_id, d_src.hunter_id) AS hunter_id,
              ha.permit_id,
              ha.permit_number,
              d_src.category,
              CASE
                WHEN d_src.guide_id IS NOT NULL OR LOWER(COALESCE(u_src.role::text, '')) = 'hunting-guide' THEN 'Guide'
                ELSE 'Chasseur'
              END AS declared_by
            FROM hunting_activities ha
            LEFT JOIN declaration_especes d_src ON ha.source_id = d_src.id
            LEFT JOIN users u_src ON u_src.id = d_src.user_id
            LEFT JOIN hunters h_ha ON h_ha.id = ha.hunter_id
          ) x
          LEFT JOIN especes e ON (e.id::text = x.species_id::text OR LOWER(TRIM(e.nom)) = LOWER(TRIM(x.nom_espece)))
          LEFT JOIN permits p ON (p.id = x.permit_id OR (x.permit_id IS NULL AND p.permit_number = x.permit_number))
          LEFT JOIN hunters h_reg ON h_reg.id = COALESCE(x.hunter_id, p.hunter_id)
          LEFT JOIN users u_hc ON u_hc.id = h_reg.created_by_user_id
          LEFT JOIN users u_hu ON u_hu.hunter_id = h_reg.id
          LEFT JOIN LATERAL (
            SELECT u_hi.region, u_hi.departement, u_hi.arrondissement, u_hi.commune
            FROM history hi
            INNER JOIN users u_hi ON u_hi.id = hi.user_id
            WHERE hi.entity_type = 'hunter'
              AND hi.operation = 'create_hunter'
              AND hi.entity_id = h_reg.id
            ORDER BY hi.id ASC
            LIMIT 1
          ) u_hhist ON true
          WHERE COALESCE(x.quantity, 0) > 0
          ORDER BY region ASC, species_id ASC` as any
    ) as any;

    const isGpsText = (val?: string | null) => {
      if (!val) return false;
      const s = val.trim();
      return /^gps\s*:/i.test(s) || /^-?\d+(\.\d+)?\s*[,;]\s*-?\d+(\.\d+)?$/.test(s);
    };

    const geoCache = new Map<string, { region: string | null; departement: string | null; arrondissement: string | null; commune: string | null }>();
    const rawRows = Array.isArray(rows) ? rows : ((rows as any)?.rows || []);
    const data = await Promise.all(
      rawRows.map(async (r: any) => {
        const lat = r.lat != null && r.lat !== '' ? Number(r.lat) : null;
        const lon = r.lon != null && r.lon !== '' ? Number(r.lon) : null;
        let dept = r.departement && !isGpsText(String(r.departement)) ? String(r.departement).trim() : null;
        let arr = r.arrondissement ? String(r.arrondissement).trim() : null;
        let com = r.commune ? String(r.commune).trim() : null;
        let reg = r.region && !isGpsText(String(r.region)) ? String(r.region).trim() : null;

        if ((!dept || !arr || !reg || reg === 'nondefini') && lat != null && lon != null && Number.isFinite(lat) && Number.isFinite(lon)) {
          const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
          let resolved = geoCache.get(cacheKey);
          if (!resolved) {
            try {
              const areas = await resolveAdministrativeAreas(lat, lon);
              resolved = {
                region: areas.region || null,
                departement: areas.departement || null,
                arrondissement: areas.arrondissement || null,
                commune: areas.commune || null,
              };
            } catch {
              resolved = { region: null, departement: null, arrondissement: null, commune: null };
            }
            geoCache.set(cacheKey, resolved);
          }
          if (!dept && resolved.departement) dept = resolved.departement;
          if (!arr && resolved.arrondissement) arr = resolved.arrondissement;
          if (!com && resolved.commune) com = resolved.commune;
          if ((!reg || reg === 'nondefini') && resolved.region) reg = resolved.region;
        }

        return {
          region: canonicalRegionName(reg),
          departement: dept,
          arrondissement: arr,
          commune: com,
          speciesId: r.species_id,
          speciesName: r.nom_espece || undefined,
          scientificName: r.nom_scientifique || undefined,
          quantity: Number(r.quantity || 0),
          lat,
          lon,
          permitNumber: r.permit_number ? String(r.permit_number).trim() : null,
          declaredBy: r.declared_by || 'Chasseur',
          category: r.category ? String(r.category).trim() : null,
          hunterRegisteredRegion: r.hunter_reg_region ? canonicalRegionName(r.hunter_reg_region) : null,
          hunterRegisteredDepartement: r.hunter_reg_dept ? String(r.hunter_reg_dept).trim() : null,
          hunterRegisteredArrondissement: r.hunter_reg_arr ? String(r.hunter_reg_arr).trim() : null,
          hunterRegisteredCommune: r.hunter_reg_com ? String(r.hunter_reg_com).trim() : null,
        };
      })
    );

    return res.json(data);
  } catch (error) {
    console.error('Erreur /api/stats/national/species-by-region:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des prélèvements par espèce et par région' });
  }
});

// GET /api/stats/regional/permits-by-category - Groupement des permis par catégorie pour une région (par émetteur)
router.get('/regional/permits-by-category', isAuthenticated, async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    if (!region) return res.status(400).json({ message: 'Paramètre region manquant' });

    const data = await db
      .select({
        categoryId: permits.categoryId,
        count: count(),
        totalAmount: sql<number>`COALESCE(SUM((${permits.price})::numeric), 0)`,
      })
      .from(permits)
      .innerJoin(users, eq(permits.createdBy, users.id))
      .where(sql`LOWER(TRIM(${users.region})) = LOWER(TRIM(${region}))`)
      .groupBy(permits.categoryId);

    return res.json(
      (data || []).map((p: any) => ({
        categoryId: p.categoryId || 'non défini',
        count: Number(p.count || 0),
        totalAmount: Number(p.totalAmount || 0),
      }))
    );
  } catch (error) {
    console.error('Erreur regional/permits-by-category:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des permis par catégorie (région)' });
  }
});

// GET /api/stats/regional/hunters-by-category - Groupement des chasseurs par catégorie pour une région (par chasseur)
router.get('/regional/hunters-by-category', isAuthenticated, async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    if (!region) return res.status(400).json({ message: 'Paramètre region manquant' });

    const data = await db
      .select({
        category: hunters.category,
        count: count(),
      })
      .from(hunters)
      .where(sql`LOWER(TRIM(${hunters.region})) = LOWER(TRIM(${region}))`)
      .groupBy(hunters.category);

    return res.json(
      (data || []).map((h: any) => ({
        category: h.category || 'non défini',
        count: Number(h.count || 0),
      }))
    );
  } catch (error) {
    console.error('Erreur regional/hunters-by-category:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des chasseurs par catégorie (région)' });
  }
});

// GET /api/stats/admin/overview - agrégats globaux pour l'Admin
router.get('/admin/overview', isAuthenticated, async (req, res) => {
  try {
    // Récupérer le domaine actif depuis le header X-Domain
    const domainHeader = String((req.headers as any)['x-domain'] || '').toUpperCase().trim();

    // Compter les agents associés au domaine actif (via user_domains)
    // Si un domaine est spécifié, on filtre ; sinon on compte tout
    let agentsCountQuery;
    if (domainHeader) {
      agentsCountQuery = db
        .select({ count: sql<number>`count(DISTINCT ${users.id})` })
        .from(users)
        .innerJoin(userDomains, eq(userDomains.userId, users.id))
        .where(
          and(
            or(eq(users.role, 'agent'), eq(users.role, 'sub-agent'), eq(users.role, 'admin')),
            eq(sql`UPPER(${userDomains.domain})`, domainHeader),
            eq(userDomains.active, true)
          )
        );
    } else {
      agentsCountQuery = db.select({ count: count() }).from(users).where(or(eq(users.role, 'agent'), eq(users.role, 'sub-agent')));
    }

    const amodiatairesCountQuery = db
      .execute(sql`SELECT COUNT(*)::int AS count FROM amodiataires`)
      .then((r: any) => {
        const rows = Array.isArray(r) ? r : (r?.rows || []);
        return Number(rows[0]?.count || 0);
      })
      .catch(async () => {
        const fallback = await db.select({ count: count() }).from(users).where(eq(users.role, 'amodiataire'));
        return Number(fallback[0]?.count || 0);
      });

    const prelevementsCountQuery = db
      .execute(sql`
        SELECT COALESCE(SUM(quantity), 0)::int AS total
        FROM (
          SELECT quantity FROM declaration_especes WHERE status IS NULL OR status = 'pending'
          UNION ALL
          SELECT quantity FROM hunting_activities
        ) x
      `)
      .then((r: any) => {
        const rows = Array.isArray(r) ? r : (r?.rows || []);
        return Number(rows[0]?.total || 0);
      })
      .catch(() => 0);

    const taxesSummaryQuery = db
      .select({
        count: count(),
        totalAmount: sql<number>`COALESCE(SUM((${taxes.amount})::numeric), 0)`,
      })
      .from(taxes);

    const infractionsSummaryQuery = db
      .execute(sql`
        SELECT
          COUNT(*)::int AS count,
          COALESCE(SUM(montant_chiffre), 0)::numeric AS total_amount
        FROM infractions
      `)
      .then((r: any) => {
        const rows = Array.isArray(r) ? r : (r?.rows || []);
        return {
          count: Number(rows[0]?.count || 0),
          totalAmount: Number(rows[0]?.total_amount || 0),
        };
      })
      .catch(() => ({ count: 0, totalAmount: 0 }));

    const amodiationTotalQuery = db
      .execute(sql`
        SELECT (
          COALESCE((
            SELECT SUM(amount)::numeric
            FROM amodiataire_licences
            WHERE LOWER(COALESCE(status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
          ), 0)
          +
          COALESCE((
            SELECT SUM(amount)::numeric
            FROM zone_amodiation_payments
            WHERE LOWER(COALESCE(status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
          ), 0)
        ) AS total_amount
      `)
      .then((r: any) => {
        const rows = Array.isArray(r) ? r : (r?.rows || []);
        return Number(rows[0]?.total_amount || 0);
      })
      .catch(() => 0);

    // Comptes globaux
    const [
      agentsCountRes,
      guidesCountRes,
      huntersCountRes,
      amodiatairesCount,
      prelevementsCount,
      taxesSummaryRes,
      infractionsSummary,
      amodiationTotalAmount,
      alertsCount,
      permitsByCategory,
      huntersByCategory,
      recentActivities,
    ] = await Promise.all([
      agentsCountQuery,
      db.select({ count: count() }).from(users).where(eq(users.role, 'hunting-guide')),
      db.select({ count: count() }).from(hunters),
      amodiatairesCountQuery,
      prelevementsCountQuery,
      taxesSummaryQuery,
      infractionsSummaryQuery,
      amodiationTotalQuery,
      db.select({ count: count() }).from(alerts),
      // Permis par catégorie avec cumul montant
      db
        .select({
          categoryId: permits.categoryId,
          count: count(),
          totalAmount: sql<number>`COALESCE(SUM((${permits.price})::numeric), 0)`,
        })
        .from(permits)
        .groupBy(permits.categoryId),
      // Chasseurs par catégorie
      db
        .select({
          category: hunters.category,
          count: count(),
        })
        .from(hunters)
        .groupBy(hunters.category),
      // Activités récentes (10 dernières)
      db
        .select({
          id: history.id,
          operation: history.operation,
          entityType: history.entityType,
          entityId: history.entityId,
          details: history.details,
          createdAt: history.createdAt,
          userId: history.userId,
          firstName: users.firstName,
          lastName: users.lastName,
          role: users.role,
        })
        .from(history)
        .leftJoin(users, eq(history.userId, users.id))
        .orderBy(desc(history.createdAt))
        .limit(10),
    ]);

    let coutumiersCount = 0;
    let residentsCount = 0;
    let touristesCount = 0;
    for (const h of huntersByCategory || []) {
      const cat = String((h as any)?.category || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      const cnt = Number((h as any)?.count || 0);
      if (cat.includes('coutum')) coutumiersCount += cnt;
      else if (cat.includes('tourist')) touristesCount += cnt;
      else if (cat.includes('resid')) residentsCount += cnt;
    }

    const response = {
      domain: domainHeader || null,
      counts: {
        agents: agentsCountRes[0]?.count || 0,
        guides: guidesCountRes[0]?.count || 0,
        hunters: huntersCountRes[0]?.count || 0,
        coutumiers: coutumiersCount,
        residents: residentsCount,
        touristes: touristesCount,
        amodiataires: amodiatairesCount,
        prelevements: prelevementsCount,
        taxes: Number(taxesSummaryRes[0]?.count || 0),
        infractions: infractionsSummary.count,
        alerts: alertsCount[0]?.count || 0,
      },
      taxesTotalAmount: Number(taxesSummaryRes[0]?.totalAmount || 0),
      amodiationTotalAmount,
      infractionsTotalAmount: infractionsSummary.totalAmount,
      permitsByCategory: (permitsByCategory || []).map((p: any) => ({
        categoryId: p.categoryId || 'non défini',
        count: Number(p.count || 0),
        totalAmount: Number(p.totalAmount || 0),
      })),
      huntersByCategory: (huntersByCategory || []).map((h: any) => ({
        category: h.category || 'non défini',
        count: Number(h.count || 0),
      })),
      recentActivities: (recentActivities || []).map((a: any) => ({
        id: a.id,
        operation: a.operation,
        entityType: a.entityType,
        entityId: a.entityId,
        details: a.details,
        createdAt: a.createdAt,
        user: a.userId ? {
          id: a.userId,
          firstName: a.firstName,
          lastName: a.lastName,
          role: a.role,
        } : null,
      })),
    };

    return res.json(response);
  } catch (error: any) {
    console.error('Erreur /api/stats/admin/overview:', error);
    return res.status(500).json({ 
      message: "Erreur lors de la récupération des statistiques d'administration",
      error: error?.message || String(error),
      stack: error?.stack
    });
  }
});

// GET /api/stats/regional/taxes-by-month - Nombre de taxes par mois (12 derniers mois)
router.get('/regional/taxes-by-month', isAuthenticated, async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    if (!region) return res.status(400).json({ message: 'Paramètre region manquant' });

    const data = await db
      .select({
        month: sql<string>`TO_CHAR(DATE_TRUNC('month', ${taxes.issueDate}), 'Mon')`,
        yearMonth: sql<string>`TO_CHAR(DATE_TRUNC('month', ${taxes.issueDate}), 'YYYY-MM')`,
        count: count(),
        amount: sql<number>`COALESCE(SUM((${taxes.amount})::numeric), 0)`,
      })
      .from(taxes)
      .innerJoin(users, eq(taxes.createdBy, users.id))
      .where(sql`LOWER(TRIM(${users.region})) = LOWER(TRIM(${region})) AND ${taxes.issueDate} >= (CURRENT_DATE - INTERVAL '12 months')`)
      .groupBy(sql`DATE_TRUNC('month', ${taxes.issueDate})`)
      .orderBy(desc(sql`DATE_TRUNC('month', ${taxes.issueDate})`));

    return res.json(data);
  } catch (error) {
    console.error('Erreur taxes-by-month:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des taxes par mois' });
  }
});

// GET /api/stats/regional/infractions-by-month - Nombre d'infractions par mois (12 derniers mois)
router.get('/regional/infractions-by-month', isAuthenticated, async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    if (!region) return res.status(400).json({ message: 'Paramètre region manquant' });

    const rows: Array<{ month: string; yearMonth: string; count: number }> = await db.execute(
      sql`SELECT
             TO_CHAR(DATE_TRUNC('month', i.date_infraction), 'Mon') AS month,
             TO_CHAR(DATE_TRUNC('month', i.date_infraction), 'YYYY-MM') AS "yearMonth",
             COUNT(*)::int AS count
           FROM infractions i
           INNER JOIN users u ON u.id = i.created_by
           WHERE LOWER(TRIM(u.region)) = LOWER(TRIM(${region}))
             AND i.date_infraction >= (CURRENT_DATE - INTERVAL '12 months')
           GROUP BY DATE_TRUNC('month', i.date_infraction)
           ORDER BY DATE_TRUNC('month', i.date_infraction) DESC` as any,
    ) as any;

    return res.json(rows || []);
  } catch (error) {
    console.error('Erreur infractions-by-month:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des infractions par mois' });
  }
});

// GET /api/stats/regional - Agrégats par région basés sur l'émetteur (created_by)
router.get('/regional', isAuthenticated, async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    const period = String(req.query.period || 'all');
    if (!region) {
      return res.status(400).json({ message: 'Paramètre region manquant' });
    }

    // Filtre: agents régionaux et agents de secteur de la même région (case-insensitive)
    const issuerFilter = and(
      sql`LOWER(TRIM(${users.region})) = LOWER(TRIM(${region}))`,
      or(eq(users.role, 'agent'), eq(users.role, 'sub-agent'))
    );

    // Filtre période sur issueDate
    let dateFilter = sql`1=1`;
    if (period === 'current_year') {
      dateFilter = sql`DATE_PART('year', ${permits.issueDate}) = DATE_PART('year', CURRENT_DATE)`;
    } else if (period === 'current_month') {
      dateFilter = sql`DATE_TRUNC('month', ${permits.issueDate}) = DATE_TRUNC('month', CURRENT_DATE)`;
    } else if (period === 'current_campaign') {
      // Si une table campagne existe, ajuster ici. Par défaut: année en cours.
      dateFilter = sql`DATE_PART('year', ${permits.issueDate}) = DATE_PART('year', CURRENT_DATE)`;
    }

    // Debug minimal
    console.log('[STATS REGIONAL] region=', region, ' period=', period);

    // Comptes de base
    const [
      hunterCount,
      activePermitCount,
      expiredPermitCount,
      suspendedPermitCount,
      pendingRequests,
      permitRevenue,
      taxesAmount,
      taxCount,
      infractionsAmount,
      infractionsCount,
      contrevenantsCount,
    ] = await Promise.all([
      // Chasseurs créés par des agents/sub-agents de la même région (via history)
      db
        .select({ count: sql<number>`COUNT(DISTINCT ${history.entityId})` })
        .from(history)
        .innerJoin(users, eq(history.userId, users.id))
        .where(and(
          eq(history.entityType, 'hunter'),
          eq(history.operation, 'create_hunter'),
          issuerFilter,
        )),

      // Permis actifs émis par les agents de la région (created_by)
      db
        .select({ count: count() })
        .from(permits)
        .innerJoin(users, eq(permits.createdBy, users.id))
        .where(and(eq(permits.status, 'active'), issuerFilter, dateFilter)),

      // Permis expirés émis par les agents de la région
      db
        .select({ count: count() })
        .from(permits)
        .innerJoin(users, eq(permits.createdBy, users.id))
        .where(and(eq(permits.status, 'expired'), issuerFilter, dateFilter)),

      // Permis suspendus émis par les agents de la région
      db
        .select({ count: count() })
        .from(permits)
        .innerJoin(users, eq(permits.createdBy, users.id))
        .where(and(eq(permits.status, 'suspended'), issuerFilter, dateFilter)),

      // Demandes en attente pour des chasseurs de la région
      db
        .select({ count: count() })
        .from(permitRequests)
        .innerJoin(hunters, eq(permitRequests.hunterId, hunters.id))
        .where(and(eq(permitRequests.status, 'pending'), sql`LOWER(${hunters.region}) = LOWER(TRIM(${region}))`)),

      // Revenu permis émis par agents/sub-agents de la région
      db
        .select({ total: sql<number>`COALESCE(SUM((${permits.price})::numeric), 0)` })
        .from(permits)
        .innerJoin(users, eq(permits.createdBy, users.id))
        .where(and(issuerFilter, dateFilter)),

      // Montant total des taxes enregistrées par agents/sub-agents de la région
      db
        .select({ total: sql<number>`COALESCE(SUM((${taxes.amount})::numeric), 0)` })
        .from(taxes)
        .innerJoin(users, eq(taxes.createdBy, users.id))
        .where(and(sql`LOWER(TRIM(${users.region})) = LOWER(TRIM(${region}))`, dateFilter)),

      // Nombre total de taxes enregistrées par agents/sub-agents de la région
      db
        .select({ count: count() })
        .from(taxes)
        .innerJoin(users, eq(taxes.createdBy, users.id))
        .where(and(sql`LOWER(TRIM(${users.region})) = LOWER(TRIM(${region}))`, dateFilter)),

      // Montant total des infractions enregistrées par agents/sub-agents de la région
      db.execute(
        sql`SELECT COALESCE(SUM((i.montant_chiffre)::numeric), 0) AS total
            FROM infractions i
            INNER JOIN users u ON u.id = i.created_by
            WHERE LOWER(TRIM(u.region)) = LOWER(TRIM(${region}))` as any,
      ),

      // Nombre total d'infractions (PV) enregistrées par agents/sub-agents de la région
      db.execute(
        sql`SELECT COUNT(*)::int AS count
            FROM infractions i
            INNER JOIN users u ON u.id = i.created_by
            WHERE LOWER(TRIM(u.region)) = LOWER(TRIM(${region}))` as any,
      ),

      // Nombre de contrevenants associés à des infractions créées par des agents/sub-agents de la région
      db.execute(
        sql`SELECT COUNT(DISTINCT ci.contrevenant_id) AS count
            FROM contrevenants_infractions ci
            INNER JOIN infractions i ON i.id = ci.infraction_id
            INNER JOIN users u ON u.id = i.created_by
            WHERE LOWER(TRIM(u.region)) = LOWER(TRIM(${region}))` as any,
      ),
    ]);

    const permitRev = Number((permitRevenue[0] as any)?.total || 0);
    const taxesRev = Number((taxesAmount[0] as any)?.total || 0);
    const infraRev = Array.isArray(infractionsAmount)
      ? Number(((infractionsAmount[0] as any)?.total) || 0)
      : Number((infractionsAmount as any)[0]?.total || 0);
    const revenue = permitRev + taxesRev + infraRev;

    const infractionCount = Array.isArray(infractionsCount)
      ? Number(((infractionsCount[0] as any)?.count) || 0)
      : Number((infractionsCount as any)[0]?.count || 0);

    const contrevenantCount = Array.isArray(contrevenantsCount)
      ? Number(((contrevenantsCount[0] as any)?.count) || 0)
      : Number((contrevenantsCount as any)[0]?.count || 0);

    return res.json({
      hunterCount: hunterCount[0]?.count || 0,
      contrevenantCount,
      activePermitCount: activePermitCount[0]?.count || 0,
      expiredPermitCount: expiredPermitCount[0]?.count || 0,
      suspendedPermitCount: suspendedPermitCount[0]?.count || 0,
      pendingRequests: pendingRequests[0]?.count || 0,
      taxCount: taxCount[0]?.count || 0,
      infractionCount,
      infractionRevenue: infraRev,
      revenue,
    });
  } catch (error) {
    console.error('Erreur stats régionales (regional):', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des statistiques régionales' });
  }
});

// GET /api/stats/regional/permits-by-month - Nombre de permis par mois (12 derniers mois)
router.get('/regional/permits-by-month', isAuthenticated, async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    if (!region) return res.status(400).json({ message: 'Paramètre region manquant' });

    const data = await db
      .select({
        month: sql<string>`TO_CHAR(DATE_TRUNC('month', ${permits.issueDate}), 'Mon')`,
        yearMonth: sql<string>`TO_CHAR(DATE_TRUNC('month', ${permits.issueDate}), 'YYYY-MM')`,
        count: count(),
      })
      .from(permits)
      .innerJoin(users, eq(permits.createdBy, users.id))
      .where(sql`LOWER(TRIM(${users.region})) = LOWER(TRIM(${region})) AND ${permits.issueDate} >= (CURRENT_DATE - INTERVAL '12 months')`)
      .groupBy(sql`DATE_TRUNC('month', ${permits.issueDate})`)
      .orderBy(desc(sql`DATE_TRUNC('month', ${permits.issueDate})`));

    return res.json(data);
  } catch (error) {
    console.error('Erreur permits-by-month:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des permis par mois' });
  }
});

// GET /api/stats/regional/revenue-by-type - Répartition des revenus entre permis et taxes
router.get('/regional/revenue-by-type', isAuthenticated, async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    if (!region) return res.status(400).json({ message: 'Paramètre region manquant' });

    const [permitRevenue, taxesRevenue, infractionsRevenue] = await Promise.all([
      db
        .select({ total: sql<number>`COALESCE(SUM((${permits.price})::numeric), 0)` })
        .from(permits)
        .innerJoin(users, eq(permits.createdBy, users.id))
        .where(sql`LOWER(TRIM(${users.region})) = LOWER(TRIM(${region}))`),
      db
        .select({ total: sql<number>`COALESCE(SUM((${taxes.amount})::numeric), 0)` })
        .from(taxes)
        .innerJoin(users, eq(taxes.createdBy, users.id))
        .where(sql`LOWER(TRIM(${users.region})) = LOWER(TRIM(${region}))`),
      db.execute(
        sql`SELECT COALESCE(SUM((i.montant_chiffre)::numeric), 0) AS total
            FROM infractions i
            INNER JOIN users u ON u.id = i.created_by
            WHERE LOWER(TRIM(u.region)) = LOWER(TRIM(${region}))` as any,
      ),
    ]);

    const data = [
      { name: 'Permis', value: Number((permitRevenue[0] as any)?.total || 0) },
      { name: "Taxes d'abattage", value: Number((taxesRevenue[0] as any)?.total || 0) },
      { name: 'Infractions', value: Array.isArray(infractionsRevenue)
          ? Number(((infractionsRevenue[0] as any)?.total) || 0)
          : Number((infractionsRevenue as any)[0]?.total || 0)
      },
    ];
    return res.json(data);
  } catch (error) {
    console.error('Erreur revenue-by-type:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des revenus par type' });
  }
});

// GET /api/stats/regional/revenue-by-type-export - Export CSV/Excel (avec département/IREF)
router.get('/regional/revenue-by-type-export', isAuthenticated, async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    if (!region) return res.status(400).json({ message: 'Paramètre region manquant' });

    const irefLabel = `IREF ${region}`;

    const data = await db.execute(
      sql`
        SELECT
          COALESCE(NULLIF(TRIM(x.departement), ''), ${irefLabel}) AS departement,
          x.type,
          x.montant
        FROM (
          SELECT
            TRIM(u.departement) AS departement,
            'Permis'::text AS type,
            COALESCE(SUM((p.price)::numeric), 0) AS montant
          FROM permits p
          INNER JOIN users u ON u.id = p.created_by
          WHERE LOWER(TRIM(u.region)) = LOWER(TRIM(${region}))
          GROUP BY TRIM(u.departement)

          UNION ALL

          SELECT
            TRIM(u.departement) AS departement,
            'Taxes d''abattage'::text AS type,
            COALESCE(SUM((t.amount)::numeric), 0) AS montant
          FROM taxes t
          INNER JOIN users u ON u.id = t.created_by
          WHERE LOWER(TRIM(u.region)) = LOWER(TRIM(${region}))
          GROUP BY TRIM(u.departement)

          UNION ALL

          SELECT
            TRIM(u.departement) AS departement,
            'Infractions'::text AS type,
            COALESCE(SUM((i.montant_chiffre)::numeric), 0) AS montant
          FROM infractions i
          INNER JOIN users u ON u.id = i.created_by
          WHERE LOWER(TRIM(u.region)) = LOWER(TRIM(${region}))
          GROUP BY TRIM(u.departement)
        ) x
      ` as any,
    );

    const rows = Array.isArray(data) ? (data as any) : (data as any)?.rows;
    return res.json(rows || []);
  } catch (error) {
    console.error('Erreur revenue-by-type-export:', error);
    return res.status(500).json({ message: "Erreur lors de l'export des revenus par type" });
  }
});

// GET /api/stats/regional/tax-distribution - Distribution des taxes par espèce
router.get('/regional/tax-distribution', isAuthenticated, async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    if (!region) return res.status(400).json({ message: 'Paramètre region manquant' });

    const data = await db
      .select({
        name: taxes.animalType,
        count: count(),
        amount: sql<number>`COALESCE(SUM((${taxes.amount})::numeric), 0)`,
      })
      .from(taxes)
      .innerJoin(users, eq(taxes.createdBy, users.id))
      .where(sql`LOWER(TRIM(${users.region})) = LOWER(TRIM(${region}))`)
      .groupBy(taxes.animalType);

    return res.json(data);
  } catch (error) {
    console.error('Erreur tax-distribution:', error);
    return res.status(500).json({ message: "Erreur lors de la récupération de la distribution des taxes" });
  }
});

// GET /api/stats/regional/taxes-export - Export CSV/Excel des taxes (détails + département/IREF)
router.get('/regional/taxes-export', isAuthenticated, async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    if (!region) return res.status(400).json({ message: 'Paramètre region manquant' });

    const irefLabel = `IREF ${region}`;

    const data = await db.execute(
      sql`
        SELECT
          COALESCE(NULLIF(TRIM(u.departement), ''), ${irefLabel}) AS departement,
          t.tax_number AS "taxNumber",
          t.issue_date AS "issueDate",
          t.animal_type AS "animalType",
          t.quantity AS "quantity",
          t.amount AS "amount",
          t.receipt_number AS "receiptNumber",
          t.hunter_name_snapshot AS "hunterNameSnapshot",
          t.permit_number_snapshot AS "permitNumberSnapshot",
          t.permit_category_snapshot AS "permitCategorySnapshot",
          t.issuer_service_snapshot AS "issuerServiceSnapshot",
          t.external_hunter_name AS "externalHunterName",
          t.external_hunter_region AS "externalHunterRegion",
          t.created_at AS "createdAt"
        FROM taxes t
        INNER JOIN users u ON u.id = t.created_by
        WHERE LOWER(TRIM(u.region)) = LOWER(TRIM(${region}))
        ORDER BY t.created_at DESC
      ` as any,
    );

    const rows = Array.isArray(data) ? (data as any) : (data as any)?.rows;
    return res.json(rows || []);
  } catch (error) {
    console.error('Erreur taxes-export:', error);
    return res.status(500).json({ message: "Erreur lors de l'export des taxes" });
  }
});

// GET /api/stats/region/:region - Récupérer les statistiques pour une région spécifique
router.get('/region/:region', isAuthenticated, async (req, res) => {
  try {
    const { region } = req.params;

    // Récupérer les statistiques pour la région spécifiée
    const [
      regionHuntersCount,
      regionPermitsCount,
      regionActivePermitsCount,
      regionPendingRequestsCount,
      regionGuidesCount,
      regionPermitRevenue,
      regionTaxesAmount,
      regionTaxesCount
    ] = await Promise.all([
      // Nombre de chasseurs par région
      db.select({ count: count() }).from(hunters).where(sql`LOWER(TRIM(${hunters.region})) = LOWER(TRIM(${region}))`),

      // Nombre de permis liés aux chasseurs de la région
      db.select({ count: count() })
        .from(permits)
        .innerJoin(hunters, eq(permits.hunterId, hunters.id))
        .where(sql`LOWER(TRIM(${hunters.region})) = LOWER(TRIM(${region}))`),

      // Nombre de permis actifs liés aux chasseurs de la région
      db.select({ count: count() })
        .from(permits)
        .innerJoin(hunters, eq(permits.hunterId, hunters.id))
        .where(and(eq(permits.status, 'active'), sql`LOWER(TRIM(${hunters.region})) = LOWER(TRIM(${region}))`)),

      // Nombre de demandes de permis en attente pour des chasseurs de la région
      db.select({ count: count() })
        .from(permitRequests)
        .innerJoin(hunters, eq(permitRequests.hunterId, hunters.id))
        .where(and(eq(permitRequests.status, 'pending'), sql`LOWER(TRIM(${hunters.region})) = LOWER(TRIM(${region}))`)),

      // Nombre de guides dans la région (via table users)
      db.select({ count: count() }).from(users).where(and(eq(users.role, 'hunting-guide'), sql`LOWER(TRIM(${users.region})) = LOWER(TRIM(${region}))`)),

      // Revenu total des permis pour la région (somme des prix des permis des chasseurs de la région)
      db
        .select({ total: sql<number>`COALESCE(SUM((${permits.price})::numeric), 0)` })
        .from(permits)
        .innerJoin(hunters, eq(permits.hunterId, hunters.id))
        .where(sql`LOWER(TRIM(${hunters.region})) = LOWER(TRIM(${region}))`),

      // Montant total des taxes d'abattage pour la région
      db
        .select({ total: sql<number>`COALESCE(SUM((${taxes.amount})::numeric), 0)` })
        .from(taxes)
        .leftJoin(hunters, eq(taxes.hunterId, hunters.id))
        .where(
          or(
            sql`LOWER(TRIM(${hunters.region})) = LOWER(TRIM(${region}))`,
            sql`LOWER(TRIM(${taxes.externalHunterRegion})) = LOWER(TRIM(${region}))`
          )
        ),

      // Nombre total d'enregistrements de taxes pour la région
      db
        .select({ count: count() })
        .from(taxes)
        .leftJoin(hunters, eq(taxes.hunterId, hunters.id))
        .where(
          or(
            sql`LOWER(TRIM(${hunters.region})) = LOWER(TRIM(${region}))`,
            sql`LOWER(TRIM(${taxes.externalHunterRegion})) = LOWER(TRIM(${region}))`
          )
        ),
    ]);

    // Construire l'objet de statistiques régionales
    const regionStats = {
      hunters: regionHuntersCount[0]?.count || 0,
      permits: regionPermitsCount[0]?.count || 0,
      activePermits: regionActivePermitsCount[0]?.count || 0,
      pendingRequests: regionPendingRequestsCount[0]?.count || 0,
      guides: regionGuidesCount[0]?.count || 0,
      permitRevenue: (regionPermitRevenue[0] as any)?.total || 0,
      taxesAmount: (regionTaxesAmount[0] as any)?.total || 0,
      taxesCount: regionTaxesCount[0]?.count || 0,
    };

    return res.json(regionStats);
  } catch (error) {
    console.error(`Erreur lors de la récupération des statistiques pour la région ${req.params.region}:`, error);
    return res.status(500).json({
      message: `Erreur lors de la récupération des statistiques pour la région ${req.params.region}`
    });
  }
});

// GET /api/stats/national - Récupérer les statistiques nationales (alias pour /api/stats)
router.get('/national', isAuthenticated, async (req, res) => {
  try {
    // Récupérer les statistiques de base (même logique que la route principale)
    const [
      huntersCount,
      permitsCount,
      activePermitsCount,
      pendingRequestsCount,
      guidesCount,
      agentsCount
    ] = await Promise.all([
      db.select({ count: count() }).from(hunters),
      db.select({ count: count() }).from(permits),
      db.select({ count: count() }).from(permits).where(eq(permits.status, 'active')),
      db.select({ count: count() }).from(permitRequests).where(eq(permitRequests.status, 'pending')),
      db.select({ count: count() }).from(users).where(eq(users.role, 'hunting-guide')),
      db.select({ count: count() }).from(users).where(eq(users.role, 'agent'))
    ]);

    // Construire l'objet de statistiques nationales
    const nationalStats = {
      hunters: huntersCount[0]?.count || 0,
      permits: permitsCount[0]?.count || 0,
      activePermits: activePermitsCount[0]?.count || 0,
      pendingRequests: pendingRequestsCount[0]?.count || 0,
      guides: guidesCount[0]?.count || 0,
      agents: agentsCount[0]?.count || 0
    };

    return res.json(nationalStats);
  } catch (error) {
    console.error('Erreur lors de la récupération des statistiques nationales:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des statistiques nationales' });
  }
});

// GET /api/stats/national/aggregates - Statistiques nationales détaillées (réelles)
router.get('/national/aggregates', isAuthenticated, async (req, res) => {
  try {
    const [
      huntersCount,
      permitsCount,
      activePermitsCount,
      expiredPermitsCount,
      guidesCount,
      permitRevenue,
      taxesAmount,
      taxCount,
      totalPieces,
      infractionsCount
    ] = await Promise.all([
      db.select({ count: count() }).from(hunters),
      db.select({ count: count() }).from(permits),
      db.select({ count: count() }).from(permits).where(eq(permits.status, 'active')),
      db.select({ count: count() }).from(permits).where(eq(permits.status, 'expired')),
      db.select({ count: count() }).from(users).where(eq(users.role, 'hunting-guide')),
      db.select({ total: sql<number>`COALESCE(SUM((${permits.price})::numeric), 0)` }).from(permits),
      db.select({ total: sql<number>`COALESCE(SUM((${taxes.amount})::numeric), 0)` }).from(taxes),
      db.select({ count: count() }).from(taxes),
      // Pièces abattues: cumul des déclarations en attente et des activités validées
      db.execute(sql`
        SELECT COALESCE(SUM(quantity), 0) AS total
        FROM (
          SELECT quantity FROM declaration_especes WHERE status IS NULL OR status = 'pending'
          UNION ALL
          SELECT quantity FROM hunting_activities
        ) x
      ` as any),
      // Compteur d'infractions (PV) - utiliser la vraie table infractions
      db.execute(sql`SELECT COUNT(*) as count FROM infractions` as any),
    ]);

    const revenue = Number((permitRevenue[0] as any)?.total || 0) + Number((taxesAmount[0] as any)?.total || 0);

    // totalPieces provient d'une requête execute() qui renvoie un tableau de lignes
    const totalPiecesValue = Array.isArray(totalPieces) ? Number((totalPieces[0] as any)?.total || 0) : Number((totalPieces as any)[0]?.total || 0);

    // infractionsCount provient d'une requête execute() qui renvoie un tableau de lignes
    const infractionsCountValue = Array.isArray(infractionsCount) ? Number((infractionsCount[0] as any)?.count || 0) : Number((infractionsCount as any)[0]?.count || 0);

    return res.json({
      hunterCount: huntersCount[0]?.count || 0,
      permitCount: permitsCount[0]?.count || 0,
      activePermitCount: activePermitsCount[0]?.count || 0,
      expiredPermitCount: expiredPermitsCount[0]?.count || 0,
      guidesCount: guidesCount[0]?.count || 0,
      taxCount: taxCount[0]?.count || 0,
      revenue,
      totalPiecesAbattues: totalPiecesValue,
      infractionsCount: infractionsCountValue,
    });
  } catch (error: any) {
    console.error('Erreur /api/stats/national/aggregates:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des agrégats nationaux', debug: error?.message || String(error), stack: error?.stack });
  }
});

// GET /api/stats/national/revenue-by-month - évolution mensuelle des recettes (permits + taxes + licences + amodiations + infractions)
router.get('/national/revenue-by-month', isAuthenticated, async (_req, res) => {
  try {
    const extractRows = (r: any): Array<{ month_key: string; amount: string | number | null }> =>
      Array.isArray(r) ? r : (r?.rows || []);

    const [permitRes, taxRes, licenceRes, amodiationRes, infractionRes] = await Promise.all([
      db.execute(
        sql`SELECT TO_CHAR(date_trunc('month', issue_date::date), 'YYYY-MM') AS month_key,
                   COALESCE(SUM((price)::numeric), 0) AS amount
            FROM permits
            WHERE issue_date IS NOT NULL
              AND date_trunc('month', issue_date::date) >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '17 months'
            GROUP BY 1` as any
      ).then(extractRows).catch(() => []),
      db.execute(
        sql`SELECT TO_CHAR(date_trunc('month', issue_date::date), 'YYYY-MM') AS month_key,
                   COALESCE(SUM((amount)::numeric), 0) AS amount
            FROM taxes
            WHERE issue_date IS NOT NULL
              AND date_trunc('month', issue_date::date) >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '17 months'
            GROUP BY 1` as any
      ).then(extractRows).catch(() => []),
      db.execute(
        sql`SELECT TO_CHAR(date_trunc('month', COALESCE(licence_date::date, confirmed_at::date, created_at::date)), 'YYYY-MM') AS month_key,
                   COALESCE(SUM(COALESCE(amount::numeric, 0)), 0) AS amount
            FROM amodiataire_licences
            WHERE COALESCE(LOWER(status), 'confirmed') NOT IN ('cancelled', 'annule', 'rejected')
              AND COALESCE(licence_date::date, confirmed_at::date, created_at::date) IS NOT NULL
              AND date_trunc('month', COALESCE(licence_date::date, confirmed_at::date, created_at::date)) >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '17 months'
            GROUP BY 1` as any
      ).then(extractRows).catch(() => []),
      db.execute(
        sql`SELECT TO_CHAR(date_trunc('month', COALESCE(paid_at::date, confirmed_at::date, created_at::date)), 'YYYY-MM') AS month_key,
                   COALESCE(SUM(COALESCE(amount::numeric, 0)), 0) AS amount
            FROM zone_amodiation_payments
            WHERE COALESCE(LOWER(status), 'confirmed') NOT IN ('cancelled', 'annule', 'rejected')
              AND COALESCE(paid_at::date, confirmed_at::date, created_at::date) IS NOT NULL
              AND date_trunc('month', COALESCE(paid_at::date, confirmed_at::date, created_at::date)) >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '17 months'
            GROUP BY 1` as any
      ).then(extractRows).catch(() => []),
      db.execute(
        sql`SELECT TO_CHAR(date_trunc('month', date_infraction::date), 'YYYY-MM') AS month_key,
                   COALESCE(SUM(COALESCE(montant_chiffre::numeric, 0)), 0) AS amount
            FROM infractions
            WHERE date_infraction IS NOT NULL
              AND date_trunc('month', date_infraction::date) >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '17 months'
            GROUP BY 1` as any
      ).then(extractRows).catch(() => []),
    ]);

    const byMonth = new Map<string, {
      monthKey: string;
      permitAmount: number;
      taxAmount: number;
      licenceAmount: number;
      amodiationAmount: number;
      infractionAmount: number;
    }>();

    const ensure = (mk: string) => {
      let item = byMonth.get(mk);
      if (!item) {
        item = {
          monthKey: mk,
          permitAmount: 0,
          taxAmount: 0,
          licenceAmount: 0,
          amodiationAmount: 0,
          infractionAmount: 0,
        };
        byMonth.set(mk, item);
      }
      return item;
    };

    for (const r of permitRes) if (r.month_key) ensure(r.month_key).permitAmount += Number(r.amount || 0);
    for (const r of taxRes) if (r.month_key) ensure(r.month_key).taxAmount += Number(r.amount || 0);
    for (const r of licenceRes) if (r.month_key) ensure(r.month_key).licenceAmount += Number(r.amount || 0);
    for (const r of amodiationRes) if (r.month_key) ensure(r.month_key).amodiationAmount += Number(r.amount || 0);
    for (const r of infractionRes) if (r.month_key) ensure(r.month_key).infractionAmount += Number(r.amount || 0);

    const data = Array.from(byMonth.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));

    return res.json(data);
  } catch (error) {
    console.error('Erreur /api/stats/national/revenue-by-month:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des recettes mensuelles' });
  }
});

// GET /api/stats/national/monthly-flux - Flux mensuel des chasseurs enregistrés (par catégorie) & permis délivrés (modèle Observateur)
router.get('/national/monthly-flux', isAuthenticated, async (req, res) => {
  try {
    const regionParam = String(req.query.region || '').trim();
    const normStr = (s: any) =>
      String(s || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '');
    const targetRegionNorm = regionParam && normStr(regionParam) !== 'toutes' ? normStr(regionParam) : '';

    const extractRows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
    const currentYear = new Date().getFullYear();

    const [hunterRows, permitRows] = await Promise.all([
      db.execute(
        sql`SELECT
              h.id,
              h.created_at,
              COALESCE(h.category, '') AS category,
              COALESCE(h.region, '') AS region
            FROM hunters h
            WHERE h.created_at IS NOT NULL
              AND COALESCE(h.is_active, true) = true
              AND EXTRACT(YEAR FROM h.created_at) = ${currentYear}` as any
      ).then(extractRows).catch(() => []),
      db.execute(
        sql`SELECT
              p.hunter_id,
              p.category_id,
              p.type AS permit_type,
              p.validity_days,
              p.expiry_date,
              COALESCE(p.issue_date::timestamp, p.created_at) AS issued_at,
              COALESCE(pc.sous_categorie, '') AS pc_sous_categorie,
              COALESCE(pc.label_fr, '') AS pc_label,
              pc.default_validity_days AS pc_default_validity_days,
              COALESCE(NULLIF(TRIM(u.region), ''), NULLIF(TRIM(h.region), ''), 'national') AS region
            FROM permits p
            LEFT JOIN permit_categories pc ON pc.key = p.category_id
            LEFT JOIN users u ON u.id = p.created_by
            LEFT JOIN hunters h ON h.id = p.hunter_id
            WHERE COALESCE(p.issue_date::timestamp, p.created_at) IS NOT NULL
              AND EXTRACT(YEAR FROM COALESCE(p.issue_date::timestamp, p.created_at)) = ${currentYear}` as any
      ).then(extractRows).catch(() => []),
    ]);

    const monthFormatter = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric' });
    const monthlyFluxMap = new Map<
      string,
      {
        monthKey: string;
        label: string;
        huntersCoutumier: number;
        huntersResident: number;
        huntersTouriste: number;
        huntersTouriste7: number;
        huntersTouriste15: number;
        huntersTouriste30: number;
        huntersTotal: number;
        permitsTotal: number;
        permitsPetiteChasse: number;
        permitsGrandeChasse: number;
        permitsGibierEau: number;
      }
    >();

    for (let m = 0; m < 12; m++) {
      const d = new Date(currentYear, m, 1);
      const mk = `${currentYear}-${String(m + 1).padStart(2, '0')}`;
      monthlyFluxMap.set(mk, {
        monthKey: mk,
        label: monthFormatter.format(d),
        huntersCoutumier: 0,
        huntersResident: 0,
        huntersTouriste: 0,
        huntersTouriste7: 0,
        huntersTouriste15: 0,
        huntersTouriste30: 0,
        huntersTotal: 0,
        permitsTotal: 0,
        permitsPetiteChasse: 0,
        permitsGrandeChasse: 0,
        permitsGibierEau: 0,
      });
    }

    const latestPermitByHunter = new Map<number, any>();
    for (const p of permitRows) {
      const hid = Number(p.hunter_id);
      if (!Number.isFinite(hid) || hid <= 0) continue;
      const prev = latestPermitByHunter.get(hid);
      const curTs = p.issued_at ? new Date(p.issued_at).getTime() : 0;
      const prevTs = prev?.issued_at ? new Date(prev.issued_at).getTime() : 0;
      if (!prev || curTs >= prevTs) {
        latestPermitByHunter.set(hid, p);
      }
    }

    const classifyTouristTier = (hintRaw: string, days: number): 't7' | 't15' | 't30' | null => {
      const hint = normStr(hintRaw);
      if (hint.includes('1mois') || hint.includes('30j') || hint.includes('mensuel')) return 't30';
      if (hint.includes('2semaine') || hint.includes('14j') || hint.includes('15j') || hint.includes('quinzaine')) return 't15';
      if (hint.includes('1semaine') || hint.includes('7j') || hint.includes('hebdo')) return 't7';
      if (days >= 25) return 't30';
      if (days >= 10 && days < 25) return 't15';
      if (days > 0 && days < 10) return 't7';
      return null;
    };

    for (const h of hunterRows) {
      if (targetRegionNorm && normStr(h.region) !== targetRegionNorm) continue;
      if (!h.created_at) continue;
      const d = new Date(h.created_at);
      if (Number.isNaN(d.getTime())) continue;
      const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const entry = monthlyFluxMap.get(mk);
      if (!entry) continue;
      const catNorm = normStr(h.category);
      if (catNorm.includes('coutum')) {
        entry.huntersCoutumier++;
      } else if (catNorm.includes('tourist')) {
        entry.huntersTouriste++;
        const lp = latestPermitByHunter.get(Number(h.id));
        let days = Number(lp?.validity_days || lp?.pc_default_validity_days || 0);
        if ((!Number.isFinite(days) || days <= 0) && lp?.issued_at && lp?.expiry_date) {
          const diff = Math.round(
            (new Date(lp.expiry_date).getTime() - new Date(lp.issued_at).getTime()) / 86_400_000
          );
          if (Number.isFinite(diff) && diff > 0) days = diff;
        }
        const hint = `${h.category || ''} ${lp?.category_id || ''} ${lp?.permit_type || ''} ${lp?.pc_sous_categorie || ''} ${lp?.pc_label || ''}`;
        const tier = classifyTouristTier(hint, days);
        if (tier === 't7') entry.huntersTouriste7++;
        else if (tier === 't15') entry.huntersTouriste15++;
        else if (tier === 't30') entry.huntersTouriste30++;
      } else {
        entry.huntersResident++;
      }
      entry.huntersTotal++;
    }

    for (const p of permitRows) {
      if (targetRegionNorm && normStr(p.region) !== targetRegionNorm) continue;
      if (!p.issued_at) continue;
      const d = new Date(p.issued_at);
      if (Number.isNaN(d.getTime())) continue;
      const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const entry = monthlyFluxMap.get(mk);
      if (!entry) continue;
      entry.permitsTotal++;
      const pHint = normStr(`${p.permit_type || ''} ${p.category_id || ''} ${p.pc_sous_categorie || ''} ${p.pc_label || ''}`);
      if (pHint.includes('eau') || pHint.includes('waterfowl')) {
        entry.permitsGibierEau++;
      } else if (pHint.includes('grande')) {
        entry.permitsGrandeChasse++;
      } else {
        entry.permitsPetiteChasse++;
      }
    }

    const monthlyFlux = Array.from(monthlyFluxMap.values()).sort((a, b) =>
      a.monthKey.localeCompare(b.monthKey)
    );
    return res.json(monthlyFlux);
  } catch (error) {
    console.error('Erreur /api/stats/national/monthly-flux:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération du flux mensuel' });
  }
});

// GET /api/stats/national/overview-trends - Vue stratégique : évolution pluriannuelle & mensuelle + ratios tactiques de campagne
router.get('/national/overview-trends', isAuthenticated, async (req, res) => {
  try {
    const extractRows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
    const normStr = (s: any) =>
      String(s || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '');

    const rawRegion = String(req.query.region || '').trim();
    const targetRegionNorm =
      rawRegion && normStr(rawRegion) !== 'toutes' && normStr(rawRegion) !== 'all' && normStr(rawRegion) !== 'national'
        ? normStr(rawRegion)
        : '';

    const matchesReg = (reg: any) => {
      if (!targetRegionNorm) return true;
      const rn = normStr(reg);
      return Boolean(rn && (rn === targetRegionNorm || rn.includes(targetRegionNorm) || targetRegionNorm.includes(rn)));
    };

    const [
      campaignRows,
      hunterRows,
      permitRows,
      taxRows,
      prelevementRows,
      infractionRows,
      alertRows,
      licenceRows,
      amodiationPayRows,
    ] = await Promise.all([
      db.execute(sql`
        SELECT id, year, start_date, end_date, is_active
        FROM hunting_campaigns
        WHERE start_date IS NOT NULL AND end_date IS NOT NULL
        ORDER BY is_active DESC, start_date DESC, id DESC
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT
          h.id,
          COALESCE(h.category, '') AS category,
          COALESCE(NULLIF(TRIM(h.region), ''), NULLIF(TRIM(h.created_by_region_snapshot), ''), 'national') AS region,
          h.created_at
        FROM hunters h
        WHERE COALESCE(h.is_active, true) = true
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT
          p.id,
          p.hunter_id,
          COALESCE(p.price, 0) AS price,
          p.category_id,
          p.type AS permit_type,
          COALESCE(pc.genre, '') AS pc_genre,
          COALESCE(pc.label_fr, '') AS pc_name,
          COALESCE(h.category, '') AS hunter_category,
          COALESCE(p.issue_date::timestamp, p.created_at) AS issued_at,
          p.expiry_date AS expiry_date,
          COALESCE(NULLIF(TRIM(u.region), ''), NULLIF(TRIM(h.created_by_region_snapshot), ''), NULLIF(TRIM(h.region), ''), 'national') AS region
        FROM permits p
        LEFT JOIN permit_categories pc ON pc.key = p.category_id
        LEFT JOIN hunters h ON h.id = p.hunter_id
        LEFT JOIN users u ON u.id = p.created_by
        WHERE LOWER(COALESCE(p.status, 'active')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
      ` as any).then(extractRows).catch((err: any) => {
        console.warn('[STATS] Erreur SQL permits:', err?.message || err);
        return [];
      }),

      db.execute(sql`
        SELECT
          t.id,
          COALESCE(t.amount, 0) AS amount,
          COALESCE(t.issue_date::timestamp, t.created_at) AS issued_at,
          COALESCE(NULLIF(TRIM(u.region), ''), NULLIF(TRIM(t.external_hunter_region), ''), NULLIF(TRIM(h.created_by_region_snapshot), ''), NULLIF(TRIM(h.region), ''), 'national') AS region
        FROM taxes t
        LEFT JOIN users u ON u.id = t.created_by
        LEFT JOIN hunters h ON h.id = t.hunter_id
      ` as any).then(extractRows).catch((err: any) => {
        console.warn('[STATS] Erreur SQL taxes:', err?.message || err);
        return [];
      }),

      db.execute(sql`
        SELECT
          ha.id,
          COALESCE(ha.quantity, 1) AS quantity,
          COALESCE(NULLIF(TRIM(ha.species_name), ''), 'Non précisée') AS species_name,
          COALESCE(NULLIF(TRIM(ha.region), ''), NULLIF(TRIM(hu.region), ''), 'national') AS region,
          ha.created_at
        FROM hunting_activities ha
        LEFT JOIN hunters hu ON hu.id = ha.hunter_id
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT
          inf.id,
          COALESCE(inf.montant_chiffre, 0) AS amount,
          COALESCE(inf.date_infraction::timestamp, inf.created_at) AS inf_date,
          COALESCE(NULLIF(TRIM(l.region), ''), NULLIF(TRIM(u.region), ''), NULLIF(TRIM(ag.region), ''), 'national') AS region
        FROM infractions inf
        LEFT JOIN lieux l ON l.id = inf.lieu_id
        LEFT JOIN users u ON u.id = inf.created_by
        LEFT JOIN users ag ON ag.id = inf.agent_id
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT
          al.id,
          al.created_at,
          COALESCE(NULLIF(TRIM(al.region), ''), NULLIF(TRIM(u.region), ''), 'national') AS region
        FROM alerts al
        LEFT JOIN users u ON u.id = al.sender_id
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT
          al.id,
          COALESCE(al.amount, 0) AS amount,
          al.campagne_label AS campagne_label,
          COALESCE(al.licence_date::timestamp, al.confirmed_at, al.created_at) AS paid_at,
          COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), ''), 'national') AS region
        FROM amodiataire_licences al
        INNER JOIN amodiataires a ON a.id = al.amodiataire_id
        LEFT JOIN users u ON u.id = a.created_by
        WHERE LOWER(COALESCE(al.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
      ` as any).then(extractRows).catch((err: any) => {
        console.warn('[STATS] Erreur SQL amodiataire_licences:', err?.message || err);
        return [];
      }),

      db.execute(sql`
        SELECT
          zap.id,
          COALESCE(zap.amount, 0) AS amount,
          zap.campagne_label AS campagne_label,
          COALESCE(zap.paid_at::timestamp, zap.confirmed_at, zap.created_at) AS paid_at,
          COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), ''), 'national') AS region
        FROM zone_amodiation_payments zap
        INNER JOIN amodiataires a ON a.id = zap.amodiataire_id
        LEFT JOIN users u ON u.id = a.created_by
        WHERE LOWER(COALESCE(zap.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
      ` as any).then(extractRows).catch((err: any) => {
        console.warn('[STATS] Erreur SQL zone_amodiation_payments:', err?.message || err);
        return [];
      }),
    ]);

    type TrendBucket = {
      key: string;
      label: string;
      campaignLabel: string;
      year: number;
      source: 'live' | 'archive';
      huntersTouristes: number | null;
      huntersResidentsCoutumiers: number | null;
      huntersCount: number | null;
      permitsCount: number | null;
      permitsResident: number | null;
      permitsCoutumier: number | null;
      permitsTouriste: number | null;
      permitRevenue: number | null;
      permitPetiteChasseRevenue: number | null;
      permitGibierEauRevenue: number | null;
      permitGrandeChasseRevenue: number | null;
      taxRevenue: number | null;
      amodiationRevenue: number | null;
      licenceAmodiationRevenue: number | null;
      taxeAmodiationRevenue: number | null;
      autresRedevancesRevenue: number | null;
      infractionRevenue: number | null;
      otherRevenue: number | null;
      revenueLines?: Array<{
        id: string;
        group: 'permis' | 'amodiation' | 'taxes_abattage' | 'contentieux' | 'autre';
        label: string;
        amount: number;
      }>;
      totalRevenue: number | null;
      prelevementsCount: number | null;
      prelevCanards: number | null;
      prelevColumbides: number | null;
      prelevFrancolins: number | null;
      prelevGangas: number | null;
      prelevPhacocheres: number | null;
      prelevPintades: number | null;
      falemeQuota: number | null;
      falemeExecute: number | null;
      falemeTauxPct: number | null;
      taxesCount: number;
      infractionsCount: number;
      alertsCount: number;
    };

    const makeBucket = (key: string, label: string, year: number): TrendBucket => ({
      key,
      label,
      campaignLabel: `${year - 1}-${year}`,
      year,
      source: 'live',
      huntersTouristes: 0,
      huntersResidentsCoutumiers: 0,
      huntersCount: 0,
      permitsCount: 0,
      permitsResident: 0,
      permitsCoutumier: 0,
      permitsTouriste: 0,
      permitRevenue: 0,
      permitPetiteChasseRevenue: 0,
      permitGibierEauRevenue: 0,
      permitGrandeChasseRevenue: 0,
      taxRevenue: 0,
      amodiationRevenue: 0,
      licenceAmodiationRevenue: 0,
      taxeAmodiationRevenue: 0,
      autresRedevancesRevenue: 0,
      infractionRevenue: 0,
      otherRevenue: 0,
      revenueLines: [],
      totalRevenue: 0,
      prelevementsCount: 0,
      prelevCanards: null,
      prelevColumbides: null,
      prelevFrancolins: null,
      prelevGangas: null,
      prelevPhacocheres: null,
      prelevPintades: null,
      falemeQuota: null,
      falemeExecute: null,
      falemeTauxPct: null,
      taxesCount: 0,
      infractionsCount: 0,
      alertsCount: 0,
    });

    const currentYear = new Date().getFullYear();
    const yearlyMap = new Map<number, TrendBucket>();
    const getYearBucket = (y: number) => {
      let b = yearlyMap.get(y);
      if (!b) {
        b = makeBucket(String(y), String(y), y);
        yearlyMap.set(y, b);
      }
      return b;
    };
    getYearBucket(currentYear);

    const monthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
    const monthlyMap = new Map<string, TrendBucket>();
    for (let m = 0; m < 12; m++) {
      const d = new Date(currentYear, m, 1);
      const mk = `${currentYear}-${String(m + 1).padStart(2, '0')}`;
      const rawLabel = monthFmt.format(d).replace(/\.$/, '');
      const label = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);
      monthlyMap.set(mk, makeBucket(mk, label, currentYear));
    }

    const parsedStatsCampaigns = (campaignRows || [])
      .map((c: any) => {
        const s = c.start_date ? String(c.start_date).slice(0, 10) : '';
        const e = c.end_date ? String(c.end_date).slice(0, 10) : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return null;
        const m = String(c.year || '').match(/\d{4}/g);
        const endYear = m && m.length >= 2 ? Number(m[1]) : Number(e.slice(0, 4));
        if (!Number.isInteger(endYear) || endYear < 1990 || endYear > 2100) return null;
        return { year: endYear, startDate: s, endDate: e };
      })
      .filter(Boolean) as Array<{ year: number; startDate: string; endDate: string }>;

    const resolveStatsCampaignYear = (
      d: Date,
      opts?: { expiryDate?: any; campaignLabel?: any }
    ): number => {
      if (typeof opts?.campaignLabel === 'string' && opts.campaignLabel.trim()) {
        const m = opts.campaignLabel.match(/\d{4}/g);
        if (m && m.length >= 2) {
          const y2 = Number(m[1]);
          if (Number.isInteger(y2) && y2 >= 2015 && y2 <= currentYear + 2) return y2;
        }
      }
      const iso = d.toISOString().slice(0, 10);
      const match = parsedStatsCampaigns.find((c) => iso >= c.startDate && iso <= c.endDate);
      if (match) return match.year;
      if (opts?.expiryDate) {
        const expD = new Date(opts.expiryDate);
        if (!Number.isNaN(expD.getTime())) {
          const expIso = expD.toISOString().slice(0, 10);
          const matchExp = parsedStatsCampaigns.find(
            (c) => expIso > c.startDate && expIso <= c.endDate
          );
          if (matchExp) return matchExp.year;
        }
      }
      const y = d.getFullYear();
      const month1 = d.getMonth() + 1;
      return month1 >= 10 ? y + 1 : y;
    };

    const touchBuckets = (
      rawDate: any,
      fn: (b: TrendBucket) => void,
      opts?: { expiryDate?: any; campaignLabel?: any }
    ) => {
      if (!rawDate) return;
      const d = new Date(rawDate);
      if (Number.isNaN(d.getTime())) return;
      const campaignY = resolveStatsCampaignYear(d, opts);
      if (campaignY >= 2015 && campaignY <= currentYear + 2) {
        fn(getYearBucket(campaignY));
      }
      const calY = d.getFullYear();
      if (calY === currentYear) {
        const mk = `${calY}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const mb = monthlyMap.get(mk);
        if (mb) fn(mb);
      }
    };

    const regionRevenueMap = new Map<string, { label: string; amount: number }>();
    const addRegionRevenue = (regRaw: any, amt: number) => {
      if (amt <= 0) return;
      const key = normalizeRegionKey(regRaw) || 'national';
      const label = canonicalRegionName(regRaw);
      const prev = regionRevenueMap.get(key) || { label, amount: 0 };
      prev.amount += amt;
      regionRevenueMap.set(key, prev);
    };

    const regionPressureMap = new Map<string, { label: string; count: number }>();
    const speciesPressureMap = new Map<string, { label: string; count: number }>();

    let huntersTotal = 0;
    for (const h of hunterRows) {
      if (!matchesReg(h.region)) continue;
      huntersTotal += 1;
      const hCatNorm = normStr(h.category);
      const isTour = hCatNorm.includes('tourist');
      touchBuckets(h.created_at, (b) => {
        b.huntersCount = (b.huntersCount ?? 0) + 1;
        if (isTour) b.huntersTouristes = (b.huntersTouristes ?? 0) + 1;
        else b.huntersResidentsCoutumiers = (b.huntersResidentsCoutumiers ?? 0) + 1;
      });
    }

    const permitHunterIds = new Set<number>();
    let permitsTotal = 0;
    let permitRevenueTotal = 0;
    let touristePermitsCount = 0;
    let touristeRevenue = 0;

    for (const p of permitRows) {
      if (!matchesReg(p.region)) continue;
      const price = Number(p.price || 0);
      permitsTotal += 1;
      permitRevenueTotal += price;
      const hid = Number(p.hunter_id);
      if (Number.isFinite(hid) && hid > 0) permitHunterIds.add(hid);

      const hint = normStr(`${p.pc_genre || ''} ${p.pc_name || ''} ${p.category_id || ''} ${p.permit_type || ''} ${p.hunter_category || ''}`);
      const isTouriste = hint.includes('tourist');
      const isCoutumier = !isTouriste && hint.includes('coutum');
      const isGibierEau =
        hint.includes('gibier') || hint.includes('eau') || hint.includes('waterfowl') || hint.includes('canard');
      const isGrandeChasse = !isGibierEau && (hint.includes('grande') || hint.includes('big'));

      if (isTouriste) {
        touristePermitsCount += 1;
        touristeRevenue += price;
      }

      addRegionRevenue(p.region, price);

      touchBuckets(
        p.issued_at,
        (b) => {
          b.permitsCount = (b.permitsCount ?? 0) + 1;
          if (isTouriste) b.permitsTouriste = (b.permitsTouriste ?? 0) + 1;
          else if (isCoutumier) b.permitsCoutumier = (b.permitsCoutumier ?? 0) + 1;
          else b.permitsResident = (b.permitsResident ?? 0) + 1;
          b.permitRevenue = (b.permitRevenue ?? 0) + price;
          if (isGibierEau) {
            b.permitGibierEauRevenue = (b.permitGibierEauRevenue ?? 0) + price;
          } else if (isGrandeChasse) {
            b.permitGrandeChasseRevenue = (b.permitGrandeChasseRevenue ?? 0) + price;
          } else {
            b.permitPetiteChasseRevenue = (b.permitPetiteChasseRevenue ?? 0) + price;
          }
          b.totalRevenue = (b.totalRevenue ?? 0) + price;
        },
        { expiryDate: p.expiry_date }
      );
    }

    let taxRevenueTotal = 0;
    for (const t of taxRows) {
      if (!matchesReg(t.region)) continue;
      const amt = Number(t.amount || 0);
      taxRevenueTotal += amt;
      addRegionRevenue(t.region, amt);
      touchBuckets(t.issued_at, (b) => {
        b.taxesCount += 1;
        b.taxRevenue = (b.taxRevenue ?? 0) + amt;
        b.totalRevenue = (b.totalRevenue ?? 0) + amt;
      });
    }

    let amodiationRevenueTotal = 0;
    for (const l of licenceRows) {
      if (!matchesReg(l.region)) continue;
      const amt = Number(l.amount || 0);
      amodiationRevenueTotal += amt;
      addRegionRevenue(l.region, amt);
      touchBuckets(
        l.paid_at,
        (b) => {
          b.licenceAmodiationRevenue = (b.licenceAmodiationRevenue ?? 0) + amt;
          b.amodiationRevenue = (b.amodiationRevenue ?? 0) + amt;
          b.totalRevenue = (b.totalRevenue ?? 0) + amt;
        },
        { campaignLabel: l.campagne_label }
      );
    }
    for (const ap of amodiationPayRows) {
      if (!matchesReg(ap.region)) continue;
      const amt = Number(ap.amount || 0);
      amodiationRevenueTotal += amt;
      addRegionRevenue(ap.region, amt);
      touchBuckets(
        ap.paid_at,
        (b) => {
          b.taxeAmodiationRevenue = (b.taxeAmodiationRevenue ?? 0) + amt;
          b.amodiationRevenue = (b.amodiationRevenue ?? 0) + amt;
          b.totalRevenue = (b.totalRevenue ?? 0) + amt;
        },
        { campaignLabel: ap.campagne_label }
      );
    }

    let infractionRevenueTotal = 0;
    for (const inf of infractionRows) {
      if (!matchesReg(inf.region)) continue;
      const amt = Number(inf.amount || 0);
      infractionRevenueTotal += amt;
      addRegionRevenue(inf.region, amt);
      touchBuckets(inf.inf_date, (b) => {
        b.infractionsCount += 1;
        b.infractionRevenue = (b.infractionRevenue ?? 0) + amt;
        b.totalRevenue = (b.totalRevenue ?? 0) + amt;
      });
    }

    let totalPrelevements = 0;
    for (const pr of prelevementRows) {
      if (!matchesReg(pr.region)) continue;
      const qty = Math.max(1, Number(pr.quantity || 1));
      totalPrelevements += qty;

      const regKey = normalizeRegionKey(pr.region) || 'national';
      const regLabel = canonicalRegionName(pr.region);
      const rp = regionPressureMap.get(regKey) || { label: regLabel, count: 0 };
      rp.count += qty;
      regionPressureMap.set(regKey, rp);

      const spLabel = String(pr.species_name || 'Non précisée').trim() || 'Non précisée';
      const spKey = normStr(spLabel) || 'nonprecisee';
      const sp = speciesPressureMap.get(spKey) || { label: spLabel, count: 0 };
      sp.count += qty;
      speciesPressureMap.set(spKey, sp);

      touchBuckets(pr.created_at, (b) => {
        b.prelevementsCount += qty;
      });
    }

    for (const al of alertRows) {
      if (!matchesReg(al.region)) continue;
      touchBuckets(al.created_at, (b) => {
        b.alertsCount += 1;
      });
    }

    const totalRevenue =
      permitRevenueTotal + taxRevenueTotal + amodiationRevenueTotal + infractionRevenueTotal;

    const sortedRegRev = Array.from(regionRevenueMap.values()).sort((a, b) => b.amount - a.amount);
    const sortedRegPress = Array.from(regionPressureMap.values()).sort((a, b) => b.count - a.count);
    const sortedSpecies = Array.from(speciesPressureMap.values()).sort((a, b) => b.count - a.count);

    const topRev = sortedRegRev[0] || null;
    const topPress = sortedRegPress[0] || null;
    const topSp = sortedSpecies[0] || null;

    // Fusionner les archives historiques DEFCCS (table isolée chasse_archives_historiques) sur le périmètre national
    // sans double comptage ni altération des données opérationnelles de la campagne en cours.
    const archiveRows = !targetRegionNorm ? await listChasseArchives().catch(() => []) : [];
    for (const arch of archiveRows) {
      const liveExisting = yearlyMap.get(arch.year);
      yearlyMap.set(arch.year, {
        key: String(arch.year),
        label: String(arch.year),
        campaignLabel: arch.campaignLabel || `${arch.year - 1}-${arch.year}`,
        year: arch.year,
        source: 'archive',
        huntersTouristes: arch.huntersTouristes,
        huntersResidentsCoutumiers: arch.huntersResidentsCoutumiers,
        huntersCount: arch.huntersTotal,
        permitsCount: arch.permitsTotal,
        permitsResident: arch.permitsResidents,
        permitsCoutumier: arch.permitsCoutumiers,
        permitsTouriste: arch.permitsTouristes,
        permitRevenue: arch.recettesPermisFcfa ?? null,
        permitPetiteChasseRevenue: arch.recettesPermisPetiteChasseFcfa ?? null,
        permitGibierEauRevenue: arch.recettesPermisGibierEauFcfa ?? null,
        permitGrandeChasseRevenue: arch.recettesPermisGrandeChasseFcfa ?? null,
        taxRevenue: arch.recettesTaxesAbattageFcfa ?? null,
        amodiationRevenue: arch.recettesAmodiationFcfa ?? null,
        licenceAmodiationRevenue: arch.recettesLicenceAmodiationFcfa ?? null,
        taxeAmodiationRevenue: arch.recettesTaxeAmodiationFcfa ?? null,
        autresRedevancesRevenue: arch.recettesAutresRedevancesFcfa ?? null,
        infractionRevenue: arch.recettesContentieuxFcfa ?? null,
        otherRevenue:
          (arch.recettesLignes || []).some((l) => l.group === 'autre')
            ? (arch.recettesLignes || [])
                .filter((l) => l.group === 'autre')
                .reduce((s, l) => s + l.amount, 0)
            : null,
        revenueLines: arch.recettesLignes || [],
        totalRevenue: arch.recettesFcfa,
        prelevementsCount: arch.prelevTotal,
        prelevCanards: arch.prelevCanards,
        prelevColumbides: arch.prelevColumbides,
        prelevFrancolins: arch.prelevFrancolins,
        prelevGangas: arch.prelevGangas,
        prelevPhacocheres: arch.prelevPhacocheres,
        prelevPintades: arch.prelevPintades,
        falemeQuota: arch.falemeQuota,
        falemeExecute: arch.falemeExecute,
        falemeTauxPct: arch.falemeTauxPct,
        taxesCount: liveExisting?.taxesCount ?? 0,
        infractionsCount: liveExisting?.infractionsCount ?? 0,
        alertsCount: liveExisting?.alertsCount ?? 0,
      });
    }

    const yearly = Array.from(yearlyMap.values()).sort((a, b) => a.year - b.year);
    const monthly = Array.from(monthlyMap.values()).sort((a, b) => a.key.localeCompare(b.key));

    return res.json({
      currentYear,
      archivesCount: archiveRows.length,
      yearly,
      monthly,
      tactical: {
        huntersTotal,
        huntersWithPermit: permitHunterIds.size,
        permitCoveragePct: huntersTotal > 0 ? Math.min(100, Math.round((permitHunterIds.size / huntersTotal) * 100)) : 0,
        permitsTotal,
        avgRevenuePerPermit: permitsTotal > 0 ? Math.round(permitRevenueTotal / permitsTotal) : 0,
        touristePermitsCount,
        touristePermitsPct: permitsTotal > 0 ? Math.round((touristePermitsCount / permitsTotal) * 100) : 0,
        touristeRevenue,
        touristeRevenuePct: permitRevenueTotal > 0 ? Math.round((touristeRevenue / permitRevenueTotal) * 100) : 0,
        totalRevenue,
        totalPrelevements,
        topRevenueRegion: topRev
          ? {
              name: topRev.label,
              amount: Math.round(topRev.amount),
              sharePct: totalRevenue > 0 ? Math.round((topRev.amount / totalRevenue) * 100) : 0,
            }
          : null,
        topPressureRegion: topPress
          ? {
              name: topPress.label,
              count: topPress.count,
              sharePct: totalPrelevements > 0 ? Math.round((topPress.count / totalPrelevements) * 100) : 0,
            }
          : null,
        topSpecies: topSp
          ? {
              name: topSp.label,
              count: topSp.count,
              sharePct: totalPrelevements > 0 ? Math.round((topSp.count / totalPrelevements) * 100) : 0,
            }
          : null,
      },
    });
  } catch (error) {
    console.error('Erreur /api/stats/national/overview-trends:', error);
    return res.status(500).json({ message: 'Erreur lors du chargement de la vue stratégique' });
  }
});

// GET /api/stats/national/amodiataires-analytics - Évolution multi-annuelle et classement des zones amodiées (Vue globale)
router.get('/national/amodiataires-analytics', isAuthenticated, async (req, res) => {
  try {
    const reqUser: any = (req as any).user || {};
    const role = String(reqUser.role || '').toLowerCase();
    const isAdminOrSuper =
      role === 'admin' ||
      Boolean(reqUser.isSuperAdmin) ||
      ['superadmin', 'super-admin', 'super_admin'].includes(role);

    const cleanField = (v: unknown): string | null => {
      const s = String(v || '').trim();
      if (!s || ['toutes', 'all', 'national', 'null', 'undefined'].includes(s.toLowerCase())) return null;
      return s;
    };

    const qRegion = cleanField(req.query.region);
    const userRegion = cleanField(reqUser.region);
    const userDept = cleanField(reqUser.departement);
    const rawYear = req.query.year ? Number(req.query.year) : null;
    const year = rawYear && Number.isInteger(rawYear) && rawYear >= 1990 && rawYear <= 2100 ? rawYear : null;

    let scope: {
      isAdmin: boolean;
      level: 'national' | 'region' | 'departement' | 'arrondissement' | 'commune' | 'amodiataire' | 'none';
      region: string | null;
      departement: string | null;
      arrondissement: string | null;
      commune: string | null;
    };

    if (isAdminOrSuper) {
      scope = qRegion
        ? { isAdmin: false, level: 'region', region: qRegion, departement: null, arrondissement: null, commune: null }
        : { isAdmin: true, level: 'national', region: null, departement: null, arrondissement: null, commune: null };
    } else if (userDept) {
      scope = { isAdmin: false, level: 'departement', region: userRegion, departement: userDept, arrondissement: null, commune: null };
    } else if (userRegion) {
      scope = { isAdmin: false, level: 'region', region: userRegion, departement: null, arrondissement: null, commune: null };
    } else {
      scope = qRegion
        ? { isAdmin: false, level: 'region', region: qRegion, departement: null, arrondissement: null, commune: null }
        : { isAdmin: true, level: 'national', region: null, departement: null, arrondissement: null, commune: null };
    }

    const payload = await computeAmodiataireCampaignAnalytics({ scope, year });
    return res.json(payload);
  } catch (error) {
    console.error('Erreur /api/stats/national/amodiataires-analytics:', error);
    return res.status(500).json({ message: "Erreur lors du chargement de l'analyse des amodiataires" });
  }
});

// GET /api/stats/sector/revenue-by-month - évolution mensuelle des recettes pour un agent de secteur (permits + taxes + infractions)
router.get('/sector/revenue-by-month', isAuthenticated, async (req, res) => {
  try {
    const userId = (req as any).user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Utilisateur non authentifié' });
    }

    const rows: Array<{
      month_key: string;
      permit_amount: string | number | null;
      tax_amount: string | number | null;
      infraction_amount: string | number | null;
    }> = await db.execute(
      sql`WITH monthly AS (
              SELECT date_trunc('month', issue_date::date) AS month,
                     SUM((price)::numeric) AS permit_amount,
                     0::numeric AS tax_amount,
                     0::numeric AS infraction_amount
              FROM permits
              WHERE created_by = ${userId}
              GROUP BY 1
              UNION ALL
              SELECT date_trunc('month', issue_date::date) AS month,
                     0::numeric AS permit_amount,
                     SUM((amount)::numeric) AS tax_amount,
                     0::numeric AS infraction_amount
              FROM taxes
              WHERE created_by = ${userId}
              GROUP BY 1
              UNION ALL
              SELECT date_trunc('month', date_infraction::date) AS month,
                     0::numeric AS permit_amount,
                     0::numeric AS tax_amount,
                     SUM(COALESCE(montant_chiffre::numeric, 0)) AS infraction_amount
              FROM infractions
              WHERE created_by = ${userId}
              GROUP BY 1
            )
            SELECT
              TO_CHAR(month, 'YYYY-MM') AS month_key,
              SUM(permit_amount) AS permit_amount,
              SUM(tax_amount) AS tax_amount,
              SUM(infraction_amount) AS infraction_amount
            FROM monthly
            WHERE month IS NOT NULL
              AND month >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '17 months'
            GROUP BY month
            ORDER BY month` as any
    ) as any;

    const data = (rows || []).map((row) => ({
      monthKey: row.month_key,
      permitAmount: Number(row.permit_amount || 0),
      taxAmount: Number(row.tax_amount || 0),
      infractionAmount: Number(row.infraction_amount || 0),
    }));

    return res.json(data);
  } catch (error) {
    console.error('Erreur /api/stats/sector/revenue-by-month:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des recettes mensuelles du secteur' });
  }
});

// GET /api/stats/national/revenue-by-department - évolution des recettes par département (permits + taxes + infractions)
router.get('/national/revenue-by-department', isAuthenticated, async (_req, res) => {
  try {
    const rows: Array<{
      region: string | null;
      departement: string | null;
      permit_amount: string | number | null;
      tax_amount: string | number | null;
      infraction_amount: string | number | null;
    }> = await db.execute(
      sql`WITH base AS (
              -- Permis: région/département pris depuis l'utilisateur émetteur (sub-agent)
              SELECT
                LOWER(TRIM(u.region)) AS region,
                LOWER(TRIM(u.departement)) AS departement,
                SUM((p.price)::numeric) AS permit_amount,
                0::numeric AS tax_amount,
                0::numeric AS infraction_amount
              FROM permits p
              INNER JOIN users u ON u.id = p.created_by
              WHERE u.role = 'sub-agent'
              GROUP BY 1, 2
              UNION ALL
              -- Taxes: région/département pris depuis l'utilisateur émetteur (sub-agent)
              SELECT
                LOWER(TRIM(u.region)) AS region,
                LOWER(TRIM(u.departement)) AS departement,
                0::numeric AS permit_amount,
                SUM((t.amount)::numeric) AS tax_amount,
                0::numeric AS infraction_amount
              FROM taxes t
              INNER JOIN users u ON u.id = t.created_by
              WHERE u.role = 'sub-agent'
              GROUP BY 1, 2
              UNION ALL
              -- Infractions: région/département pris depuis le lieu de l'infraction (lieux),
              -- afin de comptabiliser toutes les infractions enregistrées dans le département,
              -- quel que soit le rôle de l'utilisateur créateur.
              SELECT
                LOWER(TRIM(l.region)) AS region,
                LOWER(TRIM(l.departement)) AS departement,
                0::numeric AS permit_amount,
                0::numeric AS tax_amount,
                SUM(COALESCE(i.montant_chiffre::numeric, 0)) AS infraction_amount
              FROM infractions i
              LEFT JOIN lieux l ON l.id = i.lieu_id
              GROUP BY 1, 2
            )
            SELECT
              COALESCE(region, 'non défini') AS region,
              COALESCE(departement, 'non défini') AS departement,
              SUM(permit_amount) AS permit_amount,
              SUM(tax_amount) AS tax_amount,
              SUM(infraction_amount) AS infraction_amount
            FROM base
            GROUP BY 1, 2
            ORDER BY 1, 2` as any
    ) as any;

    const merged = new Map<string, { region: string; departement: string; permitAmount: number; taxAmount: number; infractionAmount: number }>();
    for (const row of rows || []) {
      const regKey = normalizeRegionKey(row.region);
      const regLabel = canonicalRegionName(row.region);
      const depKey = normalizeRegionKey(row.departement);
      const depLabel = row.departement ? String(row.departement).trim().toUpperCase() : 'Non défini';
      const key = `${regKey}::${depKey}`;
      const prev = merged.get(key) || { region: regLabel, departement: depLabel, permitAmount: 0, taxAmount: 0, infractionAmount: 0 };
      prev.permitAmount += Number(row.permit_amount || 0);
      prev.taxAmount += Number(row.tax_amount || 0);
      prev.infractionAmount += Number(row.infraction_amount || 0);
      merged.set(key, prev);
    }

    return res.json(Array.from(merged.values()));
  } catch (error: any) {
    console.error('Erreur /api/stats/national/revenue-by-department:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des recettes par département', debug: error?.message || String(error), stack: error?.stack });
  }
});

// GET /api/stats/national/revenue-chasse-matrix - Matrice détaillée des recettes liées à la gestion de la faune par région
router.get('/national/revenue-chasse-matrix', isAuthenticated, async (_req, res) => {
  try {
    const [permitRows, taxRows, infractionRows] = await Promise.all([
      db.execute(
        sql`SELECT
              COALESCE(
                NULLIF(TRIM(u.region), ''),
                NULLIF(TRIM(h.region), ''),
                'national'
              ) AS region,
              COALESCE(p.category_id, '') AS category_id,
              COALESCE(p.type, '') AS permit_type,
              COALESCE(pc.groupe, '') AS pc_groupe,
              COALESCE(pc.genre, '') AS pc_genre,
              COALESCE(pc.label_fr, '') AS pc_label,
              COALESCE(h.category, '') AS hunter_category,
              COALESCE(SUM((p.price)::numeric), 0) AS total_amount
            FROM permits p
            LEFT JOIN users u ON u.id = p.created_by
            LEFT JOIN hunters h ON h.id = p.hunter_id
            LEFT JOIN permit_categories pc ON pc.key = p.category_id
            GROUP BY 1, 2, 3, 4, 5, 6, 7` as any
      ),
      db.execute(
        sql`SELECT
              COALESCE(
                NULLIF(TRIM(u.region), ''),
                NULLIF(TRIM(t.external_hunter_region), ''),
                NULLIF(TRIM(h.region), ''),
                'national'
              ) AS region,
              COALESCE(t.animal_type, '') AS animal_type,
              COALESCE(e.groupe, '') AS espece_groupe,
              COALESCE(SUM((t.amount)::numeric), 0) AS total_amount
            FROM taxes t
            LEFT JOIN users u ON u.id = t.created_by
            LEFT JOIN hunters h ON h.id = t.hunter_id
            LEFT JOIN especes e ON (LOWER(TRIM(e.nom)) = LOWER(TRIM(t.animal_type)) OR e.id::text = t.animal_type)
            GROUP BY 1, 2, 3` as any
      ),
      db.execute(
        sql`SELECT
              COALESCE(
                NULLIF(TRIM(l.region), ''),
                NULLIF(TRIM(u.region), ''),
                'national'
              ) AS region,
              COALESCE(SUM(COALESCE(i.montant_chiffre::numeric, 0)), 0) AS total_amount
            FROM infractions i
            LEFT JOIN lieux l ON l.id = i.lieu_id
            LEFT JOIN users u ON u.id = i.created_by
            GROUP BY 1` as any
      ),
    ]);

    const norm = (s: any) =>
      String(s || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    const pList = Array.isArray(permitRows) ? permitRows : (permitRows as any)?.rows || [];
    const tList = Array.isArray(taxRows) ? taxRows : (taxRows as any)?.rows || [];
    const iList = Array.isArray(infractionRows) ? infractionRows : (infractionRows as any)?.rows || [];

    const items: Array<{
      section: 'petite_chasse' | 'gibier_eau' | 'grande_chasse' | 'licence_taxe' | 'contentieux';
      rowLabel: string;
      regionKey: string;
      regionLabel: string;
      amount: number;
    }> = [];

    for (const r of pList) {
      const amount = Number(r.total_amount || 0);
      if (amount <= 0) continue;
      const regionKey = normalizeRegionKey(r.region);
      const regionLabel = canonicalRegionName(r.region);
      const combined = norm(`${r.category_id} ${r.permit_type} ${r.pc_groupe} ${r.pc_label}`);
      const genreStr = norm(`${r.pc_genre} ${r.category_id} ${r.permit_type} ${r.hunter_category}`);

      // Vérifier s'il s'agit d'un permis spécial / licence / attestation (Section 4)
      if (combined.includes('oisellerie')) {
        items.push({ section: 'licence_taxe', rowLabel: "Permis spécial d'oisellerie", regionKey, regionLabel, amount });
        continue;
      }
      if (combined.includes('pisteur')) {
        items.push({ section: 'licence_taxe', rowLabel: 'Attestation pisteur', regionKey, regionLabel, amount });
        continue;
      }
      if (combined.includes('collecteur')) {
        items.push({ section: 'licence_taxe', rowLabel: 'Attestation Collecteur', regionKey, regionLabel, amount });
        continue;
      }
      if (combined.includes('ramasseur')) {
        items.push({ section: 'licence_taxe', rowLabel: 'Taxe Ramasseur', regionKey, regionLabel, amount });
        continue;
      }
      if (combined.includes('amodiation')) {
        items.push({ section: 'licence_taxe', rowLabel: 'Taxe amodiation', regionKey, regionLabel, amount });
        continue;
      }
      if (combined.includes('reserve')) {
        items.push({ section: 'licence_taxe', rowLabel: 'Taxe réserve privée', regionKey, regionLabel, amount });
        continue;
      }
      if (combined.includes('licence') || combined.includes('guide')) {
        items.push({ section: 'licence_taxe', rowLabel: 'Licence', regionKey, regionLabel, amount });
        continue;
      }

      // Déterminer le sous-type de chasseur (Coutumier, Résident, Touriste)
      let subRow = 'Résident';
      if (genreStr.includes('coutum')) {
        subRow = 'Coutumier';
      } else if (genreStr.includes('touris') || genreStr.includes('passag')) {
        subRow = 'Touriste';
      }

      if (combined.includes('eau') || combined.includes('waterfowl')) {
        items.push({ section: 'gibier_eau', rowLabel: subRow, regionKey, regionLabel, amount });
      } else if (combined.includes('grande')) {
        items.push({ section: 'grande_chasse', rowLabel: subRow, regionKey, regionLabel, amount });
      } else {
        items.push({ section: 'petite_chasse', rowLabel: subRow, regionKey, regionLabel, amount });
      }
    }

    for (const r of tList) {
      const amount = Number(r.total_amount || 0);
      if (amount <= 0) continue;
      const regionKey = normalizeRegionKey(r.region);
      const regionLabel = canonicalRegionName(r.region);
      const animalNorm = norm(r.animal_type);
      const grpNorm = norm(r.espece_groupe);

      let rowLabel = 'Taxe phaco';
      if (animalNorm.includes('phaco') || animalNorm.includes('warthog')) {
        rowLabel = 'Taxe phaco';
      } else if (
        animalNorm.includes('grande') ||
        grpNorm.includes('grande') ||
        animalNorm.includes('cephalope') ||
        animalNorm.includes('guib') ||
        animalNorm.includes('buffle') ||
        animalNorm.includes('hippotrague') ||
        animalNorm.includes('cobe')
      ) {
        rowLabel = 'Taxe grande chasse';
      } else if (animalNorm.includes('pisteur')) {
        rowLabel = 'Attestation pisteur';
      } else if (animalNorm.includes('oisellerie')) {
        rowLabel = "Permis spécial d'oisellerie";
      } else if (animalNorm.includes('collecteur')) {
        rowLabel = 'Attestation Collecteur';
      } else if (animalNorm.includes('ramasseur')) {
        rowLabel = 'Taxe Ramasseur';
      } else if (animalNorm.includes('licence')) {
        rowLabel = 'Licence';
      } else if (animalNorm.includes('amodiation')) {
        rowLabel = 'Taxe amodiation';
      } else if (animalNorm.includes('reserve')) {
        rowLabel = 'Taxe réserve privée';
      } else if (r.animal_type && String(r.animal_type).trim()) {
        rowLabel = `Taxe ${String(r.animal_type).trim()}`;
      }

      items.push({ section: 'licence_taxe', rowLabel, regionKey, regionLabel, amount });
    }

    for (const r of iList) {
      const amount = Number(r.total_amount || 0);
      if (amount <= 0) continue;
      const regionKey = normalizeRegionKey(r.region);
      const regionLabel = canonicalRegionName(r.region);
      items.push({ section: 'contentieux', rowLabel: 'Contentieux', regionKey, regionLabel, amount });
    }

    return res.json(items);
  } catch (error: any) {
    console.error('Erreur /api/stats/national/revenue-chasse-matrix:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération de la matrice des recettes chasse' });
  }
});

// GET /api/stats/national/by-region - Agrégats désagrégés complets par région
router.get('/national/by-region', isAuthenticated, async (req, res) => {
  try {
    const extractRows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
    const normHint = (s: any) =>
      String(s || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '');

    const [
      permitsDetailRows,
      piecesByRegionRaw,
      taxesByRegionRaw,
      infractionsByRegionRaw,
      agentsByRegionRaw,
      huntersByRegionRaw,
      licencesByRegionRaw,
      amodiationPaysByRegionRaw,
    ] = await Promise.all([
      db.execute(sql`
        SELECT
          LOWER(TRIM(COALESCE(NULLIF(TRIM(u.region), ''), NULLIF(TRIM(h.region), ''), 'national'))) AS region,
          LOWER(COALESCE(p.status, '')) AS status,
          COALESCE((p.price)::numeric, 0) AS price,
          COALESCE(pc.genre, '') AS pc_genre,
          COALESCE(pc.groupe, '') AS pc_groupe,
          COALESCE(pc.sous_categorie, '') AS pc_sous_categorie,
          COALESCE(pc.label_fr, '') AS pc_label,
          COALESCE(p.category_id, '') AS category_id,
          COALESCE(p.type, '') AS permit_type,
          COALESCE(h.category, '') AS hunter_category
        FROM permits p
        LEFT JOIN users u ON u.id = p.created_by
        LEFT JOIN hunters h ON h.id = p.hunter_id
        LEFT JOIN permit_categories pc ON pc.key = p.category_id
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT LOWER(TRIM(region)) AS region, COALESCE(SUM(pieces), 0) AS pieces
        FROM (
          SELECT LOWER(TRIM(u.region)) AS region, COALESCE(d.quantity, 0) AS pieces
          FROM declaration_especes d
          INNER JOIN users u ON u.id = d.user_id
          WHERE d.status IS NULL OR d.status = 'pending'
          UNION ALL
          SELECT LOWER(TRIM(ha.region)) AS region, COALESCE(ha.quantity, 0) AS pieces
          FROM hunting_activities ha
          WHERE ha.region IS NOT NULL
        ) x
        GROUP BY LOWER(TRIM(region))
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT
          LOWER(TRIM(COALESCE(NULLIF(TRIM(u.region), ''), NULLIF(TRIM(t.external_hunter_region), ''), NULLIF(TRIM(h.created_by_region_snapshot), ''), NULLIF(TRIM(h.region), ''), 'national'))) AS region,
          COUNT(*)::int AS count,
          COALESCE(SUM((t.amount)::numeric), 0) AS total
        FROM taxes t
        LEFT JOIN users u ON u.id = t.created_by
        LEFT JOIN hunters h ON h.id = t.hunter_id
        GROUP BY 1
      ` as any).then(extractRows).catch((err: any) => {
        console.warn('[STATS-REGIONS] Erreur SQL taxes:', err?.message || err);
        return [];
      }),

      db.execute(sql`
        SELECT
          LOWER(TRIM(COALESCE(NULLIF(TRIM(l.region), ''), NULLIF(TRIM(u.region), ''), NULLIF(TRIM(ag.region), ''), 'national'))) AS region,
          COUNT(*)::int AS count,
          COALESCE(SUM(COALESCE(i.montant_chiffre::numeric, 0)), 0) AS total
        FROM infractions i
        LEFT JOIN lieux l ON l.id = i.lieu_id
        LEFT JOIN users u ON u.id = i.created_by
        LEFT JOIN users ag ON ag.id = i.agent_id
        GROUP BY 1
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT
          LOWER(TRIM(COALESCE(NULLIF(TRIM(region), ''), 'national'))) AS region,
          COUNT(*)::int AS count
        FROM users
        WHERE LOWER(COALESCE(role::text, '')) IN ('agent', 'sub-agent')
          AND COALESCE(is_active, true) = true
        GROUP BY 1
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT
          LOWER(TRIM(COALESCE(NULLIF(TRIM(region), ''), NULLIF(TRIM(created_by_region_snapshot), ''), 'national'))) AS region,
          COUNT(*)::int AS count
        FROM hunters
        WHERE COALESCE(is_active, true) = true
        GROUP BY 1
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT
          LOWER(TRIM(COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), ''), 'national'))) AS region,
          COALESCE(SUM(COALESCE(al.amount::numeric, 0)), 0) AS total
        FROM amodiataire_licences al
        INNER JOIN amodiataires a ON a.id = al.amodiataire_id
        LEFT JOIN users u ON u.id = a.created_by
        WHERE LOWER(COALESCE(al.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
        GROUP BY 1
      ` as any).then(extractRows).catch(() => []),

      db.execute(sql`
        SELECT
          LOWER(TRIM(COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), ''), 'national'))) AS region,
          COALESCE(SUM(COALESCE(zap.amount::numeric, 0)), 0) AS total
        FROM zone_amodiation_payments zap
        INNER JOIN amodiataires a ON a.id = zap.amodiataire_id
        LEFT JOIN users u ON u.id = a.created_by
        WHERE LOWER(COALESCE(zap.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
        GROUP BY 1
      ` as any).then(extractRows).catch(() => []),
    ]);

    const map = new Map<
      string,
      {
        region: string;
        agentsCount: number;
        huntersCount: number;
        activePermits: number;
        permitsTotal: number;
        permitsResident: number;
        permitsCoutumier: number;
        permitsTouriste: number;
        piecesAbattues: number;
        taxesCount: number;
        taxAmount: number;
        permitAmount: number;
        amodiationAmount: number;
        infractionsCount: number;
        infractionAmount: number;
        revenue: number;
        totalRevenue: number;
      }
    >();

    const getOrInit = (rawRegion: string) => {
      const key = normalizeRegionKey(rawRegion);
      const label = canonicalRegionName(rawRegion);
      let entry = map.get(key);
      if (!entry) {
        entry = {
          region: label,
          agentsCount: 0,
          huntersCount: 0,
          activePermits: 0,
          permitsTotal: 0,
          permitsResident: 0,
          permitsCoutumier: 0,
          permitsTouriste: 0,
          piecesAbattues: 0,
          taxesCount: 0,
          taxAmount: 0,
          permitAmount: 0,
          amodiationAmount: 0,
          infractionsCount: 0,
          infractionAmount: 0,
          revenue: 0,
          totalRevenue: 0,
        };
        map.set(key, entry);
      }
      return entry;
    };

    for (const p of permitsDetailRows) {
      const entry = getOrInit(p.region);
      const price = Number(p.price || 0);
      entry.permitsTotal += 1;
      if (p.status === 'active' || p.status === 'actif') entry.activePermits += 1;
      entry.permitAmount += price;
      entry.revenue += price;
      const hint = normHint(`${p.pc_genre} ${p.pc_groupe} ${p.pc_sous_categorie} ${p.pc_label} ${p.category_id} ${p.permit_type} ${p.hunter_category}`);
      if (hint.includes('tourist')) entry.permitsTouriste += 1;
      else if (hint.includes('coutum')) entry.permitsCoutumier += 1;
      else entry.permitsResident += 1;
    }

    for (const row of piecesByRegionRaw) {
      getOrInit(row.region).piecesAbattues += Number(row.pieces || 0);
    }

    for (const row of taxesByRegionRaw) {
      const entry = getOrInit(row.region);
      const amt = Number(row.total || 0);
      entry.taxesCount += Number(row.count || 0);
      entry.taxAmount += amt;
      entry.revenue += amt;
    }

    for (const row of infractionsByRegionRaw) {
      const entry = getOrInit(row.region);
      entry.infractionsCount += Number(row.count || 0);
      entry.infractionAmount += Number(row.total || 0);
    }

    for (const row of agentsByRegionRaw) {
      getOrInit(row.region).agentsCount += Number(row.count || 0);
    }

    for (const row of huntersByRegionRaw) {
      getOrInit(row.region).huntersCount += Number(row.count || 0);
    }

    for (const row of licencesByRegionRaw) {
      getOrInit(row.region).amodiationAmount += Number(row.total || 0);
    }

    for (const row of amodiationPaysByRegionRaw) {
      getOrInit(row.region).amodiationAmount += Number(row.total || 0);
    }

    const data = Array.from(map.values())
      .filter((r) => (r.region || '').length > 0)
      .map((r) => ({
        ...r,
        totalRevenue: r.permitAmount + r.taxAmount + r.amodiationAmount + r.infractionAmount,
      }))
      .sort((a, b) => b.totalRevenue - a.totalRevenue || b.permitsTotal - a.permitsTotal || a.region.localeCompare(b.region));

    return res.json(data);
  } catch (error) {
    console.error('Erreur /api/stats/national/by-region:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des agrégats par région' });
  }
});

// GET /api/stats/debug/regions - Diagnostic des données par région (Admin / SuperAdmin)
router.get('/debug/regions', isAuthenticated, isAdmin, async (req, res) => {
  try {
    const huntersByRegion = await db
      .select({
        region: sql<string>`LOWER(TRIM(${hunters.region}))`,
        count: count(),
      })
      .from(hunters)
      .groupBy(sql`LOWER(TRIM(${hunters.region}))`);

    const usersAgentsByRegion = await db
      .select({
        region: sql<string>`LOWER(TRIM(${users.region}))`,
        count: count(),
      })
      .from(users)
      .where(or(eq(users.role, 'agent'), eq(users.role, 'sub-agent')))
      .groupBy(sql`LOWER(TRIM(${users.region}))`);

    const permitsByIssuerRegionStatus = await db
      .select({
        region: sql<string>`LOWER(TRIM(${users.region}))`,
        status: permits.status,
        count: count(),
      })
      .from(permits)
      .innerJoin(users, eq(permits.createdBy, users.id))
      .groupBy(sql`LOWER(TRIM(${users.region}))`, permits.status);

    const taxesByIssuerRegion = await db
      .select({
        region: sql<string>`LOWER(TRIM(${users.region}))`,
        count: count(),
        amount: sql<number>`COALESCE(SUM((${taxes.amount})::numeric), 0)`,
      })
      .from(taxes)
      .innerJoin(users, eq(taxes.createdBy, users.id))
      .groupBy(sql`LOWER(TRIM(${users.region}))`);

    return res.json({
      huntersByRegion,
      usersAgentsByRegion,
      permitsByIssuerRegionStatus,
      taxesByIssuerRegion,
    });
  } catch (error) {
    console.error('Erreur debug/regions:', error);
    return res.status(500).json({ message: 'Erreur lors du diagnostic des régions' });
  }
});

// GET /api/stats/national/weapons - Statistiques générales des armes
router.get('/national/weapons', isAuthenticated, async (req, res) => {
  try {
    const [
      totalWeapons,
      weaponsByBrand,
      weaponsByCategory,
      weaponsByRegion
    ] = await Promise.all([
      // Total des armes enregistrées (chasseurs avec armes)
      db.select({ count: count() }).from(hunters).where(sql`weapon_type IS NOT NULL`),

      // Armes par marque
      db.select({
        brand: hunters.weaponBrand,
        count: count()
      }).from(hunters)
        .where(sql`weapon_brand IS NOT NULL AND weapon_brand != ''`)
        .groupBy(hunters.weaponBrand)
        .orderBy(desc(count())),

      // Armes par catégorie/type
      db.select({
        category: hunters.weaponType,
        count: count()
      }).from(hunters)
        .where(sql`weapon_type IS NOT NULL`)
        .groupBy(hunters.weaponType)
        .orderBy(desc(count())),

      // Armes par région
      db.select({
        region: sql<string>`LOWER(TRIM(${hunters.region}))`,
        count: count()
      }).from(hunters)
        .where(sql`weapon_type IS NOT NULL AND region IS NOT NULL`)
        .groupBy(sql`LOWER(TRIM(${hunters.region}))`)
        .orderBy(desc(count()))
    ]);

    const data = {
      totalWeapons: totalWeapons[0]?.count || 0,
      weaponsByBrand: (weaponsByBrand || []).map((w: any) => ({
        brand: w.brand || 'Non spécifié',
        count: Number(w.count || 0)
      })),
      weaponsByCategory: (weaponsByCategory || []).map((w: any) => ({
        category: w.category || 'Non spécifié',
        count: Number(w.count || 0)
      })),
      weaponsByRegion: (weaponsByRegion || []).map((w: any) => ({
        region: w.region || 'Non spécifié',
        count: Number(w.count || 0)
      }))
    };

    return res.json(data);
  } catch (error) {
    console.error('Erreur /api/stats/national/weapons:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des statistiques d\'armes' });
  }
});

// GET /api/stats/national/permit-expirations - Données d'expiration des permis
router.get('/national/permit-expirations', isAuthenticated, async (req, res) => {
  try {
    const [
      expiring3Months,
      expiring6Months,
      expiring1Year,
      expired
    ] = await Promise.all([
      // Permis expirant dans 3 mois
      db.select({ count: count() }).from(permits)
        .where(sql`expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '3 months'`),

      // Permis expirant dans 6 mois
      db.select({ count: count() }).from(permits)
        .where(sql`expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '6 months'`),

      // Permis expirant dans 1 an
      db.select({ count: count() }).from(permits)
        .where(sql`expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '1 year'`),

      // Permis déjà expirés
      db.select({ count: count() }).from(permits)
        .where(sql`expiry_date < CURRENT_DATE`)
    ]);

    const data = {
      expiring3Months: expiring3Months[0]?.count || 0,
      expiring6Months: expiring6Months[0]?.count || 0,
      expiring1Year: expiring1Year[0]?.count || 0,
      expired: expired[0]?.count || 0
    };

    return res.json(data);
  } catch (error) {
    console.error('Erreur /api/stats/national/permit-expirations:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des données d\'expiration des permis' });
  }
});

// GET /api/stats/national/weapons-by-permit-category - Armes par catégorie de permis délivré (Grande chasse, Petite chasse, Gibier d'eau)
router.get('/national/weapons-by-permit-category', isAuthenticated, async (req, res) => {
  try {
    const rawResult = await db.execute(sql`
      SELECT
        CASE
          WHEN LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%eau%'
            OR LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%waterfowl%'
            THEN 'Gibier d''eau'
          WHEN LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%grande%'
            THEN 'Grande chasse'
          ELSE 'Petite chasse'
        END AS permit_category,
        h.weapon_type::text AS weapon_type,
        h.weapon_brand AS brand,
        h.weapon_caliber AS caliber,
        COUNT(DISTINCT h.id)::int AS count
      FROM hunters h
      INNER JOIN permits p ON p.hunter_id = h.id
      WHERE h.weapon_type IS NOT NULL
        AND TRIM(h.weapon_type::text) <> ''
        AND COALESCE(LOWER(p.status), 'active') NOT IN ('cancelled', 'rejected', 'annule', 'rejete')
      GROUP BY
        CASE
          WHEN LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%eau%'
            OR LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%waterfowl%'
            THEN 'Gibier d''eau'
          WHEN LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%grande%'
            THEN 'Grande chasse'
          ELSE 'Petite chasse'
        END,
        h.weapon_type::text,
        h.weapon_brand,
        h.weapon_caliber
      ORDER BY permit_category, weapon_type, brand, caliber
    ` as any);

    const rows: any[] = Array.isArray(rawResult) ? rawResult : ((rawResult as any)?.rows || []);
    const merged = new Map<
      string,
      { permitCategory: string; weaponType: string; brand: string; caliber: string; count: number }
    >();
    for (const w of rows) {
      const permitCategory = String(w.permit_category || 'Petite chasse').trim() || 'Petite chasse';
      const weaponType = String(w.weapon_type || 'Non spécifié').trim() || 'Non spécifié';
      const brand = String(w.brand || 'Non spécifié').trim() || 'Non spécifié';
      const caliber = String(w.caliber || 'Non spécifié').trim() || 'Non spécifié';
      const key = `${permitCategory.toLowerCase()}::${weaponType.toLowerCase()}::${brand.toLowerCase()}::${caliber.toLowerCase()}`;
      const prev = merged.get(key) || { permitCategory, weaponType, brand, caliber, count: 0 };
      prev.count += Number(w.count || 0);
      merged.set(key, prev);
    }

    return res.json(Array.from(merged.values()));
  } catch (error) {
    console.error('Erreur /api/stats/national/weapons-by-permit-category:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des armes par catégorie de permis' });
  }
});

// GET /api/stats/national/weapons-by-region - Armes par région et catégorie de permis délivré (Grande chasse, Petite chasse, Gibier d'eau)
router.get('/national/weapons-by-region', isAuthenticated, async (req, res) => {
  try {
    const rawResult = await db.execute(sql`
      SELECT
        LOWER(TRIM(COALESCE(NULLIF(TRIM(h.region), ''), NULLIF(TRIM(u.region), ''), ''))) AS region,
        CASE
          WHEN LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%eau%'
            OR LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%waterfowl%'
            THEN 'Gibier d''eau'
          WHEN LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%grande%'
            THEN 'Grande chasse'
          ELSE 'Petite chasse'
        END AS permit_category,
        h.weapon_brand AS brand,
        h.weapon_type::text AS weapon_type,
        h.weapon_caliber AS caliber,
        COUNT(DISTINCT h.id)::int AS count
      FROM hunters h
      INNER JOIN permits p ON p.hunter_id = h.id
      LEFT JOIN users u ON u.id = p.created_by
      WHERE h.weapon_type IS NOT NULL
        AND TRIM(h.weapon_type::text) <> ''
        AND COALESCE(LOWER(p.status), 'active') NOT IN ('cancelled', 'rejected', 'annule', 'rejete')
      GROUP BY
        LOWER(TRIM(COALESCE(NULLIF(TRIM(h.region), ''), NULLIF(TRIM(u.region), ''), ''))),
        CASE
          WHEN LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%eau%'
            OR LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%waterfowl%'
            THEN 'Gibier d''eau'
          WHEN LOWER(COALESCE(p.type, '') || ' ' || COALESCE(p.category_id, '')) LIKE '%grande%'
            THEN 'Grande chasse'
          ELSE 'Petite chasse'
        END,
        h.weapon_brand,
        h.weapon_type::text,
        h.weapon_caliber
      ORDER BY region, permit_category, brand, caliber
    ` as any);

    const rows: any[] = Array.isArray(rawResult) ? rawResult : ((rawResult as any)?.rows || []);

    const merged = new Map<
      string,
      { region: string; permitCategory: string; brand: string; weaponType: string; caliber: string; count: number }
    >();
    for (const w of rows) {
      const rawReg = String(w.region || '').trim();
      const regKey = rawReg ? normalizeRegionKey(rawReg) : 'non_specifie';
      const regLabel = rawReg ? canonicalRegionName(rawReg) : 'Non spécifié';
      const permitCategory = String(w.permit_category || 'Petite chasse').trim() || 'Petite chasse';
      const brand = String(w.brand || 'Non spécifié').trim() || 'Non spécifié';
      const weaponType = String(w.weapon_type || 'Non spécifié').trim() || 'Non spécifié';
      const caliber = String(w.caliber || 'Non spécifié').trim() || 'Non spécifié';
      const key = `${regKey}::${permitCategory.toLowerCase()}::${brand.toLowerCase()}::${weaponType.toLowerCase()}::${caliber.toLowerCase()}`;
      const prev = merged.get(key) || { region: regLabel, permitCategory, brand, weaponType, caliber, count: 0 };
      prev.count += Number(w.count || 0);
      merged.set(key, prev);
    }

    return res.json(Array.from(merged.values()));
  } catch (error) {
    console.error('Erreur /api/stats/national/weapons-by-region:', error);
    return res.status(500).json({ message: 'Erreur lors de la récupération des armes par région' });
  }
});

// Moteur commun consolidé pour les tableaux de bord Secteur et Régional (et Statistiques Régionales désagrégées)
async function computeTerritoryDashboardStats(params: {
  mode: 'sector' | 'region';
  userId: number;
  reqUser: any;
  filterDept?: string;
}) {
  const { mode, userId, reqUser, filterDept } = params;

  const extractRows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
  const norm = (s: any) =>
    String(s || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '');

  const userRows = extractRows(
    await db.execute(
      sql`SELECT id, region, departement, arrondissement, service_location, role FROM users WHERE id = ${userId} LIMIT 1` as any
    )
  );
  const dbUser = userRows[0] || {};
  const userRegion = String(dbUser.region || reqUser?.region || '').trim();
  const userDept =
    mode === 'region'
      ? String(filterDept || '').trim()
      : String(dbUser.departement || reqUser?.departement || reqUser?.zone || '').trim();
  const deptNorm = norm(userDept);
  const regionNorm = norm(userRegion);

  // Vérification de correspondance territoriale :
  // - Mode secteur (ou région filtrée sur un département précis) : filtre sur département
  // - Mode région (tous secteurs) : filtre sur région (ou tout si région vide)
  const matchesTerritory = (rowDept: any, rowAltDept: any, rowRegion: any, createdBy?: any): boolean => {
    if (deptNorm) {
      const d1 = norm(rowDept);
      const d2 = norm(rowAltDept);
      if (d1 && (d1 === deptNorm || d1.includes(deptNorm) || deptNorm.includes(d1))) return true;
      if (d2 && (d2 === deptNorm || d2.includes(deptNorm) || deptNorm.includes(d2))) return true;
      if (mode === 'sector' && !d1 && !d2 && createdBy != null && Number(createdBy) === userId) return true;
      return false;
    }
    if (regionNorm) {
      const rNorm = norm(rowRegion);
      return Boolean(rNorm && (rNorm === regionNorm || rNorm.includes(regionNorm) || regionNorm.includes(rNorm)));
    }
    return mode === 'sector' && createdBy != null ? Number(createdBy) === userId : true;
  };

  // Attribution unique par département/région d'enregistrement de l'amodiataire (zéro double comptage)
  const matchesAmodiataireHome = (regDept: any, regRegion: any): boolean => {
    if (deptNorm) {
      const d = norm(regDept);
      return Boolean(d && (d === deptNorm || d.includes(deptNorm) || deptNorm.includes(d)));
    }
    if (regionNorm) {
      const r = norm(regRegion);
      return Boolean(r && (r === regionNorm || r.includes(regionNorm) || regionNorm.includes(r)));
    }
    return false;
  };

  const classifyTier = (hintRaw: string, days: number | null): 't7' | 't15' | 't30' => {
    const h = norm(hintRaw);
    if (h.includes('1semaine') || h.includes('7jour') || h.includes('t7') || h.includes('semaine1')) return 't7';
    if (h.includes('2semaine') || h.includes('15jour') || h.includes('t15') || h.includes('quinz')) return 't15';
    if (h.includes('1mois') || h.includes('30jour') || h.includes('t30') || h.includes('mensuel')) return 't30';
    if (days != null && Number.isFinite(days)) {
      if (days <= 10) return 't7';
      if (days <= 20) return 't15';
      return 't30';
    }
    return 't7';
  };

  const logQueryErr = (label: string) => (err: any) => {
    console.error(`[${mode}/dashboard] Erreur requête ${label}:`, err?.message || err);
    return [] as any[];
  };

  const [
    permitRows,
    hunterRows,
    taxRows,
    prelevementRows,
    infractionRows,
    subAgentRows,
    pendingReqRows,
    licenceRows,
    amodiationPayRows,
    amodiataireRows,
    guideRows,
    alertRows,
    permitCategoryRows,
  ] = await Promise.all([
    db.execute(sql`
      SELECT
        p.id,
        p.hunter_id,
        p.price,
        p.status,
        p.type AS permit_type,
        p.category_id,
        p.validity_days,
        p.expiry_date,
        p.created_by,
        COALESCE(p.issue_date::timestamp, p.created_at) AS issued_at,
        COALESCE(pc.groupe, '') AS pc_groupe,
        COALESCE(pc.genre, '') AS pc_genre,
        COALESCE(pc.sous_categorie, '') AS pc_sous_categorie,
        COALESCE(pc.label_fr, '') AS pc_label,
        pc.default_validity_days AS pc_default_validity_days,
        COALESCE(h.category, '') AS hunter_category,
        COALESCE(NULLIF(TRIM(h.region), ''), NULLIF(TRIM(u.region), ''), '') AS region,
        COALESCE(NULLIF(TRIM(h.departement), ''), NULLIF(TRIM(h.created_by_departement_snapshot), ''), NULLIF(TRIM(u.departement), ''), '') AS dept_hint,
        COALESCE(u.departement, '') AS creator_dept
      FROM permits p
      LEFT JOIN permit_categories pc ON pc.key = p.category_id
      LEFT JOIN hunters h ON h.id = p.hunter_id
      LEFT JOIN users u ON u.id = p.created_by
      WHERE LOWER(COALESCE(p.status, 'active')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
    ` as any).then(extractRows).catch(logQueryErr('permits')),

    db.execute(sql`
      SELECT
        h.id,
        COALESCE(h.category, '') AS category,
        COALESCE(NULLIF(TRIM(h.region), ''), NULLIF(TRIM(h.created_by_region_snapshot), ''), '') AS region,
        COALESCE(NULLIF(TRIM(h.departement), ''), NULLIF(TRIM(h.created_by_departement_snapshot), ''), '') AS departement,
        h.created_by_user_id AS created_by,
        h.created_at
      FROM hunters h
      WHERE COALESCE(h.is_active, true) = true
    ` as any).then(extractRows).catch(logQueryErr('hunters')),

    db.execute(sql`
      SELECT
        t.id,
        t.amount,
        COALESCE(t.quantity, 1) AS quantity,
        COALESCE(NULLIF(TRIM(t.animal_type), ''), 'Non précisée') AS animal_type,
        t.created_by,
        COALESCE(t.issue_date::timestamp, t.created_at) AS issued_at,
        COALESCE(NULLIF(TRIM(u.region), ''), NULLIF(TRIM(h.region), ''), '') AS region,
        COALESCE(NULLIF(TRIM(u.departement), ''), NULLIF(TRIM(h.departement), ''), NULLIF(TRIM(h.created_by_departement_snapshot), ''), '') AS dept_hint
      FROM taxes t
      LEFT JOIN users u ON u.id = t.created_by
      LEFT JOIN hunters h ON h.id = t.hunter_id
    ` as any).then(extractRows).catch(logQueryErr('taxes')),

    db.execute(sql`
      SELECT
        ha.id,
        COALESCE(ha.quantity, 1) AS quantity,
        COALESCE(NULLIF(TRIM(ha.species_name), ''), 'Non précisée') AS species_name,
        ha.created_at,
        COALESCE(NULLIF(TRIM(ha.region), ''), NULLIF(TRIM(hu.region), ''), '') AS region,
        COALESCE(NULLIF(TRIM(ha.departement), ''), NULLIF(TRIM(hu.departement), ''), NULLIF(TRIM(hu.created_by_departement_snapshot), ''), '') AS dept_hint
      FROM hunting_activities ha
      LEFT JOIN hunters hu ON hu.id = ha.hunter_id
    ` as any).then(extractRows).catch(logQueryErr('hunting_activities')),

    db.execute(sql`
      SELECT
        inf.id,
        COALESCE(inf.montant_chiffre, 0) AS montant,
        COALESCE(inf.date_infraction::timestamp, inf.created_at) AS inf_date,
        COALESCE(NULLIF(TRIM(l.region), ''), NULLIF(TRIM(u.region), ''), NULLIF(TRIM(ag.region), ''), '') AS region,
        COALESCE(NULLIF(TRIM(l.departement), ''), NULLIF(TRIM(u.departement), ''), NULLIF(TRIM(ag.departement), ''), '') AS dept_hint,
        COALESCE(inf.created_by, inf.agent_id) AS created_by,
        (SELECT COUNT(DISTINCT ic.id)::int FROM infraction_contrevenants ic WHERE ic.infraction_id = inf.id) AS contr_count
      FROM infractions inf
      LEFT JOIN lieux l ON l.id = inf.lieu_id
      LEFT JOIN users u ON u.id = inf.created_by
      LEFT JOIN users ag ON ag.id = inf.agent_id
    ` as any).then(extractRows).catch(logQueryErr('infractions')),

    db.execute(sql`
      SELECT id, region, departement, service_location
      FROM users
      WHERE LOWER(COALESCE(role::text, '')) IN ('sub-agent', 'agent')
        AND COALESCE(is_active, true) = true
        AND id <> ${userId}
    ` as any).then(extractRows).catch(logQueryErr('sub_agents')),

    db.execute(sql`
      SELECT
        pr.id,
        pr.status,
        COALESCE(NULLIF(TRIM(pr.region), ''), NULLIF(TRIM(h.region), ''), '') AS region,
        COALESCE(NULLIF(TRIM(h.departement), ''), NULLIF(TRIM(h.created_by_departement_snapshot), ''), '') AS dept_hint
      FROM permit_requests pr
      LEFT JOIN hunters h ON h.id = pr.hunter_id
      WHERE LOWER(COALESCE(pr.status, '')) IN ('pending', 'en_attente', 'en attente')
    ` as any).then(extractRows).catch(logQueryErr('permit_requests')),

    // Licences d'amodiation : attribuées STRICTEMENT au secteur/département d'enregistrement de l'amodiataire (zéro double comptage)
    db.execute(sql`
      SELECT
        al.id,
        COALESCE(al.amount, 0) AS amount,
        COALESCE(al.licence_date::timestamp, al.confirmed_at, al.created_at) AS paid_at,
        COALESCE(NULLIF(TRIM(a.departement), ''), NULLIF(TRIM(u.departement), ''), '') AS reg_dept,
        COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), ''), '') AS reg_region
      FROM amodiataire_licences al
      INNER JOIN amodiataires a ON a.id = al.amodiataire_id
      LEFT JOIN users u ON u.id = a.created_by
      WHERE LOWER(COALESCE(al.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
    ` as any).then(extractRows).catch(logQueryErr('amodiataire_licences')),

    // Taxes d'amodiation : attribuées STRICTEMENT au secteur/département d'enregistrement de l'amodiataire
    db.execute(sql`
      SELECT
        zap.id,
        COALESCE(zap.amount, 0) AS amount,
        COALESCE(zap.paid_at::timestamp, zap.confirmed_at, zap.created_at) AS paid_at,
        COALESCE(NULLIF(TRIM(a.departement), ''), NULLIF(TRIM(u.departement), ''), '') AS reg_dept,
        COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), ''), '') AS reg_region
      FROM zone_amodiation_payments zap
      INNER JOIN amodiataires a ON a.id = zap.amodiataire_id
      LEFT JOIN users u ON u.id = a.created_by
      WHERE LOWER(COALESCE(zap.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
    ` as any).then(extractRows).catch(logQueryErr('zone_amodiation_payments')),

    db.execute(sql`
      SELECT
        a.id,
        COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), ''), '') AS region,
        COALESCE(NULLIF(TRIM(a.departement), ''), NULLIF(TRIM(u.departement), ''), '') AS dept_hint
      FROM amodiataires a
      LEFT JOIN users u ON u.id = a.created_by
      WHERE COALESCE(a.is_active, true) = true
    ` as any).then(extractRows).catch(logQueryErr('amodiataires')),

    db.execute(sql`
      SELECT
        g.id,
        COALESCE(NULLIF(TRIM(g.region), ''), '') AS region,
        COALESCE(NULLIF(TRIM(g.departement), ''), '') AS dept_hint
      FROM hunting_guides g
      WHERE COALESCE(g.is_active, true) = true
    ` as any).then(extractRows).catch(logQueryErr('hunting_guides')),

    db.execute(sql`
      SELECT
        al.id,
        COALESCE(NULLIF(TRIM(al.region), ''), NULLIF(TRIM(u.region), ''), '') AS region,
        COALESCE(NULLIF(TRIM(al.departement), ''), NULLIF(TRIM(u.departement), ''), '') AS dept_hint
      FROM alerts al
      LEFT JOIN users u ON u.id = al.sender_id
    ` as any).then(extractRows).catch(logQueryErr('alerts')),

    db.execute(sql`
      SELECT
        key AS category_key,
        groupe,
        genre,
        sous_categorie,
        label_fr,
        display_order
      FROM permit_categories
      WHERE COALESCE(is_active, true) = true
      ORDER BY groupe, genre, COALESCE(display_order, 9999), label_fr
    ` as any).then(extractRows).catch(logQueryErr('permit_categories')),
  ]);

  const scopedPermits = permitRows.filter((p) =>
    matchesTerritory(p.creator_dept, p.dept_hint, p.region, p.created_by)
  );
  const scopedHunters = hunterRows.filter((h) => matchesTerritory(h.departement, h.departement, h.region, h.created_by));
  const scopedTaxes = taxRows.filter((t) => matchesTerritory(t.dept_hint, t.dept_hint, t.region, t.created_by));
  const scopedPrelevements = prelevementRows.filter((pr) => matchesTerritory(pr.dept_hint, pr.dept_hint, pr.region));
  const scopedInfractions = infractionRows.filter((inf) =>
    matchesTerritory(inf.dept_hint, inf.dept_hint, inf.region, inf.created_by)
  );
  const scopedSubAgents = subAgentRows.filter((u) => matchesTerritory(u.departement, u.departement, u.region));
  const scopedPendingReqs = pendingReqRows.filter((r) => matchesTerritory(r.dept_hint, r.dept_hint, r.region));
  const scopedLicences = licenceRows.filter((l) => matchesAmodiataireHome(l.reg_dept, l.reg_region));
  const scopedAmodiationPays = amodiationPayRows.filter((p) => matchesAmodiataireHome(p.reg_dept, p.reg_region));
  const scopedAmodiataires = amodiataireRows.filter((a) => matchesAmodiataireHome(a.dept_hint, a.region));
  const scopedGuides = guideRows.filter((g) => matchesTerritory(g.dept_hint, g.dept_hint, g.region));
  const scopedAlerts = alertRows.filter((al) => matchesTerritory(al.dept_hint, al.dept_hint, al.region));

  // Répartition par catégories de permis (format identique au tableau de bord Admin)
  const categoryBreakdownMap = new Map<
    string,
    {
      groupe: string;
      genre: string | null;
      sousCategorie: string | null;
      categoryKey: string;
      labelFr: string;
      displayOrder?: number;
      hunterIds: Set<number>;
      permitsCount: number;
      totalAmount: number;
    }
  >();
  for (const pc of permitCategoryRows) {
    const key = String(pc.category_key || '').trim();
    if (!key) continue;
    categoryBreakdownMap.set(key, {
      groupe: pc.groupe || 'autre',
      genre: pc.genre || null,
      sousCategorie: pc.sous_categorie || null,
      categoryKey: key,
      labelFr: pc.label_fr || key,
      displayOrder: pc.display_order == null ? undefined : Number(pc.display_order),
      hunterIds: new Set<number>(),
      permitsCount: 0,
      totalAmount: 0,
    });
  }
  for (const p of scopedPermits) {
    const rawKey = String(p.category_id || '').trim();
    const fallbackHint = norm(`${p.pc_genre || ''} ${p.category_id || ''} ${p.permit_type || ''} ${p.hunter_category || ''}`);
    const inferredGenre = p.pc_genre
      ? String(p.pc_genre).toLowerCase()
      : fallbackHint.includes('tourist')
        ? 'touriste'
        : fallbackHint.includes('coutum')
          ? 'coutumier'
          : 'resident';
    const key = rawKey || String(p.permit_type || inferredGenre || 'autre').trim() || 'autre';
    let bucket = categoryBreakdownMap.get(key);
    if (!bucket) {
      const fallbackLabel =
        p.pc_label ||
        (inferredGenre === 'coutumier'
          ? 'Permis coutumier'
          : inferredGenre === 'touriste'
            ? 'Permis touriste'
            : p.permit_type
              ? String(p.permit_type)
              : 'Permis résident');
      bucket = {
        groupe: p.pc_groupe || inferredGenre || 'autre',
        genre: inferredGenre,
        sousCategorie: p.pc_sous_categorie || null,
        categoryKey: key,
        labelFr: fallbackLabel,
        displayOrder: undefined,
        hunterIds: new Set<number>(),
        permitsCount: 0,
        totalAmount: 0,
      };
      categoryBreakdownMap.set(key, bucket);
    }
    const hid = Number(p.hunter_id);
    if (Number.isFinite(hid) && hid > 0) bucket.hunterIds.add(hid);
    bucket.permitsCount += 1;
    bucket.totalAmount += Number(p.price || 0);
  }
  const categoriesBreakdown = Array.from(categoryBreakdownMap.values()).map((b) => ({
    groupe: b.groupe,
    genre: b.genre,
    sousCategorie: b.sousCategorie,
    categoryKey: b.categoryKey,
    labelFr: b.labelFr,
    displayOrder: b.displayOrder,
    huntersCount: b.hunterIds.size,
    permitsCount: b.permitsCount,
    totalAmount: b.totalAmount,
  }));

  // Agrégateur par département/secteur (pour le tableau désagrégé régional)
  const formatDeptName = (raw: any): string => {
    const clean = String(raw || '').replace(/^secteur\s+/i, '').trim();
    if (!clean) return 'Direction Régionale (IREF)';
    return clean
      .replace(/-/g, ' ')
      .toLowerCase()
      .replace(/(^|\s)(\S)/g, (_, s, c) => s + c.toUpperCase());
  };

  const deptBuckets = new Map<
    string,
    {
      departementKey: string;
      departement: string;
      agentsCount: number;
      huntersCount: number;
      permitsResident: number;
      permitsCoutumier: number;
      permitsTouriste: number;
      permitsTotal: number;
      permitAmount: number;
      prelevementsCount: number;
      taxesCount: number;
      taxAmount: number;
      licenceAmodiationAmount: number;
      taxeAmodiationAmount: number;
      amodiationAmount: number;
      infractionsCount: number;
      contrevenantsCount: number;
      infractionAmount: number;
      totalRevenue: number;
    }
  >();

  const getDeptBucket = (rawDept: any) => {
    const label = formatDeptName(rawDept);
    const key = norm(label) || 'iref';
    let b = deptBuckets.get(key);
    if (!b) {
      b = {
        departementKey: key,
        departement: label,
        agentsCount: 0,
        huntersCount: 0,
        permitsResident: 0,
        permitsCoutumier: 0,
        permitsTouriste: 0,
        permitsTotal: 0,
        permitAmount: 0,
        prelevementsCount: 0,
        taxesCount: 0,
        taxAmount: 0,
        licenceAmodiationAmount: 0,
        taxeAmodiationAmount: 0,
        amodiationAmount: 0,
        infractionsCount: 0,
        contrevenantsCount: 0,
        infractionAmount: 0,
        totalRevenue: 0,
      };
      deptBuckets.set(key, b);
    }
    return b;
  };

  // Agrégateur par espèce (prélèvements + taxes d'abattage)
  const speciesBuckets = new Map<
    string,
    { species: string; prelevementsCount: number; taxesCount: number; taxAmount: number }
  >();
  const getSpeciesBucket = (rawName: any) => {
    const clean = String(rawName || '').trim() || 'Non précisée';
    const key = norm(clean) || 'nonprecisee';
    let b = speciesBuckets.get(key);
    if (!b) {
      b = { species: clean, prelevementsCount: 0, taxesCount: 0, taxAmount: 0 };
      speciesBuckets.set(key, b);
    }
    return b;
  };

  const now = new Date();
  const monthFormatter = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' });
  const monthlyMap = new Map<string, any>();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    monthlyMap.set(mk, {
      monthKey: mk,
      label: monthFormatter.format(d),
      permitAmount: 0,
      taxAmount: 0,
      licenceAmodiationAmount: 0,
      taxeAmodiationAmount: 0,
      amodiationAmount: 0,
      infractionAmount: 0,
      totalRevenue: 0,
      permitsResident: 0,
      permitsResidentPetite: 0,
      permitsResidentGrande: 0,
      permitsResidentGibierEau: 0,
      permitsCoutumier: 0,
      permitsTouriste: 0,
      permitsTouriste7: 0,
      permitsTouriste15: 0,
      permitsTouriste30: 0,
      permitsTouristePetite: 0,
      permitsTouristeGrande: 0,
      permitsTouristeGibierEau: 0,
      permitsTotal: 0,
      prelevementsCount: 0,
      taxesCount: 0,
      infractionsCount: 0,
    });
  }

  const permitsSummary = {
    total: 0,
    active: 0,
    resident: 0,
    residentPetite: 0,
    residentGrande: 0,
    residentGibierEau: 0,
    coutumier: 0,
    touriste: 0,
    touriste7: 0,
    touriste15: 0,
    touriste30: 0,
    touristePetite: 0,
    touristePetite7: 0,
    touristePetite15: 0,
    touristePetite30: 0,
    touristeGrande: 0,
    touristeGrande7: 0,
    touristeGrande15: 0,
    touristeGrande30: 0,
    touristeGibierEau: 0,
    touristeGibierEau7: 0,
    touristeGibierEau15: 0,
    touristeGibierEau30: 0,
    other: 0,
  };

  const revenues = {
    total: 0,
    permitAmount: 0,
    taxAmount: 0,
    licenceAmodiationAmount: 0,
    licenceAmodiationCount: 0,
    taxeAmodiationAmount: 0,
    taxeAmodiationCount: 0,
    infractionAmount: 0,
    residentAmount: 0,
    residentPetiteAmount: 0,
    residentGrandeAmount: 0,
    residentGibierEauAmount: 0,
    coutumierAmount: 0,
    touristeAmount: 0,
    touristePetiteAmount: 0,
    touristeGrandeAmount: 0,
    touristeGibierEauAmount: 0,
  };

  const permitHunterIds = new Set<number>();
  const latestPermitByHunter = new Map<number, any>();

  for (const p of scopedPermits) {
    const price = Number(p.price || 0);
    const st = String(p.status || '').toLowerCase();
    permitsSummary.total += 1;
    if (st === 'active' || st === 'actif') permitsSummary.active += 1;
    revenues.permitAmount += price;

    const dbucket = getDeptBucket(p.dept_hint || p.creator_dept);
    dbucket.permitsTotal += 1;
    dbucket.permitAmount += price;
    dbucket.totalRevenue += price;

    const hid = Number(p.hunter_id);
    if (Number.isFinite(hid) && hid > 0) {
      permitHunterIds.add(hid);
      const prev = latestPermitByHunter.get(hid);
      const curTs = p.issued_at ? new Date(p.issued_at).getTime() : 0;
      const prevTs = prev?.issued_at ? new Date(prev.issued_at).getTime() : 0;
      if (!prev || curTs >= prevTs) latestPermitByHunter.set(hid, p);
    }

    const fullHint = `${p.pc_genre || ''} ${p.pc_groupe || ''} ${p.pc_sous_categorie || ''} ${p.pc_label || ''} ${p.category_id || ''} ${p.permit_type || ''} ${p.hunter_category || ''}`;
    const hNorm = norm(fullHint);
    const isTouriste = hNorm.includes('tourist');
    const isCoutumier = !isTouriste && hNorm.includes('coutum');
    const isResident = !isTouriste && !isCoutumier && (hNorm.includes('residen') || hNorm.includes('petitechasse') || hNorm.includes('grandechasse') || hNorm.includes('gibiereau'));

    let days: number | null = null;
    if (p.validity_days != null && Number.isFinite(Number(p.validity_days))) {
      days = Number(p.validity_days);
    } else if (p.pc_default_validity_days != null && Number.isFinite(Number(p.pc_default_validity_days))) {
      days = Number(p.pc_default_validity_days);
    } else if (p.issued_at && p.expiry_date) {
      const diff = Math.round((new Date(p.expiry_date).getTime() - new Date(p.issued_at).getTime()) / 86400000);
      if (Number.isFinite(diff) && diff > 0) days = diff;
    }

    let tier: 't7' | 't15' | 't30' | null = null;
    let resSub: 'petite' | 'grande' | 'gibier' | null = null;
    let tourSub: 'petite' | 'grande' | 'gibier' | null = null;
    if (isTouriste) {
      permitsSummary.touriste += 1;
      dbucket.permitsTouriste += 1;
      revenues.touristeAmount += price;
      tier = classifyTier(fullHint, days);
      if (tier === 't7') permitsSummary.touriste7 += 1;
      else if (tier === 't15') permitsSummary.touriste15 += 1;
      else permitsSummary.touriste30 += 1;

      if (hNorm.includes('grande')) {
        tourSub = 'grande';
        permitsSummary.touristeGrande += 1;
        revenues.touristeGrandeAmount += price;
        if (tier === 't7') permitsSummary.touristeGrande7 += 1;
        else if (tier === 't15') permitsSummary.touristeGrande15 += 1;
        else permitsSummary.touristeGrande30 += 1;
      } else if (hNorm.includes('gibier') || hNorm.includes('eau')) {
        tourSub = 'gibier';
        permitsSummary.touristeGibierEau += 1;
        revenues.touristeGibierEauAmount += price;
        if (tier === 't7') permitsSummary.touristeGibierEau7 += 1;
        else if (tier === 't15') permitsSummary.touristeGibierEau15 += 1;
        else permitsSummary.touristeGibierEau30 += 1;
      } else {
        tourSub = 'petite';
        permitsSummary.touristePetite += 1;
        revenues.touristePetiteAmount += price;
        if (tier === 't7') permitsSummary.touristePetite7 += 1;
        else if (tier === 't15') permitsSummary.touristePetite15 += 1;
        else permitsSummary.touristePetite30 += 1;
      }
    } else if (isCoutumier) {
      permitsSummary.coutumier += 1;
      dbucket.permitsCoutumier += 1;
      revenues.coutumierAmount += price;
    } else if (isResident) {
      permitsSummary.resident += 1;
      dbucket.permitsResident += 1;
      revenues.residentAmount += price;
      if (hNorm.includes('grande')) {
        permitsSummary.residentGrande += 1;
        revenues.residentGrandeAmount += price;
        resSub = 'grande';
      } else if (hNorm.includes('gibier') || hNorm.includes('eau')) {
        permitsSummary.residentGibierEau += 1;
        revenues.residentGibierEauAmount += price;
        resSub = 'gibier';
      } else {
        permitsSummary.residentPetite += 1;
        revenues.residentPetiteAmount += price;
        resSub = 'petite';
      }
    } else {
      permitsSummary.other += 1;
    }

    if (p.issued_at) {
      const d = new Date(p.issued_at);
      if (!Number.isNaN(d.getTime())) {
        const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const m = monthlyMap.get(mk);
        if (m) {
          m.permitAmount += price;
          m.totalRevenue += price;
          m.permitsTotal += 1;
          if (isTouriste) {
            m.permitsTouriste += 1;
            if (tier === 't7') m.permitsTouriste7 += 1;
            else if (tier === 't15') m.permitsTouriste15 += 1;
            else m.permitsTouriste30 += 1;
            if (tourSub === 'grande') m.permitsTouristeGrande += 1;
            else if (tourSub === 'gibier') m.permitsTouristeGibierEau += 1;
            else m.permitsTouristePetite += 1;
          } else if (isCoutumier) {
            m.permitsCoutumier += 1;
          } else {
            m.permitsResident += 1;
            if (resSub === 'grande') m.permitsResidentGrande += 1;
            else if (resSub === 'gibier') m.permitsResidentGibierEau += 1;
            else m.permitsResidentPetite += 1;
          }
        }
      }
    }
  }

  for (const lic of scopedLicences) {
    const amt = Number(lic.amount || 0);
    revenues.licenceAmodiationAmount += amt;
    revenues.licenceAmodiationCount += 1;
    const dbucket = getDeptBucket(lic.reg_dept);
    dbucket.licenceAmodiationAmount += amt;
    dbucket.amodiationAmount += amt;
    dbucket.totalRevenue += amt;
    if (lic.paid_at) {
      const d = new Date(lic.paid_at);
      if (!Number.isNaN(d.getTime())) {
        const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const m = monthlyMap.get(mk);
        if (m) {
          m.licenceAmodiationAmount += amt;
          m.amodiationAmount += amt;
          m.totalRevenue += amt;
        }
      }
    }
  }

  for (const ap of scopedAmodiationPays) {
    const amt = Number(ap.amount || 0);
    revenues.taxeAmodiationAmount += amt;
    revenues.taxeAmodiationCount += 1;
    const dbucket = getDeptBucket(ap.reg_dept);
    dbucket.taxeAmodiationAmount += amt;
    dbucket.amodiationAmount += amt;
    dbucket.totalRevenue += amt;
    if (ap.paid_at) {
      const d = new Date(ap.paid_at);
      if (!Number.isNaN(d.getTime())) {
        const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const m = monthlyMap.get(mk);
        if (m) {
          m.taxeAmodiationAmount += amt;
          m.amodiationAmount += amt;
          m.totalRevenue += amt;
        }
      }
    }
  }

  const huntersSummary = {
    total: scopedHunters.length,
    withPermit: permitHunterIds.size,
    resident: 0,
    coutumier: 0,
    touriste: 0,
    touriste7: 0,
    touriste15: 0,
    touriste30: 0,
  };
  for (const h of scopedHunters) {
    getDeptBucket(h.departement).huntersCount += 1;
    const cat = norm(h.category);
    const lp = latestPermitByHunter.get(Number(h.id));
    if (cat.includes('tourist')) {
      huntersSummary.touriste += 1;
      const hint = `${h.category || ''} ${lp?.category_id || ''} ${lp?.permit_type || ''} ${lp?.pc_sous_categorie || ''} ${lp?.pc_label || ''}`;
      const days = lp?.validity_days ? Number(lp.validity_days) : lp?.pc_default_validity_days ? Number(lp.pc_default_validity_days) : null;
      const tier = classifyTier(hint, days);
      if (tier === 't7') huntersSummary.touriste7 += 1;
      else if (tier === 't15') huntersSummary.touriste15 += 1;
      else huntersSummary.touriste30 += 1;
    } else if (cat.includes('coutum')) {
      huntersSummary.coutumier += 1;
    } else {
      huntersSummary.resident += 1;
    }
  }

  for (const ag of scopedSubAgents) {
    getDeptBucket(ag.departement).agentsCount += 1;
  }

  for (const t of scopedTaxes) {
    const amt = Number(t.amount || 0);
    revenues.taxAmount += amt;
    const dbucket = getDeptBucket(t.dept_hint);
    dbucket.taxesCount += 1;
    dbucket.taxAmount += amt;
    dbucket.totalRevenue += amt;

    const sbucket = getSpeciesBucket(t.animal_type);
    sbucket.taxesCount += Math.max(1, Number(t.quantity || 1));
    sbucket.taxAmount += amt;

    if (t.issued_at) {
      const d = new Date(t.issued_at);
      if (!Number.isNaN(d.getTime())) {
        const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const m = monthlyMap.get(mk);
        if (m) {
          m.taxAmount += amt;
          m.totalRevenue += amt;
          m.taxesCount += 1;
        }
      }
    }
  }

  let totalPrelevements = 0;
  for (const pr of scopedPrelevements) {
    const qty = Math.max(1, Number(pr.quantity || 1));
    totalPrelevements += qty;
    getDeptBucket(pr.dept_hint).prelevementsCount += qty;
    getSpeciesBucket(pr.species_name).prelevementsCount += qty;
    if (pr.created_at) {
      const d = new Date(pr.created_at);
      if (!Number.isNaN(d.getTime())) {
        const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const m = monthlyMap.get(mk);
        if (m) m.prelevementsCount += qty;
      }
    }
  }

  let contrevenantsCount = 0;
  for (const inf of scopedInfractions) {
    const amt = Number(inf.montant || 0);
    const contr = Number(inf.contr_count || 0);
    revenues.infractionAmount += amt;
    contrevenantsCount += contr;
    const dbucket = getDeptBucket(inf.dept_hint);
    dbucket.infractionsCount += 1;
    dbucket.contrevenantsCount += contr;
    dbucket.infractionAmount += amt;
    dbucket.totalRevenue += amt;

    if (inf.inf_date) {
      const d = new Date(inf.inf_date);
      if (!Number.isNaN(d.getTime())) {
        const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const m = monthlyMap.get(mk);
        if (m) {
          m.infractionAmount += amt;
          m.totalRevenue += amt;
          m.infractionsCount += 1;
        }
      }
    }
  }

  revenues.total =
    revenues.permitAmount +
    revenues.taxAmount +
    revenues.licenceAmodiationAmount +
    revenues.taxeAmodiationAmount +
    revenues.infractionAmount;

  const byDepartement = Array.from(deptBuckets.values()).sort(
    (a, b) => b.totalRevenue - a.totalRevenue || b.permitsTotal - a.permitsTotal || a.departement.localeCompare(b.departement)
  );
  const bySpecies = Array.from(speciesBuckets.values()).sort(
    (a, b) => b.taxAmount - a.taxAmount || b.prelevementsCount - a.prelevementsCount || a.species.localeCompare(b.species)
  );

  return {
    scope: {
      level: mode,
      region: userRegion || null,
      departement: userDept || null,
    },
    hunters: huntersSummary,
    permits: permitsSummary,
    revenues,
    activity: {
      prelevementsCount: totalPrelevements,
      taxesCount: scopedTaxes.length,
      taxesAmount: revenues.taxAmount,
      infractionsCount: scopedInfractions.length,
      contrevenantsCount,
      subAgentsCount: scopedSubAgents.length,
      amodiatairesCount: scopedAmodiataires.length,
      guidesCount: scopedGuides.length,
      alertsCount: scopedAlerts.length,
      sectorsCount: byDepartement.filter((d) => d.departementKey !== 'iref').length,
      pendingPermitRequestsCount: scopedPendingReqs.length,
    },
    categoriesBreakdown,
    monthly: Array.from(monthlyMap.values()),
    byDepartement,
    bySpecies,
  };
}

// GET /api/stats/sector/dashboard - Synthèse complète consolidée pour le tableau de bord Agent Secteur
router.get('/sector/dashboard', isAuthenticated, async (req, res) => {
  try {
    const reqUser = (req as any).user || (req as any).session?.user;
    const userId = reqUser?.id ? Number(reqUser.id) : null;
    if (!userId) {
      return res.status(401).json({ message: 'Utilisateur non authentifié' });
    }
    const payload = await computeTerritoryDashboardStats({ mode: 'sector', userId, reqUser });
    return res.json(payload);
  } catch (error) {
    console.error('Erreur /api/stats/sector/dashboard:', error);
    return res.status(500).json({ message: 'Erreur lors du chargement du tableau de bord secteur' });
  }
});

// GET /api/stats/regional/dashboard - Synthèse régionale consolidée + données désagrégées (par secteur, catégorie et espèce)
router.get('/regional/dashboard', isAuthenticated, async (req, res) => {
  try {
    const reqUser = (req as any).user || (req as any).session?.user;
    const userId = reqUser?.id ? Number(reqUser.id) : null;
    if (!userId) {
      return res.status(401).json({ message: 'Utilisateur non authentifié' });
    }
    const filterDept = typeof req.query.departement === 'string' ? req.query.departement.trim() : '';
    const payload = await computeTerritoryDashboardStats({
      mode: 'region',
      userId,
      reqUser,
      filterDept: filterDept || undefined,
    });
    return res.json(payload);
  } catch (error) {
    console.error('Erreur /api/stats/regional/dashboard:', error);
    return res.status(500).json({ message: 'Erreur lors du chargement du tableau de bord régional' });
  }
});

export default router;
