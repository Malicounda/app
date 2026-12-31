import { and, eq, inArray, or, sql, gt } from 'drizzle-orm';
import { Request, Response, Router } from 'express';
import crypto from 'crypto';
import multer from 'multer';
import { getRedisClient, checkDistributedRateLimit } from '../lib/redisClient.js';
import { agents, rolesMetier, superAdmins, userDomains, users, messages } from '../../shared/schema.js';
import { db } from '../db.js';
import { normalizeOriginalFilename } from '../lib/filenameEncoding.js';
import { extractExpectedVersion, sendVersionConflict } from '../lib/optimisticLock.js';
import { parsePaginationParams, setPaginationHeaders } from '../lib/pagination.js';
import { isValidAttachmentKey } from '../lib/uploadsPath.js';
import {
  guessMimeFromFilename,
  persistMessageAttachment,
  readMessageAttachment,
} from '../lib/messageAttachmentStorage.js';
import { MessagingService, DomainResolver } from '../services/messaging.service.js';
import {
  buildParticipantMap,
  isExternalHunterOrGuideViewer,
} from '../lib/messagingParticipants.js';
import { storage } from '../storage.js';
import { emitSocketEventToUser } from '../lib/socketEvents.js';
import { getUnreadAmodiataireGroupCount } from './amodiataire-chat.routes.js';
import { getUnreadHunterGroupCount } from './hunter-groups.routes.js';
import { isUserFeatureBlocked } from '../controllers/navMenuRules.controller.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';

const router = Router();

const MSG_ATTACH_TICKET_PREFIX = 'scodi:msg-attach-ticket:';
const MSG_ATTACH_TICKET_TTL_SECONDS = 120;
const localMsgAttachTickets = new Map<string, { messageId: number; isGroup: boolean; expiresAt: number }>();

function pruneLocalMsgAttachTickets(): void {
  const now = Date.now();
  for (const [k, v] of localMsgAttachTickets.entries()) {
    if (v.expiresAt <= now) localMsgAttachTickets.delete(k);
  }
}

async function canAccessIndividualMessage(userId: number, reqUser: any, message: any): Promise<boolean> {
  const isSuper = reqUser?.isSuperAdmin === true || reqUser?.role === 'superadmin';
  if (isSuper || Number(message.senderId) === Number(userId) || Number(message.recipientId) === Number(userId)) {
    return true;
  }
  const [userRow] = await db
    .select({ isSuperAdmin: users.isSuperAdmin, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const userRoleStr = String(userRow?.role || '');
  if (userRow?.isSuperAdmin === true || userRoleStr === 'superadmin' || userRoleStr === 'super_admin') {
    return true;
  }
  const superAdminRow = await db
    .select({ id: superAdmins.userId })
    .from(superAdmins)
    .where(eq(superAdmins.userId, userId))
    .limit(1);
  return Boolean(superAdminRow && superAdminRow.length > 0);
}

function canAccessGroupMessage(userId: number, reqUser: any, groupMessage: any): boolean {
  const callerRole = String(reqUser?.role || '').toLowerCase();
  const isPrivileged =
    Boolean(reqUser?.isSuperAdmin) ||
    callerRole === 'admin' ||
    callerRole === 'superadmin' ||
    callerRole === 'super_admin' ||
    Number(groupMessage.senderId) === Number(userId);
  if (isPrivileged) return true;
  const targetRole = String(groupMessage.targetRole || '').trim().toLowerCase();
  const targetRegion = String(groupMessage.targetRegion || '').trim().toLowerCase();
  const userRegion = String(reqUser?.region || '').trim().toLowerCase();
  const roleMatches = !targetRole || targetRole === 'all' || targetRole === callerRole;
  const regionMatches = !targetRegion || targetRegion === userRegion;
  return roleMatches && regionMatches;
}

// Crée un jeton temporaire opaque (120s) pour enregistrer une pièce jointe message sur APK (zéro JWT en URL)
router.post('/attachment-ticket', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const userId = Number((req as any)?.user?.id || 0);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const messageId = Number(req.body?.messageId);
    const isGroup = Boolean(req.body?.isGroup);
    if (!Number.isInteger(messageId) || messageId <= 0 || messageId > 2147483647) {
      return res.status(400).json({ message: 'Identifiant de message invalide.' });
    }

    const rl = await checkDistributedRateLimit(`msg-attach-ticket:${userId}`, 30, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ message: 'Trop de requêtes de téléchargement.' });
    }

    let filename = 'fichier';
    if (isGroup) {
      const groupMessage = await storage.getGroupMessage(messageId);
      if (!groupMessage || !groupMessage.attachmentPath) {
        return res.status(404).json({ message: 'Pièce jointe introuvable.' });
      }
      if (!canAccessGroupMessage(userId, (req as any).user, groupMessage)) {
        return res.status(403).json({ message: 'Accès refusé à cette pièce jointe.' });
      }
      filename = normalizeOriginalFilename(groupMessage.attachmentName || 'fichier');
    } else {
      const message = await storage.getMessage(messageId);
      if (!message || !message.attachmentPath) {
        return res.status(404).json({ message: 'Pièce jointe introuvable.' });
      }
      if (!(await canAccessIndividualMessage(userId, (req as any).user, message))) {
        return res.status(403).json({ message: 'Accès refusé.' });
      }
      filename = normalizeOriginalFilename(message.attachmentName || 'fichier');
    }

    const token = crypto.randomBytes(24).toString('base64url');
    const payload = { messageId, isGroup };
    const redis = getRedisClient();
    let storedInRedis = false;
    if (redis && typeof redis.set === 'function') {
      try {
        await redis.set(`${MSG_ATTACH_TICKET_PREFIX}${token}`, JSON.stringify(payload), 'EX', MSG_ATTACH_TICKET_TTL_SECONDS);
        storedInRedis = true;
      } catch {}
    }
    if (!storedInRedis) {
      pruneLocalMsgAttachTickets();
      localMsgAttachTickets.set(token, { ...payload, expiresAt: Date.now() + MSG_ATTACH_TICKET_TTL_SECONDS * 1000 });
    }

    return res.json({
      ticketUrl: `/api/messages/download-ticket/${token}`,
      filename,
      expiresInSeconds: MSG_ATTACH_TICKET_TTL_SECONDS,
    });
  } catch (err) {
    console.error('[POST /api/messages/attachment-ticket] Erreur:', err);
    return res.status(500).json({ message: 'Impossible de préparer le téléchargement.' });
  }
});

// Route publique par jeton opaque courte durée (120s) pour téléchargement natif Android/iOS
router.get('/download-ticket/:token', async (req: Request, res: Response) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) {
      return res.status(400).json({ message: 'Jeton de téléchargement invalide.' });
    }
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const rl = await checkDistributedRateLimit(`msg-attach-dl:${ip}`, 40, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ message: 'Trop de requêtes de téléchargement.' });
    }

    let entry: { messageId: number; isGroup: boolean } | null = null;
    const redis = getRedisClient();
    if (redis && typeof redis.get === 'function') {
      try {
        const raw = await redis.get(`${MSG_ATTACH_TICKET_PREFIX}${token}`);
        if (raw && typeof raw === 'string') {
          entry = JSON.parse(raw);
        }
      } catch {}
    }
    if (!entry) {
      pruneLocalMsgAttachTickets();
      const local = localMsgAttachTickets.get(token);
      if (local) entry = { messageId: local.messageId, isGroup: local.isGroup };
    }
    if (!entry || !entry.messageId) {
      return res.status(404).send('Lien de téléchargement expiré ou introuvable.');
    }

    const record = entry.isGroup
      ? await storage.getGroupMessage(entry.messageId)
      : await storage.getMessage(entry.messageId);
    if (!record || !record.attachmentPath) {
      return res.status(404).send('Fichier introuvable.');
    }
    const fileData = await readMessageAttachment(record.attachmentPath);
    if (!fileData) {
      return res.status(404).send('Fichier introuvable.');
    }

    const mime = guessMimeFromFilename(
      record.attachmentName || record.attachmentPath,
      record.attachmentMime || undefined
    );
    const fileName = normalizeOriginalFilename(record.attachmentName || 'fichier');
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader('Content-Length', String(fileData.size));
    return res.send(fileData.buffer);
  } catch (err) {
    console.error('[GET /api/messages/download-ticket] Erreur:', err);
    return res.status(500).send('Erreur lors du téléchargement.');
  }
});

