import crypto from 'crypto';
import { pg } from '../db.js';
import { comparePassword, hashPassword } from './passwordHash.js';

function isBcryptHash(value: string): boolean {
  return /^\$2[aby]\$\d{2}\$/.test(value);
}
import { revokeUserActiveSession } from './singleSession.js';
import { disconnectReplacedUserSockets } from './socketAuth.js';
import { bumpUserTokenVersion } from './deviceSecurity.js';
import { storage } from '../storage.js';

let ensureSchemaPromise: Promise<void> | null = null;

/**
 * Ajoute de manière idempotente les colonnes de gestion de demande de suppression,
 * demande de réactivation et anonymisation définitive sur la table `users`.
 */
export async function ensureAccountDeletionSchema(): Promise<void> {
  if (!ensureSchemaPromise) {
    ensureSchemaPromise = (async () => {
      await pg.query(`
        ALTER TABLE users
          ADD COLUMN IF NOT EXISTS deletion_requested_at timestamptz,
          ADD COLUMN IF NOT EXISTS deletion_reason text,
          ADD COLUMN IF NOT EXISTS reactivation_requested_at timestamptz,
          ADD COLUMN IF NOT EXISTS anonymized_at timestamptz
      `);
    })().catch((err) => {
      ensureSchemaPromise = null;
      throw err;
    });
  }
  return ensureSchemaPromise;
}

export interface RegulatoryActivitySummary {
  hasActivity: boolean;
  permits: number;
  permitRequests: number;
  taxes: number;
  prelevements: number;
  infractions: number;
  guideAssociations: number;
  amodiationRecords?: number;
}

async function safeCount(query: string, params: any[]): Promise<number> {
  try {
    const res = await pg.query(query, params);
    return Number(res.rows?.[0]?.cnt || 0);
  } catch {
    return 0;
  }
}

/**
 * Vérifie si un compte Chasseur ou Guide possède au moins une pièce ou activité
 * réglementaire en base (permis, demande, taxe, prélèvement, infraction, association).
 */
export async function checkUserRegulatoryActivity(
  userId: number,
  hunterId?: number | null
): Promise<RegulatoryActivitySummary> {
  let effectiveHunterId = hunterId && Number.isFinite(Number(hunterId)) ? Number(hunterId) : null;
  if (!effectiveHunterId) {
    try {
      const r = await pg.query(`SELECT hunter_id FROM users WHERE id = $1 LIMIT 1`, [userId]);
      if (r.rows?.[0]?.hunter_id) effectiveHunterId = Number(r.rows[0].hunter_id);
    } catch {
      // ignore
    }
  }

  let guideId: number | null = null;
  try {
    const gr = await pg.query(`SELECT id FROM hunting_guides WHERE user_id = $1 LIMIT 1`, [userId]);
    if (gr.rows?.[0]?.id) guideId = Number(gr.rows[0].id);
  } catch {
    // ignore
  }

  let amodiataireId: number | null = null;
  try {
    const ar = await pg.query(`SELECT id FROM amodiataires WHERE user_id = $1 LIMIT 1`, [userId]);
    if (ar.rows?.[0]?.id) amodiataireId = Number(ar.rows[0].id);
  } catch {
    // ignore
  }

  const [permits, permitRequests, taxes, prelevements, infractions, guideAssociations, amodiationRecords] =
    await Promise.all([
      effectiveHunterId
        ? safeCount(`SELECT COUNT(*)::int AS cnt FROM permits WHERE hunter_id = $1`, [effectiveHunterId])
        : Promise.resolve(0),
      effectiveHunterId
        ? safeCount(
            `SELECT COUNT(*)::int AS cnt FROM permit_requests WHERE hunter_id = $1 OR user_id = $2`,
            [effectiveHunterId, userId]
          )
        : safeCount(`SELECT COUNT(*)::int AS cnt FROM permit_requests WHERE user_id = $1`, [userId]),
      effectiveHunterId
        ? safeCount(`SELECT COUNT(*)::int AS cnt FROM taxes WHERE hunter_id = $1`, [effectiveHunterId])
        : Promise.resolve(0),
      effectiveHunterId
        ? safeCount(
            `SELECT COUNT(*)::int AS cnt FROM hunting_activities WHERE hunter_id = $1`,
            [effectiveHunterId]
          )
        : Promise.resolve(0),
      effectiveHunterId
        ? safeCount(`SELECT COUNT(*)::int AS cnt FROM infractions WHERE hunter_id = $1`, [effectiveHunterId])
        : Promise.resolve(0),
      guideId || effectiveHunterId
        ? safeCount(
            `SELECT COUNT(*)::int AS cnt FROM guide_hunter_associations WHERE ($1::int IS NOT NULL AND guide_id = $1) OR ($2::int IS NOT NULL AND hunter_id = $2)`,
            [guideId, effectiveHunterId]
          )
        : Promise.resolve(0),
      amodiataireId
        ? Promise.all([
            safeCount(`SELECT COUNT(*)::int AS cnt FROM zones WHERE amodiataire_id = $1`, [amodiataireId]),
            safeCount(`SELECT COUNT(*)::int AS cnt FROM amodiataire_licences WHERE amodiataire_id = $1`, [amodiataireId]),
            safeCount(`SELECT COUNT(*)::int AS cnt FROM zone_amodiation_payments WHERE amodiataire_id = $1`, [amodiataireId]),
          ]).then(([z, l, p]) => z + l + p)
        : Promise.resolve(0),
    ]);

  const hasActivity =
    permits > 0 ||
    permitRequests > 0 ||
    taxes > 0 ||
    prelevements > 0 ||
    infractions > 0 ||
    guideAssociations > 0 ||
    amodiationRecords > 0;

  return {
    hasActivity,
    permits,
    permitRequests,
    taxes,
    prelevements,
    infractions,
    guideAssociations,
    amodiationRecords,
  };
}

