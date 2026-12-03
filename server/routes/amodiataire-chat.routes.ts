import { sql } from 'drizzle-orm';
import express, { Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { db } from '../db.js';
import { ensureAmodiatairesSchema } from '../lib/amodiatairesBootstrap.js';
import { normalizeOriginalFilename } from '../lib/filenameEncoding.js';
import { getUploadsDir } from '../lib/uploadsPath.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';

const router = express.Router();
router.use(isAuthenticated);

const chatUploadsDir = path.join(getUploadsDir(), 'amodiataires');
if (!fs.existsSync(chatUploadsDir)) {
  try {
    fs.mkdirSync(chatUploadsDir, { recursive: true });
  } catch {}
}

const sanitizeFilename = (name: string) => name.replace(/[^A-Za-z0-9_.-]+/g, '_');

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, chatUploadsDir),
  filename: (_req, file, cb) => {
    const original = normalizeOriginalFilename(file.originalname || 'file');
    const ext = path.extname(original) || '';
    const base = path.basename(original, ext);
    const safeBase = sanitizeFilename(base).slice(0, 80) || 'doc';
    const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    cb(null, `${unique}-${safeBase}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
});

function asRows(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (res && Array.isArray(res.rows)) return res.rows;
  return [];
}

function normalizeStr(s: unknown): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDeptStr(s: unknown): string {
  return normalizeStr(s)
    .replace(/^secteur\s+/, '')
    .replace(/^departement\s+(de\s+|d')?/, '')
    .trim();
}

function roleToFrenchLabel(role: unknown, grade?: unknown, roleMetier?: unknown): string {
  const rm = String(roleMetier || '').trim();
  if (rm) return rm;
  const r = String(role || '').toLowerCase();
  if (r === 'amodiataire') return 'Amodiataire';
  if (r === 'hunting-guide') return 'Guide de chasse';
  if (r === 'hunter') return 'Chasseur';
  if (r === 'admin') return 'Administration / Support';
  if (r === 'agent') return grade ? `Agent Régional (${grade})` : 'Chef de Division Faune / Régional';
  if (r === 'sub-agent') return grade ? `Responsable Secteur (${grade})` : 'Responsable Secteur / Département';
  return role ? String(role) : 'Utilisateur';
}

function normalizeAttachments(val: any): any[] {
  let arr: any[] = [];
  if (Array.isArray(val)) arr = val;
  else if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {}
  }
  return arr.map((item) =>
    item && typeof item === 'object' && typeof item.name === 'string'
      ? { ...item, name: normalizeOriginalFilename(item.name) }
      : item
  );
}

interface ChatMember {
  id: number;
  name: string;
  role: string;
  roleLabel: string;
  photo?: string | null;
}

interface ChatRoomDescriptor {
  roomKey: string;
  roomType: 'zone' | 'region';
  title: string;
  subtitle: string;
  memberIds: number[];
  members: ChatMember[];
}

export async function resolveUserAmodiataireRooms(
  userId: number,
  userRole: string
): Promise<{
  rooms: ChatRoomDescriptor[];
  amodiataireRow: any | null;
  resolvedRegion: string | null;
  resolvedDepartement: string | null;
}> {
  await ensureAmodiatairesSchema();
  const roleLower = String(userRole || '').toLowerCase();
  const rooms: ChatRoomDescriptor[] = [];
  let amodiataireRow: any | null = null;
  let resolvedRegion: string | null = null;
  let resolvedDepartement: string | null = null;

  if (roleLower === 'amodiataire') {
    const amoRows = asRows(
      await db.execute(sql`
        SELECT
          a.id, a.user_id AS "userId", a.name, a.company_name AS "companyName",
          a.region, a.departement, a.photo
        FROM amodiataires a
        WHERE a.user_id = ${userId}
        LIMIT 1
      `)
    );
    amodiataireRow = amoRows[0] || null;

    if (amodiataireRow) {
      const amoId = Number(amodiataireRow.id);
      const myZones = asRows(
        await db.execute(sql`
          SELECT id, name, region, departement
          FROM zones
          WHERE amodiataire_id = ${amoId}
          ORDER BY name ASC
        `)
      );

      resolvedRegion =
        (typeof amodiataireRow.region === 'string' && amodiataireRow.region.trim()) ||
        myZones.find((z) => typeof z.region === 'string' && z.region.trim())?.region?.trim() ||
        null;
      resolvedDepartement =
        (typeof amodiataireRow.departement === 'string' && amodiataireRow.departement.trim()) ||
        myZones.find((z) => typeof z.departement === 'string' && z.departement.trim())?.departement?.trim() ||
        null;

      // 1) Groupe Ma Zone & Guides (Amodiataire + tous les guides liés à ses zones amodiées)
      const zoneMembersMap = new Map<number, ChatMember>();
      zoneMembersMap.set(userId, {
        id: userId,
        name: amodiataireRow.name || 'Amodiataire',
        role: 'amodiataire',
        roleLabel: 'Amodiataire',
        photo: amodiataireRow.photo || null,
      });

      const zoneGuides = asRows(
        await db.execute(sql`
          SELECT DISTINCT
            hg.user_id AS "userId",
            hg.first_name AS "firstName",
            hg.last_name AS "lastName",
            hg.photo
          FROM hunting_guides hg
          LEFT JOIN zone_guides zg ON zg.guide_id = hg.id
          JOIN zones z ON z.id = COALESCE(hg.zone_id, zg.zone_id)
          WHERE z.amodiataire_id = ${amoId}
            AND hg.user_id IS NOT NULL
            AND COALESCE(hg.is_active, true) = true
        `)
      );
      for (const g of zoneGuides) {
        const gid = Number(g.userId);
        if (!Number.isFinite(gid) || gid <= 0) continue;
        zoneMembersMap.set(gid, {
          id: gid,
          name: `${g.firstName || ''} ${g.lastName || ''}`.trim() || 'Guide de chasse',
          role: 'hunting-guide',
          roleLabel: 'Guide de chasse',
          photo: g.photo || null,
        });
      }

      const zoneNames = myZones.map((z) => z.name).filter(Boolean);
      const guideCount = Math.max(0, zoneMembersMap.size - 1);
      rooms.push({
        roomKey: `zone:${amoId}`,
        roomType: 'zone',
        title: `Groupe Zone — ${amodiataireRow.name}`,
        subtitle:
          zoneNames.length > 0
            ? `${zoneNames.slice(0, 2).join(', ')}${zoneNames.length > 2 ? ` +${zoneNames.length - 2}` : ''} • ${guideCount} guide(s)`
            : `Équipe & guides de votre zone • ${guideCount} guide(s)`,
        memberIds: Array.from(zoneMembersMap.keys()),
        members: Array.from(zoneMembersMap.values()),
      });

      // 2) Groupe des Amodiataires de la Région
      if (resolvedRegion) {
        const regNorm = normalizeStr(resolvedRegion);
        const allAmos = asRows(
          await db.execute(sql`
            SELECT DISTINCT
              a.id, a.user_id AS "userId", a.name, a.company_name AS "companyName",
              a.region, a.photo
            FROM amodiataires a
            LEFT JOIN zones z ON z.amodiataire_id = a.id
            WHERE a.user_id IS NOT NULL
              AND COALESCE(a.is_active, true) = true
          `)
        );
        const allZones = asRows(
          await db.execute(sql`
            SELECT amodiataire_id AS "amodiataireId", region
            FROM zones
            WHERE amodiataire_id IS NOT NULL
          `)
        );
        const regMembersMap = new Map<number, ChatMember>();
        for (const a of allAmos) {
          const aid = Number(a.id);
          const uid = Number(a.userId);
          if (!Number.isFinite(uid) || uid <= 0) continue;
          const matchesReg =
            normalizeStr(a.region) === regNorm ||
            allZones.some((z) => Number(z.amodiataireId) === aid && normalizeStr(z.region) === regNorm);
          if (matchesReg) {
            regMembersMap.set(uid, {
              id: uid,
              name: a.companyName ? `${a.name} (${a.companyName})` : a.name,
              role: 'amodiataire',
              roleLabel: 'Amodiataire',
              photo: a.photo || null,
            });
          }
        }
        if (!regMembersMap.has(userId)) {
          regMembersMap.set(userId, {
            id: userId,
            name: amodiataireRow.name || 'Amodiataire',
            role: 'amodiataire',
            roleLabel: 'Amodiataire',
            photo: amodiataireRow.photo || null,
          });
        }
        rooms.push({
          roomKey: `region:${regNorm.replace(/[^a-z0-9]+/g, '-')}`,
          roomType: 'region',
          title: `Amodiataires — ${resolvedRegion}`,
          subtitle: `Groupe régional • ${regMembersMap.size} amodiataire(s)`,
          memberIds: Array.from(regMembersMap.keys()),
          members: Array.from(regMembersMap.values()),
        });
      }
    }
  } else if (roleLower === 'hunting-guide' || roleLower.includes('guide')) {
    // Un guide de chasse accède aux groupes de discussion des zones amodiées auxquelles il est rattaché
    const linkedAmos = asRows(
      await db.execute(sql`
        SELECT DISTINCT
          a.id, a.user_id AS "userId", a.name, a.photo
        FROM hunting_guides hg
        LEFT JOIN zone_guides zg ON zg.guide_id = hg.id
        JOIN zones z ON z.id = COALESCE(hg.zone_id, zg.zone_id)
        JOIN amodiataires a ON a.id = z.amodiataire_id
        WHERE hg.user_id = ${userId}
          AND COALESCE(hg.is_active, true) = true
      `)
    );
    for (const amo of linkedAmos) {
      const amoId = Number(amo.id);
      const membersMap = new Map<number, ChatMember>();
      if (amo.userId) {
        membersMap.set(Number(amo.userId), {
          id: Number(amo.userId),
          name: amo.name || 'Amodiataire',
          role: 'amodiataire',
          roleLabel: 'Amodiataire',
          photo: amo.photo || null,
        });
      }
      const peerGuides = asRows(
        await db.execute(sql`
          SELECT DISTINCT
            hg.user_id AS "userId", hg.first_name AS "firstName", hg.last_name AS "lastName", hg.photo
          FROM hunting_guides hg
          LEFT JOIN zone_guides zg ON zg.guide_id = hg.id
          JOIN zones z ON z.id = COALESCE(hg.zone_id, zg.zone_id)
          WHERE z.amodiataire_id = ${amoId}
            AND hg.user_id IS NOT NULL
            AND COALESCE(hg.is_active, true) = true
        `)
      );
      for (const g of peerGuides) {
        const gid = Number(g.userId);
        if (!Number.isFinite(gid) || gid <= 0) continue;
        membersMap.set(gid, {
          id: gid,
          name: `${g.firstName || ''} ${g.lastName || ''}`.trim() || 'Guide de chasse',
          role: 'hunting-guide',
          roleLabel: 'Guide de chasse',
          photo: g.photo || null,
        });
      }
      rooms.push({
        roomKey: `zone:${amoId}`,
        roomType: 'zone',
        title: `Groupe Zone — ${amo.name}`,
        subtitle: `Amodiataire & guides • ${membersMap.size} membre(s)`,
        memberIds: Array.from(membersMap.keys()),
        members: Array.from(membersMap.values()),
      });
    }
  }

  return { rooms, amodiataireRow, resolvedRegion, resolvedDepartement };
}

export async function getUnreadAmodiataireGroupCount(userId: number, userRole: string): Promise<number> {
  try {
    const roleLower = String(userRole || '').toLowerCase();
    if (roleLower !== 'amodiataire' && roleLower !== 'hunting-guide' && !roleLower.includes('guide')) {
      return 0;
    }
    const { rooms } = await resolveUserAmodiataireRooms(userId, roleLower);
    if (rooms.length === 0) return 0;
    const keysSql = sql.join(rooms.map((r) => sql`${r.roomKey}`), sql`, `);
    const rows = asRows(
      await db.execute(sql`
        SELECT COUNT(*)::int AS count
        FROM amodiataire_group_messages m
        LEFT JOIN amodiataire_group_reads r
          ON r.room_key = m.room_key AND r.user_id = ${userId}
        WHERE m.room_key IN (${keysSql})
          AND m.sender_id <> ${userId}
          AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
      `)
    );
    return Number(rows[0]?.count || 0);
  } catch {
    return 0;
  }
}

// GET /api/amodiataires/chat/bootstrap
router.get('/bootstrap', async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const userId = Number(user?.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const { rooms, amodiataireRow, resolvedRegion, resolvedDepartement } =
      await resolveUserAmodiataireRooms(userId, user.role);

    // Enrichir chaque groupe avec dernier message + nombre de non-lus
    const enrichedRooms = await Promise.all(
      rooms.map(async (room) => {
        const [lastRows, unreadRows] = await Promise.all([
          db.execute(sql`
            SELECT id, sender_name AS "senderName", content, attachments, created_at AS "createdAt"
            FROM amodiataire_group_messages
            WHERE room_key = ${room.roomKey}
            ORDER BY created_at DESC, id DESC
            LIMIT 1
          `),
          db.execute(sql`
            SELECT COUNT(*)::int AS count
            FROM amodiataire_group_messages m
            LEFT JOIN amodiataire_group_reads r
              ON r.room_key = m.room_key AND r.user_id = ${userId}
            WHERE m.room_key = ${room.roomKey}
              AND m.sender_id <> ${userId}
              AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
          `),
        ]);
        const last = asRows(lastRows)[0] || null;
        const unreadCount = Number(asRows(unreadRows)[0]?.count || 0);
        const lastAtts = last ? normalizeAttachments(last.attachments) : [];
        return {
          ...room,
          unreadCount,
          lastMessage: last
            ? last.content || (lastAtts.length > 0 ? `📎 ${lastAtts[0]?.name || 'Pièce jointe'}` : '')
            : null,
          lastSenderName: last?.senderName || null,
          lastMessageAt: last?.createdAt || null,
        };
      })
    );

    // Contacts officiels épinglés (Support, Chef Division Faune / Région, Chef Secteur / Département)
    const officialContacts: Array<{
      id: number;
      name: string;
      username: string;
      role: string;
      roleLabel: string;
      category: 'support' | 'regional' | 'departement';
      region?: string | null;
      departement?: string | null;
      phone?: string | null;
      photo?: string | null;
    }> = [];

    if (String(user.role || '').toLowerCase() === 'amodiataire') {
      const seenOfficialIds = new Set<number>([userId]);

      // 1) Support SCoDi (SuperAdmin ou Admin actif)
      const supportRows = asRows(
        await db.execute(sql`
          SELECT id, username, first_name AS "firstName", last_name AS "lastName", role, phone, region, departement
          FROM users
          WHERE COALESCE(is_active, true) = true
            AND (COALESCE(is_super_admin, false) = true OR LOWER(COALESCE(role::text, '')) = 'admin')
            AND id <> ${userId}
          ORDER BY COALESCE(is_super_admin, false) DESC, id ASC
          LIMIT 2
        `)
      );
      for (const s of supportRows) {
        const sid = Number(s.id);
        if (!Number.isFinite(sid) || seenOfficialIds.has(sid)) continue;
        seenOfficialIds.add(sid);
        const fullName = `${s.firstName || ''} ${s.lastName || ''}`.trim() || s.username;
        officialContacts.push({
          id: sid,
          name: `Support SCoDi — ${fullName}`,
          username: s.username,
          role: s.role,
          roleLabel: 'Support Technique',
          category: 'support',
          region: s.region || null,
          departement: s.departement || null,
          phone: s.phone || null,
        });
      }

      // 2) Chef de Division Faune / Agent Régional de sa région
      const regNorm = normalizeStr(resolvedRegion || user.region);
      if (regNorm) {
        const regionalRows = asRows(
          await db.execute(sql`
            SELECT
              u.id, u.username, u.first_name AS "firstName", u.last_name AS "lastName",
              u.role, u.phone, u.region, u.departement,
              ag.grade, rm.label_fr AS "roleMetier"
            FROM users u
            LEFT JOIN agents ag ON ag.user_id = u.id
            LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
            WHERE COALESCE(u.is_active, true) = true
              AND LOWER(COALESCE(u.role::text, '')) = 'agent'
              AND u.id <> ${userId}
            ORDER BY u.id ASC
          `)
        );
        const matchedRegional = regionalRows.filter((r) => normalizeStr(r.region) === regNorm);
        for (const r of matchedRegional.slice(0, 3)) {
          const rid = Number(r.id);
          if (!Number.isFinite(rid) || seenOfficialIds.has(rid)) continue;
          seenOfficialIds.add(rid);
          const fullName = `${r.firstName || ''} ${r.lastName || ''}`.trim() || r.username;
          officialContacts.push({
            id: rid,
            name: fullName,
            username: r.username,
            role: r.role,
            roleLabel: `Chef Division Faune / Région (${r.region || resolvedRegion})`,
            category: 'regional',
            region: r.region || resolvedRegion,
            departement: r.departement || null,
            phone: r.phone || null,
          });
        }
      }

      // 3) Chef de Secteur / Département concerné
      const deptNorm = normalizeDeptStr(resolvedDepartement || user.departement);
      if (deptNorm) {
        const sectorRows = asRows(
          await db.execute(sql`
            SELECT
              u.id, u.username, u.first_name AS "firstName", u.last_name AS "lastName",
              u.role, u.phone, u.region, u.departement,
              ag.grade, rm.label_fr AS "roleMetier"
            FROM users u
            LEFT JOIN agents ag ON ag.user_id = u.id
            LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
            WHERE COALESCE(u.is_active, true) = true
              AND LOWER(COALESCE(u.role::text, '')) = 'sub-agent'
              AND u.id <> ${userId}
            ORDER BY u.id ASC
          `)
        );
        const matchedSector = sectorRows.filter(
          (s) =>
            normalizeDeptStr(s.departement) === deptNorm ||
            normalizeDeptStr(s.departement).includes(deptNorm) ||
            deptNorm.includes(normalizeDeptStr(s.departement))
        );
        for (const s of matchedSector.slice(0, 3)) {
          const sid = Number(s.id);
          if (!Number.isFinite(sid) || seenOfficialIds.has(sid)) continue;
          seenOfficialIds.add(sid);
          const fullName = `${s.firstName || ''} ${s.lastName || ''}`.trim() || s.username;
          officialContacts.push({
            id: sid,
            name: fullName,
            username: s.username,
            role: s.role,
            roleLabel: `Secteur / Département (${s.departement || resolvedDepartement})`,
            category: 'departement',
            region: s.region || resolvedRegion,
            departement: s.departement || resolvedDepartement,
            phone: s.phone || null,
          });
        }
      }
    }

    // Conversations individuelles existantes depuis la table messages
    const msgRows = asRows(
      await db.execute(sql`
        SELECT
          m.id,
          m.sender_id AS "senderId",
          m.recipient_id AS "recipientId",
          m.content,
          m.attachment_name AS "attachmentName",
          m.is_read AS "isRead",
          m.created_at AS "createdAt"
        FROM messages m
        WHERE (m.sender_id = ${userId} AND m.deleted_at_sender IS NULL)
           OR (m.recipient_id = ${userId} AND m.deleted_at IS NULL)
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT 500
      `)
    );

    const peerMap = new Map<
      number,
      {
        peerId: number;
        lastMessage: string;
        lastMessageAt: string;
        unreadCount: number;
      }
    >();
    for (const m of msgRows) {
      const sId = Number(m.senderId);
      const rId = Number(m.recipientId);
      const peerId = sId === userId ? rId : sId;
      if (!Number.isFinite(peerId) || peerId <= 0 || peerId === userId) continue;

      const existing = peerMap.get(peerId);
      const isUnreadIncoming = rId === userId && !m.isRead;
      if (!existing) {
        const preview =
          String(m.content || '').trim() ||
          (m.attachmentName ? `📎 ${normalizeOriginalFilename(m.attachmentName)}` : 'Message');
        peerMap.set(peerId, {
          peerId,
          lastMessage: preview,
          lastMessageAt: m.createdAt,
          unreadCount: isUnreadIncoming ? 1 : 0,
        });
      } else if (isUnreadIncoming) {
        existing.unreadCount += 1;
      }
    }

    let directConversations: any[] = [];
    if (peerMap.size > 0) {
      const peerIdsSql = sql.join(Array.from(peerMap.keys()).map((id) => sql`${id}`), sql`, `);
      const peerUsers = asRows(
        await db.execute(sql`
          SELECT
            u.id, u.username, u.first_name AS "firstName", u.last_name AS "lastName",
            u.role, u.phone, u.region, u.departement,
            a.name AS "amoName", a.company_name AS "amoCompany", a.photo AS "amoPhoto",
            ag.grade, rm.label_fr AS "roleMetier"
          FROM users u
          LEFT JOIN amodiataires a ON a.user_id = u.id
          LEFT JOIN agents ag ON ag.user_id = u.id
          LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
          WHERE u.id IN (${peerIdsSql})
        `)
      );
      const userById = new Map<number, any>(peerUsers.map((u) => [Number(u.id), u]));

      directConversations = Array.from(peerMap.values())
        .map((conv) => {
          const u = userById.get(conv.peerId);
          if (!u) return null;
          const displayName =
            u.amoName ||
            `${u.firstName || ''} ${u.lastName || ''}`.trim() ||
            u.username ||
            `Utilisateur #${conv.peerId}`;
          return {
            peerId: conv.peerId,
            name: displayName,
            username: u.username,
            role: u.role,
            roleLabel: roleToFrenchLabel(u.role, u.grade, u.roleMetier),
            region: u.region || null,
            departement: u.departement || null,
            phone: u.phone || null,
            photo: u.amoPhoto || null,
            lastMessage: conv.lastMessage,
            lastMessageAt: conv.lastMessageAt,
            unreadCount: conv.unreadCount,
          };
        })
        .filter(Boolean)
        .sort(
          (a: any, b: any) =>
            new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime()
        );
    }

    res.json({
      rooms: enrichedRooms,
      officialContacts,
      directConversations,
      me: {
        id: userId,
        name:
          amodiataireRow?.name ||
          `${user.firstName || ''} ${user.lastName || ''}`.trim() ||
          user.username,
        role: user.role,
        region: resolvedRegion || user.region || null,
        departement: resolvedDepartement || user.departement || null,
      },
    });
  } catch (err) {
    console.error('[GET /api/amodiataires/chat/bootstrap]', err);
    res.status(500).json({ message: 'Erreur chargement de la messagerie amodiataire' });
  }
});