// Mémoire → écriture explicite (disque + PostgreSQL) pour éviter toute perte au redéploiement
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (file?.originalname) {
      file.originalname = normalizeOriginalFilename(file.originalname);
    }
    cb(null, true);
  },
});

const handleAttachmentUpload = (req: Request, res: Response, next: import('express').NextFunction) => {
  upload.single('attachment')(req, res, (err: any) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ message: "La pièce jointe est trop volumineuse (max 5 Mo)." });
      }
      return res.status(400).json({ message: "Erreur lors du traitement de la pièce jointe", error: err.message });
    } else if (err) {
      return res.status(400).json({ message: "Erreur inattendue lors de l'upload", error: err.message });
    }
    next();
  });
};

async function resolveUploadedAttachment(req: Request) {
  if (!req.file?.buffer?.length) return null;
  return persistMessageAttachment({
    buffer: req.file.buffer,
    originalName: req.file.originalname,
    mimeType: req.file.mimetype,
  });
}

// Lister des agents par rôle (ex: role=sector). Optionnel: filtrer par région/département de l'utilisateur connecté
router.get('/agents', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const roleParam = String(req.query.role || '').trim().toLowerCase();
    if (!roleParam) return res.status(400).json({ message: 'Paramètre role requis' });

    const current = (req as any)?.user || {};
    const currentUserId = Number(current?.id);
    if (!currentUserId) return res.status(401).json({ message: 'Non authentifié' });

    // isDefaultRole/isSupervisorRole are NOT columns in users table;
    // they come from agents.roleMetierId -> rolesMetier.isDefault/isSupervisor
    const [currentUserRow] = await db
      .select({
        id: users.id,
        role: users.role,
        region: users.region,
        departement: users.departement,
        roleMetierIsSupervisor: (rolesMetier as any).isSupervisor,
      })
      .from(users)
      .leftJoin(agents, eq(agents.userId as any, users.id as any))
      .leftJoin(rolesMetier, eq(rolesMetier.id as any, agents.roleMetierId as any))
      .where(eq(users.id as any, currentUserId as any))
      .limit(1);

    const resolvedCurrent = currentUserRow || current;
    const isSupervisorRoleUser = !!(resolvedCurrent as any)?.roleMetierIsSupervisor;

    const rawDomaineId = (req.query as any)?.domaineId;
    const sanitizedDomaineId = (!rawDomaineId || rawDomaineId === 'undefined')
      ? undefined
      : rawDomaineId;
    const domaineId = await MessagingService.getAuthorizedContext(currentUserId, sanitizedDomaineId, res);
    if (domaineId === false) return;

    // Contexte utilisateur courant pour filtrer par région/département
    const explicitRegion = (req.query.region as string) !== undefined ? String(req.query.region).trim() : '';
    const region = explicitRegion
      ? explicitRegion
      : (String(resolvedCurrent?.role || '').toLowerCase() === 'admin' ? null : (resolvedCurrent?.region || null));
    const departementFilter = (req.query.departement as string)?.trim() || null;

    const viewerRole = String(resolvedCurrent?.role || current?.role || '').trim();
    const isExternalViewer = isExternalHunterOrGuideViewer(viewerRole);

    const isSectorLikeRole = (r: string) => {
      const rr = String(r || '').toLowerCase();
      return rr === 'sector' || rr === 'sub-agent' || rr.includes('sector');
    };

    // ── CAS SPÉCIAL : role=supervisor (domaine ALERTE) ────────────────────────
    // Cherche les utilisateurs dont le rôle métier a isSupervisor = true
    // Filtres optionnels : region et/ou departement
    if (roleParam === 'supervisor') {
      const supervisorUsers = await db
        .select({
          id: users.id,
          region: users.region,
          departement: users.departement,
        })
        .from(users)
        .innerJoin(agents, eq(agents.userId as any, users.id as any))
        .innerJoin(rolesMetier, eq(rolesMetier.id as any, agents.roleMetierId as any))
        .where(
          and(
            eq((rolesMetier as any).isSupervisor as any, true as any),
            eq(users.isActive as any, true as any)
          ) as any
        );

      const norm = (s: any) => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const regionFilter = (req.query.region as string)?.trim() || null;
      const deptFilter = (req.query.departement as string)?.trim() || null;

      const filteredSupervisorIds = (supervisorUsers as any[])
        .filter(u => Number(u.id) !== currentUserId)
        .filter(u => {
          const matchRegion = regionFilter ? norm(u.region) === norm(regionFilter) : true;
          const matchDept = deptFilter ? norm(u.departement) === norm(deptFilter) : true;
          return matchRegion && matchDept;
        })
        .map(u => Number(u.id));

      const pMap = await buildParticipantMap(filteredSupervisorIds, viewerRole);
      const payload = filteredSupervisorIds
        .map((id) => pMap.get(id))
        .filter(Boolean)
        .map((p: any) => ({ ...p, isSupervisor: true }));
      return res.json(payload);
    }
    // ─────────────────────────────────────────────────────────────────────────

    // ── CAS SPÉCIAL : role=support (Support Technique / SuperAdmin accessible à tous) ──
    if (roleParam === 'support') {
      const superIds = await storage.getSuperAdminUserIds();
      const targetIds = superIds.filter((id: number) => Number(id) !== currentUserId);
      if (!targetIds.length) {
        return res.json([]);
      }
      const supportUsers = await db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id as any, targetIds as any), eq(users.isActive as any, true as any)) as any);

      const activeIds = (Array.isArray(supportUsers) ? supportUsers : []).map((u: any) => Number(u.id));
      const pMap = await buildParticipantMap(activeIds, viewerRole);
      const payload = activeIds
        .map((id) => pMap.get(id))
        .filter(Boolean)
        .map((p: any) => ({
          ...p,
          firstName: isExternalViewer ? null : 'Équipe',
          lastName: isExternalViewer ? null : 'Support',
          label: 'Support Technique',
          role: 'support',
          roleMetierLabel: 'Support Technique',
          role_metier_label: 'Support Technique',
          isSuperAdmin: true,
          isSupervisor: false,
        }));
      return res.json(payload);
    }

    const validUserRoles = ['admin', 'chasse', 'agent', 'sub-agent', 'super-admin', 'hunter', 'guide', 'hunting-guide', 'amodiataire'];
    const safeRoleParam = validUserRoles.includes(roleParam) ? roleParam : 'agent';

    const whereRole = roleParam === 'sector'
      ? inArray(users.role as any, ['sub-agent'] as any)
      : eq(users.role as any, safeRoleParam as any);

    const domainUsers = domaineId === null
      ? await db
        .select({
          id: users.id,
          username: users.username,
          email: users.email,
          matricule: users.matricule,
          firstName: users.firstName,
          lastName: users.lastName,
          region: users.region,
          departement: users.departement,
          role: users.role,
          grade: agents.grade,
        })
        .from(users)
        .leftJoin(agents, eq(agents.userId as any, users.id as any))
        .where(and(whereRole as any, eq(users.isActive as any, true as any)) as any)
      : await db
        .select({
          id: users.id,
          username: users.username,
          email: users.email,
          matricule: users.matricule,
          firstName: users.firstName,
          lastName: users.lastName,
          region: users.region,
          departement: users.departement,
          role: users.role,
          grade: agents.grade,
        })
        .from(users)
        .innerJoin(userDomains, and(eq(userDomains.userId, users.id), eq(userDomains.active as any, true as any), eq(userDomains.domaineId as any, domaineId as any)))
        .leftJoin(agents, eq(agents.userId as any, users.id as any))
        .where(and(whereRole as any, eq(users.isActive as any, true as any)) as any);

    const allSuperAdminIds = await storage.getSuperAdminUserIds();
    const superAdminIds = new Set((allSuperAdminIds || []).map((n: any) => Number(n)).filter((n: any) => Number.isFinite(n)));

    const systemAdminUsers = superAdminIds.size > 0
      ? await db
        .select({
          id: users.id,
          username: users.username,
          email: users.email,
          matricule: users.matricule,
          firstName: users.firstName,
          lastName: users.lastName,
          region: users.region,
          departement: users.departement,
          role: users.role,
          grade: agents.grade,
        })
        .from(users)
        .leftJoin(agents, eq(agents.userId as any, users.id as any))
        .where(and(inArray(users.id as any, Array.from(superAdminIds) as any), eq(users.isActive as any, true as any)) as any)
      : [];

    const norm = (s: any) => String(s || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    const filtered = (Array.isArray(domainUsers) ? domainUsers : [])
      .filter((u: any) => {
        const r = String(u?.role || '').toLowerCase();
        const roleOk = roleParam === 'sector'
          ? isSectorLikeRole(r)
          : r === roleParam;
        if (!roleOk) return false;
        if (region && u?.region && norm(u.region) !== norm(region)) return false;
        if (departementFilter && u?.departement && norm(u.departement) !== norm(departementFilter)) return false;
        return true;
      })
      .filter((u: any) => {
        if (roleParam !== 'admin') return true;
        // Admin: inclure uniquement l'admin du domaine (dans ce domaine) - les SuperAdmins sont ajoutés en Support Technique ci-dessous.
        return !superAdminIds.has(Number(u.id));
      });

    // Inclure le Support Technique (SuperAdmin) pour TOUS les utilisateurs (sauf lui-même) afin de faciliter les échanges
    const supportEntries = (roleParam === 'admin')
      ? (Array.isArray(systemAdminUsers) ? systemAdminUsers : []).filter((u: any) => Number(u.id) !== currentUserId)
      : [];

    const mergedForAdmin = roleParam === 'admin'
      ? [...supportEntries, ...filtered]
      : filtered;

    const mergedIds = mergedForAdmin.map((u: any) => Number(u.id)).filter((n) => Number.isFinite(n) && n > 0);
    const participantMap = await buildParticipantMap(mergedIds, viewerRole);

    const payload = mergedForAdmin.map((u: any) => {
      const enriched = participantMap.get(Number(u.id));
      if (enriched) {
        return { ...enriched, isSupervisor: false };
      }
      const isSuper = superAdminIds.has(Number(u.id));
      return {
        id: u.id,
        username: isExternalViewer ? null : (u.username ?? null),
        email: isExternalViewer ? null : (u.email ?? null),
        matricule: isExternalViewer ? null : (u.matricule ?? null),
        firstName: isExternalViewer ? null : (isSuper ? 'Équipe' : (u.firstName ?? null)),
        lastName: isExternalViewer ? null : (isSuper ? 'Support' : (u.lastName ?? null)),
        grade: isExternalViewer || isSuper ? null : (u.grade ?? null),
        label: isSuper ? 'Support Technique' : (isExternalViewer ? 'Agent' : ([u.firstName, u.lastName].filter(Boolean).join(' ').trim() || (u.username ?? `#${u.id}`))),
        region: isExternalViewer || isSuper ? null : (u.region ?? null),
        departement: isExternalViewer || isSuper ? null : (u.departement ?? null),
        role: isSuper ? 'support' : (u.role ?? null),
        roleMetierLabel: isSuper ? 'Support Technique' : null,
        role_metier_label: isSuper ? 'Support Technique' : null,
        isSuperAdmin: isSuper,
        isSupervisor: false,
      };
    });
    res.json(payload);
  } catch (error) {
    console.error('Erreur lors de la liste des agents:', error);
    res.status(500).json({ message: 'Erreur serveur' });
  }
});

