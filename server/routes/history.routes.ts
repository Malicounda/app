// @ts-nocheck
import { Router } from 'express';
import { pg } from '../db.js';
import { isAdmin, isAdminAgentOrSubAgent } from '../src/middleware/roles.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';

const router = Router();

/**
 * Expression SQL normalisant la casse et les accents (sans dépendre de l'extension PostgreSQL unaccent)
 * pour comparer de façon fiable "Thiès", "Thies", "THIES", "Kédougou", "Kedougou", etc.
 */
function sqlNormalizeText(expr: string): string {
  return `LOWER(TRIM(TRANSLATE(COALESCE(${expr}, ''), 'àáâãäåçèéêëìíîïñòóôõöùúûüýÿÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝ', 'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY')))`;
}

/**
 * Résout le code de domaine actif de l'utilisateur courant (en majuscules),
 * à partir de l'en-tête X-Domain, du query param `domain`, ou de `user_domains`.
 */
async function resolveCurrentDomainCode(req: any): Promise<string | null> {
  const headerDomain = Array.isArray(req.headers?.['x-domain'])
    ? req.headers['x-domain'][0]
    : req.headers?.['x-domain'];
  const raw = String(req.query?.domain || headerDomain || req.user?.domain || '')
    .toUpperCase()
    .trim();

  if (raw && raw !== 'SYSTEM') {
    return raw;
  }

  if (req.user?.id) {
    const { rows } = await pg.query(
      `SELECT UPPER(TRIM(domain)) AS domain
       FROM user_domains
       WHERE user_id = $1 AND active = true AND UPPER(TRIM(domain)) <> 'SYSTEM'
       ORDER BY id ASC
       LIMIT 1`,
      [Number(req.user.id)]
    );
    if (rows[0]?.domain) return rows[0].domain;
  }

  return null;
}

/**
 * Fragment SQL commun qui enrichit chaque ligne d'historique avec :
 * - le nom complet de l'acteur (sans exposer d'ID technique),
 * - son rôle métier / affectation (IREF, Chef de Secteur, Agent Secteur, Agent Sous-Secteur, Chasseur, Amodiataire, Guide de chasse, Administrateur...),
 * - son périmètre géographique (région, département, arrondissement, commune),
 * - le nom complet de la cible lorsque l'entité est un utilisateur, chasseur ou permis.
 */
const ENRICHED_HISTORY_SELECT = `
  SELECT
    h.id AS "id",
    h.operation AS "operation",
    h.entity_type AS "entityType",
    h.entity_id AS "entityId",
    h.details AS "details",
    h.user_id AS "userId",
    h.created_at AS "createdAt",
    NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), '') AS "actorName",
    u.username AS "actorUsername",
    u.role AS "actorRole",
    u.service_location AS "actorServiceLocation",
    u.region AS "actorRegion",
    u.departement AS "actorDepartement",
    u.arrondissement AS "actorArrondissement",
    u.commune AS "actorCommune",
    u.matricule AS "actorMatricule",
    COALESCE(
      (
        SELECT rm_af.label_fr
        FROM agents ag
        JOIN affectations af ON af.agent_id = ag.id_agent AND af.active = true
        JOIN roles_metier rm_af ON rm_af.id = af.role_metier_id
        WHERE ag.user_id = u.id
        ORDER BY af.date_affectation DESC, af.id DESC
        LIMIT 1
      ),
      (
        SELECT rm.label_fr
        FROM agents ag
        JOIN roles_metier rm ON rm.id = ag.role_metier_id
        WHERE ag.user_id = u.id
        LIMIT 1
      ),
      (
        SELECT NULLIF(TRIM(hu_act.category), '')
        FROM hunters hu_act
        WHERE hu_act.id = u.hunter_id
        LIMIT 1
      )
    ) AS "actorRoleLabel",
    CASE
      WHEN h.entity_type = 'hunter' THEN (
        SELECT NULLIF(TRIM(CONCAT(COALESCE(hu.first_name, ''), ' ', COALESCE(hu.last_name, ''))), '')
        FROM hunters hu
        WHERE hu.id = h.entity_id
        LIMIT 1
      )
      WHEN h.entity_type = 'permit' THEN (
        SELECT NULLIF(TRIM(CONCAT(COALESCE(hu.first_name, ''), ' ', COALESCE(hu.last_name, ''))), '')
        FROM permits pe
        JOIN hunters hu ON hu.id = pe.hunter_id
        WHERE pe.id = h.entity_id
        LIMIT 1
      )
      WHEN h.entity_type = 'user' THEN (
        SELECT COALESCE(
          NULLIF(TRIM(CONCAT(COALESCE(tu.first_name, ''), ' ', COALESCE(tu.last_name, ''))), ''),
          (
            SELECT NULLIF(TRIM(CONCAT(COALESCE(hu2.first_name, ''), ' ', COALESCE(hu2.last_name, ''))), '')
            FROM hunters hu2
            WHERE hu2.id = tu.hunter_id
            LIMIT 1
          )
        )
        FROM users tu
        WHERE tu.id = h.entity_id
        LIMIT 1
      )
      ELSE NULL
    END AS "targetName"
  FROM history h
  LEFT JOIN users u ON u.id = h.user_id
`;

