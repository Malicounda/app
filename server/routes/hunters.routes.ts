// Helper pour normaliser les rôles ('sub-agent' -> 'sub_agent')
function normalizeRole(role?: string): string | undefined {
  return role?.replace(/-/g, '_');
}
import { Request, Response, Router } from 'express';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { checkDomain } from './middlewares/domain.middleware.js';
// import { isAdmin } from '../src/middleware/roles.js';
import { sql } from 'drizzle-orm/sql';
import { eq, desc } from 'drizzle-orm';
import { permitRequests } from '../../shared/schema.js';
import { z } from 'zod';
import { db, pg } from '../db.js';
import { storage } from '../storage.js';
import { decodeStoredBinary } from '../lib/binaryData.js';
import { sendCachedBinary } from '../lib/httpMediaCache.js';
import { resolveStoredBinary } from '../lib/objectStorage.js';
import { extractExpectedVersion, sendVersionConflict } from '../lib/optimisticLock.js';
import { parsePaginationParams, setPaginationHeaders } from '../lib/pagination.js';
import { getHunterDefaultPassword, getHunterSimplifiedCreationEnabled } from './settings.routes.js';
import {
  anonymizeAndCloseAccount,
  ensureAccountDeletionSchema,
  getSuperAdminAccountDeletionSummary,
  reactivateDeletedAccountBySuperAdmin,
  verifyActorPasswordById,
} from '../lib/accountDeletion.js';


const router = Router();
const chasseDomainGuard = checkDomain('CHASSE');
router.use((req, res, next) => {
  // Exception publique pour la vérification d'identifiant lors de l'inscription chasseur
  if (req.method === 'GET' && req.path.startsWith('/check-id/')) {
    return next();
  }
  return isAuthenticated(req, res, () => chasseDomainGuard(req, res, next));
});

// Schémas Zod minimaux (remplacent les schémas Drizzle retirés)
const baseHunterSchema = z.object({
  firstName: z.string().min(1, "Le prénom est requis"),
  lastName: z.string().min(1, "Le nom est requis"),
  // Important: la DB exige date_of_birth NOT NULL (optionnel uniquement si mode simplifié Agents activé)
  dateOfBirth: z.union([z.string(), z.date()]).optional().nullable(),
  phone: z.string().optional().nullable(),
  idNumber: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  experience: z.number().optional().nullable(),
  profession: z.string().optional().nullable(),
  category: z.string().optional().nullable(),
  pays: z.string().optional().nullable(),
  nationality: z.string().optional().nullable(),
  region: z.string().optional().nullable(),
  departement: z.string().optional().nullable(),
  weaponType: z.any().optional().nullable(),
  weaponBrand: z.string().optional().nullable(),
  weaponReference: z.string().optional().nullable(),
  weaponCaliber: z.string().optional().nullable(),
  weaponOtherDetails: z.string().optional().nullable(),
  isMinor: z.boolean().optional(),
});