// Transférer un message individuel vers des agents de secteur
router.post('/:id/forward', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const parentId = Number(req.params.id);
    const user = (req as any)?.user;
    const senderId = user?.id;
    const role = user?.role;
    if (!senderId) return res.status(401).json({ message: 'Non authentifié' });

    // Autoriser uniquement certains rôles (ex: agent régional)
    const allowedRoles = new Set(['agent', 'regional', 'chef-regional']);
    if (role && !allowedRoles.has(String(role))) {
      return res.status(403).json({ message: 'Transfert non autorisé pour ce rôle' });
    }

    const parent = await storage.getMessage(parentId);
    if (!parent) return res.status(404).json({ message: 'Message à transférer introuvable' });
    if (parent.senderId !== senderId && parent.recipientId !== senderId) {
      return res.status(403).json({ message: 'Accès refusé' });
    }

    const subject = (req.body?.subject ?? parent.subject) as string | undefined;
    const content = (req.body?.content ?? parent.content) as string;
    const recipientIdsValue = (req.body as any)?.recipientIds;
    const recipientIdentifiersValue = (req.body as any)?.recipientIdentifiers;
    const recipientIds: number[] = Array.isArray(recipientIdsValue)
      ? recipientIdsValue.map((v: any) => Number(v)).filter((n: number) => Number.isFinite(n) && n > 0)
      : typeof recipientIdsValue === 'string'
        ? (() => { try { const arr = JSON.parse(recipientIdsValue); return Array.isArray(arr) ? arr.map((v: any) => Number(v)).filter((n: number) => Number.isFinite(n) && n > 0) : []; } catch { return []; } })()
        : [];
    // Identifiants libres: emails / téléphones / usernames / matricules / N° chasseur
    const identifiers: string[] = Array.isArray(recipientIdentifiersValue)
      ? (recipientIdentifiersValue as any[]).map((s) => String(s)).filter((s) => s && s.trim())
      : typeof recipientIdentifiersValue === 'string'
        ? String(recipientIdentifiersValue).split(',').map((s) => s.trim()).filter(Boolean)
        : [];

    // Résoudre les identifiants vers IDs utilisateurs
    const resolvedIds: number[] = [];
    for (const ident of identifiers) {
      try {
        const u = await storage.findUserByIdentifier(ident);
        if (u?.id && Number.isFinite(Number(u.id))) {
          resolvedIds.push(Number(u.id));
        }
      } catch (e) {
        console.warn('[POST /messages/:id/forward] failed to resolve identifier', ident, e);
      }
    }

    const combinedCandidateIds = Array.from(new Set([...(recipientIds || []), ...resolvedIds]));
    if (!combinedCandidateIds.length) return res.status(400).json({ message: 'Aucun destinataire fourni (IDs ou identifiants)' });

    // Restreindre aux agents secteur/sub-agent de la même région que l'expéditeur
    const currentRegion = user?.region || null;
    const recipientUsers = await storage.getUsersByIds(combinedCandidateIds as number[]);
    const allowedRecipients = (Array.isArray(recipientUsers) ? recipientUsers : []).filter((u: any) => {
      const role = String(u?.role || '').toLowerCase();
      const sameRegion = !currentRegion || !u?.region ? true : String(u.region).trim().toLowerCase() === String(currentRegion).trim().toLowerCase();
      // Autoriser tout utilisateur résolu par identifiant (guides/hunters/users) mais exiger la même région si info disponible
      // Pour les sélections via la liste secteur, on avait déjà filtré côté /agents; ici on ne force pas le rôle, seulement la région
      return sameRegion;
    }).map((u: any) => u.id);

    if (allowedRecipients.length === 0) {
      return res.status(400).json({ message: "Aucun destinataire autorisé (même région et rôle secteur/sub-agent requis)" });
    }

    const created: any[] = [];
    for (const rid of allowedRecipients) {
      const child = await storage.createMessage({
        senderId,
        recipientId: rid,
        subject,
        content,
        parentMessageId: parent.id,
        // Propager les pièces jointes si souhaité
        attachmentSize: parent.attachmentSize ?? undefined,
        domaineId: req.body.domaineId || parent.domaineId || null,
      } as any);
      created.push(child);
    }
    res.status(201).json({ forwarded: created.length, items: created });
  } catch (error) {
    console.error('Erreur lors du transfert de message:', error);
    res.status(500).json({ message: 'Échec du transfert' });
  }
});

