import { sql } from 'drizzle-orm';
import { NextFunction, Request, Response, Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../db.js';
import { normalizeOriginalFilename } from '../lib/filenameEncoding.js';
import {
  guessMimeFromFilename,
  persistMessageAttachment,
  readMessageAttachment,
} from '../lib/messageAttachmentStorage.js';
import { buildParticipantMap, isExternalHunterOrGuideViewer } from '../lib/messagingParticipants.js';
import { emitSocketEventToUser } from '../lib/socketEvents.js';
import { isUserFeatureBlocked } from '../controllers/navMenuRules.controller.js';
import { storage } from '../storage.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';

const router = Router();
router.use(isAuthenticated);

const AGENT_GROUP_MANAGER_ROLES = new Set([
  'admin',
  'superadmin',
  'super_admin',
  'agent',
  'sub-agent',
  'sub_agent',
  'agent-secteur',
  'agent_secteur',
  'sous-secteur',
  'sous_secteur',
  'brigade',
  'triage',
  'poste-control',
  'poste_control',
  'poste-controle',
  'poste_controle',
]);

function normalizeRoleKey(role?: string | null): string {
  return String(role || '').trim().toLowerCase().replace(/\s+/g, '-');
}

export function isHunterGroupAgentManager(user: any): boolean {
  if (!user) return false;
  if (user.isSuperAdmin === true) return true;
  return AGENT_GROUP_MANAGER_ROLES.has(normalizeRoleKey(user.role));
}

function asRows<T = any>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && Array.isArray((result as any).rows)) return (result as any).rows as T[];
  return [];
}