// Récupérer la liste nationale complète des chasseurs (tous)
router.get('/all', isAuthenticated, async (req: Request, res: Response) => {
  try {
    // Autoriser tous les comptes opérationnels (admin, agent régional, agent secteur, sous-secteur, brigade, triage, poste de contrôle)
    // à consulter la liste nationale des chasseurs sans blocage par un ancien flag désactivé.
    const rawRole = String((req.user as any)?.role || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
    const isSuperAdmin = Boolean((req.user as any)?.isSuperAdmin);
    const allowedRoles = new Set([
      'admin',
      'agent',
      'sub-agent',
      'agent-secteur',
      'sous-secteur',
      'brigade',
      'triage',
      'poste-control',
      'poste-controle',
    ]);
    if (!isSuperAdmin && !allowedRoles.has(rawRole)) {
      return res.status(403).json({ message: "Accès refusé" });
    }

    const pagination = parsePaginationParams(req.query, { defaultLimit: null, maxLimit: 1000 });
    const sliceIfPaginated = <T>(items: T[]): T[] => {
      if (pagination.limit === null) return items;
      return items.slice(pagination.offset, pagination.offset + pagination.limit);
    };

    const list = sliceIfPaginated(await storage.getAllHunters());
    const withMeta = await attachRegisteredBy(list as any);
    setPaginationHeaders(res, pagination, withMeta.length);
    return res.json(withMeta);
  } catch (error) {
    console.error("Erreur lors de la récupération de la liste nationale des chasseurs:", error);
    return res.status(500).json({ message: "Échec de la récupération de la liste nationale des chasseurs" });
  }
});

// Vue consolidée SuperAdmin : liste complète de tous les chasseurs avec créateur, lieu d'enregistrement, domicile, permis, taxes, prélèvements et opérations
router.get('/superadmin/overview', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const reqUser: any = req.user as any;
    const isSuperAdmin =
      Boolean(reqUser?.isSuperAdmin) ||
      ['superadmin', 'super-admin', 'super_admin'].includes(String(reqUser?.role || '').toLowerCase());
    if (!isSuperAdmin) {
      return res.status(403).json({ message: 'Accès réservé au SuperAdmin.' });
    }

    await ensureAccountDeletionSchema();

    const renewalCountSql = `
      GREATEST(
        COALESCE(
          CASE
            WHEN jsonb_typeof(COALESCE(p.metadata::jsonb, '{}'::jsonb)->'renewals') = 'array'
              THEN jsonb_array_length(COALESCE(p.metadata::jsonb, '{}'::jsonb)->'renewals')
            ELSE 0
          END,
          0
        ),
        COALESCE(
          CASE
            WHEN ((COALESCE(p.metadata::jsonb, '{}'::jsonb))->>'renewalCount') ~ '^[0-9]+$'
              THEN ((COALESCE(p.metadata::jsonb, '{}'::jsonb))->>'renewalCount')::int
            ELSE 0
          END,
          0
        ),
        COALESCE(
          CASE
            WHEN ((COALESCE(p.metadata::jsonb, '{}'::jsonb))->>'renewCount') ~ '^[0-9]+$'
              THEN ((COALESCE(p.metadata::jsonb, '{}'::jsonb))->>'renewCount')::int
            ELSE 0
          END,
          0
        )
      )
    `;

    const result = await pg.query(`
      WITH creator_hist AS (
        SELECT DISTINCT ON (hi.entity_id)
          hi.entity_id AS hunter_id,
          hi.user_id AS hist_user_id
        FROM history hi
        WHERE hi.entity_type = 'hunter'
          AND hi.operation = 'create_hunter'
        ORDER BY hi.entity_id, hi.created_at DESC
      ),
      permit_agg AS (
        SELECT
          p.hunter_id,
          COUNT(*)::int AS permits_count,
          COUNT(*) FILTER (WHERE LOWER(COALESCE(p.status, '')) = 'active')::int AS active_permits_count,
          COALESCE(SUM(${renewalCountSql}), 0)::int AS permits_renewals_count,
          (ARRAY_AGG(${renewalCountSql} ORDER BY (CASE WHEN LOWER(COALESCE(p.status, '')) = 'active' THEN 0 ELSE 1 END), p.expiry_date DESC NULLS LAST, p.id DESC))[1]::int AS latest_permit_renewals_count,
          (ARRAY_AGG(p.permit_number ORDER BY (CASE WHEN LOWER(COALESCE(p.status, '')) = 'active' THEN 0 ELSE 1 END), p.expiry_date DESC NULLS LAST, p.id DESC))[1] AS latest_permit_number,
          (ARRAY_AGG(p.type ORDER BY (CASE WHEN LOWER(COALESCE(p.status, '')) = 'active' THEN 0 ELSE 1 END), p.expiry_date DESC NULLS LAST, p.id DESC))[1] AS latest_permit_type,
          (ARRAY_AGG(p.status ORDER BY (CASE WHEN LOWER(COALESCE(p.status, '')) = 'active' THEN 0 ELSE 1 END), p.expiry_date DESC NULLS LAST, p.id DESC))[1] AS latest_permit_status,
          (ARRAY_AGG(p.expiry_date ORDER BY (CASE WHEN LOWER(COALESCE(p.status, '')) = 'active' THEN 0 ELSE 1 END), p.expiry_date DESC NULLS LAST, p.id DESC))[1] AS latest_permit_expiry,
          MAX(p.created_at) AS last_permit_at
        FROM permits p
        GROUP BY p.hunter_id
      ),
      tax_agg AS (
        SELECT
          t.hunter_id,
          COUNT(*)::int AS taxes_count,
          COALESCE(SUM(COALESCE(t.amount, 0)), 0)::numeric AS taxes_total_amount,
          MAX(t.created_at) AS last_tax_at
        FROM taxes t
        GROUP BY t.hunter_id
      ),
      act_agg AS (
        SELECT
          ha.hunter_id,
          COUNT(*)::int AS prelevements_count,
          COALESCE(SUM(COALESCE(ha.quantity, 1)), 0)::int AS prelevements_pieces,
          MAX(COALESCE(ha.hunting_date, ha.created_at)) AS last_activity_at
        FROM hunting_activities ha
        GROUP BY ha.hunter_id
      ),
      req_agg AS (
        SELECT
          pr.hunter_id,
          COUNT(*)::int AS permit_requests_count,
          MAX(pr.created_at) AS last_request_at
        FROM permit_requests pr
        GROUP BY pr.hunter_id
      ),
      hist_agg AS (
        SELECT
          hi.entity_id AS hunter_id,
          COUNT(*)::int AS history_count,
          MAX(hi.created_at) AS last_history_at
        FROM history hi
        WHERE hi.entity_type = 'hunter'
        GROUP BY hi.entity_id
      ),
      linked_acc AS (
        SELECT DISTINCT ON (u.hunter_id)
          u.hunter_id,
          u.id AS account_user_id,
          u.username AS account_username,
          u.is_active AS account_active,
          u.is_suspended AS account_suspended,
          u.deletion_requested_at AS deletion_requested_at,
          u.deletion_reason AS deletion_reason,
          u.reactivation_requested_at AS reactivation_requested_at,
          u.anonymized_at AS anonymized_at
        FROM users u
        WHERE u.hunter_id IS NOT NULL
        ORDER BY u.hunter_id, u.id ASC
      )
      SELECT
        h.id,
        h.first_name AS "firstName",
        h.last_name AS "lastName",
        h.phone,
        h.id_number AS "idNumber",
        h.category,
        h.nationality,
        h.date_of_birth AS "dateOfBirth",
        h.address,
        h.profession,
        h.region,
        h.departement,
        h.is_active AS "isActive",
        h.is_minor AS "isMinor",
        h.created_at AS "createdAt",
        COALESCE(h.created_by_user_id, ch.hist_user_id) AS "createdByUserId",
        COALESCE(h.created_by_role_snapshot, cu.role::text) AS "createdByRoleSnapshot",
        COALESCE(NULLIF(TRIM(h.created_by_region_snapshot), ''), NULLIF(TRIM(cu.region::text), '')) AS "createdByRegionSnapshot",
        COALESCE(NULLIF(TRIM(h.created_by_departement_snapshot), ''), NULLIF(TRIM(cu.departement::text), '')) AS "createdByDepartementSnapshot",
        NULLIF(TRIM(CONCAT_WS(' ', cu.first_name, cu.last_name)), '') AS "createdByFullName",
        cu.username AS "createdByUsername",
        la.account_user_id AS "accountUserId",
        la.account_username AS "accountUsername",
        la.account_active AS "accountActive",
        la.account_suspended AS "accountSuspended",
        la.deletion_requested_at AS "deletionRequestedAt",
        la.deletion_reason AS "deletionReason",
        la.reactivation_requested_at AS "reactivationRequestedAt",
        la.anonymized_at AS "anonymizedAt",
        COALESCE(pa.permits_count, 0) AS "permitsCount",
        COALESCE(pa.active_permits_count, 0) AS "activePermitsCount",
        COALESCE(pa.permits_renewals_count, 0) AS "permitsRenewalsCount",
        COALESCE(pa.latest_permit_renewals_count, 0) AS "latestPermitRenewalsCount",
        pa.latest_permit_number AS "latestPermitNumber",
        pa.latest_permit_type AS "latestPermitType",
        pa.latest_permit_status AS "latestPermitStatus",
        pa.latest_permit_expiry AS "latestPermitExpiry",
        COALESCE(ta.taxes_count, 0) AS "taxesCount",
        COALESCE(ta.taxes_total_amount, 0)::float8 AS "taxesTotalAmount",
        COALESCE(aa.prelevements_count, 0) AS "prelevementsCount",
        COALESCE(aa.prelevements_pieces, 0) AS "prelevementsPieces",
        COALESCE(ra.permit_requests_count, 0) AS "permitRequestsCount",
        (
          COALESCE(ha.history_count, 0) +
          COALESCE(pa.permits_count, 0) +
          COALESCE(ta.taxes_count, 0) +
          COALESCE(aa.prelevements_count, 0) +
          COALESCE(ra.permit_requests_count, 0)
        )::int AS "operationsCount",
        GREATEST(
          COALESCE(ha.last_history_at, h.created_at),
          COALESCE(pa.last_permit_at, h.created_at),
          COALESCE(ta.last_tax_at, h.created_at),
          COALESCE(aa.last_activity_at, h.created_at),
          COALESCE(ra.last_request_at, h.created_at)
        ) AS "lastOperationAt"
      FROM hunters h
      LEFT JOIN creator_hist ch ON ch.hunter_id = h.id
      LEFT JOIN users cu ON cu.id = COALESCE(h.created_by_user_id, ch.hist_user_id)
      LEFT JOIN linked_acc la ON la.hunter_id = h.id
      LEFT JOIN permit_agg pa ON pa.hunter_id = h.id
      LEFT JOIN tax_agg ta ON ta.hunter_id = h.id
      LEFT JOIN act_agg aa ON aa.hunter_id = h.id
      LEFT JOIN req_agg ra ON ra.hunter_id = h.id
      LEFT JOIN hist_agg ha ON ha.hunter_id = h.id
      ORDER BY h.created_at DESC
    `);

    const items = (result.rows || []).map((r: any) => {
      const roleNorm = normalizeRole(String(r.createdByRoleSnapshot || '')) || '';
      const regRegion = String(r.createdByRegionSnapshot || '').trim();
      const regDept = String(r.createdByDepartementSnapshot || '').trim();
      let serviceLabel = '';
      if (roleNorm === 'admin' || roleNorm === 'super_admin' || roleNorm === 'superadmin') {
        serviceLabel = 'Admin';
      } else if (roleNorm === 'agent') {
        serviceLabel = `IREF ${regRegion || '-'}`;
      } else if (roleNorm) {
        serviceLabel = `Secteur ${regDept || '-'}${regRegion ? ` / ${regRegion}` : ''}`;
      }
      const effectiveRegRegion =
        regRegion ||
        (serviceLabel === 'Admin' ? 'Administration centrale' : '');

      return {
        ...r,
        id: Number(r.id),
        accountUserId: r.accountUserId ? Number(r.accountUserId) : null,
        createdByName: r.createdByFullName || r.createdByUsername || (serviceLabel || null),
        registeredBy: serviceLabel || null,
        registrationRegion: effectiveRegRegion || null,
        registrationDepartement: regDept || null,
        permitsCount: Number(r.permitsCount || 0),
        activePermitsCount: Number(r.activePermitsCount || 0),
        permitsRenewalsCount: Number(r.permitsRenewalsCount || 0),
        latestPermitRenewalsCount: Number(r.latestPermitRenewalsCount || 0),
        taxesCount: Number(r.taxesCount || 0),
        taxesTotalAmount: Number(r.taxesTotalAmount || 0),
        prelevementsCount: Number(r.prelevementsCount || 0),
        prelevementsPieces: Number(r.prelevementsPieces || 0),
        permitRequestsCount: Number(r.permitRequestsCount || 0),
        operationsCount: Number(r.operationsCount || 0),
      };
    });

    const [deletionSummary, amodiatairesRes] = await Promise.all([
      getSuperAdminAccountDeletionSummary(),
      pg
        .query(`
          WITH z_agg AS (
            SELECT
              z.amodiataire_id,
              COUNT(*)::int AS zones_count,
              STRING_AGG(z.name, ', ' ORDER BY z.name) AS zone_names
            FROM zones z
            WHERE z.amodiataire_id IS NOT NULL
              AND COALESCE(z.status, 'active') <> 'deleted'
            GROUP BY z.amodiataire_id
          ),
          g_agg AS (
            SELECT
              z.amodiataire_id,
              COUNT(DISTINCT hg.id)::int AS guides_count,
              COUNT(DISTINCT gha.hunter_id)::int AS hunters_count
            FROM zones z
            LEFT JOIN zone_guides zg ON zg.zone_id = z.id
            LEFT JOIN hunting_guides hg ON hg.id = zg.guide_id OR hg.zone_id = z.id
            LEFT JOIN guide_hunter_associations gha ON gha.guide_id = hg.id
            WHERE z.amodiataire_id IS NOT NULL
            GROUP BY z.amodiataire_id
          ),
          lic_agg AS (
            SELECT
              al.amodiataire_id,
              COUNT(*)::int AS licences_count,
              COALESCE(SUM(COALESCE(al.amount, 0)), 0)::numeric AS licences_total
            FROM amodiataire_licences al
            WHERE LOWER(COALESCE(al.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
            GROUP BY al.amodiataire_id
          ),
          pay_agg AS (
            SELECT
              zap.amodiataire_id,
              COUNT(*)::int AS payments_count,
              COALESCE(SUM(COALESCE(zap.amount, 0)), 0)::numeric AS payments_total
            FROM zone_amodiation_payments zap
            WHERE LOWER(COALESCE(zap.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
            GROUP BY zap.amodiataire_id
          )
          SELECT
            a.id,
            a.name,
            a.company_name AS "companyName",
            a.phone,
            a.email,
            a.region,
            a.departement,
            a.commune,
            a.is_active AS "isActive",
            a.created_at AS "createdAt",
            u.id AS "accountUserId",
            u.username AS "accountUsername",
            u.is_active AS "accountActive",
            u.is_suspended AS "accountSuspended",
            u.deletion_requested_at AS "deletionRequestedAt",
            u.deletion_reason AS "deletionReason",
            u.reactivation_requested_at AS "reactivationRequestedAt",
            u.anonymized_at AS "anonymizedAt",
            COALESCE(za.zones_count, 0)::int AS "zonesCount",
            za.zone_names AS "zoneNames",
            COALESCE(ga.guides_count, 0)::int AS "guidesCount",
            COALESCE(ga.hunters_count, 0)::int AS "huntersCount",
            COALESCE(la.licences_count, 0)::int AS "licencesCount",
            COALESCE(la.licences_total, 0)::float8 AS "licencesTotalFcfa",
            COALESCE(pa.payments_count, 0)::int AS "amodiationPaymentsCount",
            COALESCE(pa.payments_total, 0)::float8 AS "amodiationPaymentsTotalFcfa"
          FROM amodiataires a
          LEFT JOIN users u ON u.id = a.user_id
          LEFT JOIN z_agg za ON za.amodiataire_id = a.id
          LEFT JOIN g_agg ga ON ga.amodiataire_id = a.id
          LEFT JOIN lic_agg la ON la.amodiataire_id = a.id
          LEFT JOIN pay_agg pa ON pa.amodiataire_id = a.id
          ORDER BY (CASE WHEN u.reactivation_requested_at IS NOT NULL THEN 0 WHEN u.deletion_requested_at IS NOT NULL THEN 1 ELSE 2 END), a.created_at DESC
        `)
        .catch((err: any) => {
          console.warn('[GET /api/hunters/superadmin/overview] amodiataires error:', err?.message || err);
          return { rows: [] };
        }),
    ]);

    const amodiataires = (amodiatairesRes.rows || []).map((a: any) => ({
      ...a,
      id: Number(a.id),
      accountUserId: a.accountUserId ? Number(a.accountUserId) : null,
      zonesCount: Number(a.zonesCount || 0),
      guidesCount: Number(a.guidesCount || 0),
      huntersCount: Number(a.huntersCount || 0),
      licencesCount: Number(a.licencesCount || 0),
      licencesTotalFcfa: Number(a.licencesTotalFcfa || 0),
      amodiationPaymentsCount: Number(a.amodiationPaymentsCount || 0),
      amodiationPaymentsTotalFcfa: Number(a.amodiationPaymentsTotalFcfa || 0),
      totalPaidFcfa: Number(a.licencesTotalFcfa || 0) + Number(a.amodiationPaymentsTotalFcfa || 0),
    }));

    return res.json({
      items,
      amodiataires,
      guidePendingItems: deletionSummary.guidePendingItems,
      deletionSummary: {
        pendingDeletionCount: deletionSummary.pendingDeletionCount,
        pendingReactivationCount: deletionSummary.pendingReactivationCount,
        totalAttentionCount: deletionSummary.totalAttentionCount,
      },
    });
  } catch (error) {
    console.error('[GET /api/hunters/superadmin/overview] error:', error);
    return res.status(500).json({ message: 'Impossible de charger la vue complète des chasseurs.' });
  }
});

// Compteur léger pour la pastille de notification SuperAdmin (Sidebar "Changement Profil" et onglet "Suivi Chasseurs")
router.get('/superadmin/deletion-summary', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const reqUser: any = req.user as any;
    const isSuperAdmin =
      Boolean(reqUser?.isSuperAdmin) ||
      ['superadmin', 'super-admin', 'super_admin'].includes(String(reqUser?.role || '').toLowerCase());
    if (!isSuperAdmin) {
      return res.status(403).json({ message: 'Accès réservé au SuperAdmin.' });
    }
    const summary = await getSuperAdminAccountDeletionSummary();
    return res.json({
      pendingDeletionCount: summary.pendingDeletionCount,
      pendingReactivationCount: summary.pendingReactivationCount,
      totalAttentionCount: summary.totalAttentionCount,
    });
  } catch (error) {
    console.error('[GET /api/hunters/superadmin/deletion-summary] error:', error);
    return res.status(500).json({ message: 'Impossible de charger le compteur des demandes.' });
  }
});

// Réactivation d'un compte désactivé suite à une demande de suppression (SuperAdmin uniquement, mot de passe requis)
router.post('/superadmin/accounts/:userId/reactivate', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const reqUser: any = req.user as any;
    const isSuperAdmin =
      Boolean(reqUser?.isSuperAdmin) ||
      ['superadmin', 'super-admin', 'super_admin'].includes(String(reqUser?.role || '').toLowerCase());
    if (!isSuperAdmin) {
      return res.status(403).json({ message: 'Action réservée au Super-Administrateur.' });
    }

    const targetUserId = Number(req.params.userId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ message: 'Identifiant utilisateur invalide.' });
    }

    const adminPassword = String(req.body?.adminPassword || '');
    if (!adminPassword.trim()) {
      return res.status(400).json({ message: 'Veuillez saisir votre mot de passe Super-Administrateur.' });
    }

    const pwdOk = await verifyActorPasswordById(Number(reqUser.id), adminPassword);
    if (!pwdOk) {
      return res.status(403).json({ message: 'Mot de passe Super-Administrateur incorrect.' });
    }

    const result = await reactivateDeletedAccountBySuperAdmin({
      targetUserId,
      actorUserId: Number(reqUser.id),
    });

    return res.json({
      ok: true,
      ...result,
      message: 'Le compte a été réactivé avec succès.',
    });
  } catch (error: any) {
    const status = Number(error?.status) || 500;
    console.error('[POST /api/hunters/superadmin/accounts/:userId/reactivate] error:', error);
    return res.status(status).json({ message: error?.message || 'Impossible de réactiver le compte.' });
  }
});