// Récupérer les messages reçus (pagination optionnelle ?limit=&offset=)
router.get('/inbox', isAuthenticated, async (req, res) => {
  try {
    const userId = (req as any)?.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non authentifié' });
    }

    const viewerRole = String((req as any)?.user?.role || '').trim();
    const isExternalViewer = isExternalHunterOrGuideViewer(viewerRole);
    const pagination = parsePaginationParams(req.query, { defaultLimit: null, maxLimit: 500 });

    const domaineId = await MessagingService.getAuthorizedContext(userId, req.query.domaineId, res);
    if (domaineId === false) return;

    const userMessages = await storage.getMessagesByRecipient(
      userId,
      domaineId,
      pagination.limit !== null ? { limit: pagination.limit, offset: pagination.offset } : undefined
    );

    // Enrich messages with sender details (grade/roleMetier, hunter nationality, guide zone)
    const senderIds = [...new Set(userMessages.map((m: any) => Number(m.senderId)).filter((n) => Number.isFinite(n) && n > 0))];
    const senderMap = await buildParticipantMap(senderIds, viewerRole);

    const enriched = userMessages.map((m: any) => {
      if (Number(m.senderId) === 0) {
        return {
          ...m,
          senderDisplayName: 'Contact Support Public',
          sender: {
            id: 0,
            firstName: 'Contact',
            lastName: 'Public',
            role: 'public',
            roleMetierLabel: 'Message Support Public',
          },
        };
      }
      const senderInfo = senderMap.get(Number(m.senderId)) || { id: m.senderId };
      const isSenderSuperAdmin = 'isSuperAdmin' in senderInfo && Boolean(senderInfo.isSuperAdmin);
      return {
        ...m,
        senderDisplayName: isSenderSuperAdmin
          ? (isExternalViewer ? 'Support Technique' : 'Équipe Support')
          : undefined,
        sender: senderInfo,
      };
    });

    setPaginationHeaders(res, pagination, enriched.length);
    res.json(enriched);
  } catch (error) {
    console.error("Erreur lors de la récupération des messages:", error);
    res.status(500).json({ message: "Échec de la récupération des messages" });
  }
});

// Récupérer les messages envoyés (batch anti-N+1 + pagination optionnelle ?limit=&offset=)
router.get('/sent', isAuthenticated, async (req, res) => {
  try {
    const senderId = (req as any)?.user?.id || 0;
    const pagination = parsePaginationParams(req.query, { defaultLimit: null, maxLimit: 500 });
    const domaineId = await MessagingService.getAuthorizedContext(senderId, req.query.domaineId, res);
    if (domaineId === false) return;

    const viewerRole = String((req as any)?.user?.role || '').trim();
    const [individual, group] = await Promise.all([
      storage.getMessagesBySender(
        senderId,
        domaineId,
        pagination.limit !== null ? { limit: pagination.limit, offset: pagination.offset } : undefined
      ),
      storage.getGroupMessagesBySender(senderId, domaineId),
    ]);

    const individualArr = Array.isArray(individual) ? individual : [];
    const groupArr = Array.isArray(group) ? group : [];
    const recipientIds = individualArr
      .map((m: any) => Number(m.recipientId))
      .filter((v: number) => Number.isFinite(v) && v > 0);

    // Chargement en lot des messages enfants et des lectures de groupe (2 requêtes SQL max au lieu de N+M)
    const parentIds = individualArr.map((m: any) => Number(m.id)).filter((id) => Number.isFinite(id) && id > 0);
    const groupIds = groupArr.map((m: any) => Number(m.id)).filter((id) => Number.isFinite(id) && id > 0);

    const [allChildren, allGroupReads] = await Promise.all([
      parentIds.length > 0
        ? (typeof (storage as any).getMessagesByParentIds === 'function'
            ? storage.getMessagesByParentIds(parentIds).catch(() => [])
            : Promise.all(parentIds.map((pid) => storage.getMessagesByParent(pid).catch(() => []))).then((arr) => arr.flat()))
        : Promise.resolve([]),
      groupIds.length > 0
        ? (typeof (storage as any).getGroupReadsWithUsersByMessageIds === 'function'
            ? storage.getGroupReadsWithUsersByMessageIds(groupIds).catch(() => [])
            : Promise.all(groupIds.map((gid) => storage.getGroupReadsWithUsers(gid).catch(() => []))).then((arr) => arr.flat()))
        : Promise.resolve([]),
    ]);

    const childrenByParentId = new Map<number, any[]>();
    const childRecipientIds: number[] = [];
    for (const c of Array.isArray(allChildren) ? allChildren : []) {
      const pid = Number((c as any)?.parentMessageId);
      if (!Number.isFinite(pid)) continue;
      const list = childrenByParentId.get(pid) || [];
      list.push(c);
      childrenByParentId.set(pid, list);
      const cid = Number((c as any)?.recipientId);
      if (Number.isFinite(cid) && cid > 0) childRecipientIds.push(cid);
    }

    const groupReadsByMessageId = new Map<number, any[]>();
    for (const r of Array.isArray(allGroupReads) ? allGroupReads : []) {
      const mid = Number((r as any)?.messageId);
      if (!Number.isFinite(mid)) continue;
      const list = groupReadsByMessageId.get(mid) || [];
      list.push(r);
      groupReadsByMessageId.set(mid, list);
    }

    const participantMap = await buildParticipantMap(
      [...recipientIds, ...childRecipientIds],
      viewerRole,
    );

    const buildReaderEntry = (p: any, readAt: any) => ({
      firstName: p?.firstName ?? null,
      lastName: p?.lastName ?? null,
      matricule: p?.matricule ?? null,
      grade: p?.grade ?? null,
      roleMetierLabel: p?.roleMetierLabel ?? null,
      nationality: p?.nationality ?? null,
      zoneAmodieeName: p?.zoneAmodieeName ?? null,
      name: p
        ? ([p.firstName, p.lastName].filter(Boolean).join(' ').trim() ||
          p.roleMetierLabel ||
          p.username ||
          `#${p.id}`)
        : 'Utilisateur',
      role: p?.role ?? null,
      region: p?.region ?? null,
      departement: p?.departement ?? null,
      readAt: readAt ?? null,
    });

    const enrichedIndividual = individualArr.map((m: any) => {
      const readers: any[] = [];
      const recipientParticipant = participantMap.get(Number(m.recipientId));
      if (m.isRead && recipientParticipant) {
        readers.push(buildReaderEntry(recipientParticipant, m.readAt));
      }
      const children = childrenByParentId.get(Number(m.id)) || [];
      for (const c of children) {
        if (c.isRead) {
          const cu = participantMap.get(Number(c.recipientId));
          readers.push(buildReaderEntry(cu, c.readAt));
        }
      }
      return {
        ...m,
        isGroupMessage: false,
        recipient: recipientParticipant || undefined,
        readers,
        readStatus: readers.length > 0 ? 'read' : 'unread',
      };
    });

    // Enrichir les groupes avec les lecteurs réels (depuis le résultat batch)
    const normalizedGroup = groupArr.map((message: any) => {
      const reads = groupReadsByMessageId.get(Number(message.id)) || [];
      const readers = reads
        .filter((r: any) => r && r.isRead && !r.isDeleted)
        .map((r: any) => ({
          firstName: r.firstName ?? null,
          lastName: r.lastName ?? null,
          matricule: r.matricule ?? null,
          name: [r.firstName, r.lastName].filter(Boolean).join(' ').trim() || 'Utilisateur',
          role: r.role ?? null,
          region: r.region ?? null,
          departement: r.departement ?? null,
          readAt: r.readAt ?? null,
        }));
      return {
        ...message,
        isGroupMessage: true,
        recipientId: undefined,
        recipientName: undefined,
        targetRole: message.targetRole,
        targetRegion: message.targetRegion,
        attachmentPath: message.attachmentPath ?? undefined,
        attachmentName: message.attachmentName ?? undefined,
        attachmentMime: message.attachmentMime ?? undefined,
        attachmentSize: message.attachmentSize ?? undefined,
        readers,
        readStatus: readers.length > 0 ? 'read' : 'unread',
      };
    });

    const combined = [...enrichedIndividual, ...normalizedGroup];
    setPaginationHeaders(res, pagination, combined.length);
    res.json(combined);
  } catch (error) {
    console.error("Erreur lors de la récupération des messages envoyés:", error);
    res.status(500).json({ message: "Échec de la récupération des messages envoyés" });
  }
});