/**
 * Construit les clauses de sécurité et d'isolation (SuperAdmin, domaine, périmètre territorial)
 * pour garantir que chaque utilisateur ne voit que les actions de son domaine et de son niveau hiérarchique.
 */
async function buildScopedHistoryClauses(req: any, clauses: string[], params: any[], startIdx: number): Promise<number> {
  let p = startIdx;
  const currentUser = req.user || {};
  const isSuperAdmin = Boolean(currentUser.isSuperAdmin);
  const role = String(currentUser.role || '').toLowerCase();

  if (isSuperAdmin) {
    return p;
  }

  // 1) Exclure strictement toute entrée, sortie (login/logout) et action du Super-Administrateur
  //    ainsi que les événements système globaux pour tout utilisateur autre que le Super-Administrateur.
  clauses.push(`(
    h.user_id IS NULL
    OR (
      COALESCE(u.is_super_admin, false) = false
      AND NOT EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = h.user_id)
    )
  )`);
  clauses.push(`NOT (
    h.entity_type = 'user'
    AND (
      EXISTS (SELECT 1 FROM users su WHERE su.id = h.entity_id AND su.is_super_admin = true)
      OR EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = h.entity_id)
    )
  )`);
  clauses.push(`NOT EXISTS (
    SELECT 1
    FROM users su
    LEFT JOIN super_admins sa ON sa.user_id = su.id
    WHERE (su.is_super_admin = true OR sa.user_id IS NOT NULL)
      AND COALESCE(TRIM(su.username), '') <> ''
      AND h.details ILIKE '%' || su.username || '%'
  )`);
  clauses.push(`h.entity_type <> 'system'`);

  // Exclure les échecs de connexion anonymes (user_id NULL sur auth) des journaux domaine/agent
  clauses.push(`NOT (h.entity_type = 'auth' AND h.user_id IS NULL)`);

  // 2) Isolation stricte par domaine pour les comptes non-SuperAdmin
  const activeDomain = await resolveCurrentDomainCode(req);
  if (activeDomain) {
    const domainParamIdx = p++;
    params.push(activeDomain);

    let domainEntityFallback = 'false';
    if (activeDomain === 'CHASSE') {
      domainEntityFallback = `h.entity_type IN ('hunter', 'permit', 'tax', 'revenue', 'payment')`;
      clauses.push(`h.entity_type <> 'reboisement'`);
    } else if (activeDomain === 'REBOISEMENT') {
      domainEntityFallback = `h.entity_type = 'reboisement'`;
      clauses.push(`h.entity_type NOT IN ('hunter', 'permit')`);
    } else if (activeDomain === 'ALERTE') {
      domainEntityFallback = `h.entity_type = 'alert'`;
    }

    clauses.push(`(
      (
        h.user_id IS NOT NULL AND (
          EXISTS (
            SELECT 1 FROM user_domains ud
            WHERE ud.user_id = h.user_id
              AND ud.active = true
              AND UPPER(TRIM(ud.domain)) = $${domainParamIdx}
          )
          OR EXISTS (
            SELECT 1 FROM agents ag
            JOIN affectations af ON af.agent_id = ag.id_agent AND af.active = true
            JOIN domaines d ON d.id = af.domaine_id
            WHERE ag.user_id = h.user_id
              AND (UPPER(TRIM(d.code_slug)) = $${domainParamIdx} OR UPPER(TRIM(d.nom_domaine)) = $${domainParamIdx})
          )
        )
      )
      OR (h.user_id IS NULL AND ${domainEntityFallback})
    )`);
  }

  // 3) Hiérarchie selon le niveau de périmètre territorial
  if (role === 'admin') {
    // Admin de domaine (niveau national du domaine) : voit tout son domaine (hors SuperAdmin)
    return p;
  }

  if (role === 'agent') {
    // IREF / Agent Régional : voit uniquement sa région (agents régionaux, sous-agents, chasseurs, guides)
    const userRegion = String(currentUser.region || '').trim();
    if (!userRegion) {
      clauses.push(`h.user_id = $${p++}`);
      params.push(Number(currentUser.id));
      return p;
    }

    const regionIdx = p++;
    params.push(userRegion);
    const regionLikeIdx = p++;
    params.push(`%${userRegion}%`);

    clauses.push(`(
      (
        h.user_id IS NOT NULL
        AND LOWER(COALESCE(u.role::text, '')) IN ('agent', 'sub-agent', 'hunter', 'hunting-guide')
        AND ${sqlNormalizeText('u.region')} = ${sqlNormalizeText(`$${regionIdx}`)}
      )
      OR (h.user_id IS NULL AND h.details ILIKE $${regionLikeIdx})
    )`);
    return p;
  }

  if (role === 'sub-agent') {
    // Chef de Secteur / Agent Secteur / Agent Sous-Secteur : voit uniquement son secteur (et sous-secteur si applicable)
    const userDept = String(currentUser.departement || '').trim();
    const userArr = String(currentUser.arrondissement || '').trim();
    const serviceLoc = String(currentUser.serviceLocation || '').toLowerCase();
    const isSousSecteur = serviceLoc.includes('sous-secteur') || serviceLoc.includes('sous secteur');

    if (!userDept) {
      clauses.push(`h.user_id = $${p++}`);
      params.push(Number(currentUser.id));
      return p;
    }

    const deptIdx = p++;
    params.push(userDept);
    const selfIdIdx = p++;
    params.push(Number(currentUser.id));

    if (isSousSecteur && userArr) {
      const arrIdx = p++;
      params.push(userArr);
      clauses.push(`(
        h.user_id = $${selfIdIdx}
        OR (
          h.user_id IS NOT NULL
          AND LOWER(COALESCE(u.role::text, '')) IN ('sub-agent', 'hunter', 'hunting-guide')
          AND ${sqlNormalizeText('u.departement')} = ${sqlNormalizeText(`$${deptIdx}`)}
          AND (u.arrondissement IS NULL OR ${sqlNormalizeText('u.arrondissement')} = ${sqlNormalizeText(`$${arrIdx}`)})
        )
      )`);
    } else {
      clauses.push(`(
        h.user_id = $${selfIdIdx}
        OR (
          h.user_id IS NOT NULL
          AND LOWER(COALESCE(u.role::text, '')) IN ('sub-agent', 'hunter', 'hunting-guide')
          AND ${sqlNormalizeText('u.departement')} = ${sqlNormalizeText(`$${deptIdx}`)}
        )
      )`);
    }
    return p;
  }

  // Fallback sécuritaire pour tout autre rôle : uniquement ses propres actions
  clauses.push(`h.user_id = $${p++}`);
  params.push(Number(currentUser.id));
  return p;
}