let hunterGroupsSchemaPromise: Promise<void> | null = null;
export async function ensureHunterGroupsSchema(): Promise<void> {
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
  if (!hunterGroupsSchemaPromise) {
    hunterGroupsSchemaPromise = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS hunter_discussion_groups (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          created_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          only_agents_can_post BOOLEAN NOT NULL DEFAULT TRUE,
          region TEXT,
          departement TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          archived_at TIMESTAMPTZ
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS hunter_discussion_group_members (
          id SERIAL PRIMARY KEY,
          group_id INTEGER NOT NULL REFERENCES hunter_discussion_groups(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          member_role TEXT NOT NULL DEFAULT 'hunter',
          added_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(group_id, user_id)
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS hunter_discussion_group_messages (
          id SERIAL PRIMARY KEY,
          group_id INTEGER NOT NULL REFERENCES hunter_discussion_groups(id) ON DELETE CASCADE,
          sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          content TEXT NOT NULL DEFAULT '',
          attachment_key TEXT,
          attachment_name TEXT,
          attachment_mime TEXT,
          attachment_size INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          deleted_at TIMESTAMPTZ
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_hdg_members_user ON hunter_discussion_group_members(user_id)
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_hdg_messages_group_created ON hunter_discussion_group_messages(group_id, created_at DESC)
      `);
    })().catch((err) => {
      hunterGroupsSchemaPromise = null;
      console.warn('[hunter-groups] schema bootstrap warning:', err);
    });
  }
  await hunterGroupsSchemaPromise;
}

export async function getUnreadHunterGroupCount(userId: number): Promise<number> {
  if (!Number.isFinite(userId) || userId <= 0) return 0;
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return 0;
  try {
    await ensureHunterGroupsSchema();
    const rows = asRows<{ total?: string | number }>(
      await db.execute(sql`
        SELECT COUNT(*)::int AS total
        FROM hunter_discussion_group_messages m
        INNER JOIN hunter_discussion_groups g ON g.id = m.group_id
        INNER JOIN hunter_discussion_group_members mem ON mem.group_id = g.id AND mem.user_id = ${userId}
        WHERE g.archived_at IS NULL
          AND m.deleted_at IS NULL
          AND m.sender_id <> ${userId}
          AND m.created_at > COALESCE(mem.last_read_at, mem.joined_at, TO_TIMESTAMP(0))
      `)
    );
    return Number(rows[0]?.total || 0);
  } catch {
    return 0;
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file?.originalname) {
      file.originalname = normalizeOriginalFilename(file.originalname);
    }
    cb(null, true);
  },
});

const handleGroupAttachmentUpload = (req: Request, res: Response, next: NextFunction) => {
  upload.single('attachment')(req, res, (err: any) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ message: 'La pièce jointe est trop volumineuse (max 5 Mo).' });
      }
      return res.status(400).json({ message: 'Erreur lors du traitement de la pièce jointe.' });
    }
    if (err) {
      return res.status(400).json({ message: err?.message || 'Fichier non supporté.' });
    }
    next();
  });
};

const createGroupSchema = z.object({
  name: z.string().trim().min(2, 'Le nom du groupe doit contenir au moins 2 caractères.').max(90),
  description: z.string().trim().max(260).optional().nullable(),
  onlyAgentsCanPost: z.boolean().optional().default(true),
  memberUserIds: z.array(z.coerce.number().int().positive()).max(300).optional().default([]),
});

const updateGroupSchema = z.object({
  name: z.string().trim().min(2).max(90).optional(),
  description: z.string().trim().max(260).optional().nullable(),
  onlyAgentsCanPost: z.boolean().optional(),
});

const addMembersSchema = z.object({
  userIds: z.array(z.coerce.number().int().positive()).max(200).optional().default([]),
  phoneOrIdentifier: z.string().trim().min(2).max(80).optional(),
});

async function getGroupWithAccess(groupId: number, user: any) {
  const userId = Number(user?.id || 0);
  const rows = asRows<any>(
    await db.execute(sql`
      SELECT
        g.id,
        g.name,
        g.description,
        g.created_by_user_id,
        g.only_agents_can_post,
        g.region,
        g.departement,
        g.created_at,
        g.updated_at,
        mem.member_role,
        mem.last_read_at
      FROM hunter_discussion_groups g
      LEFT JOIN hunter_discussion_group_members mem
        ON mem.group_id = g.id AND mem.user_id = ${userId}
      WHERE g.id = ${groupId}
        AND g.archived_at IS NULL
      LIMIT 1
    `)
  );
  const row = rows[0];
  if (!row) return null;

  const isSuperOrAdmin =
    user?.isSuperAdmin === true ||
    normalizeRoleKey(user?.role) === 'admin' ||
    normalizeRoleKey(user?.role) === 'superadmin' ||
    normalizeRoleKey(user?.role) === 'super_admin';
  const isCreator = Number(row.created_by_user_id) === userId;
  const isMember = Boolean(row.member_role);
  const isAgentAdmin =
    isSuperOrAdmin ||
    isCreator ||
    (row.member_role === 'agent_admin' && isHunterGroupAgentManager(user));

  if (!isMember && !isCreator && !isSuperOrAdmin) {
    return { forbidden: true as const };
  }

  return {
    forbidden: false as const,
    group: row,
    isAgentAdmin,
    canPost: isAgentAdmin || !Boolean(row.only_agents_can_post),
  };
}

// 1. Rechercher des chasseurs disponibles pour ajout dans un groupe (Agents uniquement - route statique avant /:groupId)
router.get('/available-hunters', async (req: Request, res: Response) => {
  try {
    const reqUser = (req as any)?.user;
    if (!isHunterGroupAgentManager(reqUser)) {
      return res.status(403).json({ message: 'Accès réservé aux agents et administrateurs.' });
    }
    await ensureHunterGroupsSchema();

    const q = String(req.query.q || '').trim();
    const regionFilter = String(req.query.region || '').trim();
    const digits = q.replace(/\D/g, '');
    const tail9 = digits.length >= 9 ? digits.slice(-9) : '';
    const likePattern = `%${q.toLowerCase()}%`;

    const rows = asRows<any>(
      await db.execute(sql`
        SELECT
          u.id AS user_id,
          h.id AS hunter_id,
          COALESCE(NULLIF(TRIM(h.first_name), ''), u.first_name, '') AS first_name,
          COALESCE(NULLIF(TRIM(h.last_name), ''), u.last_name, '') AS last_name,
          COALESCE(NULLIF(TRIM(h.phone), ''), u.phone, '') AS phone,
          h.id_number,
          COALESCE(NULLIF(TRIM(h.region), ''), u.region, '') AS region,
          COALESCE(NULLIF(TRIM(h.departement), ''), u.departement, '') AS departement,
          h.category
        FROM hunters h
        INNER JOIN users u ON u.hunter_id = h.id
        WHERE u.is_active IS NOT FALSE
          AND (${regionFilter === ''} OR LOWER(COALESCE(h.region, u.region, '')) = LOWER(${regionFilter}))
          AND (
            ${q === ''}
            OR LOWER(CONCAT(COALESCE(h.first_name, ''), ' ', COALESCE(h.last_name, ''))) LIKE ${likePattern}
            OR LOWER(CONCAT(COALESCE(h.last_name, ''), ' ', COALESCE(h.first_name, ''))) LIKE ${likePattern}
            OR LOWER(COALESCE(h.id_number, '')) LIKE ${likePattern}
            OR LOWER(COALESCE(h.region, '')) LIKE ${likePattern}
            OR LOWER(COALESCE(h.departement, '')) LIKE ${likePattern}
            OR LOWER(COALESCE(u.username, '')) LIKE ${likePattern}
            OR (
              ${digits.length >= 4}
              AND (
                regexp_replace(COALESCE(h.phone, ''), '[^0-9]', '', 'g') LIKE ${'%' + digits + '%'}
                OR regexp_replace(COALESCE(u.phone, ''), '[^0-9]', '', 'g') LIKE ${'%' + digits + '%'}
                OR (${tail9 !== ''} AND right(regexp_replace(COALESCE(h.phone, u.phone, ''), '[^0-9]', '', 'g'), 9) = ${tail9})
              )
            )
          )
        ORDER BY h.last_name ASC, h.first_name ASC
        LIMIT 60
      `)
    );

    return res.json(
      rows.map((r) => ({
        userId: Number(r.user_id),
        hunterId: Number(r.hunter_id),
        firstName: String(r.first_name || '').trim(),
        lastName: String(r.last_name || '').trim(),
        phone: String(r.phone || '').trim(),
        idNumber: String(r.id_number || '').startsWith('TEMP-') ? '' : String(r.id_number || '').trim(),
        region: String(r.region || '').trim(),
        departement: String(r.departement || '').trim(),
        category: String(r.category || '').trim(),
      }))
    );
  } catch (err) {
    console.error('[GET /api/hunter-groups/available-hunters] error:', err);
    return res.status(500).json({ message: 'Impossible de charger la liste des chasseurs.' });
  }
});

// 2. Télécharger / afficher une pièce jointe d'un message de groupe (contrôle strict d'appartenance)
router.get('/attachments/:messageId', async (req: Request, res: Response) => {
  try {
    const messageId = Number(req.params.messageId);
    const reqUser = (req as any)?.user;
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json({ message: 'Identifiant invalide.' });
    }
    await ensureHunterGroupsSchema();

    const rows = asRows<any>(
      await db.execute(sql`
        SELECT id, group_id, attachment_key, attachment_name, attachment_mime
        FROM hunter_discussion_group_messages
        WHERE id = ${messageId} AND deleted_at IS NULL
        LIMIT 1
      `)
    );
    const msg = rows[0];
    if (!msg || !msg.attachment_key) {
      return res.status(404).json({ message: 'Pièce jointe introuvable.' });
    }

    const access = await getGroupWithAccess(Number(msg.group_id), reqUser);
    if (!access || access.forbidden) {
      return res.status(403).json({ message: 'Accès refusé à cette pièce jointe.' });
    }

    const fileData = await readMessageAttachment(String(msg.attachment_key));
    if (!fileData) {
      return res.status(404).json({ message: 'Fichier introuvable.' });
    }

    const fileName = normalizeOriginalFilename(msg.attachment_name || 'fichier');
    const mime = guessMimeFromFilename(fileName, msg.attachment_mime || undefined);
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader('Content-Length', String(fileData.size));
    return res.send(fileData.buffer);
  } catch (err) {
    console.error('[GET /api/hunter-groups/attachments/:messageId] error:', err);
    return res.status(500).json({ message: 'Erreur lors de la lecture de la pièce jointe.' });
  }
});

// 3. Lister les groupes de l'utilisateur connecté (Agents gestionnaires ou Chasseurs membres)
router.get('/', async (req: Request, res: Response) => {
  try {
    const reqUser = (req as any)?.user;
    const userId = Number(reqUser?.id || 0);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });
    await ensureHunterGroupsSchema();

    const rows = asRows<any>(
      await db.execute(sql`
        SELECT
          g.id,
          g.name,
          g.description,
          g.created_by_user_id,
          g.only_agents_can_post,
          g.region,
          g.departement,
          g.created_at,
          g.updated_at,
          mem.member_role,
          (
            SELECT COUNT(*)::int
            FROM hunter_discussion_group_members m2
            WHERE m2.group_id = g.id
          ) AS member_count,
          (
            SELECT COUNT(*)::int
            FROM hunter_discussion_group_messages msg
            WHERE msg.group_id = g.id
              AND msg.deleted_at IS NULL
              AND msg.sender_id <> ${userId}
              AND msg.created_at > COALESCE(mem.last_read_at, mem.joined_at, TO_TIMESTAMP(0))
          ) AS unread_count,
          lm.content AS last_content,
          lm.attachment_name AS last_attachment_name,
          lm.created_at AS last_message_at,
          lm.sender_id AS last_sender_id
        FROM hunter_discussion_groups g
        INNER JOIN hunter_discussion_group_members mem
          ON mem.group_id = g.id AND mem.user_id = ${userId}
        LEFT JOIN LATERAL (
          SELECT content, attachment_name, created_at, sender_id
          FROM hunter_discussion_group_messages
          WHERE group_id = g.id AND deleted_at IS NULL
          ORDER BY created_at DESC, id DESC
          LIMIT 1
        ) lm ON TRUE
        WHERE g.archived_at IS NULL
        ORDER BY COALESCE(lm.created_at, g.updated_at, g.created_at) DESC, g.id DESC
      `)
    );

    const canCreate = isHunterGroupAgentManager(reqUser);
    const viewerRole = String(reqUser?.role || '').trim();
    const senderIds = rows
      .map((r) => Number(r.last_sender_id))
      .filter((n) => Number.isFinite(n) && n > 0);
    const participantMap = senderIds.length > 0
      ? await buildParticipantMap(senderIds, viewerRole)
      : new Map();

    const groups = rows.map((r) => {
      const isGroupAdmin =
        canCreate &&
        (Number(r.created_by_user_id) === userId ||
          r.member_role === 'agent_admin' ||
          reqUser?.isSuperAdmin === true ||
          normalizeRoleKey(reqUser?.role) === 'admin');
      const p = r.last_sender_id ? participantMap.get(Number(r.last_sender_id)) : null;
      const lastSenderLabel = p
        ? ([p.grade, p.firstName, p.lastName].filter(Boolean).join(' ').trim() || p.roleMetierLabel || 'Membre')
        : null;
      return {
        id: Number(r.id),
        name: String(r.name || ''),
        description: r.description ? String(r.description) : '',
        createdByUserId: Number(r.created_by_user_id),
        onlyAgentsCanPost: Boolean(r.only_agents_can_post),
        region: r.region ? String(r.region) : null,
        departement: r.departement ? String(r.departement) : null,
        memberCount: Number(r.member_count || 0),
        unreadCount: Number(r.unread_count || 0),
        canManage: isGroupAdmin,
        canPost: isGroupAdmin || !Boolean(r.only_agents_can_post),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        lastMessage: r.last_message_at
          ? {
              content: String(r.last_content || ''),
              attachmentName: r.last_attachment_name ? String(r.last_attachment_name) : null,
              createdAt: r.last_message_at,
              senderId: Number(r.last_sender_id || 0),
              senderLabel: lastSenderLabel,
            }
          : null,
      };
    });

    return res.json({ canCreate, groups });
  } catch (err) {
    console.error('[GET /api/hunter-groups] error:', err);
    return res.status(500).json({ message: 'Impossible de charger les groupes de discussion.' });
  }
});

// 4. Créer un groupe de discussion Chasseurs (prérogative exclusive des Agents)
router.post('/', async (req: Request, res: Response) => {
  try {
    const reqUser = (req as any)?.user;
    const creatorId = Number(reqUser?.id || 0);
    if (!creatorId) return res.status(401).json({ message: 'Non authentifié' });
    if (!isHunterGroupAgentManager(reqUser)) {
      return res.status(403).json({
        message: 'Seuls les agents et administrateurs peuvent créer un groupe de discussion.',
      });
    }
    if (await isUserFeatureBlocked(reqUser, 'func-hunter-groups')) {
      return res.status(403).json({
        message: 'Les groupes de discussion Chasseurs sont désactivés ou verrouillés pour votre compte.',
      });
    }
    await ensureHunterGroupsSchema();

    const parsed = createGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.issues[0]?.message || 'Données de groupe invalides.',
      });
    }

    const name = String(parsed.data.name || '').trim();
    const description = parsed.data.description ? String(parsed.data.description).trim() : null;
    const onlyAgentsCanPost = parsed.data.onlyAgentsCanPost !== false;
    const rawMemberIds = Array.isArray(parsed.data.memberUserIds) ? parsed.data.memberUserIds : [];
    const region = reqUser?.region ? String(reqUser.region) : null;
    const departement = reqUser?.departement ? String(reqUser.departement) : null;

    const createdRows = asRows<any>(
      await db.execute(sql`
        INSERT INTO hunter_discussion_groups (
          name, description, created_by_user_id, only_agents_can_post, region, departement
        )
        VALUES (${name}, ${description}, ${creatorId}, ${onlyAgentsCanPost}, ${region}, ${departement})
        RETURNING id, name, description, created_by_user_id, only_agents_can_post, region, departement, created_at, updated_at
      `)
    );
    const group = createdRows[0];
    const groupId = Number(group.id);

    // Ajouter l'agent créateur comme administrateur du groupe
    await db.execute(sql`
      INSERT INTO hunter_discussion_group_members (group_id, user_id, member_role, added_by_user_id)
      VALUES (${groupId}, ${creatorId}, 'agent_admin', ${creatorId})
      ON CONFLICT (group_id, user_id) DO NOTHING
    `);

    const uniqueMemberIds = Array.from(
      new Set(rawMemberIds.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0 && n !== creatorId))
    );

    const addedUserIds: number[] = [];
    if (uniqueMemberIds.length > 0) {
      const validUsers = asRows<{ id: number; role: string }>(
        await db.execute(sql`
          SELECT id, role FROM users
          WHERE id IN (${sql.join(uniqueMemberIds.map((id) => sql`${id}`), sql`, `)})
            AND is_active IS NOT FALSE
        `)
      );
      for (const u of validUsers) {
        const uid = Number(u.id);
        const mRole = AGENT_GROUP_MANAGER_ROLES.has(normalizeRoleKey(u.role)) ? 'agent_admin' : 'hunter';
        await db.execute(sql`
          INSERT INTO hunter_discussion_group_members (group_id, user_id, member_role, added_by_user_id)
          VALUES (${groupId}, ${uid}, ${mRole}, ${creatorId})
          ON CONFLICT (group_id, user_id) DO NOTHING
        `);
        addedUserIds.push(uid);
      }
    }

    const notificationService = (req.app as any)?.notificationService;
    for (const uid of addedUserIds) {
      emitSocketEventToUser((req as any).app, uid, 'unread:updated', { scope: 'messages' });
      emitSocketEventToUser((req as any).app, uid, 'hunter-group:updated', { groupId });
      if (notificationService?.sendToUser) {
        notificationService.sendToUser(uid, {
          title: `Groupe : ${name}`,
          body: 'Vous avez été ajouté à un groupe de discussion par un agent.',
          data: { type: 'HUNTER_GROUP', groupId: String(groupId), route: '/sms' },
        });
      }
    }

    return res.status(201).json({
      id: groupId,
      name: group.name,
      description: group.description || '',
      onlyAgentsCanPost: Boolean(group.only_agents_can_post),
      memberCount: 1 + addedUserIds.length,
      unreadCount: 0,
      canManage: true,
      canPost: true,
      createdAt: group.created_at,
    });
  } catch (err) {
    console.error('[POST /api/hunter-groups] error:', err);
    return res.status(500).json({ message: 'Impossible de créer le groupe.' });
  }
});

// 5. Modifier les paramètres d'un groupe (nom, description, mode de parole - Agents gestionnaires uniquement)
router.patch('/:groupId', async (req: Request, res: Response) => {
  try {
    const groupId = Number(req.params.groupId);
    const reqUser = (req as any)?.user;
    if (!Number.isInteger(groupId) || groupId <= 0) {
      return res.status(400).json({ message: 'Identifiant de groupe invalide.' });
    }
    await ensureHunterGroupsSchema();

    const access = await getGroupWithAccess(groupId, reqUser);
    if (!access) return res.status(404).json({ message: 'Groupe introuvable.' });
    if (access.forbidden || !access.isAgentAdmin) {
      return res.status(403).json({ message: 'Seuls les agents gestionnaires peuvent modifier ce groupe.' });
    }

    const parsed = updateGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Données invalides.' });
    }

    const nextName = parsed.data.name !== undefined ? String(parsed.data.name).trim() : String(access.group.name);
    const nextDesc =
      parsed.data.description !== undefined
        ? (parsed.data.description ? String(parsed.data.description).trim() : null)
        : access.group.description;
    const nextOnlyAgents =
      parsed.data.onlyAgentsCanPost !== undefined
        ? Boolean(parsed.data.onlyAgentsCanPost)
        : Boolean(access.group.only_agents_can_post);

    await db.execute(sql`
      UPDATE hunter_discussion_groups
      SET name = ${nextName},
          description = ${nextDesc},
          only_agents_can_post = ${nextOnlyAgents},
          updated_at = NOW()
      WHERE id = ${groupId}
    `);

    return res.json({
      id: groupId,
      name: nextName,
      description: nextDesc || '',
      onlyAgentsCanPost: nextOnlyAgents,
    });
  } catch (err) {
    console.error('[PATCH /api/hunter-groups/:groupId] error:', err);
    return res.status(500).json({ message: 'Impossible de mettre à jour le groupe.' });
  }
});

// 6. Supprimer (archiver) un groupe (Agents gestionnaires uniquement)
router.delete('/:groupId', async (req: Request, res: Response) => {
  try {
    const groupId = Number(req.params.groupId);
    const reqUser = (req as any)?.user;
    if (!Number.isInteger(groupId) || groupId <= 0) {
      return res.status(400).json({ message: 'Identifiant de groupe invalide.' });
    }
    await ensureHunterGroupsSchema();

    const access = await getGroupWithAccess(groupId, reqUser);
    if (!access) return res.status(404).json({ message: 'Groupe introuvable.' });
    if (access.forbidden || !access.isAgentAdmin) {
      return res.status(403).json({ message: 'Seuls les agents gestionnaires peuvent supprimer ce groupe.' });
    }

    await db.execute(sql`
      UPDATE hunter_discussion_groups
      SET archived_at = NOW(), updated_at = NOW()
      WHERE id = ${groupId}
    `);

    return res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /api/hunter-groups/:groupId] error:', err);
    return res.status(500).json({ message: 'Impossible de supprimer le groupe.' });
  }
});

// 7. Lister les membres d'un groupe
router.get('/:groupId/members', async (req: Request, res: Response) => {
  try {
    const groupId = Number(req.params.groupId);
    const reqUser = (req as any)?.user;
    if (!Number.isInteger(groupId) || groupId <= 0) {
      return res.status(400).json({ message: 'Identifiant de groupe invalide.' });
    }
    await ensureHunterGroupsSchema();

    const access = await getGroupWithAccess(groupId, reqUser);
    if (!access) return res.status(404).json({ message: 'Groupe introuvable.' });
    if (access.forbidden) return res.status(403).json({ message: 'Accès refusé.' });

    const viewerRole = String(reqUser?.role || '').trim();
    const hidePrivate = isExternalHunterOrGuideViewer(viewerRole);

    const rows = asRows<any>(
      await db.execute(sql`
        SELECT
          mem.user_id,
          mem.member_role,
          mem.joined_at,
          u.phone AS user_phone,
          h.phone AS hunter_phone
        FROM hunter_discussion_group_members mem
        INNER JOIN users u ON u.id = mem.user_id
        LEFT JOIN hunters h ON h.id = u.hunter_id
        WHERE mem.group_id = ${groupId}
        ORDER BY CASE WHEN mem.member_role = 'agent_admin' THEN 0 ELSE 1 END, mem.joined_at ASC
      `)
    );

    const userIds = rows.map((r) => Number(r.user_id)).filter((n) => Number.isFinite(n) && n > 0);
    const participantMap = await buildParticipantMap(userIds, viewerRole);

    const members = rows.map((r) => {
      const uid = Number(r.user_id);
      const p = participantMap.get(uid);
      const fullName = p ? [p.grade, p.firstName, p.lastName].filter(Boolean).join(' ').trim() : '';
      const displayName = fullName || p?.roleMetierLabel || 'Membre';
      const phone = !hidePrivate ? String(r.hunter_phone || r.user_phone || '').trim() : '';
      return {
        userId: uid,
        memberRole: String(r.member_role || 'hunter'),
        isCreator: Number(access.group.created_by_user_id) === uid,
        displayName,
        roleLabel: p?.roleMetierLabel || (r.member_role === 'agent_admin' ? 'Agent' : 'Chasseur'),
        phone,
        region: p?.region || null,
        departement: p?.departement || null,
        joinedAt: r.joined_at,
      };
    });

    return res.json({ members, canManage: access.isAgentAdmin });
  } catch (err) {
    console.error('[GET /api/hunter-groups/:groupId/members] error:', err);
    return res.status(500).json({ message: 'Impossible de charger les membres du groupe.' });
  }
});

// 8. Ajouter des chasseurs/membres dans un groupe (Agents gestionnaires uniquement)
router.post('/:groupId/members', async (req: Request, res: Response) => {
  try {
    const groupId = Number(req.params.groupId);
    const reqUser = (req as any)?.user;
    const actorId = Number(reqUser?.id || 0);
    if (!Number.isInteger(groupId) || groupId <= 0) {
      return res.status(400).json({ message: 'Identifiant de groupe invalide.' });
    }
    await ensureHunterGroupsSchema();

    const access = await getGroupWithAccess(groupId, reqUser);
    if (!access) return res.status(404).json({ message: 'Groupe introuvable.' });
    if (access.forbidden || !access.isAgentAdmin) {
      return res.status(403).json({ message: 'Seuls les agents gestionnaires peuvent ajouter des membres.' });
    }

    const parsed = addMembersSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres invalides.' });
    }

    const targetIds = new Set<number>(
      (parsed.data.userIds || []).map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)
    );

    if (parsed.data.phoneOrIdentifier) {
      const resolved = await storage.findUserByIdentifier(parsed.data.phoneOrIdentifier);
      if (!resolved?.id) {
        return res.status(404).json({ message: 'Aucun utilisateur trouvé pour ce numéro ou identifiant.' });
      }
      targetIds.add(Number(resolved.id));
    }

    if (targetIds.size === 0) {
      return res.status(400).json({ message: 'Aucun membre à ajouter.' });
    }

    const idList = Array.from(targetIds);
    const validUsers = asRows<{ id: number; role: string }>(
      await db.execute(sql`
        SELECT id, role FROM users
        WHERE id IN (${sql.join(idList.map((id) => sql`${id}`), sql`, `)})
          AND is_active IS NOT FALSE
      `)
    );

    const added: number[] = [];
    for (const u of validUsers) {
      const uid = Number(u.id);
      const mRole = AGENT_GROUP_MANAGER_ROLES.has(normalizeRoleKey(u.role)) ? 'agent_admin' : 'hunter';
      const ins = asRows<any>(
        await db.execute(sql`
          INSERT INTO hunter_discussion_group_members (group_id, user_id, member_role, added_by_user_id)
          VALUES (${groupId}, ${uid}, ${mRole}, ${actorId})
          ON CONFLICT (group_id, user_id) DO NOTHING
          RETURNING user_id
        `)
      );
      if (ins.length > 0) {
        added.push(uid);
      }
    }

    const notificationService = (req.app as any)?.notificationService;
    for (const uid of added) {
      emitSocketEventToUser((req as any).app, uid, 'unread:updated', { scope: 'messages' });
      emitSocketEventToUser((req as any).app, uid, 'hunter-group:updated', { groupId });
      if (notificationService?.sendToUser) {
        notificationService.sendToUser(uid, {
          title: `Groupe : ${access.group.name}`,
          body: 'Vous avez été ajouté à un groupe de discussion par un agent.',
          data: { type: 'HUNTER_GROUP', groupId: String(groupId), route: '/sms' },
        });
      }
    }

    return res.json({ ok: true, addedCount: added.length });
  } catch (err) {
    console.error('[POST /api/hunter-groups/:groupId/members] error:', err);
    return res.status(500).json({ message: "Impossible d'ajouter ces membres." });
  }
});

// 9. Retirer un membre d'un groupe (Agents gestionnaires uniquement)
router.delete('/:groupId/members/:memberUserId', async (req: Request, res: Response) => {
  try {
    const groupId = Number(req.params.groupId);
    const memberUserId = Number(req.params.memberUserId);
    const reqUser = (req as any)?.user;
    if (!Number.isInteger(groupId) || groupId <= 0 || !Number.isInteger(memberUserId) || memberUserId <= 0) {
      return res.status(400).json({ message: 'Identifiant invalide.' });
    }
    await ensureHunterGroupsSchema();

    const access = await getGroupWithAccess(groupId, reqUser);
    if (!access) return res.status(404).json({ message: 'Groupe introuvable.' });
    if (access.forbidden || !access.isAgentAdmin) {
      return res.status(403).json({ message: 'Seuls les agents gestionnaires peuvent retirer un membre.' });
    }
    if (Number(access.group.created_by_user_id) === memberUserId) {
      return res.status(400).json({ message: 'Le créateur du groupe ne peut pas être retiré.' });
    }

    await db.execute(sql`
      DELETE FROM hunter_discussion_group_members
      WHERE group_id = ${groupId} AND user_id = ${memberUserId}
    `);

    emitSocketEventToUser((req as any).app, memberUserId, 'hunter-group:updated', { groupId });
    return res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /api/hunter-groups/:groupId/members/:memberUserId] error:', err);
    return res.status(500).json({ message: 'Impossible de retirer ce membre.' });
  }
});

// 10. Lister les messages d'un groupe (marque automatiquement comme lus)
router.get('/:groupId/messages', async (req: Request, res: Response) => {
  try {
    const groupId = Number(req.params.groupId);
    const reqUser = (req as any)?.user;
    const userId = Number(reqUser?.id || 0);
    if (!Number.isInteger(groupId) || groupId <= 0) {
      return res.status(400).json({ message: 'Identifiant de groupe invalide.' });
    }
    await ensureHunterGroupsSchema();

    const access = await getGroupWithAccess(groupId, reqUser);
    if (!access) return res.status(404).json({ message: 'Groupe introuvable.' });
    if (access.forbidden) return res.status(403).json({ message: 'Accès refusé.' });

    const rows = asRows<any>(
      await db.execute(sql`
        SELECT
          m.id,
          m.group_id,
          m.sender_id,
          m.content,
          m.attachment_key,
          m.attachment_name,
          m.attachment_mime,
          m.attachment_size,
          m.created_at
        FROM hunter_discussion_group_messages m
        WHERE m.group_id = ${groupId}
          AND m.deleted_at IS NULL
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT 120
      `)
    ).reverse();

    // Marquer le groupe comme lu pour l'utilisateur courant
    await db.execute(sql`
      UPDATE hunter_discussion_group_members
      SET last_read_at = NOW()
      WHERE group_id = ${groupId} AND user_id = ${userId}
    `);
    emitSocketEventToUser((req as any).app, userId, 'unread:updated', { scope: 'messages' });

    const viewerRole = String(reqUser?.role || '').trim();
    const senderIds = Array.from(
      new Set(rows.map((r) => Number(r.sender_id)).filter((n) => Number.isFinite(n) && n > 0))
    );
    const participantMap = senderIds.length > 0
      ? await buildParticipantMap(senderIds, viewerRole)
      : new Map();

    const messages = rows.map((r) => {
      const sid = Number(r.sender_id);
      const p = participantMap.get(sid);
      const fullName = p ? [p.grade, p.firstName, p.lastName].filter(Boolean).join(' ').trim() : '';
      const senderLabel = fullName || p?.roleMetierLabel || 'Membre';
      const senderRoleLabel = p?.roleMetierLabel || '';
      const isAgentSender = p ? AGENT_GROUP_MANAGER_ROLES.has(normalizeRoleKey(p.role)) || Boolean(p.isSuperAdmin) : false;

      return {
        id: Number(r.id),
        groupId: Number(r.group_id),
        senderId: sid,
        isMine: sid === userId,
        senderLabel,
        senderRoleLabel,
        isAgentSender,
        content: String(r.content || ''),
        hasAttachment: Boolean(r.attachment_key),
        attachmentUrl: r.attachment_key ? `/api/hunter-groups/attachments/${Number(r.id)}` : null,
        attachmentName: r.attachment_name ? normalizeOriginalFilename(String(r.attachment_name)) : null,
        attachmentMime: r.attachment_mime ? String(r.attachment_mime) : null,
        attachmentSize: r.attachment_size ? Number(r.attachment_size) : null,
        createdAt: r.created_at,
      };
    });

    return res.json({
      group: {
        id: Number(access.group.id),
        name: String(access.group.name || ''),
        description: access.group.description ? String(access.group.description) : '',
        onlyAgentsCanPost: Boolean(access.group.only_agents_can_post),
        canManage: access.isAgentAdmin,
        canPost: access.canPost,
      },
      messages,
    });
  } catch (err) {
    console.error('[GET /api/hunter-groups/:groupId/messages] error:', err);
    return res.status(500).json({ message: 'Impossible de charger les messages du groupe.' });
  }
});

// 11. Publier un message dans le groupe (texte et/ou pièce jointe)
router.post('/:groupId/messages', handleGroupAttachmentUpload, async (req: Request, res: Response) => {
  try {
    const groupId = Number(req.params.groupId);
    const reqUser = (req as any)?.user;
    const senderId = Number(reqUser?.id || 0);
    if (!Number.isInteger(groupId) || groupId <= 0) {
      return res.status(400).json({ message: 'Identifiant de groupe invalide.' });
    }
    await ensureHunterGroupsSchema();

    const access = await getGroupWithAccess(groupId, reqUser);
    if (!access) return res.status(404).json({ message: 'Groupe introuvable.' });
    if (access.forbidden) return res.status(403).json({ message: 'Accès refusé.' });
    if (!access.canPost) {
      return res.status(403).json({
        message: 'Seuls les agents peuvent publier dans ce groupe (mode annonces).',
      });
    }
    if (await isUserFeatureBlocked(reqUser, 'func-hunter-groups')) {
      return res.status(403).json({
        message: 'Les groupes de discussion Chasseurs sont désactivés ou verrouillés pour votre compte.',
      });
    }
    if (await isUserFeatureBlocked(reqUser, 'func-sms-send')) {
      return res.status(403).json({
        message: "L'envoi de messages est désactivé ou verrouillé pour votre compte.",
      });
    }

    const content = String(req.body?.content || '').trim();
    if (!content && !req.file?.buffer?.length) {
      return res.status(400).json({ message: 'Saisissez un message ou joignez un fichier.' });
    }
    if (req.file?.buffer?.length) {
      const uploadedMime = guessMimeFromFilename(req.file.originalname || '', req.file.mimetype || '');
      const isAudioFile = uploadedMime.startsWith('audio/') || /\.(webm|ogg|opus|mp3|m4a|wav|aac)$/i.test(req.file.originalname || '');
      if (isAudioFile && (await isUserFeatureBlocked(reqUser, 'func-sms-audio'))) {
        return res.status(403).json({
          message: "L'envoi de notes vocales (audio) est désactivé ou verrouillé pour votre compte.",
        });
      }
      if (!isAudioFile && (await isUserFeatureBlocked(reqUser, 'func-sms-attachments'))) {
        return res.status(403).json({
          message: "L'envoi de pièces jointes est désactivé ou verrouillé pour votre compte.",
        });
      }
    }
    if (content.length > 2000) {
      return res.status(400).json({ message: 'Le message ne peut pas dépasser 2000 caractères.' });
    }

    let savedAttachment: { key: string; name: string; mime: string; size: number } | null = null;
    if (req.file?.buffer?.length) {
      savedAttachment = await persistMessageAttachment({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
      });
    }

    const inserted = asRows<any>(
      await db.execute(sql`
        INSERT INTO hunter_discussion_group_messages (
          group_id, sender_id, content, attachment_key, attachment_name, attachment_mime, attachment_size
        )
        VALUES (
          ${groupId},
          ${senderId},
          ${content},
          ${savedAttachment?.key ?? null},
          ${savedAttachment?.name ?? null},
          ${savedAttachment?.mime ?? null},
          ${savedAttachment?.size ?? null}
        )
        RETURNING id, group_id, sender_id, content, attachment_key, attachment_name, attachment_mime, attachment_size, created_at
      `)
    );
    const created = inserted[0];

    await db.execute(sql`
      UPDATE hunter_discussion_groups SET updated_at = NOW() WHERE id = ${groupId}
    `);
    await db.execute(sql`
      UPDATE hunter_discussion_group_members
      SET last_read_at = NOW()
      WHERE group_id = ${groupId} AND user_id = ${senderId}
    `);

    // Notifier tous les autres membres du groupe en temps réel + push
    const memberRows = asRows<{ user_id: number }>(
      await db.execute(sql`
        SELECT user_id FROM hunter_discussion_group_members
        WHERE group_id = ${groupId} AND user_id <> ${senderId}
      `)
    );
    const notificationService = (req.app as any)?.notificationService;
    const previewBody = content
      ? (content.length > 100 ? `${content.slice(0, 97)}...` : content)
      : (savedAttachment ? `Pièce jointe : ${savedAttachment.name}` : 'Nouveau message');

    for (const m of memberRows) {
      const uid = Number(m.user_id);
      emitSocketEventToUser((req as any).app, uid, 'unread:updated', { scope: 'messages' });
      emitSocketEventToUser((req as any).app, uid, 'hunter-group:message', {
        groupId,
        messageId: Number(created.id),
      });
      if (notificationService?.sendToUser) {
        notificationService.sendToUser(uid, {
          title: `${access.group.name}`,
          body: previewBody,
          data: { type: 'HUNTER_GROUP', groupId: String(groupId), route: '/sms' },
        });
      }
    }

    return res.status(201).json({
      id: Number(created.id),
      groupId,
      senderId,
      isMine: true,
      content: String(created.content || ''),
      hasAttachment: Boolean(created.attachment_key),
      attachmentUrl: created.attachment_key ? `/api/hunter-groups/attachments/${Number(created.id)}` : null,
      attachmentName: created.attachment_name ? String(created.attachment_name) : null,
      attachmentMime: created.attachment_mime ? String(created.attachment_mime) : null,
      attachmentSize: created.attachment_size ? Number(created.attachment_size) : null,
      createdAt: created.created_at,
    });
  } catch (err) {
    console.error('[POST /api/hunter-groups/:groupId/messages] error:', err);
    return res.status(500).json({ message: "Impossible d'envoyer le message." });
  }
});

// 12. Supprimer un message (auteur ou agent gestionnaire)
router.delete('/:groupId/messages/:messageId', async (req: Request, res: Response) => {
  try {
    const groupId = Number(req.params.groupId);
    const messageId = Number(req.params.messageId);
    const reqUser = (req as any)?.user;
    const userId = Number(reqUser?.id || 0);
    if (!Number.isInteger(groupId) || groupId <= 0 || !Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json({ message: 'Identifiant invalide.' });
    }
    await ensureHunterGroupsSchema();

    const access = await getGroupWithAccess(groupId, reqUser);
    if (!access) return res.status(404).json({ message: 'Groupe introuvable.' });
    if (access.forbidden) return res.status(403).json({ message: 'Accès refusé.' });

    const msgRows = asRows<{ sender_id: number }>(
      await db.execute(sql`
        SELECT sender_id FROM hunter_discussion_group_messages
        WHERE id = ${messageId} AND group_id = ${groupId} AND deleted_at IS NULL
        LIMIT 1
      `)
    );
    if (!msgRows[0]) return res.status(404).json({ message: 'Message introuvable.' });

    const isOwner = Number(msgRows[0].sender_id) === userId;
    if (!isOwner && !access.isAgentAdmin) {
      return res.status(403).json({ message: 'Vous ne pouvez pas supprimer ce message.' });
    }

    await db.execute(sql`
      UPDATE hunter_discussion_group_messages
      SET deleted_at = NOW()
      WHERE id = ${messageId} AND group_id = ${groupId}
    `);

    return res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /api/hunter-groups/:groupId/messages/:messageId] error:', err);
    return res.status(500).json({ message: 'Impossible de supprimer ce message.' });
  }
});

export default router;