// Edit message content
router.patch('/:id/content', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { content } = req.body;
    const user = (req as any).user;

    if (!user || !user.id) {
      return res.status(401).json({ message: 'Non authentifié' });
    }

    if (!content || !content.trim()) {
      return res.status(400).json({ message: 'Le contenu ne peut pas être vide' });
    }

    const messageId = Number(id);

    // Verify ownership
    const [messageToUpdate] = await db.select()
      .from(messages)
      .where(eq(messages.id, messageId))
      .limit(1);

    if (!messageToUpdate) {
      return res.status(404).json({ message: 'Message introuvable' });
    }

    if (Number(messageToUpdate.senderId) !== Number(user.id)) {
      return res.status(403).json({ message: 'Non autorisé à modifier ce message' });
    }

    // 1. Limite dans le temps : 12 heures maximum
    const ageInMs = Date.now() - new Date(messageToUpdate.createdAt).getTime();
    const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
    if (ageInMs > TWELVE_HOURS_MS) {
      return res.status(400).json({ message: 'Ce message a été envoyé il y a plus de 12 heures et ne peut plus être modifié' });
    }

    // 2. Dernier message envoyé dans la conversation : aucun message ne doit avoir été envoyé après
    // (même si ce message suivant a été supprimé, d'où le fait qu'on vérifie en base sans filtrer par deletedAt)
    const newerMessages = await db.select({ id: messages.id })
      .from(messages)
      .where(
        and(
          gt(messages.id, messageId),
          or(
            and(eq(messages.senderId, messageToUpdate.senderId), eq(messages.recipientId, messageToUpdate.recipientId)),
            and(eq(messages.senderId, messageToUpdate.recipientId), eq(messages.recipientId, messageToUpdate.senderId))
          )
        )
      )
      .limit(1);

    if (newerMessages.length > 0) {
      return res.status(400).json({ message: 'Seul le dernier message envoyé dans la conversation peut être modifié' });
    }

    const versionCheck = extractExpectedVersion(req);
    if (!versionCheck.ok) {
      return res.status(400).json({ code: 'INVALID_EXPECTED_VERSION', message: versionCheck.message });
    }

    const msgWhereClause =
      versionCheck.expectedVersion !== null
        ? and(eq(messages.id, messageId), eq(messages.version, versionCheck.expectedVersion))
        : eq(messages.id, messageId);

    // Update content atomically with optimistic locking
    const updatedRows = await db.update(messages)
      .set({
        content: content.trim(),
        updatedAt: new Date(),
        version: sql`${messages.version} + 1`,
      } as any)
      .where(msgWhereClause)
      .returning();

    const updatedMessage = updatedRows[0];
    if (!updatedMessage) {
      const [latestMessage] = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
      if (!latestMessage) {
        return res.status(404).json({ message: 'Message introuvable' });
      }
      return sendVersionConflict(res, {
        entity: 'message',
        id: messageId,
        expectedVersion: versionCheck.expectedVersion!,
        currentVersion: Number((latestMessage as any)?.version ?? 1),
        serverRecord: latestMessage,
      });
    }

    if ((updatedMessage as any)?.version !== undefined) {
      res.setHeader('ETag', `"${(updatedMessage as any).version}"`);
    }

    return res.json(updatedMessage);
  } catch (error) {
    console.error('[Messages] Edit Error:', error);
    return res.status(500).json({ message: 'Erreur lors de la modification du message' });
  }
});