// GET /api/amodiataires/chat/contacts/search?q=...
router.get('/contacts/search', async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const userId = Number(user?.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      return res.json([]);
    }
    const likePattern = `%${q}%`;

    const rows = asRows(
      await db.execute(sql`
        SELECT
          u.id, u.username, u.first_name AS "firstName", u.last_name AS "lastName",
          u.role, u.phone, u.region, u.departement,
          a.name AS "amoName", a.company_name AS "amoCompany", a.photo AS "amoPhoto",
          ag.grade, rm.label_fr AS "roleMetier"
        FROM users u
        LEFT JOIN amodiataires a ON a.user_id = u.id
        LEFT JOIN agents ag ON ag.user_id = u.id
        LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
        WHERE COALESCE(u.is_active, true) = true
          AND u.id <> ${userId}
          AND (
            LOWER(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(u.username, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(u.phone, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(u.region, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(u.departement, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(a.name, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(a.company_name, '')) LIKE LOWER(${likePattern})
          )
        ORDER BY
          CASE LOWER(COALESCE(u.role::text, ''))
            WHEN 'amodiataire' THEN 1
            WHEN 'hunting-guide' THEN 2
            WHEN 'agent' THEN 3
            WHEN 'sub-agent' THEN 4
            WHEN 'admin' THEN 5
            ELSE 6
          END,
          u.first_name ASC NULLS LAST
        LIMIT 25
      `)
    );

    const contacts = rows.map((u) => ({
      id: Number(u.id),
      name:
        u.amoName ||
        `${u.firstName || ''} ${u.lastName || ''}`.trim() ||
        u.username ||
        `Utilisateur #${u.id}`,
      username: u.username,
      role: u.role,
      roleLabel: roleToFrenchLabel(u.role, u.grade, u.roleMetier),
      region: u.region || null,
      departement: u.departement || null,
      phone: u.phone || null,
      photo: u.amoPhoto || null,
    }));

    res.json(contacts);
  } catch (err) {
    console.error('[GET /api/amodiataires/chat/contacts/search]', err);
    res.status(500).json({ message: 'Erreur recherche de contacts' });
  }
});