// Récupérer l'historique régional (agents régionaux, conservé pour compatibilité)
router.get('/regional', isAuthenticated, async (req, res) => {
  try {
    const currentUser = req.user as any;

    if (!['agent', 'sub-agent', 'admin'].includes(String(currentUser?.role || '').toLowerCase()) && !currentUser?.isSuperAdmin) {
      return res.status(403).json({ message: "Accès refusé." });
    }

    const clauses: string[] = [];
    const params: any[] = [];
    await buildScopedHistoryClauses(req, clauses, params, 1);

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await pg.query(
      `${ENRICHED_HISTORY_SELECT}
       ${whereSql}
       ORDER BY h.created_at DESC
       LIMIT 500`,
      params
    );

    res.json(rows);
  } catch (error) {
    console.error("Erreur lors de la récupération de l'historique régional:", error);
    res.status(500).json({ message: "Échec de la récupération de l'historique régional" });
  }
});

/**
 * Récupère les alertes depuis la table `alerts` projetées au format HistoryEvent,
 * en respectant exactement les mêmes règles d'isolation (SuperAdmin, domaine, région/secteur).
 */
async function fetchScopedAlertsAsHistory(req: any, startDate?: string, endDate?: string): Promise<any[]> {
  const currentUser = req.user || {};
  const isSuperAdmin = Boolean(currentUser.isSuperAdmin);
  const role = String(currentUser.role || '').toLowerCase();
  const clauses: string[] = [];
  const params: any[] = [];
  let p = 1;

  if (!isSuperAdmin) {
    clauses.push(`(
      COALESCE(u.is_super_admin, false) = false
      AND NOT EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = al.sender_id)
    )`);

    const activeDomain = await resolveCurrentDomainCode(req);
    if (activeDomain && activeDomain !== 'CHASSE' && activeDomain !== 'ALERTE') {
      // Les alertes terrain actuelles concernent principalement la faune/alerte
      // Si un autre domaine n'émet pas d'alertes, filtrer sur l'appartenance de l'émetteur au domaine
      const domainIdx = p++;
      params.push(activeDomain);
      clauses.push(`(
        EXISTS (
          SELECT 1 FROM user_domains ud
          WHERE ud.user_id = al.sender_id AND ud.active = true AND UPPER(TRIM(ud.domain)) = $${domainIdx}
        )
        OR EXISTS (
          SELECT 1 FROM agents ag
          JOIN affectations af ON af.agent_id = ag.id_agent AND af.active = true
          JOIN domaines d ON d.id = af.domaine_id
          WHERE ag.user_id = al.sender_id
            AND (UPPER(TRIM(d.code_slug)) = $${domainIdx} OR UPPER(TRIM(d.nom_domaine)) = $${domainIdx})
        )
      )`);
    }

    if (role === 'agent') {
      const userRegion = String(currentUser.region || '').trim();
      if (!userRegion) return [];
      const regIdx = p++;
      params.push(userRegion);
      clauses.push(`LOWER(TRIM(COALESCE(al.region, u.region, ''))) = LOWER(TRIM($${regIdx}))`);
    } else if (role === 'sub-agent') {
      const userDept = String(currentUser.departement || '').trim();
      if (!userDept) return [];
      const deptIdx = p++;
      params.push(userDept);
      clauses.push(`LOWER(TRIM(COALESCE(al.departement, u.departement, ''))) = LOWER(TRIM($${deptIdx}))`);
    } else if (role !== 'admin') {
      clauses.push(`al.sender_id = $${p++}`);
      params.push(Number(currentUser.id));
    }
  }

  if (startDate) {
    clauses.push(`al.created_at >= $${p++}`);
    params.push(new Date(String(startDate)));
  }
  if (endDate) {
    const end = new Date(String(endDate));
    end.setHours(23, 59, 59, 999);
    clauses.push(`al.created_at <= $${p++}`);
    params.push(end);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await pg.query(
    `SELECT
       (1000000000 + al.id) AS "id",
       'alert' AS "operation",
       'alert' AS "entityType",
       al.id AS "entityId",
       TRIM(CONCAT(
         COALESCE(al.title, 'Alerte terrain'),
         CASE WHEN COALESCE(TRIM(al.nature), '') <> '' THEN ' (' || al.nature || ')' ELSE '' END,
         CASE WHEN COALESCE(TRIM(al.region), '') <> '' THEN ' - ' || al.region ELSE '' END,
         CASE WHEN COALESCE(TRIM(al.departement), '') <> '' AND LOWER(TRIM(COALESCE(al.departement, ''))) <> LOWER(TRIM(COALESCE(al.region, ''))) THEN ' / ' || al.departement ELSE '' END,
         CASE WHEN COALESCE(TRIM(al.message), '') <> '' THEN ' : ' || LEFT(TRIM(al.message), 140) ELSE '' END
       )) AS "details",
       al.sender_id AS "userId",
       al.created_at AS "createdAt",
       NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), '') AS "actorName",
       u.username AS "actorUsername",
       u.role AS "actorRole",
       u.service_location AS "actorServiceLocation",
       COALESCE(al.region, u.region) AS "actorRegion",
       COALESCE(al.departement, u.departement) AS "actorDepartement",
       COALESCE(al.arrondissement, u.arrondissement) AS "actorArrondissement",
       COALESCE(al.commune, u.commune) AS "actorCommune",
       u.matricule AS "actorMatricule",
       COALESCE(
         (
           SELECT rm_af.label_fr
           FROM agents ag
           JOIN affectations af ON af.agent_id = ag.id_agent AND af.active = true
           JOIN roles_metier rm_af ON rm_af.id = af.role_metier_id
           WHERE ag.user_id = u.id
           ORDER BY af.date_affectation DESC, af.id DESC
           LIMIT 1
         ),
         (
           SELECT rm.label_fr
           FROM agents ag
           JOIN roles_metier rm ON rm.id = ag.role_metier_id
           WHERE ag.user_id = u.id
           LIMIT 1
         ),
         (
           SELECT NULLIF(TRIM(hu_act.category), '')
           FROM hunters hu_act
           WHERE hu_act.id = u.hunter_id
           LIMIT 1
         )
       ) AS "actorRoleLabel",
       NULL AS "targetName"
     FROM alerts al
     LEFT JOIN users u ON u.id = al.sender_id
     ${whereSql}
     ORDER BY al.created_at DESC
     LIMIT 200`,
    params
  );

  return rows;
}

// Récupérer l'historique scopé selon rôle, domaine et périmètre territorial
router.get('/', isAuthenticated, isAdminAgentOrSubAgent, async (req, res) => {
  try {
    const { entityType, entityId, userId, operation, tab, startDate, endDate, page = 1, limit = 500 } = req.query;
    const safeLimit = Math.min(2000, Math.max(1, Number(limit) || 500));
    const offset = (Math.max(1, Number(page) || 1) - 1) * safeLimit;
    const normalizedTab = String(tab || '').toLowerCase().trim();

    const clauses: string[] = [];
    const params: any[] = [];
    let p = await buildScopedHistoryClauses(req, clauses, params, 1);

    if (entityType) { clauses.push(`h.entity_type = $${p++}`); params.push(String(entityType)); }
    if (entityId)   { clauses.push(`h.entity_id = $${p++}`);   params.push(Number(entityId)); }
    if (userId)     { clauses.push(`h.user_id = $${p++}`);     params.push(Number(userId)); }
    if (operation)  { clauses.push(`h.operation = $${p++}`);   params.push(String(operation)); }

    // Filtrage SQL par onglet AVANT LIMIT afin que les onglets (Permis, Taxes, Chasseurs, Alertes...)
    // ne soient jamais masqués par le volume des événements de connexion récents.
    if (normalizedTab && normalizedTab !== 'all') {
      if (normalizedTab === 'login') {
        clauses.push(`(h.entity_type = 'auth' OR h.operation IN ('login', 'logout', 'session_expired', 'login_failed'))`);
      } else if (normalizedTab === 'hunter') {
        clauses.push(`(h.entity_type = 'hunter' OR (h.entity_type = 'user' AND h.operation = 'complete_hunter_profile'))`);
      } else if (normalizedTab === 'permit') {
        clauses.push(`h.entity_type = 'permit'`);
      } else if (normalizedTab === 'tax') {
        clauses.push(`(h.entity_type IN ('tax', 'revenue', 'payment') OR h.operation IN ('payment', 'renew'))`);
      } else if (normalizedTab === 'alert') {
        clauses.push(`(h.entity_type = 'alert' OR h.operation = 'alert')`);
      } else if (normalizedTab === 'reboisement') {
        clauses.push(`h.entity_type = 'reboisement'`);
      } else if (normalizedTab === 'cites') {
        clauses.push(`(LOWER(COALESCE(h.entity_type, '')) LIKE '%cites%' OR COALESCE(h.details, '') ILIKE '%cites%')`);
      } else if (normalizedTab === 'domain') {
        clauses.push(`(LOWER(COALESCE(h.entity_type, '')) IN ('domain', 'domaine', 'settings', 'setting', 'theme', 'config', 'role', 'affectation') OR LOWER(COALESCE(h.operation, '')) LIKE '%domain%')`);
      } else if (normalizedTab === 'user') {
        clauses.push(`h.entity_type = 'user'`);
      } else if (normalizedTab === 'agent') {
        clauses.push(`(h.entity_type = 'agent' OR (h.entity_type = 'user' AND COALESCE(u.role::text, '') IN ('agent', 'sub-agent')))`);
      }
    }

    if (startDate)  { clauses.push(`h.created_at >= $${p++}`); params.push(new Date(String(startDate))); }
    if (endDate) {
      const end = new Date(String(endDate));
      end.setHours(23, 59, 59, 999);
      clauses.push(`h.created_at <= $${p++}`);
      params.push(end);
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

    // Exécution parallèle du compte et des lignes (réduit la latence perçue de moitié)
    const countQuery = `
      SELECT COUNT(*)::int AS count
      FROM history h
      LEFT JOIN users u ON u.id = h.user_id
      ${whereSql}
    `;
    const dataQuery = `
      ${ENRICHED_HISTORY_SELECT}
      ${whereSql}
      ORDER BY h.created_at DESC
      LIMIT $${p++} OFFSET $${p++}
    `;
    const dataParams = [...params, safeLimit, offset];
    const [countRes, dataRes] = await Promise.all([
      pg.query(countQuery, params),
      pg.query(dataQuery, dataParams),
    ]);
    let total: number = countRes.rows[0]?.count ?? 0;
    let rows: any[] = dataRes.rows || [];

    // Inclure les alertes issues de la table `alerts` uniquement pour SuperAdmin, domaine ALERTE ou onglet explicite `alert`
    const currentDomain = await resolveCurrentDomainCode(req);
    const shouldIncludeAlerts =
      (normalizedTab === 'alert' || (Boolean(req.user?.isSuperAdmin) || currentDomain === 'ALERTE') && (!normalizedTab || normalizedTab === 'all')) &&
      (!entityType || String(entityType) === 'alert') &&
      (!operation || String(operation) === 'alert') &&
      !entityId &&
      !userId;

    if (shouldIncludeAlerts) {
      const alertRows = await fetchScopedAlertsAsHistory(req, startDate as string | undefined, endDate as string | undefined);
      const existingAlertIds = new Set(
        rows
          .filter((r) => r.entityType === 'alert' && r.entityId)
          .map((r) => Number(r.entityId))
      );
      const missingAlerts = alertRows.filter((a) => !existingAlertIds.has(Number(a.entityId)));
      if (missingAlerts.length > 0) {
        rows = [...rows, ...missingAlerts]
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          .slice(0, safeLimit);
        total += missingAlerts.length;
      }
    }

    res.json({
      data: rows,
      pagination: {
        total,
        page: Number(page) || 1,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit)
      }
    });
  } catch (error) {
    console.error("Erreur lors de la récupération de l'historique:", error);
    res.status(500).json({ message: "Échec de la récupération de l'historique" });
  }
});

// Historique complet des déclarations d'abattage (prélèvements, espèces, permis, chasseur/guide, statut, lieu)
// Scopé par domaine (CHASSE) et hiérarchie territoriale (National / Régional / Secteur / Sous-Secteur)
router.get('/hunting-declarations', isAuthenticated, isAdminAgentOrSubAgent, async (req, res) => {
  try {
    const currentUser = req.user as any;
    const isSuperAdmin = Boolean(currentUser?.isSuperAdmin);
    const role = String(currentUser?.role || '').toLowerCase();

    if (!isSuperAdmin) {
      const activeDomain = await resolveCurrentDomainCode(req);
      if (activeDomain && activeDomain !== 'CHASSE') {
        return res.json([]);
      }
    }

    const buildGeoScope = (regionExpr: string, deptExpr: string, arrExpr: string, params: any[]) => {
      if (isSuperAdmin || role === 'admin') return 'TRUE';
      if (role === 'agent') {
        const reg = String(currentUser?.region || '').trim();
        if (!reg) return 'FALSE';
        params.push(reg);
        return `${sqlNormalizeText(regionExpr)} = ${sqlNormalizeText(`$${params.length}`)}`;
      }
      if (role === 'sub-agent') {
        const dept = String(currentUser?.departement || '').trim();
        if (!dept) return 'FALSE';
        params.push(dept);
        const deptClause = `${sqlNormalizeText(deptExpr)} = ${sqlNormalizeText(`$${params.length}`)}`;
        const arr = String(currentUser?.arrondissement || '').trim();
        const serviceLoc = String(currentUser?.serviceLocation || '').toLowerCase();
        const isSousSecteur = serviceLoc.includes('sous-secteur') || serviceLoc.includes('sous secteur');
        if (isSousSecteur && arr) {
          params.push(arr);
          return `(${deptClause} AND (${arrExpr} IS NULL OR ${sqlNormalizeText(arrExpr)} = ${sqlNormalizeText(`$${params.length}`)}))`;
        }
        return deptClause;
      }
      return 'FALSE';
    };

    const actParams: any[] = [];
    const actGeo = buildGeoScope(
      'COALESCE(ha.region, hu.region)',
      'COALESCE(ha.departement, hu.departement)',
      'ha.arrondissement',
      actParams
    );

    const activitiesSql = `
      SELECT
        CONCAT('act-', ha.id) AS "key",
        'activity' AS "source",
        ha.activity_number AS "activityNumber",
        COALESCE(ha.hunting_date, ha.created_at) AS "huntingDate",
        ha.created_at AS "createdAt",
        ha.species_name AS "speciesName",
        ha.scientific_name AS "scientificName",
        ha.sex AS "sex",
        COALESCE(ha.quantity, 1) AS "quantity",
        COALESCE(ha.permit_number, pe.permit_number) AS "permitNumber",
        pe.type AS "permitType",
        pe.category_id AS "permitCategory",
        NULLIF(TRIM(CONCAT(COALESCE(hu.first_name, ''), ' ', COALESCE(hu.last_name, ''))), '') AS "hunterName",
        hu.category AS "hunterCategory",
        COALESCE(hu.nationality, hu.pays) AS "hunterNationality",
        COALESCE(
          (
            SELECT NULLIF(TRIM(CONCAT(COALESCE(hg.first_name, ''), ' ', COALESCE(hg.last_name, ''))), '')
            FROM declaration_especes de_src
            JOIN hunting_guides hg ON hg.id = de_src.guide_id
            WHERE ha.source_type IN ('guide', 'declaration_especes', 'guide_declaration')
              AND de_src.id = ha.source_id
            LIMIT 1
          ),
          (
            SELECT NULLIF(TRIM(CONCAT(COALESCE(hg.first_name, ''), ' ', COALESCE(hg.last_name, ''))), '')
            FROM hunting_guides hg
            WHERE ha.source_type = 'guide' AND hg.id = ha.source_id
            LIMIT 1
          ),
          (
            SELECT NULLIF(TRIM(CONCAT(COALESCE(hg.first_name, ''), ' ', COALESCE(hg.last_name, ''))), '')
            FROM guide_hunter_associations gha
            JOIN hunting_guides hg ON hg.id = gha.guide_id
            WHERE gha.hunter_id = ha.hunter_id AND gha.is_active = true
            ORDER BY gha.associated_at DESC, gha.id DESC
            LIMIT 1
          )
        ) AS "guideName",
        CASE
          WHEN ha.source_type IN ('guide', 'guide_declaration') THEN 'Guide de chasse'
          ELSE 'Chasseur'
        END AS "declarantRole",
        COALESCE(ha.region, hu.region) AS "region",
        COALESCE(ha.departement, hu.departement) AS "departement",
        ha.arrondissement AS "arrondissement",
        ha.commune AS "commune",
        ha.location AS "location",
        ha.lat AS "lat",
        ha.lon AS "lon",
        'Enregistrée' AS "status"
      FROM hunting_activities ha
      LEFT JOIN hunters hu ON hu.id = ha.hunter_id
      LEFT JOIN permits pe ON pe.id = ha.permit_id
      WHERE ${actGeo}
      ORDER BY COALESCE(ha.hunting_date, ha.created_at) DESC
      LIMIT 500
    `;

    const declParams: any[] = [];
    const declGeo = buildGeoScope(
      'COALESCE(de.region, hu.region)',
      'COALESCE(de.departement, hu.departement)',
      'de.arrondissement',
      declParams
    );

    const declarationsSql = `
      SELECT
        CONCAT('decl-', de.id) AS "key",
        'declaration' AS "source",
        NULL AS "activityNumber",
        de.created_at AS "huntingDate",
        de.created_at AS "createdAt",
        de.nom_espece AS "speciesName",
        de.nom_scientifique AS "scientificName",
        de.sexe AS "sex",
        COALESCE(de.quantity, 1) AS "quantity",
        COALESCE(de.permit_number, pe.permit_number) AS "permitNumber",
        pe.type AS "permitType",
        COALESCE(de.category, pe.category_id) AS "permitCategory",
        NULLIF(TRIM(CONCAT(COALESCE(hu.first_name, ''), ' ', COALESCE(hu.last_name, ''))), '') AS "hunterName",
        hu.category AS "hunterCategory",
        COALESCE(hu.nationality, hu.pays) AS "hunterNationality",
        NULLIF(TRIM(CONCAT(COALESCE(hg.first_name, ''), ' ', COALESCE(hg.last_name, ''))), '') AS "guideName",
        CASE
          WHEN de.guide_id IS NOT NULL THEN 'Guide de chasse'
          ELSE 'Chasseur'
        END AS "declarantRole",
        COALESCE(de.region, hu.region) AS "region",
        COALESCE(de.departement, hu.departement) AS "departement",
        de.arrondissement AS "arrondissement",
        de.commune AS "commune",
        de.location AS "location",
        de.lat AS "lat",
        de.lon AS "lon",
        CASE
          WHEN LOWER(COALESCE(de.status, 'pending')) = 'approved' THEN 'Approuvée'
          WHEN LOWER(COALESCE(de.status, 'pending')) = 'rejected' THEN 'Rejetée'
          ELSE 'En attente'
        END AS "status"
      FROM declaration_especes de
      LEFT JOIN hunters hu ON hu.id = de.hunter_id
      LEFT JOIN permits pe ON pe.id = de.permit_id
      LEFT JOIN hunting_guides hg ON hg.id = de.guide_id
      WHERE ${declGeo}
        AND NOT EXISTS (
          SELECT 1 FROM hunting_activities ha2
          WHERE ha2.source_id = de.id AND ha2.source_type IN ('guide', 'declaration_especes', 'guide_declaration')
        )
      ORDER BY de.created_at DESC
      LIMIT 200
    `;

    const [actRes, declRes] = await Promise.all([
      pg.query(activitiesSql, actParams),
      pg.query(declarationsSql, declParams),
    ]);

    const combined = [...(actRes.rows || []), ...(declRes.rows || [])].sort(
      (a, b) => new Date(b.huntingDate || b.createdAt).getTime() - new Date(a.huntingDate || a.createdAt).getTime()
    );

    return res.json(combined);
  } catch (error) {
    console.error("Erreur lors de la récupération des déclarations d'abattage:", error);
    return res.status(500).json({ message: "Échec de la récupération des déclarations d'abattage" });
  }
});

// Récupérer l'historique d'un utilisateur spécifique (admin uniquement - déclaré avant /:entityType/:entityId)
router.get('/user/:userId', isAuthenticated, isAdmin, async (req, res) => {
  try {
    const { userId } = req.params;
    const { entityType, operation, limit = 50 } = req.query;
    const currentUser = req.user as any;

    if (!currentUser?.isSuperAdmin) {
      const targetCheck = await pg.query(
        `SELECT 1 FROM users u
         LEFT JOIN super_admins sa ON sa.user_id = u.id
         WHERE u.id = $1 AND (COALESCE(u.is_super_admin, false) = true OR sa.user_id IS NOT NULL)
         LIMIT 1`,
        [Number(userId)]
      );
      if (targetCheck.rows.length > 0) {
        return res.json([]);
      }
    }

    const clauses = [ 'h.user_id = $1' ];
    const params: any[] = [ Number(userId) ];
    let p = await buildScopedHistoryClauses(req, clauses, params, 2);
    if (entityType) { clauses.push(`h.entity_type = $${p++}`); params.push(String(entityType)); }
    if (operation)  { clauses.push(`h.operation = $${p++}`);   params.push(String(operation)); }

    const { rows } = await pg.query(
      `${ENRICHED_HISTORY_SELECT}
       WHERE ${clauses.join(' AND ')}
       ORDER BY h.created_at DESC
       LIMIT $${p++}`,
      [...params, Number(limit)]
    );

    res.json(rows);
  } catch (error) {
    console.error(`Erreur lors de la récupération de l'historique de l'utilisateur ${req.params.userId}:`, error);
    res.status(500).json({ message: "Échec de la récupération de l'historique utilisateur" });
  }
});

// Récupérer l'historique d'une entité spécifique
router.get('/:entityType/:entityId', isAuthenticated, async (req, res) => {
  try {
    const { entityType, entityId } = req.params;
    const { operation, limit = 20 } = req.query;

    const clauses = [ 'h.entity_type = $1', 'h.entity_id = $2' ];
    const params: any[] = [ entityType, Number(entityId) ];
    let p = await buildScopedHistoryClauses(req, clauses, params, 3);
    if (operation) { clauses.push(`h.operation = $${p++}`); params.push(String(operation)); }

    const { rows } = await pg.query(
      `${ENRICHED_HISTORY_SELECT}
       WHERE ${clauses.join(' AND ')}
       ORDER BY h.created_at DESC
       LIMIT $${p++}`,
      [...params, Number(limit)]
    );

    res.json(rows);
  } catch (error) {
    console.error(`Erreur lors de la récupération de l'historique pour ${req.params.entityType}/${req.params.entityId}:`, error);
    res.status(500).json({ message: "Échec de la récupération de l'historique" });
  }
});

// Supprimer une entrée d'historique par id (admin uniquement)
router.delete('/:id', isAuthenticated, isAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    await pg.query('DELETE FROM history WHERE id = $1', [Number(id)]);
    return res.status(204).send();
  } catch (error) {
    console.error(`Erreur lors de la suppression de l'historique ${req.params.id}:`, error);
    return res.status(500).json({ message: 'Échec de la suppression de l\'historique' });
  }
});

// Suppression groupée d'entrées d'historique
router.post('/bulk-delete', isAuthenticated, isAdmin, async (req, res) => {
  try {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids = rawIds.map((v: any) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) {
      return res.status(400).json({ message: 'Aucun événement sélectionné' });
    }
    await pg.query('DELETE FROM history WHERE id = ANY($1::int[])', [ids]);
    return res.json({ ok: true, deletedCount: ids.length });
  } catch (error) {
    console.error("Erreur lors de la suppression groupée de l'historique:", error);
    return res.status(500).json({ message: "Échec de la suppression groupée de l'historique" });
  }
});

export default router;