// Envoyer un message individuel avec pièce jointe
router.post('/', isAuthenticated, handleAttachmentUpload, async (req: Request, res: Response) => {
  try {
    const senderId = (req as any)?.user?.id;
    if (!senderId) {
      return res.status(401).json({ message: 'Non authentifié' });
    }

    if (await isUserFeatureBlocked((req as any).user, 'func-sms-send')) {
      return res.status(403).json({ message: "L'envoi de messages est désactivé ou verrouillé pour votre compte." });
    }
    const uploadedMime = String(req.file?.mimetype || '').toLowerCase();
    const uploadedName = String(req.file?.originalname || '').toLowerCase();
    const isAudioUpload =
      Boolean(req.file?.buffer?.length) &&
      (uploadedMime.startsWith('audio/') || /\.(webm|ogg|opus|mp3|m4a|wav|aac)$/i.test(uploadedName));
    if (isAudioUpload) {
      if (await isUserFeatureBlocked((req as any).user, 'func-sms-audio')) {
        return res.status(403).json({ message: "L'envoi de notes vocales est désactivé ou verrouillé pour votre compte." });
      }
    } else if ((req.file?.buffer?.length || req.body?.offlineAttachment) && (await isUserFeatureBlocked((req as any).user, 'func-sms-attachments'))) {
      return res.status(403).json({ message: "L'envoi de pièces jointes est désactivé ou verrouillé pour votre compte." });
    }

    const subject = req.body?.subject ?? undefined;
    const content = req.body?.content ?? req.body?.body ?? req.body?.message;
    const rawNormalizedContent = typeof content === 'string' ? content.trim() : '';
    const normalizedContent =
      rawNormalizedContent ||
      (isAudioUpload ? 'Note vocale' : req.file?.buffer?.length ? '[Pièce jointe]' : '');
    if (!normalizedContent) {
      return res.status(400).json({ message: 'Le contenu du message est requis.' });
    }

    const recipientIdentifier = (req.body as any)?.recipient ?? (req.body as any)?.recipientIdentifier;
    const recipientIdsValue = (req.body as any)?.recipientIds;
    const fallbackRecipientId = (req.body as any)?.recipientId;

    const recipientIds: number[] = [];

    if (recipientIdentifier && typeof recipientIdentifier === 'string') {
      const tokens = String(recipientIdentifier)
        .split(/[;\n,]+/g)
        .map((s) => s.trim())
        .filter(Boolean);

      const unresolved: string[] = [];
      for (const token of tokens) {
        try {
          const resolved = await storage.findUserByIdentifier(token);
          if (resolved?.id) {
            recipientIds.push(Number(resolved.id));
          } else {
            unresolved.push(token);
          }
        } catch (e) {
          console.warn('[POST /api/messages] failed to resolve identifier', token, e);
          unresolved.push(token);
        }
      }

      // Dédupliquer
      const unique = Array.from(new Set(recipientIds.filter((n) => Number.isFinite(n) && n > 0)));
      recipientIds.length = 0;
      recipientIds.push(...unique);

      if (!recipientIds.length) {
        return res.status(404).json({ message: "Destinataire introuvable" });
      }
    }

    if (recipientIds.length === 0) {
      if (Array.isArray(recipientIdsValue)) {
        for (const value of recipientIdsValue) {
          const numeric = Number(value);
          if (Number.isFinite(numeric) && numeric > 0) {
            recipientIds.push(numeric);
          }
        }
      } else if (typeof recipientIdsValue === 'string') {
        try {
          const parsed = JSON.parse(recipientIdsValue);
          if (Array.isArray(parsed)) {
            for (const value of parsed) {
              const numeric = Number(value);
              if (Number.isFinite(numeric) && numeric > 0) {
                recipientIds.push(numeric);
              }
            }
          }
        } catch (err) {
          console.warn('[POST /api/messages] JSON parse failure for recipientIds:', err);
        }
      }
    }

    if (recipientIds.length === 0 && fallbackRecipientId !== undefined) {
      const numericId = Number(fallbackRecipientId);
      if (Number.isFinite(numericId) && numericId > 0) {
        recipientIds.push(numericId);
      }
    }

    if (!recipientIds.length) {
      return res.status(400).json({ message: 'Aucun destinataire valide fourni.' });
    }

    // Autoriser tout utilisateur authentifié à écrire ou répondre à l'Équipe Support (SuperAdmin)
    // afin que les chasseurs, guides, agents et admins puissent poser leurs questions et recevoir une réponse.

    let requestedDomaineId = req.body.domaineId;
    if ((requestedDomaineId === undefined || requestedDomaineId === null || requestedDomaineId === '' || requestedDomaineId === 'undefined') && typeof req.body.domaine === 'string' && req.body.domaine.trim()) {
      const code = req.body.domaine.trim().toUpperCase();
      try {
        const dRes: any = await db.execute(
          sql`SELECT id FROM domaines WHERE UPPER(code) = ${code} OR UPPER(nom) = ${code} LIMIT 1` as any
        );
        const dRows = Array.isArray(dRes) ? dRes : dRes?.rows || [];
        if (dRows[0]?.id) {
          requestedDomaineId = Number(dRows[0].id);
        }
      } catch {}
    }

    const domaineId = await MessagingService.getAuthorizedContext(senderId, requestedDomaineId, res);
    if (domaineId === false) return;

    let savedAttachment = await resolveUploadedAttachment(req);
    if (!savedAttachment && req.body?.offlineAttachment) {
      const { attachId, fileName, fileSize, fileMime } = req.body.offlineAttachment;
      if (!isValidAttachmentKey(attachId)) {
        return res.status(400).json({ message: 'Identifiant de pièce jointe hors-ligne invalide.' });
      }
      const fileData = await readMessageAttachment(String(attachId).trim());
      if (fileData) {
        savedAttachment = {
          key: String(attachId).trim(),
          name: fileName,
          mime: fileMime,
          size: Number(fileSize) || fileData.size,
        };
      }
    }

    const createdMessages = [] as any[];
    const basePayload = {
      senderId,
      subject,
      content: normalizedContent,
      attachmentPath: savedAttachment?.key,
      attachmentName: savedAttachment?.name,
      attachmentMime: savedAttachment?.mime,
      attachmentSize: savedAttachment?.size,
    };

    for (const recipientId of recipientIds) {
      try {
        const newMessage = await storage.createMessage({
          senderId,
          recipientId,
          subject,
          content: normalizedContent,
          attachmentPath: basePayload.attachmentPath,
          attachmentName: basePayload.attachmentName,
          attachmentMime: basePayload.attachmentMime,
          attachmentSize: basePayload.attachmentSize,
          domaineId: domaineId ?? null,
        });
        createdMessages.push({ ...newMessage, isGroupMessage: false });
      } catch (innerErr) {
        console.error('[POST /api/messages] createMessage failed for recipient', recipientId, innerErr);
        const errMsg = innerErr instanceof Error ? innerErr.message : String(innerErr);
        return res.status(400).json({ message: "Échec de l'envoi du message", error: errMsg });
      }
    }

    const notificationService = (req.app as any).notificationService;
    if (notificationService) {
      recipientIds.forEach((recipientId, idx) => {
        const createdMsg = createdMessages[idx];
        notificationService.sendToUser(recipientId, {
          title: "Nouveau message",
          body: subject ? subject : "Vous avez reçu un nouveau message",
          data: { type: 'MESSAGE', entityId: createdMsg?.id }
        });
      });
    }

    res.status(201).json(createdMessages);
  } catch (error) {
    console.error("Erreur lors de l'envoi du message:", error);
    const errMsg = error instanceof Error ? error.message : String(error);
    res.status(400).json({ message: "Échec de l'envoi du message", error: errMsg });
  }
});