// GET /api/amodiataires/chat/rooms/:roomKey/messages
router.get('/rooms/:roomKey/messages', async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const userId = Number(user?.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const roomKey = decodeURIComponent(String(req.params.roomKey || '').trim());
    const { rooms } = await resolveUserAmodiataireRooms(userId, user.role);
    const room = rooms.find((r) => r.roomKey === roomKey);
    if (!room) {
      return res.status(403).json({ message: 'Accès non autorisé à ce groupe de discussion.' });
    }

    const rows = asRows(
      await db.execute(sql`
        SELECT
          id,
          room_key AS "roomKey",
          sender_id AS "senderId",
          sender_name AS "senderName",
          sender_role AS "senderRole",
          content,
          attachments,
          created_at AS "createdAt"
        FROM amodiataire_group_messages
        WHERE room_key = ${roomKey}
        ORDER BY created_at ASC, id ASC
        LIMIT 250
      `)
    );

    // Marquer le groupe comme lu pour l'utilisateur courant
    await db.execute(sql`
      INSERT INTO amodiataire_group_reads (room_key, user_id, last_read_at)
      VALUES (${roomKey}, ${userId}, NOW())
      ON CONFLICT (room_key, user_id)
      DO UPDATE SET last_read_at = NOW()
    `);

    res.json({
      room,
      messages: rows.map((r) => ({
        ...r,
        senderRoleLabel: roleToFrenchLabel(r.senderRole),
        attachments: normalizeAttachments(r.attachments),
      })),
    });
  } catch (err) {
    console.error('[GET /api/amodiataires/chat/rooms/:roomKey/messages]', err);
    res.status(500).json({ message: 'Erreur chargement des messages du groupe' });
  }
});