export async function verifyUserPlainPassword(
  storedPassword: string | null | undefined,
  plainPassword: string
): Promise<boolean> {
  if (!storedPassword || !plainPassword) return false;
  if (isBcryptHash(storedPassword)) {
    return comparePassword(plainPassword, storedPassword);
  }
  return plainPassword === storedPassword;
}

export async function verifyActorPasswordById(
  actorUserId: number,
  plainPassword: string
): Promise<boolean> {
  if (!Number.isInteger(actorUserId) || actorUserId <= 0 || !plainPassword.trim()) {
    return false;
  }
  const r = await pg.query(`SELECT password FROM users WHERE id = $1 LIMIT 1`, [actorUserId]);
  const stored = r.rows?.[0]?.password;
  return verifyUserPlainPassword(stored, plainPassword);
}

async function revokeUserAccessEverywhere(
  userId: number,
  io?: any,
  userSockets?: any,
  message = 'Votre compte a été désactivé suite à votre demande de suppression.'
): Promise<void> {
  try {
    // Utiliser bumpUserTokenVersion pour synchroniser PostgreSQL + cache mémoire + Redis (scodi:user_tv:<id>)
    await bumpUserTokenVersion(userId);
  } catch {
    // ignore if unavailable
  }

  try {
    await revokeUserActiveSession(userId);
  } catch {
    // ignore
  }

  try {
    disconnectReplacedUserSockets(io, userSockets, userId, `revoked-del-${Date.now()}`, {
      code: 'ACCOUNT_DELETION_REQUESTED',
      reason: 'account_deletion',
      message,
    });
  } catch {
    // ignore
  }

  try {
    await pg.query(`DELETE FROM fcm_tokens WHERE user_id = $1`, [userId]);
  } catch {
    // ignore if table absent
  }

  try {
    await pg.query(`DELETE FROM push_subscriptions WHERE user_id = $1`, [userId]);
  } catch {
    // ignore if table absent
  }
}