// Clôture et anonymisation définitive après fin de campagne (SuperAdmin uniquement, mot de passe requis)
router.post('/superadmin/accounts/:userId/finalize-deletion', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const reqUser: any = req.user as any;
    const isSuperAdmin =
      Boolean(reqUser?.isSuperAdmin) ||
      ['superadmin', 'super-admin', 'super_admin'].includes(String(reqUser?.role || '').toLowerCase());
    if (!isSuperAdmin) {
      return res.status(403).json({ message: 'Action réservée au Super-Administrateur.' });
    }

    const targetUserId = Number(req.params.userId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ message: 'Identifiant utilisateur invalide.' });
    }

    const adminPassword = String(req.body?.adminPassword || '');
    if (!adminPassword.trim()) {
      return res.status(400).json({ message: 'Veuillez saisir votre mot de passe Super-Administrateur.' });
    }

    const pwdOk = await verifyActorPasswordById(Number(reqUser.id), adminPassword);
    if (!pwdOk) {
      return res.status(403).json({ message: 'Mot de passe Super-Administrateur incorrect.' });
    }

    const result = await anonymizeAndCloseAccount({
      targetUserId,
      actorUserId: Number(reqUser.id),
      reason: typeof req.body?.reason === 'string' ? req.body.reason : 'Clôture définitive après fin de campagne',
      io: req.app.get('io'),
      userSockets: req.app.get('userSockets'),
    });

    return res.json({
      ok: true,
      ...result,
      message: 'Le compte a été définitivement clôturé et anonymisé. Les permis, taxes et prélèvements restent intacts dans les archives.',
    });
  } catch (error: any) {
    const status = Number(error?.status) || 500;
    console.error('[POST /api/hunters/superadmin/accounts/:userId/finalize-deletion] error:', error);
    return res.status(status).json({ message: error?.message || 'Impossible de clôturer définitivement le compte.' });
  }
});

// Détail complet des opérations d'un chasseur (SuperAdmin uniquement) : permis, taxes, prélèvements, demandes et historique
router.get('/superadmin/:hunterId/operations', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const reqUser: any = req.user as any;
    const isSuperAdmin =
      Boolean(reqUser?.isSuperAdmin) ||
      ['superadmin', 'super-admin', 'super_admin'].includes(String(reqUser?.role || '').toLowerCase());
    if (!isSuperAdmin) {
      return res.status(403).json({ message: 'Accès réservé au SuperAdmin.' });
    }

    await ensureAccountDeletionSchema();
    const hunterId = Number(req.params.hunterId);
    if (!Number.isInteger(hunterId) || hunterId <= 0) {
      return res.status(400).json({ message: 'Identifiant chasseur invalide.' });
    }

    const [permitsRes, taxesRes, prelevementsRes, requestsRes, historyRes] = await Promise.all([
      pg.query(
        `SELECT p.id, p.permit_number AS "permitNumber", p.type, p.status, p.price::float8 AS price,
                p.area, p.receipt_number AS "receiptNumber", p.issue_date AS "issueDate",
                p.expiry_date AS "expiryDate", p.created_at AS "createdAt",
                GREATEST(
                  COALESCE(
                    CASE
                      WHEN jsonb_typeof(COALESCE(p.metadata::jsonb, '{}'::jsonb)->'renewals') = 'array'
                        THEN jsonb_array_length(COALESCE(p.metadata::jsonb, '{}'::jsonb)->'renewals')
                      ELSE 0
                    END,
                    0
                  ),
                  COALESCE(
                    CASE
                      WHEN ((COALESCE(p.metadata::jsonb, '{}'::jsonb))->>'renewalCount') ~ '^[0-9]+$'
                        THEN ((COALESCE(p.metadata::jsonb, '{}'::jsonb))->>'renewalCount')::int
                      ELSE 0
                    END,
                    0
                  ),
                  COALESCE(
                    CASE
                      WHEN ((COALESCE(p.metadata::jsonb, '{}'::jsonb))->>'renewCount') ~ '^[0-9]+$'
                        THEN ((COALESCE(p.metadata::jsonb, '{}'::jsonb))->>'renewCount')::int
                      ELSE 0
                    END,
                    0
                  )
                )::int AS "renewalCount",
                NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS "issuerName",
                u.username AS "issuerUsername", u.role::text AS "issuerRole", u.region::text AS "issuerRegion"
         FROM permits p
         LEFT JOIN users u ON u.id = p.created_by
         WHERE p.hunter_id = $1
         ORDER BY p.created_at DESC`,
        [hunterId]
      ),
      pg.query(
        `SELECT t.id, t.tax_number AS "taxNumber", t.amount::float8 AS amount,
                t.animal_type AS "animalType", t.quantity, t.receipt_number AS "receiptNumber",
                t.issue_date AS "issueDate", t.issuer_service_snapshot AS "issuerService",
                t.permit_number_snapshot AS "permitNumber", t.created_at AS "createdAt",
                NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS "issuerName",
                u.username AS "issuerUsername"
         FROM taxes t
         LEFT JOIN users u ON u.id = t.created_by
         WHERE t.hunter_id = $1
         ORDER BY t.created_at DESC`,
        [hunterId]
      ),
      pg.query(
        `SELECT ha.id, ha.permit_number AS "permitNumber", ha.species_name AS "speciesName",
                ha.scientific_name AS "scientificName", ha.quantity, ha.sex,
                ha.region, ha.departement, ha.location,
                COALESCE(ha.hunting_date, ha.created_at) AS "huntingDate",
                ha.source_type AS "sourceType"
         FROM hunting_activities ha
         WHERE ha.hunter_id = $1
         ORDER BY COALESCE(ha.hunting_date, ha.created_at) DESC
         LIMIT 200`,
        [hunterId]
      ),
      pg.query(
        `SELECT pr.id, pr.reference_number AS "referenceNumber",
                pr.requested_type AS "requestedType", pr.requested_category AS "requestedCategory",
                pr.region, pr.status, pr.reason, pr.notes, pr.created_at AS "createdAt"
         FROM permit_requests pr
         WHERE pr.hunter_id = $1
         ORDER BY pr.created_at DESC`,
        [hunterId]
      ),
      pg.query(
        `SELECT hi.id, hi.operation, hi.entity_type AS "entityType", hi.entity_id AS "entityId",
                hi.details, hi.created_at AS "createdAt",
                NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS "actorName",
                u.username AS "actorUsername", u.role AS "actorRole", u.region AS "actorRegion"
         FROM history hi
         LEFT JOIN users u ON u.id = hi.user_id
         WHERE (hi.entity_type = 'hunter' AND hi.entity_id = $1)
            OR (hi.entity_type = 'permit' AND hi.entity_id IN (SELECT id FROM permits WHERE hunter_id = $1))
            OR (hi.entity_type = 'tax' AND hi.entity_id IN (SELECT id FROM taxes WHERE hunter_id = $1))
         ORDER BY hi.created_at DESC
         LIMIT 200`,
        [hunterId]
      ),
    ]);

    return res.json({
      permits: permitsRes.rows || [],
      taxes: taxesRes.rows || [],
      prelevements: prelevementsRes.rows || [],
      permitRequests: requestsRes.rows || [],
      history: historyRes.rows || [],
    });
  } catch (error) {
    console.error('[GET /api/hunters/superadmin/:hunterId/operations] error:', error);
    return res.status(500).json({ message: 'Impossible de charger les opérations de ce chasseur.' });
  }
});

// Vérifier la complétion du profil chasseur (nationalité, date de naissance pour calcul âge, catégorie)
router.get('/me/completion-status', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const currentUserId = req.user?.id as number | undefined;
    if (!currentUserId) {
      return res.status(401).json({ message: 'Non authentifié' });
    }

    const user = await storage.getUser(currentUserId);
    const hunterId = (user as any)?.hunterId || (user as any)?.hunter_id as number | undefined;

    if (!hunterId) {
      return res.json({ hasHunterProfile: false, isComplete: false, missingFields: ['hunterId'] });
    }

    const hunter = await storage.getHunter(hunterId);
    if (!hunter) {
      return res.json({ hasHunterProfile: false, isComplete: false, missingFields: ['hunterNotFound'] });
    }

    // hunter est déjà en camelCase via storage.getHunter()
    const nationality = (hunter as any).nationality as string | null | undefined;
    const category = (hunter as any).category as string | null | undefined;
    const dateOfBirthIso = (hunter as any).dateOfBirth as string | null | undefined;

    const nationalityOk = !!(nationality && String(nationality).trim());
    const categoryOk = !!(category && String(category).trim());
    const dobOk = !!dateOfBirthIso;

    let age: number | null = null;
    if (dobOk) {
      const dob = new Date(dateOfBirthIso as string);
      const today = new Date();
      let a = today.getFullYear() - dob.getFullYear();
      const m = today.getMonth() - dob.getMonth();
      if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) a--;
      age = a;
    }

    const missingFields: string[] = [];
    if (!nationalityOk) missingFields.push('nationality');
    if (!dobOk) missingFields.push('age'); // calculé depuis dateOfBirth
    if (!categoryOk) missingFields.push('category');

    const isComplete = nationalityOk && dobOk && categoryOk;
    return res.json({
      hasHunterProfile: true,
      isComplete,
      missingFields,
      details: {
        nationality: nationality ?? null,
        category: category ?? null,
        dateOfBirth: dateOfBirthIso ?? null,
        age,
      }
    });
  } catch (error) {
    console.error('Erreur lors de la vérification de complétion du profil chasseur:', error);
    return res.status(500).json({ message: 'Erreur lors de la vérification de complétion du profil chasseur' });
  }
});

// Vérifier si le chasseur courant a un guide actif associé
router.get('/me/active-guide', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const currentUserId = req.user?.id as number | undefined;
    if (!currentUserId) {
      return res.status(401).json({ message: 'Non authentifié' });
    }

    const user = await storage.getUser(currentUserId);
    const hunterId = (user as any)?.hunterId || (user as any)?.hunter_id as number | undefined;

    const { getGuideDeclarationValidationConfig } = await import('../lib/declarationValidationSettings.js');

    if (!hunterId) {
      const validationCfg = await getGuideDeclarationValidationConfig().catch(() => ({
        autoApproveImmediate: false,
        autoApproveDelayHours: 24,
      }));
      return res.json({
        hasActiveGuide: false,
        pendingDeclarationsCount: 0,
        autoApproveImmediate: Boolean(validationCfg?.autoApproveImmediate),
      });
    }

    const [associations, pendingCountRows, validationCfg] = await Promise.all([
      db.execute(sql`
        SELECT gha.id
        FROM guide_hunter_associations gha
        WHERE gha.hunter_id = ${hunterId} AND gha.is_active = TRUE
        LIMIT 1
      ` as any) as Promise<any[]>,
      db.execute(sql`
        SELECT COUNT(*)::int AS cnt
        FROM declaration_especes
        WHERE hunter_id = ${hunterId}
          AND guide_id IS NOT NULL
          AND (status IS NULL OR status = 'pending')
      ` as any) as Promise<any[]>,
      getGuideDeclarationValidationConfig().catch(() => ({
        autoApproveImmediate: false,
        autoApproveDelayHours: 24,
      })),
    ]);

    const pendingRow = Array.isArray(pendingCountRows)
      ? pendingCountRows[0]
      : (pendingCountRows as any)?.rows?.[0];
    const pendingDeclarationsCount = Math.max(0, Number(pendingRow?.cnt ?? 0));
    const autoApproveImmediate = Boolean(validationCfg?.autoApproveImmediate);

    if (associations && associations.length > 0) {
      return res.json({ hasActiveGuide: true, pendingDeclarationsCount, autoApproveImmediate });
    }

    return res.json({ hasActiveGuide: false, pendingDeclarationsCount, autoApproveImmediate });
  } catch (error) {
    console.error('Erreur lors de la vérification du guide actif:', error);
    return res.status(500).json({ message: 'Erreur serveur' });
  }
});