// Envoyer un message de groupe
router.post('/group', isAuthenticated, handleAttachmentUpload, async (req, res) => {
  try {
    const { subject, content, targetRole, targetRegion } = req.body;
    const senderId = (req as any)?.user?.id;

    if (!senderId) {
      return res.status(401).json({ message: 'Non authentifié' });
    }

    // Garde-fou: contenu requis, type par défaut, et rôle cible requis
    const normalizedContent = typeof content === 'string' ? content.trim() : '';
    const normalizedTargetRole = typeof targetRole === 'string' ? targetRole.trim() : '';
    if (!normalizedContent) {
      return res.status(400).json({ message: 'Le contenu du message est requis.' });
    }
    if (!normalizedTargetRole) {
      return res.status(400).json({ message: 'Le rôle cible (targetRole) est requis pour un message de groupe.' });
    }

    let requestedDomaineId = req.body.domaineId;
    if ((requestedDomaineId === undefined || requestedDomaineId === null || requestedDomaineId === '' || requestedDomaineId === 'undefined') && typeof req.body.domaine === 'string' && req.body.domaine.trim()) {
      const code = req.body.domaine.trim().toUpperCase();
      try {
        const dRes: any = await db.execute(
          sql`SELECT id FROM domaines WHERE UPPER(code) = ${code} OR UPPER(nom) = ${code} LIMIT 1` as any
        );
        const dRows = Array.isArray(dRes) ? dRes : dRes?.rows || [];
        if (dRows[0]?.id) {
          requestedDomaineId = Number(dRows[0].id);
        }
      } catch {}
    }

    const domaineId = await MessagingService.getAuthorizedContext(senderId, requestedDomaineId, res);
    if (domaineId === false) return;

    let savedAttachment = await resolveUploadedAttachment(req);
    if (!savedAttachment && req.body?.offlineAttachment) {
      const { attachId, fileName, fileSize, fileMime } = req.body.offlineAttachment;
      if (!isValidAttachmentKey(attachId)) {
        return res.status(400).json({ message: 'Identifiant de pièce jointe hors-ligne invalide.' });
      }
      const fileData = await readMessageAttachment(String(attachId).trim());
      if (fileData) {
        savedAttachment = {
          key: String(attachId).trim(),
          name: fileName,
          mime: fileMime,
          size: Number(fileSize) || fileData.size,
        };
      }
    }

    const groupMessage = await storage.createGroupMessage({
      senderId,
      subject,
      content: normalizedContent,
      targetRole: normalizedTargetRole,
      targetRegion,
      attachmentPath: savedAttachment?.key,
      attachmentName: savedAttachment?.name,
      attachmentMime: savedAttachment?.mime,
      attachmentSize: savedAttachment?.size,
      domaineId: domaineId ?? null,
    });
    const queryConditions = [
      eq(users.role, normalizedTargetRole as any)
    ];
    if (targetRegion) {
      queryConditions.push(eq(users.region, targetRegion as any));
    }

    let targetUsersQuery = db
      .select({ id: users.id })
      .from(users);

    if (domaineId) {
      targetUsersQuery = targetUsersQuery.innerJoin(
        userDomains,
        and(
          eq(userDomains.userId, users.id),
          eq(userDomains.active as any, true as any),
          eq(userDomains.domaineId as any, domaineId as any)
        )
      ) as any;
    }

    const targetUsers = await targetUsersQuery.where(and(...queryConditions));
    const recipientIds = targetUsers.map(u => u.id).filter(id => id !== senderId);

    // Copier individuellement pour chaque membre ciblé dans 'messages'
    // avec 'deletedAtSender' à la date courante pour cacher ces copies de la boîte d'envoi de l'expéditeur
    if (recipientIds.length > 0) {
      const messagesToInsert = recipientIds.map(recipientId => ({
        senderId,
        recipientId,
        subject: subject || null,
        content: normalizedContent,
        type: 'standard' as const,
        isRead: false,
        domaineId: domaineId ?? null,
        attachmentPath: savedAttachment?.key || null,
        attachmentName: savedAttachment?.name || null,
        attachmentMime: savedAttachment?.mime || null,
        attachmentSize: savedAttachment?.size || null,
        deletedAtSender: new Date(),
      }));
      await db.insert(messages).values(messagesToInsert);
    }

    const notificationService = (req.app as any).notificationService;
    if (notificationService) {
      if (recipientIds.length > 0) {
        try {
          await notificationService.broadcastToUsers(recipientIds, {
            title: "Nouveau message de groupe",
            body: subject ? subject : "Votre groupe a reçu un nouveau message",
            data: { type: 'MESSAGE' }
          });
        } catch (err) {
          console.error('[POST /api/messages/group] Notification broadcast failed', err);
        }
      }

      // Notifier également l'expéditeur pour mettre à jour son UI
      notificationService.sendToUser(senderId, {
        title: "Message de groupe envoyé",
        body: subject ? subject : "Votre message a été envoyé",
        data: { type: 'MESSAGE' }
      });
    }

    res.status(201).json(groupMessage);
  } catch (error) {
    console.error("Erreur lors de l'envoi du message de groupe:", error);
    res.status(400).json({ message: "Échec de l'envoi du message de groupe" });
  }
});

// Récupérer les messages de groupe pour l'utilisateur
router.get('/group/inbox', isAuthenticated, async (req, res) => {
  try {
    const userId = (req as any)?.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const domaineId = await MessagingService.getAuthorizedContext(userId, req.query.domaineId, res);
    if (domaineId === false) return;

    const groupMessages = await storage.getGroupMessagesByUser(userId, domaineId);
    res.json(groupMessages);
  } catch (error) {
    console.error('Erreur récupération messages de groupe:', error);
    res.status(500).json({ message: 'Erreur serveur' });
  }
});

// Marquer un message comme lu
router.patch('/:id/read', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const messageId = Number(req.params.id);
    const userId = (req as any)?.user?.id;

    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    const message = await storage.getMessage(messageId);
    if (!message || message.recipientId !== userId || message.deletedAt) {
      return res.status(204).send();
    }

    const updatedMessage = await storage.markMessageAsRead(messageId);
    emitSocketEventToUser((req as any).app, userId, 'unread:updated', { scope: 'messages' });
    res.json(updatedMessage);
  } catch (error) {
    console.error("Erreur lors de la mise à jour du message:", error);
    res.status(500).json({ message: "Échec de la mise à jour du message" });
  }
});

// Supprimer tous les messages échangés avec un contact spécifique (soft delete)
router.delete('/conversation/:identifier', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const { identifier } = req.params;
    const userId = (req as any)?.user?.id;

    if (!userId) return res.status(401).json({ message: 'Non authentifié' });
    if (!identifier) return res.status(400).json({ message: 'Identifiant du contact requis' });

    let contactId: number | null = null;
    let normalizedIdentifier = String(identifier).trim();
    if (normalizedIdentifier.startsWith('direct_')) {
      normalizedIdentifier = normalizedIdentifier.slice('direct_'.length);
    }
    if (/^\d+$/.test(normalizedIdentifier)) {
      contactId = Number(normalizedIdentifier);
    } else {
      const u = await storage.findUserByIdentifier(normalizedIdentifier);
      if (u?.id) {
        contactId = Number(u.id);
      }
    }

    if (!contactId) {
      return res.status(404).json({ message: 'Contact introuvable' });
    }

    // Mettre à jour les messages envoyés par l'utilisateur au contact
    await db.update(messages)
      .set({ deletedAtSender: new Date() } as any)
      .where(and(eq(messages.senderId, userId), eq(messages.recipientId, contactId)));

    // Mettre à jour les messages reçus du contact
    await db.update(messages)
      .set({ deletedAt: new Date() } as any)
      .where(and(eq(messages.recipientId, userId), eq(messages.senderId, contactId)));

    res.status(204).send();
  } catch (error) {
    console.error("Erreur lors de la suppression de la conversation:", error);
    res.status(500).json({ message: "Échec de la suppression de la conversation" });
  }
});

// Supprimer un message
router.delete('/:id', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const messageId = Number(req.params.id);
    const userId = (req as any)?.user?.id;

    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    if (!Number.isFinite(messageId) || messageId <= 0) {
      return res.status(400).json({ message: 'Identifiant de message invalide' });
    }

    const message = await storage.getMessage(messageId);
    if (!message) {
      return res.status(404).json({ message: "Message non trouvé" });
    }

    if (message.senderId === userId) {
      await storage.markMessageDeletedBySender(messageId, userId);
    } else if (message.recipientId === userId) {
      await storage.markMessageDeletedForRecipient(messageId, userId);
    } else {
      return res.status(403).json({ message: "Accès refusé" });
    }

    res.status(204).send();
  } catch (error) {
    console.error("Erreur lors de la suppression du message:", error);
    const anyErr: any = error as any;
    res.status(500).json({
      message: "Échec de la suppression du message",
      error: anyErr?.message || String(error),
      code: anyErr?.code,
    });
  }
});


// =======================
// API GROUP MESSAGES
// =======================

// Marquer un message de groupe comme lu
router.patch('/group/:id/read', isAuthenticated, async (req, res) => {
  try {
    const userId = (req as any)?.user?.id;
    const messageId = Number(req.params.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });
    const result = await storage.markGroupMessageAsRead(messageId, userId);
    emitSocketEventToUser((req as any).app, userId, 'unread:updated', { scope: 'messages' });
    res.json(result);
  } catch (error) {
    console.error('Erreur lors de la mise à jour du statut lu du message de groupe:', error);
    res.status(500).json({ message: 'Erreur serveur' });
  }
});

// Marquer un message de groupe comme supprimé pour l'utilisateur
router.patch('/group/:id/delete', isAuthenticated, async (req, res) => {
  try {
    const userId = (req as any)?.user?.id;
    const messageId = Number(req.params.id);
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });
    const result = await storage.markGroupMessageAsDeleted(messageId, userId);
    res.json(result);
  } catch (error) {
    console.error('Erreur lors de la suppression du message de groupe:', error);
    res.status(500).json({ message: 'Erreur serveur' });
  }
});