/**
 * Anonymise et clôture définitivement un compte Chasseur ou Guide tout en conservant
 * intacts les permis, taxes, prélèvements, infractions et archives de campagne.
 */
export async function anonymizeAndCloseAccount(params: {
  targetUserId: number;
  actorUserId: number;
  reason?: string | null;
  io?: any;
  userSockets?: any;
}): Promise<{ userId: number; hunterId: number | null }> {
  await ensureAccountDeletionSchema();
  const { targetUserId, actorUserId, reason, io, userSockets } = params;

  const userRes = await pg.query(
    `SELECT id, username, role, hunter_id, is_super_admin, anonymized_at FROM users WHERE id = $1 LIMIT 1`,
    [targetUserId]
  );
  const row = userRes.rows?.[0];
  if (!row) {
    throw Object.assign(new Error('Compte utilisateur introuvable.'), { status: 404 });
  }
  const roleNorm = String(row.role || '').toLowerCase();
  if (row.is_super_admin || !['hunter', 'hunting-guide', 'amodiataire'].includes(roleNorm)) {
    throw Object.assign(
      new Error('La suppression définitive par cette procédure est réservée aux comptes Chasseur, Guide et Amodiataire.'),
      { status: 403 }
    );
  }

  const ts = Date.now().toString(36);
  const anonUsername = `deleted_u${targetUserId}_${ts}`;
  const anonEmail = `deleted_${targetUserId}_${ts}@anonymized.local`;
  const lockedPassword = await hashPassword(crypto.randomBytes(32).toString('hex'), 10);
  const cleanReason =
    typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 500) : null;

  await pg.query(
    `UPDATE users
     SET
       username = $2,
       email = $3,
       password = $4,
       first_name = 'Compte',
       last_name = $5,
       phone = NULL,
       is_active = false,
       active = false,
       deletion_requested_at = COALESCE(deletion_requested_at, NOW()),
       deletion_reason = COALESCE($6, deletion_reason),
       reactivation_requested_at = NULL,
       anonymized_at = NOW()
     WHERE id = $1`,
    [targetUserId, anonUsername, anonEmail, lockedPassword, `Supprimé #${targetUserId}`, cleanReason]
  );

  const hunterId = row.hunter_id ? Number(row.hunter_id) : null;
  if (hunterId) {
    await pg
      .query(
        `UPDATE hunters
         SET
           first_name = 'Compte',
           last_name = $2,
           phone = NULL,
           address = NULL,
           id_number = $3,
           photo_data = NULL,
           is_active = false
         WHERE id = $1`,
        [hunterId, `Supprimé #${hunterId}`, `ANON-H-${hunterId}-${ts}`]
      )
      .catch(() => {});
  }

  await pg
    .query(
      `UPDATE hunting_guides
       SET
         first_name = 'Compte',
         last_name = $2,
         phone = NULL,
         email = NULL,
         address = NULL,
         id_number = $3,
         photo = NULL,
         is_active = false
       WHERE user_id = $1`,
      [targetUserId, `Supprimé #${targetUserId}`, `ANON-G-${targetUserId}-${ts}`]
    )
    .catch(() => {});

  await pg
    .query(
      `UPDATE amodiataires
       SET
         name = $2,
         phone = NULL,
         email = NULL,
         address = NULL,
         id_number = $3,
         photo = NULL,
         is_active = false
       WHERE user_id = $1`,
      [targetUserId, `Compte Supprimé #${targetUserId}`, `ANON-A-${targetUserId}-${ts}`]
    )
    .catch(() => {});

  await revokeUserAccessEverywhere(
    targetUserId,
    io,
    userSockets,
    'Ce compte a été définitivement clôturé et anonymisé.'
  );

  await storage
    .createHistory({
      userId: actorUserId,
      operation: 'account_permanently_anonymized',
      entityType: 'user',
      entityId: targetUserId,
      details: `Compte #${targetUserId} (${roleNorm}) clôturé et anonymisé définitivement.${cleanReason ? ` Motif : ${cleanReason}` : ''}`,
    })
    .catch(() => {});

  return { userId: targetUserId, hunterId };
}