// Statut de vérification / validation du dossier du chasseur connecté
router.get('/me/dossier-status', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const currentUserId = (req.user as any)?.id as number | undefined;
    if (!currentUserId) {
      return res.status(401).json({ ok: false, message: 'Non authentifié' });
    }

    const user = await storage.getUser(currentUserId);
    const hunterId = (user as any)?.hunterId || (user as any)?.hunter_id as number | undefined;

    const { defaultVerification, getHunterDossierVerification } = await import('../services/hunterDossierVerification.js');
    if (!hunterId) {
      return res.json({ ok: true, data: defaultVerification(0) });
    }

    const verification = await getHunterDossierVerification(Number(hunterId));
    return res.json({ ok: true, data: verification });
  } catch (error) {
    console.error('Erreur lors de la récupération du statut du dossier:', error);
    return res.status(500).json({ ok: false, message: 'Erreur serveur' });
  }
});

// Endpoint pour récupérer tous les documents téléversés d'un chasseur depuis hunter_attachments
router.get('/my-documents', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const currentUserId = (req.user as any)?.id as number | undefined;
    if (!currentUserId) {
      return res.status(401).json({ error: 'Non authentifié' });
    }

    const user = await storage.getUser(currentUserId);
    const hunterId = (user as any)?.hunterId || (user as any)?.hunter_id;

    if (!hunterId) {
      return res.status(400).json({ error: 'Hunter ID not found' });
    }

    // Récupérer les données depuis hunter_attachments
    const attachments = await db.execute(sql`
      SELECT hunter_id,
             id_card_data, id_card_mime, id_card_name,
             weapon_permit_data, weapon_permit_mime, weapon_permit_name,
             hunter_photo_data, hunter_photo_mime, hunter_photo_name,
             treasury_stamp_data, treasury_stamp_mime, treasury_stamp_name,
             weapon_receipt_data, weapon_receipt_mime, weapon_receipt_name,
             insurance_data, insurance_mime, insurance_name,
             moral_certificate_data, moral_certificate_mime, moral_certificate_name,
             updated_at
      FROM hunter_attachments
      WHERE hunter_id = ${hunterId}
      LIMIT 1
    `);

    const attachment: any = Array.isArray(attachments) ? attachments[0] : attachments;

    if (!attachment) {
      return res.json([]);
    }

    // Transformer les données en format de documents
    interface HunterDocument {
      id: string;
      hunterId: number;
      documentType: string;
      fileName: string;
      fileSize: number;
      mimeType: string;
      uploadedAt: string;
    }

    const documents: HunterDocument[] = [];
    const documentTypes = [
      { key: 'id_card', type: 'idCardDocument', label: 'Pièce d\'identité' },
      { key: 'weapon_permit', type: 'weaponPermit', label: 'Permis d\'arme' },
      { key: 'hunter_photo', type: 'hunterPhoto', label: 'Photo du chasseur' },
      { key: 'treasury_stamp', type: 'treasuryStamp', label: 'Timbre du trésor' },
      { key: 'weapon_receipt', type: 'weaponReceipt', label: 'Reçu d\'arme' },
      { key: 'insurance', type: 'insurance', label: 'Assurance' },
      { key: 'moral_certificate', type: 'moralCertificate', label: 'Club de Tir (carte) / ou Justificatif' }
    ];

    documentTypes.forEach((docType) => {
      const dataKey = `${docType.key}_data`;
      const mimeKey = `${docType.key}_mime`;
      const nameKey = `${docType.key}_name`;

      if (attachment[dataKey]) {
        const decoded = decodeStoredBinary(attachment[dataKey]);
        documents.push({
          id: `${hunterId}_${docType.key}`,
          hunterId: hunterId,
          documentType: docType.type,
          fileName: (attachment[nameKey] as string) || `${docType.label}.pdf`,
          fileSize: decoded ? decoded.length : String(attachment[dataKey]).length,
          mimeType: (attachment[mimeKey] as string) || 'application/octet-stream',
          uploadedAt: (attachment.updated_at as string) || new Date().toISOString()
        });
      }
    });

    // Récupérer les documents "AUTRE" depuis hunter_documents
    const otherDocsResult = await db.execute(sql`
      SELECT id, document_type, file_mime, file_name, file_data, updated_at
      FROM hunter_documents
      WHERE hunter_id = ${hunterId}
    `);
    const otherDocs = Array.isArray(otherDocsResult) ? otherDocsResult : (otherDocsResult as any)?.rows || [];

    otherDocs.forEach((doc: any) => {
      if (doc.file_data) {
        const decoded = decodeStoredBinary(doc.file_data);
        documents.push({
          id: `other_${doc.id}`,
          hunterId: hunterId,
          documentType: doc.document_type || 'other',
          fileName: doc.file_name || `document_${doc.id}.pdf`,
          fileSize: decoded ? decoded.length : String(doc.file_data).length,
          mimeType: doc.file_mime || 'application/octet-stream',
          uploadedAt: doc.updated_at || new Date().toISOString()
        });
      }
    });

    res.json(documents);
  } catch (error) {
    console.error('Error fetching hunter documents:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Rechercher des chasseurs par numéro d'identité (pour association avec guides)
router.get('/search', isAuthenticated, async (req: Request, res: Response) => {
  try {
    // Support generic 'q', legacy 'idNumber', and explicit 'hunterId'
    const explicitHunterId = typeof req.query.hunterId === 'string' ? Number(req.query.hunterId) : NaN;
    const raw = (typeof req.query.q === 'string' && req.query.q) || (typeof req.query.idNumber === 'string' && req.query.idNumber) || '';
    const q = raw.trim();
    if (!q && !Number.isFinite(explicitHunterId)) {
      return res.status(400).json({ message: "Paramètre 'q' requis" });
    }

    // Déterminer périmètre de recherche (les agents opérationnels accèdent à la liste nationale)
    const role = String((req.user as any)?.role || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
    const isSuperAdmin = Boolean((req.user as any)?.isSuperAdmin);
    const isGuideCaller = role === 'hunting-guide' || role === 'guide';
    const hasNationalSearchAccess =
      isSuperAdmin ||
      isGuideCaller ||
      [
        'admin',
        'agent',
        'sub-agent',
        'agent-secteur',
        'sous-secteur',
        'brigade',
        'triage',
        'poste-control',
        'poste-controle',
      ].includes(role);
    const userRegion = String((req.user as any)?.region || '');
    const userDepartement = String((req.user as any)?.departement || (req.user as any)?.zone || '');

    // Construire le WHERE (mode 'associate' / guide : permis, téléphone normalisé, CNI - sans recherche par nom)
    const searchMode = String(req.query.mode || '').trim().toLowerCase();
    const isAssociateSearch = searchMode === 'associate' || isGuideCaller;
    const likePattern = `%${q}%`;
    const digitsOnly = q.replace(/\D+/g, '');
    const phoneDigitsSql = digitsOnly.length >= 4
      ? sql`OR REGEXP_REPLACE(COALESCE(CAST(h.phone AS TEXT), ''), '[^0-9]+', '', 'g') LIKE ${`%${digitsOnly}%`}`
      : sql``;
    const baseWhereSql = Number.isFinite(explicitHunterId) && explicitHunterId > 0
      ? sql`h.id = ${Math.trunc(explicitHunterId)}`
      : isAssociateSearch
      ? sql`(
          h.id_number ILIKE ${likePattern} OR
          CAST(h.phone AS TEXT) ILIKE ${likePattern} ${phoneDigitsSql} OR
          p.permit_number ILIKE ${likePattern}
        )`
      : sql`(
          h.id_number ILIKE ${likePattern} OR
          h.first_name ILIKE ${likePattern} OR
          h.last_name ILIKE ${likePattern} OR
          CONCAT(COALESCE(h.first_name, ''), ' ', COALESCE(h.last_name, '')) ILIKE ${likePattern} OR
          CONCAT(COALESCE(h.last_name, ''), ' ', COALESCE(h.first_name, '')) ILIKE ${likePattern} OR
          CAST(h.phone AS TEXT) ILIKE ${likePattern} ${phoneDigitsSql} OR
          p.permit_number ILIKE ${likePattern}
        )`;

    let scopeFilterSql = sql``;
    if (!hasNationalSearchAccess && role) {
      if (userRegion) {
        scopeFilterSql = sql` AND (h.region IS NOT NULL AND lower(h.region) = lower(${userRegion}))`;
      } else if (userDepartement) {
        scopeFilterSql = sql` AND (h.departement IS NOT NULL AND lower(h.departement) = lower(${userDepartement}))`;
      }
    }

    // Recherche: idNumber, nom/prénom, phone, et numéro de permis avec méta permis pour l'UI d'association
    const rows = await db.execute(sql`
      SELECT DISTINCT ON (h.id)
        h.*,
        lp.permit_number AS "permit_number",
        lp.permit_status AS "permit_status",
        COALESCE(lp.has_active_permit, FALSE) AS "has_active_permit"
      FROM hunters h
      LEFT JOIN permits p ON p.hunter_id = h.id
      LEFT JOIN LATERAL (
        SELECT
          p2.permit_number,
          p2.status AS permit_status,
          EXISTS (
            SELECT 1 FROM permits pa
            WHERE pa.hunter_id = h.id
              AND pa.status = 'active'
              AND pa.expiry_date >= CURRENT_DATE
              AND COALESCE(
                NULLIF((pa.metadata::jsonb)->>'renewalCount', '')::int,
                CASE
                  WHEN jsonb_typeof(COALESCE(pa.metadata::jsonb, '{}'::jsonb)->'renewals') = 'array'
                    THEN jsonb_array_length((COALESCE(pa.metadata::jsonb, '{}'::jsonb))->'renewals')
                  ELSE 0
                END,
                0
              ) < 2
          ) AS has_active_permit
        FROM permits p2
        WHERE p2.hunter_id = h.id
        ORDER BY (CASE WHEN p2.status = 'active' THEN 0 ELSE 1 END), p2.expiry_date DESC NULLS LAST, p2.id DESC
        LIMIT 1
      ) lp ON TRUE
      WHERE ${baseWhereSql}${scopeFilterSql}
      ORDER BY h.id, h.created_at DESC
      LIMIT 25
    `);
    const mapped = Array.isArray(rows)
      ? (rows as any[]).map((r) => {
          const item: any = {
            ...mapHunterToApi(r),
            permitNumber: r.permit_number ?? null,
            permitStatus: r.permit_status ?? null,
            hasActivePermit: Boolean(r.has_active_permit),
          };
          if (isGuideCaller) {
            delete item.idNumber;
          }
          return item;
        })
      : [];
    const withMeta = await attachRegisteredBy(mapped);
    res.json(withMeta);
  } catch (error) {
    console.error('Erreur lors de la recherche de chasseurs:', error);
    res.status(500).json({ message: 'Échec de la recherche de chasseurs' });
  }
});



// Normalise le type d'arme venant du frontend pour correspondre à l'énum Prisma
function normalizeWeaponType(input: any): string | null {
  if (!input) return null;
  const raw = String(input).trim().toLowerCase();
  // Remplacer espaces/traits/accents par snake_case simple ASCII
  const ascii = raw
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  // Mapping explicite des valeurs attendues
  const map: Record<string, string> = {
    fusil: 'fusil',
    carabine: 'carabine',
    arbalete: 'arbalete',
    arc: 'arc',
    // DB enum uses hyphen: 'lance-pierre'
    lance_pierre: 'lance-pierre',
    autre: 'autre',
  };
  return map[ascii] ?? ascii;
}

// Schéma pour la création d'un chasseur, incluant un userId optionnel
const createHunterWithUserSchema = baseHunterSchema.extend({
  userId: z.number().optional(),
});

// Mapping helper: API camelCase -> DB snake_case
function mapHunterToDb(data: any) {
  return {
    last_name: data.lastName,
    first_name: data.firstName,
    date_of_birth: typeof data.dateOfBirth === 'string' ? new Date(data.dateOfBirth) : data.dateOfBirth,
    id_number: data.idNumber,
    phone: data.phone ?? null,
    address: data.address ?? '',
    experience: data.experience ?? 0,
    profession: data.profession ?? '',
    category: data.category ?? '',
    pays: data.pays ?? null,
    nationality: data.nationality ?? null,
    region: data.region ?? null,
    departement: data.departement ?? null,
    // Cast to Prisma enum type to satisfy TS; normalization aligns with allowed values
    weapon_type: normalizeWeaponType(data.weaponType) as any,
    weapon_brand: data.weaponBrand ?? null,
    weapon_reference: data.weaponReference ?? null,
    weapon_caliber: data.weaponCaliber ?? null,
    weapon_other_details: data.weaponOtherDetails ?? null,
    is_minor: data.isMinor ?? false,
  };
}

// Mapping helper: DB snake_case -> API camelCase expected by frontend
function mapHunterToApi(h: any) {
  if (!h) return h;
  return {
    id: h.id,
    lastName: h.last_name ?? '',
    firstName: h.first_name ?? '',
    dateOfBirth: h.date_of_birth ? new Date(h.date_of_birth).toISOString() : null,
    idNumber: h.id_number ?? '',
    phone: h.phone ?? null,
    address: h.address ?? '',
    experience: h.experience ?? 0,
    profession: h.profession ?? '',
    category: h.category ?? '',
    pays: h.pays ?? null,
    nationality: h.nationality ?? null,
    region: h.region ?? null,
    departement: h.departement ?? null,
    createdByUserId: h.created_by_user_id ?? null,
    createdByRoleSnapshot: h.created_by_role_snapshot ?? null,
    createdByRegionSnapshot: h.created_by_region_snapshot ?? null,
    createdByDepartementSnapshot: h.created_by_departement_snapshot ?? null,
    weaponType: h.weapon_type ?? null,
    weaponBrand: h.weapon_brand ?? null,
    weaponReference: h.weapon_reference ?? null,
    weaponCaliber: h.weapon_caliber ?? null,
    weaponOtherDetails: h.weapon_other_details ?? null,
    isMinor: Boolean(h.is_minor),
    isActive: Boolean(h.is_active),
    createdAt: h.created_at ? new Date(h.created_at).toISOString() : undefined,
  };
}

async function attachRegisteredBy(hunters: any[]) {
  if (!Array.isArray(hunters) || hunters.length === 0) return hunters;

  const formatCreatorLabel = (role: string, region: string, departement: string): string => {
    if (role === 'sub_agent' || role === 'agent_secteur' || role === 'sous_secteur' || role === 'brigade' || role === 'triage' || role === 'poste_control' || role === 'poste_controle') {
      let label = `Secteur ${departement || '-'}`;
      if (region) label += ` / ${region}`;
      return label;
    }
    if (role === 'agent') {
      return `IREF ${region || '-'}`;
    }
    if (role === 'admin' || role === 'super_admin' || role === 'superadmin') {
      return 'Admin';
    }
    return '';
  };

  // Identifier les fiches sans snapshot complet pour les enrichir via history + users (sans rien perdre sur les anciens dossiers)
  const missingSnapshotIds = hunters
    .filter((h) => {
      const hasRole = Boolean(h?.createdByRoleSnapshot || h?.created_by_role_snapshot);
      const hasReg = Boolean(h?.createdByRegionSnapshot || h?.created_by_region_snapshot);
      return !hasRole && !hasReg;
    })
    .map((h) => Number(h?.id))
    .filter((id) => Number.isFinite(id));

  const fallbackMetaByHunterId = new Map<
    number,
    { userId: number | null; role: string; region: string; departement: string }
  >();

  if (missingSnapshotIds.length > 0) {
    const creatorRows: any[] = await db.execute(sql`
      SELECT DISTINCT ON (hi.entity_id)
        hi.entity_id AS "hunterId",
        hi.user_id AS "userId",
        u.role AS "role",
        u.region AS "region",
        u.departement AS "departement"
      FROM history hi
      LEFT JOIN users u ON u.id = hi.user_id
      WHERE hi.entity_type = 'hunter'
        AND hi.operation = 'create_hunter'
        AND hi.entity_id IN (${sql.join(missingSnapshotIds.map((id) => sql`${id}`), sql`, `)})
      ORDER BY hi.entity_id, hi.created_at DESC
    `);
    for (const r of creatorRows || []) {
      const hunterId = Number((r as any).hunterId);
      if (!Number.isFinite(hunterId)) continue;
      fallbackMetaByHunterId.set(hunterId, {
        userId: (r as any).userId != null ? Number((r as any).userId) : null,
        role: normalizeRole(String((r as any).role || '')) || '',
        region: String((r as any).region || '').trim(),
        departement: String((r as any).departement || '').trim(),
      });
    }
  }

  return hunters.map((h) => {
    const fallback = fallbackMetaByHunterId.get(Number(h?.id));
    const role =
      normalizeRole(String(h?.createdByRoleSnapshot ?? h?.created_by_role_snapshot ?? '')) ||
      fallback?.role ||
      '';
    const region =
      String(h?.createdByRegionSnapshot ?? h?.created_by_region_snapshot ?? '').trim() ||
      fallback?.region ||
      '';
    const departement =
      String(h?.createdByDepartementSnapshot ?? h?.created_by_departement_snapshot ?? '').trim() ||
      fallback?.departement ||
      '';
    const label = formatCreatorLabel(role, region, departement);

    return {
      ...h,
      createdByUserId: h?.createdByUserId ?? h?.created_by_user_id ?? fallback?.userId ?? null,
      registeredBy: label || null,
      registrationRegion: region || null,
      registrationDepartement: departement || null,
    };
  });
}

// Récupérer tous les chasseurs (pagination optionnelle ?limit=&offset=)
router.get('/', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const currentUser: any = req.user as any;
    const roleRaw: string | undefined = currentUser?.role;
    const role = normalizeRole(roleRaw);
    const userId: number | undefined = currentUser?.id;
    const region: string = String(currentUser?.region || '');
    const createdByMe = String(req.query.createdByMe || '').toLowerCase() === 'true';
    const pagination = parsePaginationParams(req.query, { defaultLimit: null, maxLimit: 1000 });
    const limitClauseSql = pagination.limit !== null
      ? sql`LIMIT ${pagination.limit} OFFSET ${pagination.offset}`
      : sql``;

    // Admin: retourne tout (ou page demandée)
    if (role === 'admin') {
      const allList = await storage.getAllHunters();
      const list = pagination.limit !== null
        ? allList.slice(pagination.offset, pagination.offset + pagination.limit)
        : allList;
      const withMeta = await attachRegisteredBy(list as any);
      setPaginationHeaders(res, pagination, withMeta.length);
      return res.json(withMeta);
    }

    const operationalAgentRoles = new Set([
      'agent',
      'sub_agent',
      'agent_secteur',
      'sous_secteur',
      'brigade',
      'triage',
      'poste_control',
      'poste_controle',
    ]);

    // Affichage des chasseurs enregistrés par l'agent connecté (tous rôles d'agents)
    if (role && operationalAgentRoles.has(role) && createdByMe && userId) {
      const rows = await db.execute(sql`
        SELECT h.*
        FROM hunters h
        WHERE h.created_by_user_id = ${Number(userId)}
          OR h.id IN (
            SELECT entity_id
            FROM history
            WHERE entity_type = 'hunter'
              AND operation = 'create_hunter'
              AND user_id = ${Number(userId)}
          )
        ORDER BY h.created_at DESC
        ${limitClauseSql}
      `);
      // Uniformiser le format de réponse côté API (camelCase)
      const mapped = Array.isArray(rows) ? (rows as any[]).map(mapHunterToApi) : [];
      const withMeta = await attachRegisteredBy(mapped as any);
      setPaginationHeaders(res, pagination, withMeta.length);
      return res.json(withMeta);
    }

    // Agent ou Sub-agent (comportement par défaut préservé pour Permis / Demandes)
    if (role && operationalAgentRoles.has(role)) {
      const rows = await db.execute(sql`
        SELECT h.*
        FROM hunters h
        WHERE (
          h.region IS NOT NULL AND lower(h.region) = lower(${region})
        )
        OR h.id IN (
          SELECT hi.entity_id
          FROM history hi
          INNER JOIN users u ON u.id = hi.user_id
          WHERE hi.entity_type = 'hunter'
            AND hi.operation = 'create_hunter'
            AND u.region IS NOT NULL
            AND lower(u.region) = lower(${region})
        )
        ORDER BY h.created_at DESC
        ${limitClauseSql}
      `);
      const mapped = Array.isArray(rows) ? (rows as any[]).map(mapHunterToApi) : [];
      const withMeta = await attachRegisteredBy(mapped as any);
      setPaginationHeaders(res, pagination, withMeta.length);
      return res.json(withMeta);
    }

    return res.json([]);
  } catch (error) {
    console.error("Erreur lors de la récupération des chasseurs:", error);
    res.status(500).json({ message: "Échec de la récupération des chasseurs" });
  }
});

// Récupérer les chasseurs éligibles pour création de permis (demandes approuvées + chasseurs sans permis en mode simplifié actif)
router.get('/eligible-for-permit', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const simplifiedEnabled = await getHunterSimplifiedCreationEnabled().catch(() => false);
    const reqUser = (req as any).user || {};
    const roleNorm = normalizeRole(reqUser?.role);
    const isAdminOrSuper = Boolean(reqUser?.isSuperAdmin) || roleNorm === 'admin' || roleNorm === 'superadmin' || roleNorm === 'super_admin';

    if (simplifiedEnabled) {
      const regionFilter = !isAdminOrSuper && reqUser?.region ? String(reqUser.region).trim() : null;
      const eligibleHunters = regionFilter
        ? await pg.query(
            `SELECT DISTINCT
               h.id,
               h.first_name AS "firstName",
               h.last_name AS "lastName",
               h.id_number AS "idNumber",
               h.category,
               h.phone,
               h.region,
               h.date_of_birth AS "dateOfBirth"
             FROM hunters h
             LEFT JOIN permit_requests pr ON h.id = pr.hunter_id AND pr.status = 'approved'
             WHERE NOT EXISTS (SELECT 1 FROM permits p WHERE p.hunter_id = h.id)
               AND (
                 pr.id IS NOT NULL
                 OR h.region IS NULL
                 OR TRIM(h.region) = ''
                 OR LOWER(TRIM(h.region)) = LOWER($1)
                 OR h.id_number LIKE 'TEMP-%'
               )
             ORDER BY h.last_name, h.first_name`,
            [regionFilter]
          )
        : await pg.query(
            `SELECT DISTINCT
               h.id,
               h.first_name AS "firstName",
               h.last_name AS "lastName",
               h.id_number AS "idNumber",
               h.category,
               h.phone,
               h.region,
               h.date_of_birth AS "dateOfBirth"
             FROM hunters h
             WHERE NOT EXISTS (SELECT 1 FROM permits p WHERE p.hunter_id = h.id)
             ORDER BY h.last_name, h.first_name`
          );
      return res.json(eligibleHunters.rows || []);
    }

    const eligibleHunters = await db.execute(sql.raw(
      `SELECT DISTINCT
         h.id,
         h.first_name AS "firstName",
         h.last_name AS "lastName",
         h.id_number AS "idNumber",
         h.category,
         h.phone,
         h.region,
         h.date_of_birth AS "dateOfBirth"
       FROM hunters h
       INNER JOIN permit_requests pr ON h.id = pr.hunter_id
       WHERE pr.status = 'approved'
         AND NOT EXISTS (
           SELECT 1 FROM permits p WHERE p.hunter_id = h.id
         )
       ORDER BY h.last_name, h.first_name`
    ));
    res.json(eligibleHunters as any);
  } catch (error) {
    console.error("Erreur lors de la récupération des chasseurs éligibles:", error);
    res.status(500).json({ message: "Échec de la récupération des chasseurs éligibles" });
  }
});