// POST /api/amodiataires/chat/rooms/:roomKey/messages
router.post('/rooms/:roomKey/messages', upload.array('files', 5), async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const userId = Number(user?.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const roomKey = decodeURIComponent(String(req.params.roomKey || '').trim());
    const { rooms, amodiataireRow } = await resolveUserAmodiataireRooms(userId, user.role);
    const room = rooms.find((r) => r.roomKey === roomKey);
    if (!room) {
      return res.status(403).json({ message: 'Accès non autorisé à ce groupe de discussion.' });
    }

    const content = String(req.body?.content || '').trim();
    const files = (req.files as Express.Multer.File[] | undefined) || [];
    const attachments = files.map((f) => ({
      name: normalizeOriginalFilename(f.originalname || f.filename),
      filename: f.filename,
      url: `/uploads/amodiataires/${f.filename}`,
      mime: f.mimetype,
      size: f.size,
      uploadedAt: new Date().toISOString(),
    }));

    if (!content && attachments.length === 0) {
      return res.status(400).json({ message: 'Veuillez écrire un message ou joindre un fichier.' });
    }

    const senderName =
      amodiataireRow?.name ||
      `${user.firstName || ''} ${user.lastName || ''}`.trim() ||
      user.username ||
      'Membre';

    const inserted = asRows(
      await db.execute(sql`
        INSERT INTO amodiataire_group_messages (
          room_key, room_type, room_label, sender_id, sender_name, sender_role, content, attachments
        ) VALUES (
          ${room.roomKey},
          ${room.roomType},
          ${room.title},
          ${userId},
          ${senderName},
          ${String(user.role || 'amodiataire')},
          ${content},
          ${JSON.stringify(attachments)}::jsonb
        )
        RETURNING
          id,
          room_key AS "roomKey",
          sender_id AS "senderId",
          sender_name AS "senderName",
          sender_role AS "senderRole",
          content,
          attachments,
          created_at AS "createdAt"
      `)
    );

    await db.execute(sql`
      INSERT INTO amodiataire_group_reads (room_key, user_id, last_read_at)
      VALUES (${roomKey}, ${userId}, NOW())
      ON CONFLICT (room_key, user_id)
      DO UPDATE SET last_read_at = NOW()
    `);

    const created = inserted[0];
    const targetMemberIds = room.memberIds.filter((id) => id !== userId);
    const notificationService = (req.app as any).notificationService;
    if (notificationService && targetMemberIds.length > 0) {
      notificationService
        .broadcastToUsers(targetMemberIds, {
          title: `${room.title} — ${senderName}`,
          body: content || `📎 ${attachments[0]?.name || 'Pièce jointe'}`,
          data: { type: 'AMODIATAIRE_GROUP_MESSAGE', roomKey: room.roomKey, messageId: created?.id },
        })
        .catch(() => {});
    }

    res.status(201).json({
      ...created,
      senderRoleLabel: roleToFrenchLabel(created?.senderRole),
      attachments: normalizeAttachments(created?.attachments),
    });
  } catch (err) {
    console.error('[POST /api/amodiataires/chat/rooms/:roomKey/messages]', err);
    res.status(500).json({ message: "Erreur lors de l'envoi du message de groupe" });
  }
});