/**
 * Traite une demande de suppression de compte initiée par un Chasseur ou un Guide.
 * - Compte sans activité réglementaire : désactivation et anonymisation immédiates (libère e-mail/identifiant/CNI).
 * - Compte avec activité réglementaire : désactivation immédiate en attente de clôture en fin de campagne par SuperAdmin.
 */
export async function requestAccountDeletion(params: {
  targetUserId: number;
  reason?: string | null;
  io?: any;
  userSockets?: any;
}): Promise<{
  mode: 'immediate_anonymized' | 'deactivated_pending_campaign_end';
  activity: RegulatoryActivitySummary;
  message: string;
}> {
  await ensureAccountDeletionSchema();
  const { targetUserId, reason, io, userSockets } = params;

  const userRes = await pg.query(
    `SELECT id, username, role, hunter_id, is_super_admin, is_suspended, anonymized_at
     FROM users WHERE id = $1 LIMIT 1`,
    [targetUserId]
  );
  const row = userRes.rows?.[0];
  if (!row) {
    throw Object.assign(new Error('Compte introuvable.'), { status: 404 });
  }
  const roleNorm = String(row.role || '').toLowerCase();
  if (row.is_super_admin || !['hunter', 'hunting-guide', 'amodiataire'].includes(roleNorm)) {
    throw Object.assign(
      new Error('La suppression autonome est réservée aux comptes Chasseur, Guide de chasse et Amodiataire.'),
      { status: 403 }
    );
  }
  if (row.anonymized_at) {
    throw Object.assign(new Error('Ce compte est déjà définitivement supprimé.'), { status: 409 });
  }

  const cleanReason =
    typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 500) : null;
  const activity = await checkUserRegulatoryActivity(targetUserId, row.hunter_id);

  if (!activity.hasActivity) {
    await anonymizeAndCloseAccount({
      targetUserId,
      actorUserId: targetUserId,
      reason: cleanReason || 'Suppression autonome (compte sans activité réglementaire)',
      io,
      userSockets,
    });
    return {
      mode: 'immediate_anonymized',
      activity,
      message:
        'Votre compte ne comportait aucune pièce réglementaire de campagne : il a été définitivement supprimé et vos identifiants ont été libérés immédiatement.',
    };
  }

  await pg.query(
    `UPDATE users
     SET
       is_active = false,
       active = false,
       deletion_requested_at = NOW(),
       deletion_reason = $2,
       reactivation_requested_at = NULL
     WHERE id = $1`,
    [targetUserId, cleanReason]
  );

  if (row.hunter_id) {
    await pg
      .query(`UPDATE hunters SET is_active = false WHERE id = $1`, [Number(row.hunter_id)])
      .catch(() => {});
  }

  await pg
    .query(`UPDATE hunting_guides SET is_active = false WHERE user_id = $1`, [targetUserId])
    .catch(() => {});

  await pg
    .query(`UPDATE amodiataires SET is_active = false WHERE user_id = $1`, [targetUserId])
    .catch(() => {});

  await revokeUserAccessEverywhere(targetUserId, io, userSockets);

  await storage
    .createHistory({
      userId: targetUserId,
      operation: 'account_deletion_requested',
      entityType: 'user',
      entityId: targetUserId,
      details: `Demande de suppression de compte soumise par ${row.username} (${roleNorm}). Compte désactivé en attente de fin de campagne.${cleanReason ? ` Motif : ${cleanReason}` : ''}`,
    })
    .catch(() => {});

  return {
    mode: 'deactivated_pending_campaign_end',
    activity,
    message:
      'Votre compte a été immédiatement désactivé. Vos permis, taxes et prélèvements synchronisés restent conservés jusqu\'à la clôture de la campagne, après quoi l\'administration procédera à la suppression définitive.',
  };
}

/**
 * Permet à un Chasseur ou Guide ayant précédemment demandé la suppression de son compte
 * de solliciter sa réactivation auprès du SuperAdmin (uniquement si non suspendu et non encore clôturé).
 */
