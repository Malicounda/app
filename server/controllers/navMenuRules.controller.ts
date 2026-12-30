import { Request, Response } from 'express';
import { z } from 'zod';
import {
  NAV_MENU_CATALOG,
  type NavMenuRuleRecord,
  parseDeviceSummary,
  resolveEffectiveNavPageState,
  resolveUserNavRoleKey,
  VALID_NAV_PAGE_KEYS,
} from '../../shared/navMenuCatalog.js';
import { pg } from '../db.js';
import { storage } from '../storage.js';
import { userDomainsCache } from '../lib/userDomainsCache.js';

let schemaEnsuredPromise: Promise<void> | null = null;

/** Assure de façon idempotente la présence de `nav_menu_rules` et des compteurs mot de passe sur `users`. */
export async function ensureNavMenuAndPasswordAuditSchema(): Promise<void> {
  if (!schemaEnsuredPromise) {
    schemaEnsuredPromise = (async () => {
      await pg.query(`
        CREATE TABLE IF NOT EXISTS nav_menu_rules (
          id SERIAL PRIMARY KEY,
          target_type TEXT NOT NULL DEFAULT 'ROLE',
          target_role TEXT,
          target_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          page_key TEXT NOT NULL,
          is_enabled BOOLEAN NOT NULL DEFAULT true,
          is_locked BOOLEAN NOT NULL DEFAULT false,
          updated_by_user_id INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE nav_menu_rules
          ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT false;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_nav_menu_rules_unique_target
          ON nav_menu_rules (target_type, COALESCE(target_role, ''), COALESCE(target_user_id, 0), page_key);
        ALTER TABLE users
          ADD COLUMN IF NOT EXISTS password_reset_count INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS password_change_count INTEGER NOT NULL DEFAULT 0;
      `);
    })().catch((err) => {
      schemaEnsuredPromise = null;
      throw err;
    });
  }
  return schemaEnsuredPromise;
}

function mapRuleRow(row: any): NavMenuRuleRecord {
  return {
    id: Number(row.id),
    targetType: row.target_type === 'USER' ? 'USER' : 'ROLE',
    targetRole: row.target_role ? String(row.target_role) : null,
    targetUserId: row.target_user_id != null ? Number(row.target_user_id) : null,
    pageKey: String(row.page_key),
    isEnabled: row.is_enabled !== false,
    isLocked: Boolean(row.is_locked),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
  };
}

/** Calcule les clés de pages désactivées et verrouillées pour un utilisateur (partagé par `/login`, `/me` et `/nav-menu/me`). */
export async function resolveDisabledNavKeysForUser(user: {
  id: number;
  role?: string | null;
  isSuperAdmin?: boolean | null;
  territorialScope?: string | null;
}): Promise<{ disabledKeys: string[]; lockedKeys: string[]; roleKey: string }> {
  await ensureNavMenuAndPasswordAuditSchema();
  const userId = Number(user?.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    return { disabledKeys: [], lockedKeys: [], roleKey: 'unknown' };
  }

  const isSA = Boolean(user?.isSuperAdmin || (await storage.isSuperAdmin(userId).catch(() => false)));
  if (isSA) {
    return { disabledKeys: [], lockedKeys: [], roleKey: 'superadmin' };
  }

  const roleKey = resolveUserNavRoleKey(user);
  const rulesRes = await pg.query(
    `SELECT id, target_type, target_role, target_user_id, page_key, is_enabled, is_locked, updated_at
     FROM nav_menu_rules
     WHERE (target_type = 'USER' AND target_user_id = $1)
        OR (target_type = 'ROLE' AND LOWER(COALESCE(target_role, '')) = $2)`,
    [userId, roleKey],
  );
  const rules = (rulesRes?.rows || []).map(mapRuleRow);

  const disabledKeys: string[] = [];
  const lockedKeys: string[] = [];
  for (const item of NAV_MENU_CATALOG) {
    const st = resolveEffectiveNavPageState(rules, roleKey, userId, item.key);
    if (!st.enabled) disabledKeys.push(item.key);
    if (st.locked) lockedKeys.push(item.key);
  }

  return { disabledKeys, lockedKeys, roleKey };
}

/** Vérifie côté serveur si une fonction dynamique (`func-*`) est masquée ou verrouillée pour cet utilisateur. */
export async function isUserFeatureBlocked(
  user: {
    id?: number | null;
    role?: string | null;
    isSuperAdmin?: boolean | null;
    territorialScope?: string | null;
  } | null | undefined,
  featureKey: string,
): Promise<boolean> {
  if (!user || !user.id) return false;
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return false;
  try {
    const res = await resolveDisabledNavKeysForUser({
      id: Number(user.id),
      role: user.role,
      isSuperAdmin: user.isSuperAdmin,
      territorialScope: user.territorialScope,
    });
    return res.disabledKeys.includes(featureKey) || res.lockedKeys.includes(featureKey);
  } catch {
    return false;
  }
}