// Créer un nouveau chasseur (auth requis) avec contrôle de périmètre (région/département)
router.post('/', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const validatedBody = createHunterWithUserSchema.parse(req.body);
    const { userId, ...hunterData } = validatedBody;
    const effectiveUserId = userId ?? (req.user?.id as number | undefined);

    // Enforcer le périmètre selon le rôle
    const role = normalizeRole((req.user as any)?.role as string | undefined);
    const isSuperAdmin = Boolean((req.user as any)?.isSuperAdmin);
    const isOperationalAgentOrAdmin =
      isSuperAdmin ||
      [
        'admin',
        'superadmin',
        'super_admin',
        'agent',
        'sub_agent',
        'agent_secteur',
        'sous_secteur',
        'brigade',
        'triage',
        'poste_control',
        'poste_controle',
      ].includes(String(role || '').toLowerCase());
    const simplifiedEnabled = isOperationalAgentOrAdmin
      ? await getHunterSimplifiedCreationEnabled()
      : false;

    // Construire une copie mutable
    const scopedHunterData: Record<string, any> = { ...hunterData };
    // Compat: si le frontend envoie 'zone', le mapper vers 'departement'
    if (!scopedHunterData.departement && typeof (req.body as any)?.zone === 'string' && (req.body as any).zone.trim() !== '') {
      scopedHunterData.departement = (req.body as any).zone;
    }
    // S'assurer que dateOfBirth transite bien même si côté client envoie une string
    if ((req.body as any)?.dateOfBirth && scopedHunterData.dateOfBirth === undefined) {
      scopedHunterData.dateOfBirth = (req.body as any).dateOfBirth;
    }

    const rawDob = scopedHunterData.dateOfBirth;
    const hasValidDob =
      rawDob instanceof Date
        ? !Number.isNaN(rawDob.getTime())
        : typeof rawDob === 'string' && rawDob.trim().length > 0 && !Number.isNaN(Date.parse(rawDob));

    if (simplifiedEnabled) {
      const phoneDigits = String(scopedHunterData.phone || '').replace(/[^0-9]/g, '');
      if (phoneDigits.length < 6) {
        return res.status(400).json({
          message: 'Le numéro de téléphone est obligatoire (minimum 6 chiffres) en mode simplifié.',
          field: 'phone',
        });
      }
      const paysVal = String(scopedHunterData.pays || '').trim();
      const natVal = String(scopedHunterData.nationality || '').trim();
      if (!paysVal && !natVal) {
        return res.status(400).json({
          message: 'Le pays ou la nationalité est obligatoire en mode simplifié.',
          field: 'pays',
        });
      }
      if (!paysVal && natVal) {
        scopedHunterData.pays = natVal;
      }
      if (!natVal && paysVal) {
        scopedHunterData.nationality = paysVal;
      }

      if (!hasValidDob) {
        scopedHunterData.dateOfBirth = '1900-01-01';
        scopedHunterData.isMinor = false;
      }
      const rawIdTrim = typeof scopedHunterData.idNumber === 'string' ? scopedHunterData.idNumber.trim() : '';
      if (!rawIdTrim) {
        scopedHunterData.idNumber = `TEMP-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      }
      if (scopedHunterData.address === undefined || scopedHunterData.address === null) {
        scopedHunterData.address = '';
      }
      if (scopedHunterData.profession === undefined || scopedHunterData.profession === null) {
        scopedHunterData.profession = '';
      }
      const expNum = Number(scopedHunterData.experience);
      scopedHunterData.experience = Number.isFinite(expNum) && expNum >= 0 ? expNum : 0;
      if (!scopedHunterData.category || String(scopedHunterData.category).trim() === '') {
        const paysNorm = String(scopedHunterData.pays || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        scopedHunterData.category = paysNorm.includes('senegal') ? 'resident' : 'touristique';
      }
      if (!scopedHunterData.region && (req.user as any)?.region) {
        scopedHunterData.region = String((req.user as any).region);
      }
      if (!scopedHunterData.departement && (req.user as any)?.departement) {
        scopedHunterData.departement = String((req.user as any).departement);
      }
    } else if (!hasValidDob) {
      return res.status(400).json({
        message: 'La date de naissance est requise.',
        field: 'dateOfBirth',
      });
    }

    // Politique mise à jour: les agents régionaux et agents de secteur peuvent créer
    // des chasseurs sur l'ensemble du territoire (liste nationale), sans restriction de région.
    // On ne force plus la région ni ne bloque si différente de celle de l'utilisateur.

    // Unicité par numéro de pièce d'identité (idNumber) pour éviter les doublons de compte chasseur
    try {
      const rawId = scopedHunterData.idNumber ?? (req.body as any)?.idNumber;
      const idNum = typeof rawId === 'string' ? rawId.trim() : '';
      if (idNum) {
        const exists = await db.execute(sql`
          SELECT 1 FROM hunters WHERE id_number = ${idNum} LIMIT 1
        `);
        if (Array.isArray(exists) && exists.length > 0) {
          return res.status(409).json({
            message: "Un chasseur avec ce numéro de pièce d'identité existe déjà.",
            code: 'HUNTER_ID_NUMBER_DUPLICATE',
          });
        }
      }
    } catch (_) { /* fallback sur contrainte DB s'il y en a */ }

    // Adapter les champs pour le storage (camelCase)
    const storageData: any = {
      ...scopedHunterData,
      // Normaliser le type d'arme pour coller à l'enum
      weaponType: normalizeWeaponType((scopedHunterData as any).weaponType) as any,
      // Robust creator tracking (FK + snapshots)
      createdByUserId: (req.user as any)?.id ?? null,
      createdByRoleSnapshot: String((req.user as any)?.role ?? ''),
      createdByRegionSnapshot: ((req.user as any)?.region ?? null) ? String((req.user as any)?.region) : null,
      createdByDepartementSnapshot: ((req.user as any)?.departement ?? null) ? String((req.user as any)?.departement) : null,
    };

    // Create hunter via Drizzle storage
    const created = await storage.createHunter(storageData as any);

    let generatedCredentials = null;

    if (effectiveUserId && effectiveUserId !== req.user?.id) {
      try {
        await storage.assignHunterToUser(effectiveUserId, created.id);
      } catch (e) {
        console.warn(`Association utilisateur ${effectiveUserId} -> chasseur ${created.id} a échoué:`, e);
      }
    } else {
      // Auto-generate user account for the hunter
      try {
        const requestedUsername =
          typeof (req.body as any)?.username === 'string'
            ? (req.body as any).username.trim().replace(/\s+/g, '')
            : '';
        const phoneDigits = String((scopedHunterData as any).phone || '').replace(/[^0-9]/g, '');
        const idNumberStr = String((scopedHunterData as any).idNumber || '').trim().replace(/\s+/g, '');
        const generatedUsername =
          requestedUsername || (phoneDigits.length >= 6 ? phoneDigits : idNumberStr);
        const generatedPassword = await getHunterDefaultPassword();
        
        // Generate a random email or clean it up
        const generatedEmail = `${generatedUsername.toLowerCase()}@scodi.sn`;

        // Check if username already exists just to be safe
        const existingUser = generatedUsername ? await storage.getUserByUsername(generatedUsername) : null;
        if (generatedUsername && !existingUser) {
           const newUser = await storage.createUser({
            publicId: crypto.randomUUID(),
            username: generatedUsername,
            password: generatedPassword,
            email: generatedEmail,
            firstName: String((scopedHunterData as any).firstName || ''),
            lastName: String((scopedHunterData as any).lastName || ''),
            phone: String((scopedHunterData as any).phone || ''),
            role: 'hunter',
            hunterId: created.id,
          });

          // This assigns hunterId AND adds them to the CHASSE domain
          await storage.assignHunterToUser(newUser.id, created.id);

          generatedCredentials = {
            username: generatedUsername,
            password: generatedPassword
          };
        } else {
          console.warn(`[Auto-create User] Username ${generatedUsername} already exists or invalid. Skipping auto-creation.`);
        }
      } catch (err) {
        console.error("Erreur lors de l'auto-génération du compte utilisateur pour le chasseur:", err);
      }
    }

    // Vérifier les règles de délégation d'auto-validation définies par le SuperAdmin
    let autoValidated = false;
    try {
      const { shouldAutoValidateForCreator, validateHunterDossier } = await import('../services/hunterDossierVerification.js');
      const creatorUser: any = req.user || {};
      const shouldValidate = await shouldAutoValidateForCreator(
        {
          id: creatorUser.id ?? null,
          role: creatorUser.role ?? null,
          isSuperAdmin: Boolean(creatorUser.isSuperAdmin),
          region: creatorUser.region ?? null,
          departement: creatorUser.departement ?? null,
          zone: creatorUser.zone ?? null,
        },
        {
          region: (scopedHunterData as any).region ?? null,
          departement: (scopedHunterData as any).departement ?? null,
          zone: (scopedHunterData as any).zone ?? null,
          address: (scopedHunterData as any).address ?? null,
        }
      );
      if (shouldValidate) {
        await validateHunterDossier(
          created.id,
          Number(creatorUser.id || 0),
          'Dossier validé automatiquement selon la délégation SuperAdmin'
        );
        autoValidated = true;
      }
    } catch (autoValErr) {
      console.warn('[POST /api/hunters] Auto-validation check warning:', autoValErr);
    }

    // Ajouter une entrée d'historique
    // Si [isAuthenticated, isAdmin] est ajouté, req.user sera disponible
    const actorId = req.user?.id; // Sera undefined si la route n'est pas protégée
    await storage.createHistory({
      userId: actorId ?? null,
      operation: 'create_hunter',
      entityType: 'hunter',
      entityId: created.id,
      details: `Nouveau chasseur créé (ID ${created.id})${userId ? ` et associé à l'utilisateur ID ${userId}` : ''}`,
    } as any);

    res.status(201).json({
      ...mapHunterToApi(created),
      generatedCredentials
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error("Erreur de validation Zod lors de la création du chasseur:", error.errors);
      return res.status(400).json({ message: "Données invalides", errors: error.errors });
    }
    // Gestion des erreurs Prisma (ex: contraintes uniques)
    const anyErr: any = error;
    if (anyErr && anyErr.code === 'P2002') {
      const target = Array.isArray(anyErr.meta?.target) ? anyErr.meta.target.join(',') : String(anyErr.meta?.target ?? 'unknown');
      console.warn(`Contrainte unique violée lors de la création du chasseur (target: ${target})`);
      // Si l'unicité porte sur id_number, renvoyer un message explicite au client
      if (target.includes('id_number')) {
        return res.status(409).json({
          message: "Ce numéro de pièce d'identité est déjà utilisé par un autre chasseur.",
          field: 'idNumber',
          code: 'HUNTER_ID_NUMBER_DUPLICATE',
        });
      }
      return res.status(409).json({
        message: "Contrainte d'unicité violée lors de la création du chasseur.",
        target,
        code: 'PRISMA_P2002',
      });
    }
    console.error("Erreur lors de la création du chasseur:", error);
    // S'assurer que l'erreur est sérialisable ou envoyer un message générique
    const errorMessage = error instanceof Error ? error.message : "Une erreur interne est survenue.";
    res.status(500).json({ message: "Échec de la création du chasseur", error: errorMessage });
  }
});

// Mettre à jour un chasseur existant
router.put('/:id', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const hunterId = Number(req.params.id);
    if (isNaN(hunterId)) {
      return res.status(400).json({ message: "ID du chasseur invalide" });
    }
    // Normaliser: convertir les chaînes vides en undefined pour une mise à jour partielle propre
    const rawBody: any = req.body || {};
    const preSanitized: Record<string, any> = {};
    for (const [k, v] of Object.entries(rawBody)) {
      // Garder null explicite pour permettre la mise à jour de champs optionnels
      if (v === "" && k !== 'departement' && k !== 'zone') continue; // ignorer les champs vides sauf departement/zone
      preSanitized[k] = v;
    }

    // Compat: si le frontend envoie 'zone', le mapper vers 'departement' (aligné sur POST)
    // Accepter aussi les valeurs vides pour permettre la mise à jour
    if ('zone' in rawBody && !preSanitized.departement) {
      preSanitized.departement = rawBody.zone || null;
    }

    // Valider les données après normalisation
    const validatedData = baseHunterSchema.partial().parse(preSanitized);
    // Normaliser weaponType si fourni
    const storageUpdate: any = {
      ...validatedData,
    };
    if ((validatedData as any).weaponType !== undefined) {
      storageUpdate.weaponType = normalizeWeaponType((validatedData as any).weaponType) as any;
    }
    // Normaliser la date de naissance si fournie (colonne DATE)
    if ((validatedData as any).dateOfBirth !== undefined) {
      const dob: any = (validatedData as any).dateOfBirth;
      if (dob instanceof Date) {
        storageUpdate.dateOfBirth = dob.toISOString().split('T')[0];
      } else if (typeof dob === 'string') {
        storageUpdate.dateOfBirth = dob.includes('T') ? dob.split('T')[0] : dob;
      }
    }
    // Éviter d'écrire NULL dans des colonnes NON NULL de la DB
    const nonNullableKeys: Array<keyof typeof storageUpdate> = [
      'lastName',
      'firstName',
      'dateOfBirth',
      'idNumber',
      'address',
      'experience',
      'profession',
      'category',
    ] as any;
    for (const k of nonNullableKeys) {
      if (k in storageUpdate && storageUpdate[k as any] === null) {
        delete storageUpdate[k as any];
      }
    }
    // Dernière passe: ne pas envoyer des chaînes vides en DB
    for (const [k, v] of Object.entries(storageUpdate)) {
      if (v === "") delete (storageUpdate as any)[k];
    }

    // Vérification optimiste de la version (si fournie par le client)
    const versionCheck = extractExpectedVersion(req);
    if (!versionCheck.ok) {
      return res.status(400).json({ code: 'INVALID_EXPECTED_VERSION', message: versionCheck.message });
    }

    const updateResult = await (storage as any).updateHunterWithVersion(
      hunterId,
      storageUpdate as any,
      versionCheck.expectedVersion
    );

    if (updateResult.status === 'not_found') {
      return res.status(404).json({ message: "Chasseur non trouvé" });
    }
    if (updateResult.status === 'conflict') {
      return sendVersionConflict(res, {
        entity: 'hunter',
        id: hunterId,
        expectedVersion: versionCheck.expectedVersion!,
        currentVersion: Number((updateResult.currentHunter as any)?.version ?? 1),
        serverRecord: mapHunterToApi(updateResult.currentHunter),
      });
    }

    const updatedHunter = updateResult.hunter;
    if ((updatedHunter as any)?.version !== undefined) {
      res.setHeader('ETag', `"${(updatedHunter as any).version}"`);
    }

    // Ajouter une entrée d'historique
    await storage.createHistory({
      userId: req.user?.id ?? null,
      operation: 'update',
      entityType: 'hunter',
      entityId: hunterId,
      details: `Mise à jour du chasseur ID ${hunterId}`,
    } as any);

    res.json(mapHunterToApi(updatedHunter));
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error("Erreur de validation Zod lors de la mise à jour du chasseur:", error.errors);
      return res.status(400).json({ message: "Données invalides", errors: error.errors });
    }
    console.error("Erreur lors de la mise à jour du chasseur:", error);
    res.status(400).json({ message: "Échec de la mise à jour du chasseur" });
  }
});

// Activer le profil d'un chasseur
router.put('/:id/activate', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const hunterId = Number(req.params.id);
    if (isNaN(hunterId)) {
      return res.status(400).json({ message: "ID du chasseur invalide" });
    }
    // Charger l'état actuel du chasseur
    const row = await db.execute(sql`SELECT id, is_active AS "isActive" FROM hunters WHERE id = ${hunterId} LIMIT 1`);
    const current = Array.isArray(row) ? (row as any[])[0] : undefined;
    if (!current) {
      return res.status(404).json({ message: "Chasseur non trouvé" });
    }

    // Si le chasseur est suspendu (isActive = false), appliquer les règles strictes de réactivation
    if (!current.isActive) {
      try {
        // Dernier acteur ayant suspendu le profil
        const hist: any[] = await db.execute(sql`
          SELECT user_id AS "userId" FROM history
          WHERE entity_type = 'hunter' AND entity_id = ${hunterId} AND operation IN ('suspend_profile','suspend')
          ORDER BY created_at DESC
          LIMIT 1
        `);
        const suspenderId: number | null = (Array.isArray(hist) && hist[0] && hist[0].userId) ? Number(hist[0].userId) : null;

        const actor = req.user as any;
        const actorId = Number(actor?.id);
        const actorRole = String(actor?.role || '');
        const actorRegion = String((actor as any)?.region || '');

        // Si admin: autorisé
        const isAdmin = actorRole === 'admin';
        // Si c'est l'agent qui a suspendu: autorisé
        const isSuspender = suspenderId !== null && actorId === suspenderId;
        // Si agent régional de l'agent qui a suspendu: autorisé
        let isRegionalOfSuspender = false;
        if (suspenderId && actorRole === 'agent' && actorRegion) {
          const suspRows = await db.execute(sql`SELECT region FROM users WHERE id = ${suspenderId} LIMIT 1`);
          const suspRegion = Array.isArray(suspRows) && suspRows[0] ? String((suspRows[0] as any).region || '') : '';
          if (suspRegion && actorRegion && suspRegion.toLowerCase() === actorRegion.toLowerCase()) {
            isRegionalOfSuspender = true;
          }
        }

        if (!(isAdmin || isSuspender || isRegionalOfSuspender)) {
          return res.status(403).json({
            message: "Réactivation refusée: seuls l'administrateur, l'agent ayant suspendu, ou l'agent régional de cet agent peuvent réactiver ce chasseur."
          });
        }
      } catch (e) {
        // En cas d'échec de lecture de l'historique, par sécurité, bloquer pour non-admin
        const actor = req.user as any;
        if (actor?.role !== 'admin') {
          return res.status(403).json({ message: "Réactivation refusée (historique indisponible)" });
        }
      }
    }

    const versionCheck = extractExpectedVersion(req);
    if (!versionCheck.ok) {
      return res.status(400).json({ code: 'INVALID_EXPECTED_VERSION', message: versionCheck.message });
    }

    const activateResult = await (storage as any).activateHunterProfileWithVersion(
      hunterId,
      versionCheck.expectedVersion
    );

    if (activateResult.status === 'not_found') {
      return res.status(404).json({ message: "Chasseur non trouvé ou échec de l'activation" });
    }
    if (activateResult.status === 'conflict') {
      return sendVersionConflict(res, {
        entity: 'hunter',
        id: hunterId,
        expectedVersion: versionCheck.expectedVersion!,
        currentVersion: Number((activateResult.currentHunter as any)?.version ?? 1),
        serverRecord: mapHunterToApi(activateResult.currentHunter),
      });
    }

    const activatedHunter = activateResult.hunter;
    if ((activatedHunter as any)?.version !== undefined) {
      res.setHeader('ETag', `"${(activatedHunter as any).version}"`);
    }

    // Mettre à jour tous les permis du chasseur => Actif
    const permitsActivated = await db.execute(sql`
      UPDATE permits SET status = 'active' WHERE hunter_id = ${hunterId}
    `);

    // Ajouter une entrée d'historique
    await storage.createHistory({
      userId: req.user?.id ?? null,
      operation: 'activate_profile',
      entityType: 'hunter',
      entityId: hunterId,
      details: `Profil du chasseur ID ${hunterId} activé; permis réactivés`,
    } as any);

    res.json(mapHunterToApi(activatedHunter));
  } catch (error) {
    console.error("Erreur lors de l'activation du profil du chasseur:", error);
    res.status(500).json({ message: "Échec de l'activation du profil du chasseur" });
  }
});

// Suspendre/Désactiver le profil d'un chasseur
router.put('/:id/suspend', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const hunterId = Number(req.params.id);
    if (isNaN(hunterId)) {
      return res.status(400).json({ message: "ID du chasseur invalide" });
    }

    const actor = req.user as any;
    const role = normalizeRole(String(actor?.role || ''));
    const actorRegion = String(actor?.region || '');
    const actorDepartement = String(actor?.departement || actor?.zone || '');

    if (!role || !['admin', 'agent', 'sub_agent'].includes(role)) {
      return res.status(403).json({ message: "Accès refusé" });
    }

    if (role !== 'admin') {
      const rows: any[] = await db.execute(sql`SELECT region, departement FROM hunters WHERE id = ${hunterId} LIMIT 1`);
      const hunterRegion = rows && rows[0] ? String((rows[0] as any).region || '') : '';
      const hunterDepartement = rows && rows[0] ? String((rows[0] as any).departement || '') : '';
      if (!rows || rows.length === 0) {
        return res.status(404).json({ message: "Chasseur non trouvé" });
      }

      if (role === 'agent') {
        if (!actorRegion || !hunterRegion || hunterRegion.toLowerCase() !== actorRegion.toLowerCase()) {
          return res.status(403).json({ message: "Accès refusé" });
        }
      }

      if (role === 'sub_agent') {
        if (!actorDepartement || !hunterDepartement || hunterDepartement.toLowerCase() !== actorDepartement.toLowerCase()) {
          return res.status(403).json({ message: "Accès refusé" });
        }
      }
    }

    const versionCheck = extractExpectedVersion(req);
    if (!versionCheck.ok) {
      return res.status(400).json({ code: 'INVALID_EXPECTED_VERSION', message: versionCheck.message });
    }

    const suspendResult = await (storage as any).suspendHunterWithVersion(
      hunterId,
      versionCheck.expectedVersion
    );

    if (suspendResult.status === 'not_found') {
      return res.status(404).json({ message: "Chasseur non trouvé ou échec de la suspension" });
    }
    if (suspendResult.status === 'conflict') {
      return sendVersionConflict(res, {
        entity: 'hunter',
        id: hunterId,
        expectedVersion: versionCheck.expectedVersion!,
        currentVersion: Number((suspendResult.currentHunter as any)?.version ?? 1),
        serverRecord: mapHunterToApi(suspendResult.currentHunter),
      });
    }

    const suspendedHunter = suspendResult.hunter;
    if ((suspendedHunter as any)?.version !== undefined) {
      res.setHeader('ETag', `"${(suspendedHunter as any).version}"`);
    }

    // Mettre à jour tous les permis du chasseur => Suspendu
    await db.execute(sql`
      UPDATE permits SET status = 'suspended' WHERE hunter_id = ${hunterId}
    `);

    // Ajouter une entrée d'historique
    await storage.createHistory({
      userId: req.user?.id ?? null,
      operation: 'suspend_profile',
      entityType: 'hunter',
      entityId: hunterId,
      details: `Profil du chasseur ID ${hunterId} suspendu/désactivé`,
    } as any);

    res.json(mapHunterToApi(suspendedHunter));
  } catch (error) {
    console.error("Erreur lors de la suspension du profil du chasseur:", error);
    res.status(500).json({ message: "Échec de la suspension du profil du chasseur" });
  }
});

// Supprimer un chasseur
router.delete('/:id', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const hunterId = Number(req.params.id);
    if (isNaN(hunterId)) {
      return res.status(400).json({ message: "ID du chasseur invalide" });
    }

    const actor = req.user as any;
    const role = normalizeRole(String(actor?.role || ''));
    const actorRegion = String(actor?.region || '');
    const actorDepartement = String(actor?.departement || actor?.zone || '');

    if (!role || !['admin', 'agent', 'sub_agent'].includes(role)) {
      return res.status(403).json({ message: "Accès refusé" });
    }

    if (role !== 'admin') {
      const rows: any[] = await db.execute(sql`SELECT region, departement FROM hunters WHERE id = ${hunterId} LIMIT 1`);
      const hunterRegion = rows && rows[0] ? String((rows[0] as any).region || '') : '';
      const hunterDepartement = rows && rows[0] ? String((rows[0] as any).departement || '') : '';
      if (!rows || rows.length === 0) {
        return res.status(404).json({ message: "Chasseur non trouvé" });
      }

      if (role === 'agent') {
        if (!actorRegion || !hunterRegion || hunterRegion.toLowerCase() !== actorRegion.toLowerCase()) {
          return res.status(403).json({ message: "Accès refusé" });
        }
      }

      if (role === 'sub_agent') {
        if (!actorDepartement || !hunterDepartement || hunterDepartement.toLowerCase() !== actorDepartement.toLowerCase()) {
          return res.status(403).json({ message: "Accès refusé" });
        }
      }
    }

    // Récupérer le paramètre force depuis l'URL
    const force = String(req.query.force).toLowerCase() === 'true';
    console.log(`🔧 Suppression du chasseur ${hunterId}, force=${force}`);

    const ok = await storage.deleteHunter(hunterId, force);
    if (!ok) return res.status(500).json({ message: "Échec de la suppression du chasseur" });

    // Ajouter une entrée d'historique
    try {
      await storage.createHistory({
        userId: req.user?.id ?? null,
        operation: 'delete',
        entityType: 'hunter',
        entityId: hunterId,
        details: `Chasseur supprimé: ID ${hunterId}`,
      } as any);
    } catch (e) {
      console.warn(`[hunters] delete history write failed for hunterId=${hunterId}`, e);
    }

    res.status(200).json({ message: "Chasseur supprimé avec succès" });
  } catch (error) {
    console.error("Erreur lors de la suppression du chasseur:", error);
    res.status(500).json({ message: "Échec de la suppression du chasseur" });
  }
});

// Vérifier l'existence d'un chasseur par ID - Pas d'authentification requise pour l'inscription
router.get('/check-id/:id', async (req: Request, res: Response) => {
  try {
    const idNumber = req.params.id;

    // Vérifier si le chasseur existe par son numéro d'identification
    const hunter = await storage.getHunterByIdNumber(idNumber);

    if (!hunter) {
      return res.json({ exists: false });
    }

    return res.json({ exists: true, hunter });
  } catch (error) {
    console.error("Erreur lors de la vérification de l'ID du chasseur:", error);
    res.status(500).json({ message: "Erreur lors de la vérification de l'ID du chasseur" });
  }
});

// Récupérer les chasseurs par région (endpoint utilisé par le frontend)
router.get('/region/:region', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const region = String(req.params.region);
    const rows = await storage.getHuntersByRegion(region);
    const mapped = Array.isArray(rows) ? (rows as any[]).map(mapHunterToApi) : [];
    return res.json(mapped);
  } catch (error) {
    console.error("Erreur lors de la récupération des chasseurs par région:", error);
    return res.status(500).json({ message: "Échec de la récupération des chasseurs par région" });
  }
});

// Récupérer les chasseurs par département
router.get('/departement/:departement', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const departement = String(req.params.departement);
    const rows = await storage.getHuntersByDepartement(departement);
    const mapped = Array.isArray(rows) ? (rows as any[]).map(mapHunterToApi) : [];
    return res.json(mapped);
  } catch (error) {
    console.error("Erreur lors de la récupération des chasseurs par département:", error);
    return res.status(500).json({ message: "Échec de la récupération des chasseurs par département" });
  }
});

// Récupérer le profil chasseur du user connecté
router.get('/me', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const currentUserId = req.user?.id as number | undefined;
    if (!currentUserId) {
      return res.status(401).json({ message: "Non authentifié" });
    }

    // Charger l'utilisateur pour obtenir son hunterId
    const user = await storage.getUser(currentUserId);
    console.log(`[DEBUG] User ${currentUserId} full data:`, JSON.stringify(user, null, 2));

    // Essayer les deux formats : camelCase et snake_case
    const hunterId = (user as any)?.hunterId || (user as any)?.hunter_id as number | undefined;
    console.log(`[DEBUG] hunterId final:`, hunterId, typeof hunterId);

    if (!hunterId) {
      return res.status(404).json({ message: "Aucun profil chasseur associé" });
    }

    if (isNaN(hunterId) || hunterId <= 0) {
      console.log(`[DEBUG] Invalid hunterId: ${hunterId} (isNaN: ${isNaN(hunterId)}, <= 0: ${hunterId <= 0})`);
      return res.status(400).json({
        message: "ID du chasseur invalide",
        debug: {
          hunterId,
          type: typeof hunterId,
          isNaN: isNaN(hunterId),
          isLessOrEqual0: hunterId <= 0,
          userKeys: user ? Object.keys(user) : 'no user'
        }
      });
    }

    const hunter = await storage.getHunter(hunterId);
    if (!hunter) {
      return res.status(404).json({ message: "Chasseur non trouvé" });
    }

    // storage.getHunter() renvoie déjà en camelCase
    return res.json(hunter);
  } catch (error) {
    console.error("Erreur lors de la récupération du profil chasseur (me):", error);
    return res.status(500).json({ message: "Erreur lors de la récupération du profil chasseur" });
  }
});

// Récupérer les demandes de permis du chasseur connecté
router.get('/me/permit-requests', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const currentUserId = req.user?.id as number | undefined;
    if (!currentUserId) {
      return res.status(401).json({ message: "Non authentifié" });
    }

    const user = await storage.getUser(currentUserId);
    const hunterId = (user as any)?.hunterId || (user as any)?.hunter_id as number | undefined;

    if (!hunterId) {
      return res.json([]);
    }

    const requests = await db
      .select()
      .from(permitRequests)
      .where(eq(permitRequests.hunterId, hunterId))
      .orderBy(desc(permitRequests.createdAt));

    return res.json(requests);
  } catch (error) {
    console.error("Erreur lors de la récupération des demandes de permis (me):", error);
    return res.status(500).json({ message: "Erreur lors de la récupération de vos demandes de permis" });
  }
});

// Récupérer un chasseur par son ID
router.get('/:id', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const hunterId = Number(req.params.id);
    if (isNaN(hunterId)) {
      return res.status(400).json({ message: "ID invalide" });
    }
    const hunter = await storage.getHunter(hunterId);
    if (!hunter) {
      return res.status(404).json({ message: "Chasseur non trouvé" });
    }
    const roleLower = String((req.user as any)?.role || '').toLowerCase();
    const isGuideCaller = roleLower === 'hunting-guide' || roleLower === 'guide';

    // Joindre le numéro de permis principal si disponible
    let permitMeta: { permitNumber: string | null; permitStatus: string | null } = {
      permitNumber: null,
      permitStatus: null,
    };
    try {
      const pRows: any[] = await db.execute(sql`
        SELECT permit_number, status
        FROM permits
        WHERE hunter_id = ${hunterId}
        ORDER BY (CASE WHEN status = 'active' THEN 0 ELSE 1 END), expiry_date DESC NULLS LAST, id DESC
        LIMIT 1
      `);
      if (pRows?.[0]) {
        permitMeta = {
          permitNumber: pRows[0].permit_number ?? null,
          permitStatus: pRows[0].status ?? null,
        };
      }
    } catch {}

    const withMetaList = await attachRegisteredBy([hunter] as any);
    const payload: any = {
      ...((withMetaList && withMetaList[0]) ? withMetaList[0] : hunter),
      ...permitMeta,
    };
    if (isGuideCaller) {
      delete payload.idNumber;
    }
    res.json(payload);
  } catch (error) {
    console.error("Erreur lors de la récupération du chasseur:", error);
    res.status(500).json({ message: "Erreur lors de la récupération du chasseur" });
  }
});

// Récupérer la photo d'un chasseur (depuis hunter_attachments avec support S3/BYTEA/base64)
router.get('/:id/photo', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const rawId = Number(req.params.id);
    if (!Number.isInteger(rawId) || rawId <= 0) {
      return res.status(400).json({ message: "ID invalide" });
    }

    let resolvedHunterId = rawId;
    const hunter = await storage.getHunter(rawId);
    if (!hunter) {
      // Fallback si l'appelant a fourni users.id au lieu de hunters.id
      const userRows: any = await db.execute(
        sql`SELECT hunter_id FROM users WHERE id = ${rawId} AND hunter_id IS NOT NULL LIMIT 1` as any
      );
      const mappedId = Number((Array.isArray(userRows) ? userRows[0] : userRows?.[0])?.hunter_id);
      if (!Number.isInteger(mappedId) || mappedId <= 0) {
        return res.status(404).json({ message: "Chasseur non trouvé" });
      }
      resolvedHunterId = mappedId;
    }

    const attRows: any = await db.execute(
      sql`
        SELECT hunter_photo_data, hunter_photo_mime, hunter_photo_name
        FROM hunter_attachments
        WHERE hunter_id = ${resolvedHunterId}
        LIMIT 1
      ` as any
    );
    const record: any = Array.isArray(attRows) ? attRows[0] : attRows?.[0];
    if (!record || !record.hunter_photo_data) {
      return res.status(404).json({ message: "Photo non disponible" });
    }

    const binary = await resolveStoredBinary(record.hunter_photo_data);
    if (!binary || binary.length === 0) {
      return res.status(404).json({ message: "Photo non disponible" });
    }

    const mime = record.hunter_photo_mime ? String(record.hunter_photo_mime) : 'image/jpeg';
    const safeName = record.hunter_photo_name ? String(record.hunter_photo_name) : `hunter-${resolvedHunterId}.jpg`;
    const hasVersion = typeof req.query.v === 'string' && req.query.v.trim().length > 0;

    return sendCachedBinary(req, res, binary, {
      mime,
      filename: safeName,
      disposition: 'inline',
      etagPrefix: `hunter-photo-${resolvedHunterId}`,
      cacheControl: hasVersion ? 'private, max-age=2592000, immutable' : 'private, no-cache',
    });
  } catch (error) {
    console.error("Erreur lors de la récupération de la photo:", error);
    res.status(500).json({ message: "Erreur lors de la récupération de la photo" });
  }
});

export default router;