export async function submitAccountReactivationRequest(params: {
  identifier: string;
  password: string;
  ip?: string;
}): Promise<{ userId: number; alreadyRequested: boolean; message: string }> {
  await ensureAccountDeletionSchema();
  const cleanId = String(params.identifier || '').trim();
  const password = String(params.password || '');

  if (!cleanId || !password) {
    throw Object.assign(new Error('Identifiant et mot de passe obligatoires.'), { status: 400 });
  }

  const userRes = await pg.query(
    `SELECT id, username, email, password, role, is_suspended, is_active,
            deletion_requested_at, reactivation_requested_at, anonymized_at
     FROM users
     WHERE LOWER(username) = LOWER($1)
        OR LOWER(email) = LOWER($1)
        OR (phone IS NOT NULL AND REGEXP_REPLACE(phone, '\\s+', '', 'g') = REGEXP_REPLACE($1, '\\s+', '', 'g'))
     LIMIT 1`,
    [cleanId]
  );
  const row = userRes.rows?.[0];
  if (!row) {
    throw Object.assign(new Error('Identifiant ou mot de passe incorrect.'), { status: 401 });
  }

  const pwdOk = await verifyUserPlainPassword(row.password, password);
  if (!pwdOk) {
    throw Object.assign(new Error('Identifiant ou mot de passe incorrect.'), { status: 401 });
  }

  if (row.anonymized_at) {
    throw Object.assign(
      new Error('Ce compte a déjà été définitivement clôturé et ne peut plus être réactivé.'),
      { status: 410 }
    );
  }

  if (row.is_suspended) {
    throw Object.assign(
      new Error('Ce compte a été suspendu par l\'administration. Veuillez vous rapprocher de votre service régional.'),
      { status: 403 }
    );
  }

  if (!row.deletion_requested_at) {
    if (row.is_active) {
      return {
        userId: Number(row.id),
        alreadyRequested: false,
        message: 'Votre compte est déjà actif. Vous pouvez vous connecter normalement.',
      };
    }
    throw Object.assign(
      new Error('Aucune demande de suppression autonome n\'est enregistrée pour ce compte. Contactez un administrateur.'),
      { status: 400 }
    );
  }

  const alreadyRequested = Boolean(row.reactivation_requested_at);
  await pg.query(
    `UPDATE users SET reactivation_requested_at = COALESCE(reactivation_requested_at, NOW()) WHERE id = $1`,
    [Number(row.id)]
  );

  if (!alreadyRequested) {
    await storage
      .createHistory({
        userId: Number(row.id),
        operation: 'account_reactivation_requested',
        entityType: 'user',
        entityId: Number(row.id),
        details: `Demande de réactivation du compte ${row.username} transmise au SuperAdmin (IP: ${params.ip || '-'}).`,
      })
      .catch(() => {});
  }

  return {
    userId: Number(row.id),
    alreadyRequested,
    message: alreadyRequested
      ? 'Votre demande de réactivation a déjà été transmise au support technique. Vous serez informé dès son traitement.'
      : 'Votre demande de réactivation a bien été transmise au support technique.',
  };
}

/**
 * Réactive un compte en attente de suppression (action réservée au SuperAdmin).
 */