router.get('/unread-count', isAuthenticated, async (req, res) => {
  try {
    const userId = (req as any)?.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    let domaineId: number | null | undefined = undefined;
    const rawDomaineId = req.query.domaineId;
    const hasDomaineQuery = rawDomaineId !== undefined && rawDomaineId !== '';
    const sanitizedDomaineId = (!hasDomaineQuery || rawDomaineId === 'undefined')
      ? undefined
      : rawDomaineId;

    if (hasDomaineQuery) {
      const result = await DomainResolver.resolve(userId, sanitizedDomaineId);
      if (result.status === "RESOLVED") {
        domaineId = result.domaineId;
      } else {
        domaineId = undefined;
      }
    } else {
      const headerDomain = String((req.headers['x-domain'] || '')).toUpperCase().trim();
      if (headerDomain === 'ALERTE') {
        domaineId = null;
      }
    }

    const counts = await storage.countUnreadMessages(userId, domaineId);
    const [amoGroupUnread, hunterGroupUnread] = await Promise.all([
      getUnreadAmodiataireGroupCount(Number(userId), String((req as any)?.user?.role || '')),
      getUnreadHunterGroupCount(Number(userId)),
    ]);
    const totalGroup = counts.group + amoGroupUnread + hunterGroupUnread;
    res.json({ ...counts, group: totalGroup, total: counts.individual + totalGroup });
  } catch (error) {
    console.error('Erreur lors du comptage des messages non lus:', error);
    // Fallback robuste : on retourne 0 au lieu d'une erreur 500 pour ne pas casser l'UI
    res.status(200).json({ individual: 0, group: 0, total: 0 });
  }
});

// Télécharger/Afficher une pièce jointe d'un message individuel
router.get('/:id/attachment', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const messageId = Number(req.params.id);
    const userId = (req as any)?.user?.id;

    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    if (!Number.isFinite(messageId) || messageId <= 0 || messageId > 2147483647) {
      return res.status(404).json({ message: 'Message introuvable (ID invalide)' });
    }

    const message = await storage.getMessage(messageId);
    if (!message) {
      return res.status(404).json({ message: 'Message non trouvé' });
    }

    // Vérifier que l'utilisateur a accès au message (les SuperAdmins ont un droit d'audit global)
    const isSuper = (req as any).user?.isSuperAdmin === true || (req as any).user?.role === 'superadmin';
    let isAuthorized = isSuper || message.senderId === userId || message.recipientId === userId;
    if (!isAuthorized) {
      const [userRow] = await db
        .select({ isSuperAdmin: users.isSuperAdmin, role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      const userRoleStr = String(userRow?.role || '');
      const isSuperInDb = userRow?.isSuperAdmin === true ||
        userRoleStr === 'superadmin' ||
        userRoleStr === 'super_admin';

      if (isSuperInDb) {
        isAuthorized = true;
      } else {
        const superAdminRow = await db
          .select({ id: superAdmins.userId })
          .from(superAdmins)
          .where(eq(superAdmins.userId, userId))
          .limit(1);
        if (superAdminRow && superAdminRow.length > 0) {
          isAuthorized = true;
        }
      }
    }
    if (!isAuthorized) {
      return res.status(403).json({ message: 'Accès refusé' });
    }

    if (!message.attachmentPath) {
      return res.status(404).json({ message: 'Aucune pièce jointe' });
    }

    const fileData = await readMessageAttachment(message.attachmentPath);
    if (!fileData) {
      console.warn('[attachment] Fichier absent (local + cloud):', {
        messageId,
        attachmentPath: message.attachmentPath,
      });
      return res.status(404).json({
        message:
          'Fichier introuvable. Les anciennes pièces jointes peuvent avoir été perdues avant la mise en place du stockage persistant.',
      });
    }

    const mime = guessMimeFromFilename(
      message.attachmentName || message.attachmentPath,
      message.attachmentMime || undefined
    );
    const fileName = normalizeOriginalFilename(message.attachmentName || 'fichier');
    const forceDownload = String(req.query.download || '').trim() === '1';

    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (forceDownload) {
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    } else {
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    }
    res.setHeader('Content-Length', String(fileData.size));
    res.send(fileData.buffer);
  } catch (error) {
    console.error('Erreur lors du téléchargement de la pièce jointe:', error);
    res.status(500).json({ message: 'Erreur serveur' });
  }
});

// Télécharger/Afficher une pièce jointe d'un message de groupe
router.get('/group/:id/attachment', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const messageId = Number(req.params.id);
    const userId = (req as any)?.user?.id;

    if (!userId) return res.status(401).json({ message: 'Non authentifié' });

    if (!Number.isFinite(messageId) || messageId <= 0 || messageId > 2147483647) {
      return res.status(404).json({ message: 'Message de groupe introuvable (ID invalide)' });
    }

    const groupMessage = await storage.getGroupMessage(messageId);
    if (!groupMessage) {
      return res.status(404).json({ message: 'Message non trouvé' });
    }

    // Vérifier que l'utilisateur est l'expéditeur, un admin/superadmin, ou membre du groupe cible
    const currentUser = (req as any).user || {};
    const callerRole = String(currentUser.role || '').toLowerCase();
    const isPrivileged =
      Boolean(currentUser.isSuperAdmin) ||
      callerRole === 'admin' ||
      callerRole === 'superadmin' ||
      callerRole === 'super_admin' ||
      Number(groupMessage.senderId) === Number(userId);
    if (!isPrivileged) {
      const targetRole = String(groupMessage.targetRole || '').trim().toLowerCase();
      const targetRegion = String(groupMessage.targetRegion || '').trim().toLowerCase();
      const userRegion = String(currentUser.region || '').trim().toLowerCase();
      const roleMatches = !targetRole || targetRole === 'all' || targetRole === callerRole;
      const regionMatches = !targetRegion || targetRegion === userRegion;
      if (!roleMatches || !regionMatches) {
        return res.status(403).json({ message: "Accès refusé à cette pièce jointe de groupe" });
      }
    }

    if (!groupMessage.attachmentPath) {
      return res.status(404).json({ message: 'Aucune pièce jointe' });
    }

    const fileData = await readMessageAttachment(groupMessage.attachmentPath);
    if (!fileData) {
      console.warn('[attachment] Fichier groupe absent (local + cloud):', {
        messageId,
        attachmentPath: groupMessage.attachmentPath,
      });
      return res.status(404).json({
        message:
          'Fichier introuvable. Les anciennes pièces jointes peuvent avoir été perdues avant la mise en place du stockage persistant.',
      });
    }

    const rawMime = guessMimeFromFilename(
      groupMessage.attachmentName || groupMessage.attachmentPath,
      groupMessage.attachmentMime || undefined
    );
    const isSafeInlineMime = /^(image\/(jpeg|png|webp|gif)|application\/pdf|audio\/|video\/(mp4|webm|ogg))/i.test(rawMime);
    const mime = isSafeInlineMime ? rawMime : 'application/octet-stream';
    const fileName = normalizeOriginalFilename(groupMessage.attachmentName || 'fichier');
    const forceDownload = String(req.query.download || '').trim() === '1' || !isSafeInlineMime;

    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (forceDownload) {
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    } else {
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    }
    res.setHeader('Content-Length', String(fileData.size));
    res.send(fileData.buffer);
  } catch (error) {
    console.error('Erreur lors du téléchargement de la pièce jointe:', error);
    res.status(500).json({ message: 'Erreur serveur' });
  }
});

export default router;