// GET /api/amodiataires/chat/direct/:peerUserId/messages
router.get('/direct/:peerUserId/messages', async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const userId = Number(user?.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const peerId = Number(req.params.peerUserId);
    if (!Number.isFinite(peerId) || peerId <= 0 || peerId === userId) {
      return res.status(400).json({ message: 'Destinataire invalide.' });
    }

    const peerRows = asRows(
      await db.execute(sql`
        SELECT
          u.id, u.username, u.first_name AS "firstName", u.last_name AS "lastName",
          u.role, u.phone, u.region, u.departement,
          a.name AS "amoName", a.photo AS "amoPhoto",
          ag.grade, rm.label_fr AS "roleMetier"
        FROM users u
        LEFT JOIN amodiataires a ON a.user_id = u.id
        LEFT JOIN agents ag ON ag.user_id = u.id
        LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
        WHERE u.id = ${peerId}
        LIMIT 1
      `)
    );
    const peer = peerRows[0];
    if (!peer) {
      return res.status(404).json({ message: 'Contact introuvable.' });
    }

    // Marquer les messages reçus de ce correspondant comme lus
    await db.execute(sql`
      UPDATE messages
      SET is_read = TRUE, read_at = NOW(), updated_at = NOW()
      WHERE sender_id = ${peerId}
        AND recipient_id = ${userId}
        AND COALESCE(is_read, false) = false
        AND deleted_at IS NULL
    `);

    const msgRows = asRows(
      await db.execute(sql`
        SELECT
          m.id,
          m.sender_id AS "senderId",
          m.recipient_id AS "recipientId",
          m.content,
          m.attachment_path AS "attachmentPath",
          m.attachment_name AS "attachmentName",
          m.attachment_mime AS "attachmentMime",
          m.attachment_size AS "attachmentSize",
          m.is_read AS "isRead",
          m.created_at AS "createdAt"
        FROM messages m
        WHERE (m.sender_id = ${userId} AND m.recipient_id = ${peerId} AND m.deleted_at_sender IS NULL)
           OR (m.sender_id = ${peerId} AND m.recipient_id = ${userId} AND m.deleted_at IS NULL)
        ORDER BY m.created_at ASC, m.id ASC
        LIMIT 250
      `)
    );

    const peerName =
      peer.amoName ||
      `${peer.firstName || ''} ${peer.lastName || ''}`.trim() ||
      peer.username;

    res.json({
      peer: {
        id: peerId,
        name: peerName,
        username: peer.username,
        role: peer.role,
        roleLabel: roleToFrenchLabel(peer.role, peer.grade, peer.roleMetier),
        region: peer.region || null,
        departement: peer.departement || null,
        phone: peer.phone || null,
        photo: peer.amoPhoto || null,
      },
      messages: msgRows.map((m) => {
        const attachments = m.attachmentPath
          ? [
              {
                name: normalizeOriginalFilename(m.attachmentName || 'Pièce jointe'),
                url: m.attachmentPath.startsWith('/uploads/')
                  ? m.attachmentPath
                  : m.attachmentPath.startsWith('amodiataires/')
                    ? `/uploads/${m.attachmentPath}`
                    : `/api/messages/${m.id}/attachment`,
                mime: m.attachmentMime || undefined,
                size: m.attachmentSize || undefined,
              },
            ]
          : [];
        return {
          id: m.id,
          senderId: Number(m.senderId),
          content: m.content || '',
          attachments,
          isRead: Boolean(m.isRead),
          createdAt: m.createdAt,
        };
      }),
    });
  } catch (err) {
    console.error('[GET /api/amodiataires/chat/direct/:peerUserId/messages]', err);
    res.status(500).json({ message: 'Erreur chargement de la conversation' });
  }
});