/** Retourne les pages désactivées pour l'utilisateur connecté (SuperAdmin jamais restreint). */
export async function getMyNavMenuPolicy(req: Request, res: Response) {
  try {
    const sessionUser: any = (req.session as any)?.user || (req as any).user;
    const userId = Number(sessionUser?.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ message: 'Non authentifié' });
    }

    const policy = await resolveDisabledNavKeysForUser({
      id: userId,
      role: sessionUser?.role,
      isSuperAdmin: sessionUser?.isSuperAdmin,
      territorialScope: sessionUser?.territorialScope,
    });

    let activeDomains: string[] = [];
    try {
      const cached = userDomainsCache.get(String(userId));
      const rows = cached ?? (await (storage as any).getUserDomainsByUserId(userId, { skipSuperAdminCheck: true }));
      if (!cached && Array.isArray(rows)) {
        userDomainsCache.set(String(userId), rows);
      }
      activeDomains = Array.isArray(rows)
        ? rows
            .filter((d: any) => d && d.active !== false)
            .map((d: any) => String(d.domain || '').trim().toUpperCase())
            .filter(Boolean)
        : [];
    } catch {
      activeDomains = [];
    }

    return res.json({ ...policy, activeDomains });
  } catch (err) {
    console.error('[navMenu.getMyPolicy] failed', err);
    return res.json({ disabledKeys: [], lockedKeys: [], roleKey: 'unknown' });
  }
}

/** SuperAdmin : liste toutes les règles de visibilité et de verrouillage des menus. */
export async function listNavMenuRules(_req: Request, res: Response) {
  try {
    await ensureNavMenuAndPasswordAuditSchema();
    const result = await pg.query(
      `SELECT id, target_type, target_role, target_user_id, page_key, is_enabled, is_locked, updated_at
       FROM nav_menu_rules
       ORDER BY target_type ASC, target_role ASC NULLS LAST, target_user_id ASC NULLS LAST, page_key ASC`,
    );
    return res.json((result?.rows || []).map(mapRuleRow));
  } catch (err) {
    console.error('[navMenu.listRules] failed', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des règles de menus' });
  }
}

const upsertNavRuleSchema = z.object({
  targetType: z.enum(['ROLE', 'USER']),
  targetRole: z.string().trim().min(1).max(60).optional().nullable(),
  targetUserId: z.number().int().positive().optional().nullable(),
  pageKey: z.string().trim().min(1).max(80),
  isEnabled: z.boolean().optional(),
  isLocked: z.boolean().optional(),
});

/** SuperAdmin : active/masque ou verrouille/déverrouille une page de menu pour un rôle ou un compte précis. */
export async function upsertNavMenuRule(req: Request, res: Response) {
  try {
    await ensureNavMenuAndPasswordAuditSchema();
    const parsed = upsertNavRuleSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres invalides', errors: parsed.error.issues });
    }
    const { targetType, pageKey } = parsed.data;
    if (!VALID_NAV_PAGE_KEYS.has(pageKey)) {
      return res.status(400).json({ message: `Page inconnue : ${pageKey}` });
    }

    const targetRole = targetType === 'ROLE' ? String(parsed.data.targetRole || '').trim().toLowerCase() : null;
    const targetUserId = targetType === 'USER' ? Number(parsed.data.targetUserId) : null;

    if (targetType === 'ROLE' && !targetRole) {
      return res.status(400).json({ message: 'Le rôle cible est requis.' });
    }
    if (targetType === 'USER' && (!targetUserId || !Number.isInteger(targetUserId))) {
      return res.status(400).json({ message: "L'utilisateur cible est requis." });
    }

    const existingRes = await pg.query(
      `SELECT id, is_enabled, is_locked FROM nav_menu_rules
       WHERE target_type = $1
         AND COALESCE(target_role, '') = $2
         AND COALESCE(target_user_id, 0) = $3
         AND page_key = $4
       LIMIT 1`,
      [targetType, targetRole || '', targetUserId || 0, pageKey],
    );
    const existingRow = existingRes?.rows?.[0] || null;
    const nextEnabled = parsed.data.isEnabled !== undefined ? parsed.data.isEnabled : (existingRow ? existingRow.is_enabled !== false : true);
    const nextLocked = parsed.data.isLocked !== undefined ? parsed.data.isLocked : (existingRow ? Boolean(existingRow.is_locked) : false);

    if (
      pageKey === 'dashboard' &&
      (!nextEnabled || nextLocked) &&
      (targetType === 'USER' || targetRole === 'hunter' || targetRole === 'hunting-guide')
    ) {
      return res.status(400).json({
        message: "La page d'accueil ne peut pas être masquée ni verrouillée pour ce profil.",
      });
    }

    const actorId = Number(((req.session as any)?.user || (req as any).user)?.id) || null;

    let savedRow: any;
    if (existingRow?.id) {
      const upd = await pg.query(
        `UPDATE nav_menu_rules
         SET is_enabled = $1, is_locked = $2, updated_by_user_id = $3, updated_at = NOW()
         WHERE id = $4
         RETURNING id, target_type, target_role, target_user_id, page_key, is_enabled, is_locked, updated_at`,
        [nextEnabled, nextLocked, actorId, existingRow.id],
      );
      savedRow = upd?.rows?.[0];
    } else {
      const ins = await pg.query(
        `INSERT INTO nav_menu_rules (target_type, target_role, target_user_id, page_key, is_enabled, is_locked, updated_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, target_type, target_role, target_user_id, page_key, is_enabled, is_locked, updated_at`,
        [targetType, targetRole, targetUserId, pageKey, nextEnabled, nextLocked, actorId],
      );
      savedRow = ins?.rows?.[0];
    }

    return res.json(mapRuleRow(savedRow));
  } catch (err) {
    console.error('[navMenu.upsertRule] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour de la règle de menu' });
  }
}