export async function reactivateDeletedAccountBySuperAdmin(params: {
  targetUserId: number;
  actorUserId: number;
}): Promise<{ userId: number; hunterId: number | null }> {
  await ensureAccountDeletionSchema();
  const { targetUserId, actorUserId } = params;

  const userRes = await pg.query(
    `SELECT id, username, role, hunter_id, anonymized_at FROM users WHERE id = $1 LIMIT 1`,
    [targetUserId]
  );
  const row = userRes.rows?.[0];
  if (!row) {
    throw Object.assign(new Error('Compte utilisateur introuvable.'), { status: 404 });
  }
  if (row.anonymized_at) {
    throw Object.assign(
      new Error('Impossible de réactiver un compte déjà clôturé et anonymisé définitivement.'),
      { status: 409 }
    );
  }

  await pg.query(
    `UPDATE users
     SET
       is_active = true,
       active = true,
       deletion_requested_at = NULL,
       deletion_reason = NULL,
       reactivation_requested_at = NULL
     WHERE id = $1`,
    [targetUserId]
  );

  const hunterId = row.hunter_id ? Number(row.hunter_id) : null;
  if (hunterId) {
    await pg
      .query(`UPDATE hunters SET is_active = true WHERE id = $1`, [hunterId])
      .catch(() => {});
  }

  await pg
    .query(`UPDATE hunting_guides SET is_active = true WHERE user_id = $1`, [targetUserId])
    .catch(() => {});

  await pg
    .query(`UPDATE amodiataires SET is_active = true WHERE user_id = $1`, [targetUserId])
    .catch(() => {});

  // Resynchroniser token_version (PostgreSQL + Redis + cache local) pour garantir une reconnexion sans 401 TOKEN_OUTDATED
  try {
    await bumpUserTokenVersion(targetUserId);
  } catch {
    // ignore
  }

  await storage
    .createHistory({
      userId: actorUserId,
      operation: 'account_reactivated_from_deletion',
      entityType: 'user',
      entityId: targetUserId,
      details: `Compte #${targetUserId} (${row.username}) réactivé par le Super-Administrateur après annulation de la demande de suppression.`,
    })
    .catch(() => {});

  return { userId: targetUserId, hunterId };
}

export interface GuidePendingDeletionItem {
  userId: number;
  username: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  region: string | null;
  deletionRequestedAt: string;
  deletionReason: string | null;
  reactivationRequestedAt: string | null;
}

export async function getSuperAdminAccountDeletionSummary(): Promise<{
  pendingDeletionCount: number;
  pendingReactivationCount: number;
  totalAttentionCount: number;
  guidePendingItems: GuidePendingDeletionItem[];
}> {
  await ensureAccountDeletionSchema();
  const [countsRes, guidesRes] = await Promise.all([
    pg.query(`
      SELECT
        COUNT(*) FILTER (WHERE deletion_requested_at IS NOT NULL AND anonymized_at IS NULL)::int AS pending_deletion,
        COUNT(*) FILTER (WHERE reactivation_requested_at IS NOT NULL AND deletion_requested_at IS NOT NULL AND anonymized_at IS NULL)::int AS pending_reactivation
      FROM users
      WHERE role IN ('hunter', 'hunting-guide', 'amodiataire')
    `),
    pg.query(`
      SELECT
        u.id AS "userId",
        u.username,
        COALESCE(g.first_name, u.first_name) AS "firstName",
        COALESCE(g.last_name, u.last_name) AS "lastName",
        COALESCE(g.phone, u.phone) AS phone,
        u.email,
        COALESCE(g.region, u.region) AS region,
        u.deletion_requested_at AS "deletionRequestedAt",
        u.deletion_reason AS "deletionReason",
        u.reactivation_requested_at AS "reactivationRequestedAt"
      FROM users u
      LEFT JOIN hunting_guides g ON g.user_id = u.id
      WHERE u.role = 'hunting-guide'
        AND u.deletion_requested_at IS NOT NULL
        AND u.anonymized_at IS NULL
      ORDER BY (CASE WHEN u.reactivation_requested_at IS NOT NULL THEN 0 ELSE 1 END), u.deletion_requested_at DESC
    `),
  ]);

  const pendingDeletionCount = Number(countsRes.rows?.[0]?.pending_deletion || 0);
  const pendingReactivationCount = Number(countsRes.rows?.[0]?.pending_reactivation || 0);

  return {
    pendingDeletionCount,
    pendingReactivationCount,
    totalAttentionCount: pendingDeletionCount,
    guidePendingItems: (guidesRes.rows || []).map((r: any) => ({
      ...r,
      userId: Number(r.userId),
    })),
  };
}
