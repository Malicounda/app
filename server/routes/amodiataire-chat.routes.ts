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

const MAX_CHAT_FILE_SIZE_BYTES = 3 * 1024 * 1024; // 3 Mo max
const ALLOWED_CHAT_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf']);
const ALLOWED_CHAT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

function toAmodiataireFileUrl(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;
  if (s.startsWith('/uploads/amodiataires/')) {
    return `/api/amodiataires/files/${encodeURIComponent(path.basename(s))}`;
  }
  if (s.startsWith('amodiataires/')) {
    return `/api/amodiataires/files/${encodeURIComponent(path.basename(s))}`;
  }
  return s;
}

function unlinkLocalAmodiataireFile(rawPathOrUrl: unknown) {
  const s = typeof rawPathOrUrl === 'string' ? rawPathOrUrl.trim() : '';
  if (!s) return;
  if (
    !s.startsWith('/uploads/amodiataires/') &&
    !s.startsWith('amodiataires/') &&
    !s.startsWith('/api/amodiataires/files/')
  ) {
    return;
  }
  try {
    const rawName = s.split('?')[0];
    const base = path.basename(decodeURIComponent(rawName));
    if (!base || base === '.' || base === '..') return;
    const fullPath = path.join(chatUploadsDir, base);
    if (fullPath.startsWith(chatUploadsDir) && fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  } catch {}
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, chatUploadsDir),
  filename: (_req, file, cb) => {
    const original = normalizeOriginalFilename(file.originalname || 'file');
    const ext = (path.extname(original) || '').toLowerCase();
    const base = path.basename(original, path.extname(original) || '');
    const safeBase = sanitizeFilename(base).slice(0, 80) || 'doc';
    const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    cb(null, `${unique}-${safeBase}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_CHAT_FILE_SIZE_BYTES, files: 5 },
  fileFilter: (_req, file, cb) => {
    const original = normalizeOriginalFilename(file.originalname || '');
    const ext = path.extname(original).toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase().trim();
    const extAllowed = ALLOWED_CHAT_EXTENSIONS.has(ext);
    const mimeAllowed = !mime || mime === 'application/octet-stream' ? extAllowed : ALLOWED_CHAT_MIMES.has(mime);
    if (!extAllowed || !mimeAllowed) {
      const err: any = new Error(
        'Type de fichier non autorisé. Seules les photos (JPG, PNG, WEBP, GIF) et les fichiers PDF (max 3 Mo) sont acceptés.'
      );
      err.code = 'INVALID_FILE_TYPE';
      return cb(err);
    }
    cb(null, true);
  },
});

function runChatUpload(mw: express.RequestHandler): express.RequestHandler {
  return (req, res, next) => {
    mw(req, res, (err: any) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            message: 'Fichier trop volumineux. La taille maximale autorisée est de 3 Mo.',
          });
        }
        return res.status(400).json({
          message: "Impossible d'envoyer ces fichiers (maximum 5 fichiers de 3 Mo chacun).",
        });
      }
      if (err?.code === 'INVALID_FILE_TYPE') {
        return res.status(400).json({ message: err.message });
      }
      return res.status(400).json({ message: err?.message || 'Erreur lors du téléversement du fichier.' });
    });
  };
}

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
  if (r === 'admin') return 'Administrateur de la Chasse';
  if (r === 'agent') return grade ? `Agent Régional (${grade})` : 'Agent Régional';
  if (r === 'sous-secteur') return grade ? `Agent Sous-Secteur (${grade})` : 'Agent Sous-Secteur';
  if (r === 'sub-agent') return grade ? `Agent Secteur (${grade})` : 'Agent Secteur';
  return role ? String(role) : 'Utilisateur';
}

function isSousSecteurRow(u: {
  role?: unknown;
  serviceLocation?: unknown;
  sousService?: unknown;
  roleMetier?: unknown;
}): boolean {
  const roleStr = normalizeStr(u.role);
  if (roleStr === 'sous-secteur' || roleStr === 'sous secteur') return true;
  const fields = [u.serviceLocation, u.sousService, u.roleMetier].map((v) => normalizeStr(v));
  return fields.some((f) => f.includes('sous-secteur') || f.includes('sous secteur'));
}

function isAgentLikeRole(role: unknown): boolean {
  const r = String(role || '').toLowerCase().trim();
  return [
    'agent',
    'sub-agent',
    'sous-secteur',
    'brigade',
    'triage',
    'poste-control',
    'admin',
  ].includes(r);
}

function formatAgentDisplayName(u: {
  grade?: unknown;
  agentPrenom?: unknown;
  firstName?: unknown;
  username?: unknown;
}): string {
  const grade = String(u.grade || '').trim();
  const prenom = String(u.agentPrenom || u.firstName || '').trim();
  if (grade && prenom) return `${grade} ${prenom}`;
  if (prenom) return prenom;
  if (grade) return grade;
  return String(u.username || 'Agent').trim();
}

function resolveContactDisplay(
  u: {
    id?: unknown;
    username?: unknown;
    firstName?: unknown;
    lastName?: unknown;
    role?: unknown;
    region?: unknown;
    departement?: unknown;
    serviceLocation?: unknown;
    sousService?: unknown;
    isSuperAdmin?: unknown;
    amoName?: unknown;
    grade?: unknown;
    agentPrenom?: unknown;
    roleMetier?: unknown;
  },
  viewerIsAmodiataire: boolean
): {
  name: string;
  roleLabel: string;
  region: string | null;
  departement: string | null;
} {
  if (Boolean(u.isSuperAdmin)) {
    return {
      name: 'Support Technique',
      roleLabel: '',
      region: null,
      departement: null,
    };
  }
  if (viewerIsAmodiataire && isAgentLikeRole(u.role)) {
    const r = String(u.role || '').toLowerCase();
    let roleLabel = 'Agent';
    if (isSousSecteurRow(u)) {
      roleLabel = u.departement ? `Agent Sous-Secteur (${u.departement})` : 'Agent Sous-Secteur';
    } else if (r === 'sub-agent') {
      roleLabel = u.departement ? `Agent Secteur (${u.departement})` : 'Agent Secteur';
    } else if (r === 'agent') {
      roleLabel = u.region ? `Agent Régional (${u.region})` : 'Agent Régional';
    } else if (r === 'admin') {
      roleLabel = 'Administrateur de la Chasse';
    } else {
      roleLabel = roleToFrenchLabel(u.role, u.grade, u.roleMetier);
    }
    return {
      name: formatAgentDisplayName(u),
      roleLabel,
      region: u.region ? String(u.region) : null,
      departement: u.departement ? String(u.departement) : null,
    };
  }
  return {
    name:
      (typeof u.amoName === 'string' && u.amoName.trim()) ||
      `${u.firstName || ''} ${u.lastName || ''}`.trim() ||
      String(u.username || `Utilisateur #${u.id || ''}`),
    roleLabel: roleToFrenchLabel(u.role, u.grade, u.roleMetier),
    region: u.region ? String(u.region) : null,
    departement: u.departement ? String(u.departement) : null,
  };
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
  return arr.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const next: any = { ...item };
    if (typeof next.name === 'string') {
      next.name = normalizeOriginalFilename(next.name);
    }
    if (typeof next.url === 'string') {
      next.url = toAmodiataireFileUrl(next.url) || next.url;
    }
    return next;
  });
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
  zoneRegions: string[];
  zoneDepartements: string[];
}> {
  await ensureAmodiatairesSchema();
  const roleLower = String(userRole || '').toLowerCase();
  const rooms: ChatRoomDescriptor[] = [];
  let amodiataireRow: any | null = null;
  let resolvedRegion: string | null = null;
  let resolvedDepartement: string | null = null;
  const zoneRegionsSet = new Set<string>();
  const zoneDepartementsSet = new Set<string>();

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

      if (typeof amodiataireRow.region === 'string' && amodiataireRow.region.trim()) {
        zoneRegionsSet.add(amodiataireRow.region.trim());
      }
      if (typeof amodiataireRow.departement === 'string' && amodiataireRow.departement.trim()) {
        zoneDepartementsSet.add(amodiataireRow.departement.trim());
      }
      for (const z of myZones) {
        if (typeof z.region === 'string' && z.region.trim()) {
          zoneRegionsSet.add(z.region.trim());
        }
        if (typeof z.departement === 'string' && z.departement.trim()) {
          zoneDepartementsSet.add(z.departement.trim());
        }
      }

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
        photo: toAmodiataireFileUrl(amodiataireRow.photo),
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
              photo: toAmodiataireFileUrl(a.photo),
            });
          }
        }
        if (!regMembersMap.has(userId)) {
          regMembersMap.set(userId, {
            id: userId,
            name: amodiataireRow.name || 'Amodiataire',
            role: 'amodiataire',
            roleLabel: 'Amodiataire',
            photo: toAmodiataireFileUrl(amodiataireRow.photo),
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
          photo: toAmodiataireFileUrl(amo.photo),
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

  return {
    rooms,
    amodiataireRow,
    resolvedRegion,
    resolvedDepartement,
    zoneRegions: Array.from(zoneRegionsSet),
    zoneDepartements: Array.from(zoneDepartementsSet),
  };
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

    const viewerIsAmodiataire = String(user.role || '').toLowerCase() === 'amodiataire';
    const {
      rooms,
      amodiataireRow,
      resolvedRegion,
      resolvedDepartement,
      zoneRegions,
      zoneDepartements,
    } = await resolveUserAmodiataireRooms(userId, user.role);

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

    // Contacts officiels épinglés :
    // 1) Support Technique (SuperAdmin uniquement — sans nom personnel ni sous-titre)
    // 2) Un SEUL agent territorial actif par ordre de proximité :
    //    Sous-Secteur -> Secteur (Département) -> Agent Régional -> Administrateur de la Chasse (repli uniquement)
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

    if (viewerIsAmodiataire) {
      const seenOfficialIds = new Set<number>([userId]);

      // 1) Support Technique (SuperAdmin actif uniquement, affiché sobrement "Support Technique")
      const supportRows = asRows(
        await db.execute(sql`
          SELECT u.id, u.username, u.role
          FROM users u
          WHERE COALESCE(u.is_active, true) = true
            AND COALESCE(u.active, true) = true
            AND COALESCE(u.is_suspended, false) = false
            AND (
              COALESCE(u.is_super_admin, false) = true
              OR EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = u.id)
            )
            AND u.id <> ${userId}
          ORDER BY COALESCE(u.is_super_admin, false) DESC, u.id ASC
          LIMIT 1
        `)
      );
      if (supportRows[0]) {
        const s = supportRows[0];
        const sid = Number(s.id);
        if (Number.isFinite(sid) && !seenOfficialIds.has(sid)) {
          seenOfficialIds.add(sid);
          officialContacts.push({
            id: sid,
            name: 'Support Technique',
            username: s.username,
            role: s.role,
            roleLabel: '',
            category: 'support',
            region: null,
            departement: null,
            phone: null,
          });
        }
      }

      // 2) Un SEUL agent territorial actif selon la cascade :
      //    Sous-Secteur > Secteur > Agent Régional > Administrateur de la Chasse (repli uniquement)
      const targetRegions = new Set<string>(
        [...zoneRegions, resolvedRegion, user.region]
          .map((v) => normalizeStr(v))
          .filter(Boolean)
      );
      const targetDepts = new Set<string>(
        [...zoneDepartements, resolvedDepartement, user.departement]
          .map((v) => normalizeDeptStr(v))
          .filter(Boolean)
      );

      const matchesTargetDept = (raw: unknown): boolean => {
        const val = normalizeDeptStr(raw);
        if (!val || targetDepts.size === 0) return false;
        for (const d of targetDepts) {
          if (val === d || val.includes(d) || d.includes(val)) return true;
        }
        return false;
      };

      const matchesTargetRegion = (raw: unknown): boolean => {
        const val = normalizeStr(raw);
        if (!val || targetRegions.size === 0) return false;
        return targetRegions.has(val);
      };

      const candidateAgents = asRows(
        await db.execute(sql`
          SELECT
            u.id, u.username, u.first_name AS "firstName", u.last_name AS "lastName",
            u.role, u.phone, u.region, u.departement, u.commune, u.arrondissement,
            u.service_location AS "serviceLocation", u.sous_service AS "sousService",
            ag.grade, ag.prenom AS "agentPrenom", rm.label_fr AS "roleMetier",
            EXISTS (
              SELECT 1 FROM user_domains ud
              WHERE ud.user_id = u.id
                AND UPPER(COALESCE(ud.domain, '')) = 'CHASSE'
                AND COALESCE(ud.active, true) = true
            ) AS "hasChasseDomain"
          FROM users u
          LEFT JOIN agents ag ON ag.user_id = u.id
          LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
          WHERE COALESCE(u.is_active, true) = true
            AND COALESCE(u.active, true) = true
            AND COALESCE(u.is_suspended, false) = false
            AND COALESCE(u.is_super_admin, false) = false
            AND NOT EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = u.id)
            AND LOWER(COALESCE(u.role::text, '')) IN ('sous-secteur', 'sub-agent', 'agent', 'admin')
            AND u.id <> ${userId}
          ORDER BY u.id ASC
        `)
      );

      // Niveau 1 : Agent Sous-Secteur actif dans la zone / département
      const sousSecteurMatches = candidateAgents.filter(
        (c) =>
          isSousSecteurRow(c) &&
          (matchesTargetDept(c.departement) ||
            matchesTargetDept(c.commune) ||
            matchesTargetDept(c.arrondissement) ||
            (targetDepts.size === 0 && matchesTargetRegion(c.region)))
      );

      // Niveau 2 : Agent Secteur / Département actif dans le département
      const secteurMatches = candidateAgents.filter(
        (c) =>
          normalizeStr(c.role) === 'sub-agent' &&
          !isSousSecteurRow(c) &&
          matchesTargetDept(c.departement)
      );

      // Niveau 3 : Agent Régional actif dans la région
      const regionalMatches = candidateAgents.filter(
        (c) => normalizeStr(c.role) === 'agent' && matchesTargetRegion(c.region)
      );

      // Niveau 4 (repli uniquement) : Administrateur de la Chasse actif
      const adminChasseMatches = candidateAgents
        .filter((c) => normalizeStr(c.role) === 'admin')
        .sort((a, b) => Number(Boolean(b.hasChasseDomain)) - Number(Boolean(a.hasChasseDomain)));

      let chosen: any = null;
      let chosenCategory: 'departement' | 'regional' = 'departement';
      let chosenRoleLabel = '';

      if (sousSecteurMatches.length > 0) {
        chosen = sousSecteurMatches[0];
        chosenCategory = 'departement';
        chosenRoleLabel = chosen.departement
          ? `Agent Sous-Secteur (${chosen.departement})`
          : 'Agent Sous-Secteur';
      } else if (secteurMatches.length > 0) {
        chosen = secteurMatches[0];
        chosenCategory = 'departement';
        chosenRoleLabel = chosen.departement
          ? `Agent Secteur (${chosen.departement})`
          : 'Agent Secteur';
      } else if (regionalMatches.length > 0) {
        chosen = regionalMatches[0];
        chosenCategory = 'regional';
        chosenRoleLabel = chosen.region
          ? `Agent Régional (${chosen.region})`
          : 'Agent Régional';
      } else if (adminChasseMatches.length > 0) {
        chosen = adminChasseMatches[0];
        chosenCategory = 'regional';
        chosenRoleLabel = 'Administrateur de la Chasse';
      }

      if (chosen) {
        const cid = Number(chosen.id);
        if (Number.isFinite(cid) && !seenOfficialIds.has(cid)) {
          seenOfficialIds.add(cid);
          officialContacts.push({
            id: cid,
            name: formatAgentDisplayName(chosen),
            username: chosen.username,
            role: chosen.role,
            roleLabel: chosenRoleLabel,
            category: chosenCategory,
            region: chosen.region || null,
            departement: chosen.departement || null,
            phone: chosen.phone || null,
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
            u.service_location AS "serviceLocation", u.sous_service AS "sousService",
            (
              COALESCE(u.is_super_admin, false) = true
              OR EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = u.id)
            ) AS "isSuperAdmin",
            a.name AS "amoName", a.company_name AS "amoCompany", a.photo AS "amoPhoto",
            ag.grade, ag.prenom AS "agentPrenom", rm.label_fr AS "roleMetier"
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
          const display = resolveContactDisplay(u, viewerIsAmodiataire);
          return {
            peerId: conv.peerId,
            name: display.name,
            username: u.username,
            role: u.role,
            roleLabel: display.roleLabel,
            region: display.region,
            departement: display.departement,
            phone: u.isSuperAdmin ? null : u.phone || null,
            photo: u.isSuperAdmin ? null : toAmodiataireFileUrl(u.amoPhoto),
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

    const viewerIsAmodiataire = String(user.role || '').toLowerCase() === 'amodiataire';
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      return res.json([]);
    }
    const likePattern = `%${q}%`;
    const phoneDigits = q.replace(/[^\d+]/g, '');
    const hasPhoneSearch = phoneDigits.length >= 2;
    const phonePattern = hasPhoneSearch ? `%${phoneDigits}%` : '__NO_PHONE_MATCH__';

    const rows = asRows(
      await db.execute(sql`
        SELECT
          u.id, u.username, u.first_name AS "firstName", u.last_name AS "lastName",
          u.role, u.phone, u.region, u.departement,
          u.service_location AS "serviceLocation", u.sous_service AS "sousService",
          (
            COALESCE(u.is_super_admin, false) = true
            OR EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = u.id)
          ) AS "isSuperAdmin",
          a.name AS "amoName", a.company_name AS "amoCompany", a.photo AS "amoPhoto",
          ag.grade, ag.prenom AS "agentPrenom", rm.label_fr AS "roleMetier"
        FROM users u
        LEFT JOIN amodiataires a ON a.user_id = u.id
        LEFT JOIN agents ag ON ag.user_id = u.id
        LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
        WHERE COALESCE(u.is_active, true) = true
          AND COALESCE(u.active, true) = true
          AND COALESCE(u.is_suspended, false) = false
          AND u.id <> ${userId}
          AND (
            LOWER(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(ag.grade, '') || ' ' || COALESCE(ag.prenom, COALESCE(u.first_name, ''))) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(u.username, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(u.phone, '')) LIKE LOWER(${likePattern})
            OR (${hasPhoneSearch} AND REGEXP_REPLACE(COALESCE(u.phone, ''), '[^0-9+]', '', 'g') LIKE ${phonePattern})
            OR LOWER(COALESCE(u.region, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(u.departement, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(a.name, '')) LIKE LOWER(${likePattern})
            OR LOWER(COALESCE(a.company_name, '')) LIKE LOWER(${likePattern})
          )
        ORDER BY
          CASE LOWER(COALESCE(u.role::text, ''))
            WHEN 'amodiataire' THEN 1
            WHEN 'hunting-guide' THEN 2
            WHEN 'sous-secteur' THEN 3
            WHEN 'sub-agent' THEN 4
            WHEN 'agent' THEN 5
            WHEN 'admin' THEN 6
            ELSE 7
          END,
          u.first_name ASC NULLS LAST
        LIMIT 25
      `)
    );

    const contacts = rows.map((u) => {
      const display = resolveContactDisplay(u, viewerIsAmodiataire);
      return {
        id: Number(u.id),
        name: display.name,
        username: u.username,
        role: u.role,
        roleLabel: display.roleLabel,
        region: display.region,
        departement: display.departement,
        phone: u.isSuperAdmin ? null : u.phone || null,
        photo: u.isSuperAdmin ? null : toAmodiataireFileUrl(u.amoPhoto),
      };
    });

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
router.post(
  '/rooms/:roomKey/messages',
  runChatUpload(upload.array('files', 5)),
  async (req: Request, res: Response) => {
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
        url: `/api/amodiataires/files/${encodeURIComponent(f.filename)}`,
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
  }
);

// DELETE /api/amodiataires/chat/rooms/:roomKey/messages/:messageId
router.delete('/rooms/:roomKey/messages/:messageId', async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const userId = Number(user?.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const roomKey = decodeURIComponent(String(req.params.roomKey || '').trim());
    const messageId = Number(req.params.messageId);
    if (!Number.isFinite(messageId) || messageId <= 0) {
      return res.status(400).json({ message: 'Identifiant de message invalide.' });
    }

    const { rooms } = await resolveUserAmodiataireRooms(userId, user.role);
    const room = rooms.find((r) => r.roomKey === roomKey);
    if (!room) {
      return res.status(403).json({ message: 'Accès non autorisé à ce groupe de discussion.' });
    }

    const existingRows = asRows(
      await db.execute(sql`
        SELECT id, sender_id AS "senderId", attachments
        FROM amodiataire_group_messages
        WHERE id = ${messageId} AND room_key = ${roomKey}
        LIMIT 1
      `)
    );
    const msg = existingRows[0];
    if (!msg) {
      return res.status(404).json({ message: 'Message introuvable.' });
    }
    if (Number(msg.senderId) !== userId && !user?.isSuperAdmin) {
      return res.status(403).json({ message: 'Vous ne pouvez supprimer que vos propres messages.' });
    }

    await db.execute(sql`
      DELETE FROM amodiataire_group_messages
      WHERE id = ${messageId} AND room_key = ${roomKey}
    `);

    const atts = normalizeAttachments(msg.attachments);
    for (const att of atts) {
      unlinkLocalAmodiataireFile(att?.url);
      if (att?.filename) unlinkLocalAmodiataireFile(`amodiataires/${att.filename}`);
    }

    res.json({ deleted: true, id: messageId });
  } catch (err) {
    console.error('[DELETE /api/amodiataires/chat/rooms/:roomKey/messages/:messageId]', err);
    res.status(500).json({ message: 'Erreur lors de la suppression du message' });
  }
});

// GET /api/amodiataires/chat/direct/:peerUserId/messages
router.get('/direct/:peerUserId/messages', async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const userId = Number(user?.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const viewerIsAmodiataire = String(user.role || '').toLowerCase() === 'amodiataire';
    const peerId = Number(req.params.peerUserId);
    if (!Number.isFinite(peerId) || peerId <= 0 || peerId === userId) {
      return res.status(400).json({ message: 'Destinataire invalide.' });
    }

    const peerRows = asRows(
      await db.execute(sql`
        SELECT
          u.id, u.username, u.first_name AS "firstName", u.last_name AS "lastName",
          u.role, u.phone, u.region, u.departement,
          u.service_location AS "serviceLocation", u.sous_service AS "sousService",
          (
            COALESCE(u.is_super_admin, false) = true
            OR EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = u.id)
          ) AS "isSuperAdmin",
          a.name AS "amoName", a.photo AS "amoPhoto",
          ag.grade, ag.prenom AS "agentPrenom", rm.label_fr AS "roleMetier"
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

    const peerDisplay = resolveContactDisplay(peer, viewerIsAmodiataire);

    res.json({
      peer: {
        id: peerId,
        name: peerDisplay.name,
        username: peer.username,
        role: peer.role,
        roleLabel: peerDisplay.roleLabel,
        region: peerDisplay.region,
        departement: peerDisplay.departement,
        phone: peer.isSuperAdmin ? null : peer.phone || null,
        photo: peer.isSuperAdmin ? null : toAmodiataireFileUrl(peer.amoPhoto),
      },
      messages: msgRows.map((m) => {
        const rawPath = typeof m.attachmentPath === 'string' ? m.attachmentPath.trim() : '';
        const attachments = rawPath
          ? [
              {
                name: normalizeOriginalFilename(m.attachmentName || 'Pièce jointe'),
                url:
                  rawPath.startsWith('/uploads/amodiataires/') || rawPath.startsWith('amodiataires/')
                    ? toAmodiataireFileUrl(rawPath) || `/api/messages/${m.id}/attachment`
                    : rawPath.startsWith('/api/')
                      ? rawPath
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
router.post(
  '/direct/:peerUserId/messages',
  runChatUpload(upload.single('file')),
  async (req: Request, res: Response) => {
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
                url: toAmodiataireFileUrl(attachmentPath) || `/api/messages/${created.id}/attachment`,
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
  }
);

// DELETE /api/amodiataires/chat/direct/:peerUserId/messages/:messageId
router.delete('/direct/:peerUserId/messages/:messageId', async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const userId = Number(user?.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const peerId = Number(req.params.peerUserId);
    const messageId = Number(req.params.messageId);
    if (!Number.isFinite(peerId) || peerId <= 0 || !Number.isFinite(messageId) || messageId <= 0) {
      return res.status(400).json({ message: 'Paramètres invalides.' });
    }

    const existingRows = asRows(
      await db.execute(sql`
        SELECT id, sender_id AS "senderId", attachment_path AS "attachmentPath"
        FROM messages
        WHERE id = ${messageId}
          AND sender_id = ${userId}
          AND recipient_id = ${peerId}
          AND deleted_at_sender IS NULL
        LIMIT 1
      `)
    );
    const msg = existingRows[0];
    if (!msg) {
      return res.status(404).json({ message: 'Message introuvable ou déjà supprimé.' });
    }

    await db.execute(sql`
      UPDATE messages
      SET deleted_at = NOW(), deleted_at_sender = NOW(), updated_at = NOW()
      WHERE id = ${messageId} AND sender_id = ${userId}
    `);

    if (msg.attachmentPath) {
      unlinkLocalAmodiataireFile(msg.attachmentPath);
    }

    res.json({ deleted: true, id: messageId });
  } catch (err) {
    console.error('[DELETE /api/amodiataires/chat/direct/:peerUserId/messages/:messageId]', err);
    res.status(500).json({ message: 'Erreur lors de la suppression du message' });
  }
});

export default router;