/** SuperAdmin : réinitialise toutes les surcharges individuelles d'un utilisateur (retour aux défauts de son rôle). */
export async function resetUserNavMenuRules(req: Request, res: Response) {
  try {
    await ensureNavMenuAndPasswordAuditSchema();
    const userId = Number(req.params.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ message: 'ID utilisateur invalide' });
    }
    await pg.query(
      `DELETE FROM nav_menu_rules WHERE target_type = 'USER' AND target_user_id = $1`,
      [userId],
    );
    return res.json({ ok: true, userId });
  } catch (err) {
    console.error('[navMenu.resetUserRules] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la réinitialisation des menus utilisateur' });
  }
}

const ONLINE_HEARTBEAT_WINDOW_MS = 150_000; // 2 min 30 (heartbeat client toutes les 40–60 s)

/**
 * SuperAdmin : retourne pour chaque compte :
 * - Statut en ligne / hors ligne + dernière activité / déconnexion
 * - Appareil / support utilisé (Web Chrome/Safari, APK Android, Logiciel Desktop…)
 * - Compteurs d'audit mot de passe (réinitialisations OTP + modifications manuelles)
 */
export async function listUsersActivitySummary(req: Request, res: Response) {
  try {
    await ensureNavMenuAndPasswordAuditSchema();

    const userSockets = (req.app as any)?.userSockets as Map<number, string[]> | undefined;
    const onlineSocketUserIds = new Set<number>();
    if (userSockets && typeof userSockets.entries === 'function') {
      for (const [uid, sockets] of userSockets.entries()) {
        if (Array.isArray(sockets) && sockets.length > 0) {
          onlineSocketUserIds.add(Number(uid));
        }
      }
    }

    const result = await pg.query(`
      SELECT
        u.id AS user_id,
        u.last_login,
        u.active_session_id,
        COALESCE(u.password_reset_count, 0) AS password_reset_count,
        COALESCE(u.password_change_count, 0) AS password_change_count,
        s.ip_address,
        s.user_agent,
        s.device_info,
        s.domain AS session_domain,
        s.is_active AS session_is_active,
        s.last_activity AS session_last_activity,
        s.created_at AS session_created_at
      FROM users u
      LEFT JOIN LATERAL (
        SELECT
          ip_address,
          user_agent,
          device_info,
          domain,
          is_active,
          last_activity,
          created_at
        FROM active_sessions
        WHERE user_id = u.id
        ORDER BY last_activity DESC NULLS LAST, id DESC
        LIMIT 1
      ) s ON true
      ORDER BY u.id ASC
    `);

    const nowMs = Date.now();
    const items = (result?.rows || []).map((row: any) => {
      const userId = Number(row.user_id);
      const sessionLastMs = row.session_last_activity ? new Date(row.session_last_activity).getTime() : 0;
      const isRevoked = typeof row.active_session_id === 'string' && row.active_session_id.startsWith('revoked:');
      const isRecentActiveSession =
        !isRevoked &&
        row.session_is_active === true &&
        sessionLastMs > 0 &&
        nowMs - sessionLastMs <= ONLINE_HEARTBEAT_WINDOW_MS;

      const isOnline = !isRevoked && (onlineSocketUserIds.has(userId) || isRecentActiveSession);
      const lastActivityIso = row.session_last_activity
        ? new Date(row.session_last_activity).toISOString()
        : row.last_login
          ? new Date(row.last_login).toISOString()
          : null;

      return {
        userId,
        isOnline,
        lastSeenAt: lastActivityIso,
        disconnectedAt: isOnline ? null : lastActivityIso,
        deviceLabel: parseDeviceSummary(row.user_agent, row.device_info),
        domain: row.session_domain ? String(row.session_domain) : null,
        ipAddress: row.ip_address ? String(row.ip_address) : null,
        passwordResetCount: Number(row.password_reset_count || 0),
        passwordChangeCount: Number(row.password_change_count || 0),
      };
    });

    return res.json(items);
  } catch (err) {
    console.error('[navMenu.usersActivity] failed', err);
    return res.status(500).json({ message: "Erreur lors du chargement de l'activité des comptes" });
  }
}