// POST /api/amodiataires/chat/direct/:peerUserId/messages
router.post('/direct/:peerUserId/messages', upload.single('file'), async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const userId = Number(user?.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const peerId = Number(req.params.peerUserId);
    if (!Number.isFinite(peerId) || peerId <= 0 || peerId === userId) {
      return res.status(400).json({ message: 'Destinataire invalide.' });
    }

    const content = String(req.body?.content || '').trim();
    const file = req.file;
    if (!content && !file) {
      return res.status(400).json({ message: 'Veuillez écrire un message ou joindre un fichier.' });
    }

    const peerExists = asRows(
      await db.execute(sql`SELECT id FROM users WHERE id = ${peerId} LIMIT 1`)
    );
    if (!peerExists[0]) {
      return res.status(404).json({ message: 'Destinataire introuvable.' });
    }

    const domRows = asRows(
      await db.execute(sql`SELECT id FROM domaines WHERE UPPER(nom_domaine) = 'CHASSE' LIMIT 1`)
    );
    const chasseDomaineId = domRows[0]?.id ? Number(domRows[0].id) : null;

    const attachmentPath = file ? `amodiataires/${file.filename}` : null;
    const attachmentName = file ? normalizeOriginalFilename(file.originalname || file.filename) : null;
    const attachmentMime = file ? file.mimetype : null;
    const attachmentSize = file ? file.size : null;

    const inserted = asRows(
      await db.execute(sql`
        INSERT INTO messages (
          sender_id, recipient_id, subject, content, type, is_read, domaine_id,
          attachment_path, attachment_name, attachment_mime, attachment_size, created_at, updated_at
        ) VALUES (
          ${userId},
          ${peerId},
          NULL,
          ${content || (attachmentName ? `📎 ${attachmentName}` : 'Pièce jointe')},
          'standard',
          FALSE,
          ${chasseDomaineId},
          ${attachmentPath},
          ${attachmentName},
          ${attachmentMime},
          ${attachmentSize},
          NOW(),
          NOW()
        )
        RETURNING
          id,
          sender_id AS "senderId",
          recipient_id AS "recipientId",
          content,
          attachment_path AS "attachmentPath",
          attachment_name AS "attachmentName",
          attachment_mime AS "attachmentMime",
          attachment_size AS "attachmentSize",
          is_read AS "isRead",
          created_at AS "createdAt"
      `)
    );

    const created = inserted[0];
    const notificationService = (req.app as any).notificationService;
    if (notificationService) {
      notificationService
        .broadcastToUsers([peerId], {
          title: `Nouveau message de ${user.firstName || user.username || 'Amodiataire'}`,
          body: content || `📎 ${attachmentName || 'Pièce jointe'}`,
          data: { type: 'DIRECT_MESSAGE', messageId: created?.id, senderId: userId },
        })
        .catch(() => {});
    }

    res.status(201).json({
      id: created.id,
      senderId: Number(created.senderId),
      content: created.content || '',
      attachments: attachmentPath
        ? [
            {
              name: attachmentName || 'Pièce jointe',
              url: `/uploads/${attachmentPath}`,
              mime: attachmentMime || undefined,
              size: attachmentSize || undefined,
            },
          ]
        : [],
      isRead: false,
      createdAt: created.createdAt,
    });
  } catch (err) {
    console.error('[POST /api/amodiataires/chat/direct/:peerUserId/messages]', err);
    res.status(500).json({ message: "Erreur lors de l'envoi du message" });
  }
});

export default router;
