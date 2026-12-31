import { hashPassword } from '../lib/passwordHash.js';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Request, Response } from 'express';
import { z } from 'zod';
import { agents, domaines, rolesMetier, userDomains, users } from '../../shared/schema.js';
import { db } from '../db.js';
import {
  findAgentByMatriculeSolKey,
  findUserByEmail,
  findUserByMatriculeKey,
} from '../lib/matriculeUtils.js';
import {
  resolveOfficialAgentGrade,
  resolveUserActiveDomains,
  sanitizeZonePlaceholder,
  syncAgentChangesToAffectations,
} from '../lib/agentSyncUtils.js';
import { invalidateUserDomainsCache } from '../lib/userDomainsCache.js';
import { ensureRolesMetierPilotageColumns } from './rolesMetier.controller.js';
import { ensureNavMenuAndPasswordAuditSchema } from './navMenuRules.controller.js';
import { validateEmailDomainDeliverable } from '../lib/emailDomainValidation.js';
import {
  maybeSendDeferredWelcomeOnEmailFix,
  notifyNewAccountWelcomeActivation,
} from '../lib/passwordReset.js';
import { storage } from '../storage.js';

const createAgentSchema = z.object({
  userMatricule: z.string().min(1),
  email: z.string().email(),
  phone: z.string().optional().nullable(),
  firstName: z.string().optional().nullable(),
  lastName: z.string().optional().nullable(),
  matriculeSol: z.string().min(1).optional(),
  nom: z.string().optional().nullable(),
  prenom: z.string().optional().nullable(),
  grade: z.string().optional().nullable(),
  genre: z.enum(['H', 'F']).optional().nullable(),
  roleMetierId: z.number().int().optional().nullable(),
  contact: z.any().optional().nullable(),
  region: z.string().optional().nullable(),
  departement: z.string().optional().nullable(),
  commune: z.string().optional().nullable(),
  arrondissement: z.string().optional().nullable(),
  userRole: z.enum(['admin', 'agent', 'hunter', 'sub-agent', 'super-admin']).optional().nullable(),
  adminDomainId: z.number().int().optional().nullable(),
});

const updateAgentSchema = z.object({
  matriculeSol: z.string().min(1).optional().nullable(),
  nom: z.string().optional().nullable(),
  prenom: z.string().optional().nullable(),
  grade: z.string().optional().nullable(),
  genre: z.enum(['H', 'F']).optional().nullable(),
  roleMetierId: z.number().int().optional().nullable(),
  contact: z.any().optional().nullable(),
  password: z.string().min(6).optional().nullable(),
  region: z.string().optional().nullable(),
  departement: z.string().optional().nullable(),
  commune: z.string().optional().nullable(),
  arrondissement: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
  userRole: z.string().optional().nullable(),
  adminDomainId: z.number().int().optional().nullable(),
});

async function getAgentJoinedRow(idAgent: number) {
  await ensureRolesMetierPilotageColumns().catch(() => {});
  const rows = await db
    .select({
      idAgent: agents.idAgent,
      userId: agents.userId,
      matriculeSol: agents.matriculeSol,
      nom: agents.nom,
      prenom: agents.prenom,
      grade: agents.grade,
      genre: agents.genre,
      roleMetierId: agents.roleMetierId,
      contact: agents.contact,
      createdAt: agents.createdAt,
      username: users.username,
      email: users.email,
      phone: users.phone,
      region: users.region,
      departement: users.departement,
      commune: users.commune,
      arrondissement: users.arrondissement,
      userRole: users.role,
      roleMetierCode: rolesMetier.code,
      roleMetierLabel: rolesMetier.labelFr,
      roleMetierIsSupervisor: rolesMetier.isSupervisor,
      roleMetierTerritorialScope: rolesMetier.territorialScope,
      roleMetierPilotageDomains: rolesMetier.pilotageDomains,
    })
    .from(agents)
    .leftJoin(users, eq(agents.userId as any, users.id as any))
    .leftJoin(rolesMetier, eq(agents.roleMetierId as any, rolesMetier.id as any))
    .where(eq(agents.idAgent, idAgent))
    .limit(1);
  return rows?.[0];
}

async function getAgentRowByUserId(userId: number) {
  const rows = await db
    .select({ idAgent: agents.idAgent, userId: agents.userId })
    .from(agents)
    .where(eq(agents.userId as any, userId as any))
    .limit(1);
  return rows?.[0] as any;
}

/**
 * Synchronise l'activation du compte et l'accès domaine lorsqu'un Super-Admin
 * attribue un rôle d'Administrateur de Domaine ou de Super-Administrateur.
 */
async function syncPromotedSystemRoleAndDomain(
  tx: any,
  opts: {
    userId: number;
    userRole: string;
    adminDomainId?: number | null;
  }
): Promise<void> {
  if ((opts.userRole === 'admin' && opts.adminDomainId) || opts.userRole === 'super-admin') {
    const [targetUser] = await tx
      .select({ isSuspended: users.isSuspended })
      .from(users)
      .where(eq(users.id as any, opts.userId as any))
      .limit(1);
    if (targetUser && targetUser.isSuspended !== true) {
      await tx
        .update(users)
        .set({ active: true as any, isActive: true as any } as any)
        .where(eq(users.id as any, opts.userId as any));
    }
  }

  if (opts.userRole === 'admin' && opts.adminDomainId) {
    const existingDomain = await tx
      .select()
      .from(userDomains)
      .where(and(eq(userDomains.userId as any, opts.userId as any), eq(userDomains.domaineId as any, opts.adminDomainId as any)));
    if (existingDomain.length === 0) {
      const domainNameRow = await tx
        .select()
        .from(domaines)
        .where(eq(domaines.id as any, opts.adminDomainId as any))
        .limit(1);
      await tx.insert(userDomains).values({
        userId: opts.userId,
        domain: (domainNameRow?.[0] as any)?.nomDomaine || 'UNKNOWN',
        domaineId: opts.adminDomainId,
        role: 'admin',
        active: true,
      } as any);
    } else {
      await tx
        .update(userDomains)
        .set({ role: 'admin' as any, active: true } as any)
        .where(and(eq(userDomains.userId as any, opts.userId as any), eq(userDomains.domaineId as any, opts.adminDomainId as any)));
    }
  } else if (opts.userRole !== 'admin') {
    const targetDomainRole =
      opts.userRole === 'sub-agent'
        ? 'sub-agent'
        : opts.userRole === 'agent'
          ? 'agent'
          : 'agent';
    await tx
      .update(userDomains)
      .set({ role: targetDomainRole as any } as any)
      .where(
        and(
          eq(userDomains.userId as any, opts.userId as any),
          inArray(userDomains.role as any, ['admin', 'agent', 'sub-agent', 'sub_agent'] as any)
        )
      );
  }
  invalidateUserDomainsCache(opts.userId);
}

export async function deleteAgent(req: Request, res: Response) {
  try {
    const idAgent = Number(req.params.idAgent);
    if (!idAgent || !Number.isFinite(idAgent)) return res.status(400).json({ message: 'ID agent invalide' });

    const row = await db
      .select({ userId: agents.userId })
      .from(agents)
      .where(eq(agents.idAgent, idAgent))
      .limit(1);

    const userId = row?.[0]?.userId;
    if (!userId) return res.status(404).json({ message: 'Non trouvé' });

    await db.transaction(async (tx) => {
      await tx.delete(agents).where(eq(agents.idAgent, idAgent));
      await tx.delete(users).where(eq(users.id as any, userId as any));
    });

    return res.status(204).send();
  } catch (e: any) {
    console.error('Erreur deleteAgent:', e);
    return res.status(500).json({ message: e?.message || "Erreur lors de la suppression de l'agent" });
  }
}

export async function listAgents(req: Request, res: Response) {
  try {
    await ensureRolesMetierPilotageColumns().catch(() => {});
    const superAdminIds = await storage.getSuperAdminUserIds();
    const rows = await db
      .select({
        idAgent: agents.idAgent,
        userId: agents.userId,
        matriculeSol: agents.matriculeSol,
        nom: agents.nom,
        prenom: agents.prenom,
        grade: agents.grade,
        genre: agents.genre,
        roleMetierId: agents.roleMetierId,
        contact: agents.contact,
        createdAt: agents.createdAt,
        username: users.username,
        email: users.email,
        phone: users.phone,
        region: users.region,
        departement: users.departement,
        commune: users.commune,
        arrondissement: users.arrondissement,
        userRole: users.role,
        roleMetierCode: rolesMetier.code,
        roleMetierLabel: rolesMetier.labelFr,
        roleMetierIsSupervisor: rolesMetier.isSupervisor,
        roleMetierTerritorialScope: rolesMetier.territorialScope,
        roleMetierPilotageDomains: rolesMetier.pilotageDomains,
      })
      .from(agents)
      .leftJoin(users, eq(agents.userId as any, users.id as any))
      .leftJoin(rolesMetier, eq(agents.roleMetierId as any, rolesMetier.id as any));

    const filteredRows = Array.isArray(superAdminIds) && superAdminIds.length > 0
      ? rows.filter((r: any) => !superAdminIds.includes(Number(r.userId)))
      : rows;

    const allUserIds = filteredRows
      .map((r: any) => Number(r.userId))
      .filter((v: any) => Number.isFinite(v));

    const userDomainsByUserId = new Map<number, Array<{ domain: string; domaineNom?: string | null; role?: string | null }>>();
    if (allUserIds.length > 0) {
      const udRows = await db
        .select({
          userId: userDomains.userId,
          domain: userDomains.domain,
          domaineNom: domaines.nomDomaine,
          role: userDomains.role,
        })
        .from(userDomains)
        .leftJoin(domaines, eq(userDomains.domaineId as any, domaines.id as any))
        .where(and(eq(userDomains.active as any, true as any), inArray(userDomains.userId as any, allUserIds as any)));

      for (const ud of udRows as any[]) {
        const uid = Number(ud?.userId);
        if (!Number.isFinite(uid)) continue;
        const list = userDomainsByUserId.get(uid) || [];
        list.push({
          domain: String(ud?.domaineNom || ud?.domain || '').trim(),
          domaineNom: ud?.domaineNom ?? null,
          role: ud?.role ?? null,
        });
        userDomainsByUserId.set(uid, list);
      }
    }

    const adminUserIds = filteredRows
      .filter((r: any) => String(r?.userRole || '').toLowerCase() === 'admin')
      .map((r: any) => Number(r.userId))
      .filter((v: any) => Number.isFinite(v));

    let adminDomainByUserId = new Map<number, string>();
    let adminDomainIdByUserId = new Map<number, number>();
    if (adminUserIds.length > 0) {
      const adminDomainRows = await db
        .select({
          userId: userDomains.userId,
          domain: userDomains.domain,
          domaineNom: domaines.nomDomaine,
          domaineId: userDomains.domaineId,
        })
        .from(userDomains)
        .leftJoin(domaines, eq(userDomains.domaineId as any, domaines.id as any))
        .where(
          and(
            eq(userDomains.active as any, true as any),
            eq(userDomains.role as any, 'admin' as any),
            inArray(userDomains.userId as any, adminUserIds as any)
          )
        );

      for (const r of adminDomainRows as any[]) {
        const uid = Number(r?.userId);
        if (!adminUserIds.includes(uid)) continue;
        if (adminDomainByUserId.has(uid)) continue;
        const d = String(r?.domaineNom || r?.domain || '').trim();
        if (d) {
          adminDomainByUserId.set(uid, d);
          if (r?.domaineId) adminDomainIdByUserId.set(uid, Number(r.domaineId));
        }
      }
    }

    const enrichedRows = filteredRows.map((r: any) => {
      const uid = Number(r.userId);
      const isAdmin = String(r?.userRole || '').toLowerCase() === 'admin';
      const base = {
        ...r,
        userDomains: userDomainsByUserId.get(uid) || [],
      };
      if (!isAdmin) return base;
      return {
        ...base,
        adminDomainName: adminDomainByUserId.get(uid) || null,
        adminDomainId: adminDomainIdByUserId.get(uid) || null,
      };
    });

    // Inclure les admins de domaine même s'ils n'ont pas de ligne dans `agents`
    const existingUserIds = new Set(enrichedRows.map((r: any) => Number(r.userId)).filter((v: any) => Number.isFinite(v)));
    const superAdminSet = new Set((Array.isArray(superAdminIds) ? superAdminIds : []).map((v) => Number(v)));

    const adminUsersFromDomains = await db
      .select({
        userId: userDomains.userId,
        domain: userDomains.domain,
        domaineNom: domaines.nomDomaine,
        username: users.username,
        email: users.email,
        phone: users.phone,
        region: users.region,
        departement: users.departement,
        commune: users.commune,
        arrondissement: users.arrondissement,
        firstName: users.firstName,
        lastName: users.lastName,
        userRole: users.role,
        domaineId: userDomains.domaineId,
      })
      .from(userDomains)
      .leftJoin(users, eq(userDomains.userId as any, users.id as any))
      .leftJoin(domaines, eq(userDomains.domaineId as any, domaines.id as any))
      .where(and(eq(userDomains.active as any, true as any), eq(userDomains.role as any, 'admin' as any)));

    const adminMissingByUserId = new Map<number, any>();
    for (const r of adminUsersFromDomains as any[]) {
      const uid = Number(r?.userId);
      if (!Number.isFinite(uid)) continue;
      if (existingUserIds.has(uid)) continue;
      if (superAdminSet.has(uid)) continue;
      if (String(r?.userRole || '').toLowerCase() !== 'admin') continue;
      if (adminMissingByUserId.has(uid)) continue;
      const domainName = String(r?.domaineNom || r?.domain || '').trim() || null;
      adminMissingByUserId.set(uid, {
        idAgent: null,
        userId: uid,
        matriculeSol: String(r?.username || '-'),
        nom: (r?.lastName ?? null) as any,
        prenom: (r?.firstName ?? null) as any,
        grade: null,
        genre: null,
        roleMetierId: null,
        contact: {
          telephone: r?.phone ?? null,
          email: r?.email ?? null,
        },
        createdAt: new Date().toISOString(),
        username: r?.username ?? null,
        email: r?.email ?? null,
        phone: r?.phone ?? null,
        region: r?.region ?? null,
        departement: r?.departement ?? null,
        commune: r?.commune ?? null,
        arrondissement: r?.arrondissement ?? null,
        userRole: r?.userRole ?? 'admin',
        roleMetierLabel: null,
        adminDomainName: domainName,
        adminDomainId: r?.domaineId ?? null,
      });
    }

    return res.json([...Array.from(adminMissingByUserId.values()), ...enrichedRows]);
  } catch (e: any) {
    console.error('Erreur listAgents:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la récupération des agents' });
  }
}

export async function upsertAgentByUser(req: Request, res: Response) {
  try {
    const userId = Number(req.params.userId);
    if (!userId || !Number.isFinite(userId)) return res.status(400).json({ message: 'ID user invalide' });

    const parsed = updateAgentSchema.parse(req.body);
    const officialGrade = await resolveOfficialAgentGrade(db, parsed.grade);
    const updateData: any = {};

    if (parsed.matriculeSol !== undefined && parsed.matriculeSol !== null) {
      updateData.matriculeSol = parsed.matriculeSol.trim();
    }
    if (parsed.nom !== undefined) updateData.nom = parsed.nom;
    if (parsed.prenom !== undefined) updateData.prenom = parsed.prenom;
    if (officialGrade !== undefined) updateData.grade = officialGrade;
    if (parsed.genre !== undefined) updateData.genre = parsed.genre;
    if (parsed.roleMetierId !== undefined) updateData.roleMetierId = parsed.roleMetierId;
    if (parsed.contact !== undefined) updateData.contact = parsed.contact;

    const userUpdateData: any = {};
    if (parsed.matriculeSol !== undefined && parsed.matriculeSol !== null) {
      userUpdateData.matricule = parsed.matriculeSol.trim();
    }
    if (parsed.nom !== undefined) userUpdateData.lastName = parsed.nom;
    if (parsed.prenom !== undefined) userUpdateData.firstName = parsed.prenom;
    if (parsed.contact !== undefined && parsed.contact) {
      if (parsed.contact.telephone !== undefined) userUpdateData.phone = parsed.contact.telephone;
      if (parsed.contact.email !== undefined) userUpdateData.email = parsed.contact.email;
    }
    if (parsed.phone !== undefined) userUpdateData.phone = parsed.phone;
    if (parsed.email !== undefined) userUpdateData.email = parsed.email;
    if (parsed.region !== undefined) userUpdateData.region = sanitizeZonePlaceholder(parsed.region);
    if (parsed.departement !== undefined) userUpdateData.departement = sanitizeZonePlaceholder(parsed.departement);
    if (parsed.commune !== undefined) userUpdateData.commune = parsed.commune;
    if (parsed.arrondissement !== undefined) userUpdateData.arrondissement = parsed.arrondissement;

    if (parsed.userRole !== undefined && parsed.userRole !== null && (req.session as any)?.user?.isSuperAdmin) {
      userUpdateData.role = parsed.userRole;
      if (parsed.userRole === 'super-admin') {
        userUpdateData.isSuperAdmin = true;
        userUpdateData.role = 'admin';
      } else {
        userUpdateData.isSuperAdmin = false;
        if (parsed.userRole === 'agent') {
          userUpdateData.departement = null;
          userUpdateData.serviceLocation = 'IREF';
        } else if (parsed.userRole === 'sub-agent') {
          userUpdateData.serviceLocation = 'Secteur';
        }
      }
    }

    if (parsed.password) {
      userUpdateData.password = await hashPassword(parsed.password, 10);
    }

    if (Object.keys(updateData).length === 0 && Object.keys(userUpdateData).length === 0) {
      return res.status(400).json({ message: 'Aucune donnée à mettre à jour' });
    }

    if (typeof userUpdateData.email === 'string' && userUpdateData.email.trim().length > 0) {
      userUpdateData.email = userUpdateData.email.trim().toLowerCase();
      const emailCheck = await validateEmailDomainDeliverable(userUpdateData.email);
      if (!emailCheck.valid) {
        return res.status(400).json({
          code: 'INVALID_EMAIL_DOMAIN',
          message: emailCheck.message || "L'adresse e-mail saisie est invalide.",
          ...(emailCheck.suggestion ? { suggestion: emailCheck.suggestion } : {}),
        });
      }
    }

    const isCallerSuperAdmin = Boolean((req.session as any)?.user?.isSuperAdmin);
    const agentRow = await db.transaction(async (tx) => {
      if (isCallerSuperAdmin && parsed.userRole !== undefined && parsed.userRole !== null) {
        await tx.execute(sql`SET LOCAL scodi.allow_superadmin_role_change = 'on'`);
      }

      if (Object.keys(userUpdateData).length > 0) {
        await tx.update(users).set(userUpdateData).where(eq(users.id as any, userId as any));
      }

      if (parsed.userRole !== undefined && parsed.userRole !== null && isCallerSuperAdmin) {
        await syncPromotedSystemRoleAndDomain(tx, {
          userId,
          userRole: parsed.userRole,
          adminDomainId: parsed.adminDomainId ?? null,
        });
      }

      const existing = await tx
        .select({ idAgent: agents.idAgent, matriculeSol: agents.matriculeSol })
        .from(agents)
        .where(eq(agents.userId as any, userId as any))
        .limit(1);

      let resolvedAgentId: number | null = null;
      if (existing?.[0]?.idAgent) {
        if (Object.keys(updateData).length > 0) {
          await tx.update(agents).set(updateData).where(eq(agents.idAgent, Number(existing[0].idAgent)));
        }
        resolvedAgentId = Number(existing[0].idAgent);
      } else {
        const uRows = await tx
          .select({ username: users.username, matricule: users.matricule, firstName: users.firstName, lastName: users.lastName, email: users.email, phone: users.phone })
          .from(users)
          .where(eq(users.id as any, userId as any))
          .limit(1);
        const u = uRows?.[0];
        if (!u) return null;

        const matriculeSol = String(updateData.matriculeSol || u.matricule || u.username || `U${userId}`).trim();
        const contact = updateData.contact !== undefined ? updateData.contact : { telephone: u.phone ?? null, email: u.email ?? null };

        const [created] = await tx
          .insert(agents)
          .values({
            userId,
            matriculeSol,
            nom: updateData.nom ?? (u.lastName ?? null),
            prenom: updateData.prenom ?? (u.firstName ?? null),
            grade: updateData.grade ?? null,
            genre: updateData.genre ?? null,
            roleMetierId: updateData.roleMetierId ?? null,
            contact: contact as any,
          } as any)
          .returning({ idAgent: agents.idAgent });

        if (!created?.idAgent) return null;
        resolvedAgentId = Number(created.idAgent);
      }

      const [latestUser] = await tx
        .select({ region: users.region, departement: users.departement, role: users.role })
        .from(users)
        .where(eq(users.id as any, userId as any))
        .limit(1);

      await syncAgentChangesToAffectations(tx, {
        agentId: resolvedAgentId,
        userId,
        region: latestUser?.region,
        departement: latestUser?.departement,
        userRole: latestUser?.role,
        roleMetierId: parsed.roleMetierId !== undefined ? parsed.roleMetierId : undefined,
        adminDomainId: parsed.adminDomainId ?? undefined,
      });

      return { idAgent: resolvedAgentId };
    });

    if (!agentRow?.idAgent) return res.status(404).json({ message: 'Non trouvé' });
    const joined = await getAgentJoinedRow(Number(agentRow.idAgent));
    return res.json(joined || agentRow);
  } catch (e: any) {
    console.error('Erreur upsertAgentByUser:', e);
    if (e?.name === 'ZodError') return res.status(400).json({ message: 'Validation invalide', errors: e.errors });
    if (typeof e?.statusCode === 'number') return res.status(e.statusCode).json({ message: e?.message || 'Erreur' });
    if (String(e?.message || '').toLowerCase().includes('unique') || e?.code === '23505') {
      return res.status(409).json({ message: 'Conflit: valeur unique déjà existante.' });
    }
    return res.status(500).json({ message: e?.message || "Erreur lors de la mise à jour de l'agent" });
  }
}

export async function createAgent(req: Request, res: Response) {
  try {
    const parsed = createAgentSchema.parse(req.body);
    const officialGrade = await resolveOfficialAgentGrade(db, parsed.grade);

    const userMatricule = parsed.userMatricule.trim();
    // Éviter de confondre matricule et numéro de téléphone (9 chiffres)
    if (/^\d{9}$/.test(userMatricule.replace(/\s+/g, ''))) {
      return res.status(400).json({ message: "Matricule invalide (ne doit pas être un numéro de téléphone)." });
    }
    const normalizedMatriculeSol = String(parsed.matriculeSol ?? userMatricule).trim();
    if (!normalizedMatriculeSol) {
      return res.status(400).json({ message: 'Matricule Solde requis' });
    }

    const normalizedEmail = parsed.email.trim().toLowerCase();
    const emailCheck = await validateEmailDomainDeliverable(normalizedEmail);
    if (!emailCheck.valid) {
      return res.status(400).json({
        code: 'INVALID_EMAIL_DOMAIN',
        message: emailCheck.message || "L'adresse e-mail saisie est invalide.",
        ...(emailCheck.suggestion ? { suggestion: emailCheck.suggestion } : {}),
      });
    }
    let createdNewUserInfo: {
      userId: number;
      email: string;
      username: string;
      matricule: string;
      firstName: string | null;
      lastName: string | null;
      role: string;
    } | null = null;
    const created = await db.transaction(async (tx) => {
      const existingUser = await findUserByMatriculeKey(tx, userMatricule);
      const existingAgentBySol = await findAgentByMatriculeSolKey(tx, normalizedMatriculeSol);
      const existingUserByEmail = await findUserByEmail(tx, normalizedEmail);

      if (existingUserByEmail && (!existingUser || existingUserByEmail.id !== existingUser.id)) {
        throw Object.assign(
          new Error(`L'email ${normalizedEmail} est déjà utilisé par un autre compte (id ${existingUserByEmail.id}).`),
          { statusCode: 409, code: 'EMAIL_TAKEN' }
        );
      }

      if (existingAgentBySol) {
        const agentUser = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id as any, existingAgentBySol.userId as any))
          .limit(1);
        if (agentUser?.[0]?.id) {
          throw Object.assign(
            new Error(
              `Un agent actif existe déjà avec ce matricule (${existingAgentBySol.matriculeSol}, id agent ${existingAgentBySol.idAgent}). Supprimez-le d'abord pour recréer.`
            ),
            { statusCode: 409, code: 'MATRICULE_SOL_TAKEN' }
          );
        }
        // Profil agent orphelin (utilisateur supprimé) : libérer le matricule
        await tx.delete(agents).where(eq(agents.idAgent, existingAgentBySol.idAgent));
      }

      let userId: number;

      const isCallerSuperAdmin = Boolean((req.session as any)?.user?.isSuperAdmin);
      const requestedRole = isCallerSuperAdmin && parsed.userRole ? parsed.userRole : 'agent';
      const effectiveRole = requestedRole === 'super-admin' ? 'admin' : requestedRole;
      const shouldPromoteActive =
        isCallerSuperAdmin &&
        ((requestedRole === 'admin' && Boolean(parsed.adminDomainId)) || requestedRole === 'super-admin');

      if (existingUser) {
        const linkedAgent = await tx
          .select({ idAgent: agents.idAgent })
          .from(agents)
          .where(eq(agents.userId as any, existingUser.id as any))
          .limit(1);
        if (linkedAgent?.[0]?.idAgent) {
          throw Object.assign(
            new Error(
              `Ce matricule est déjà rattaché à un agent actif (id agent ${linkedAgent[0].idAgent}). Supprimez l'agent existant pour en créer un nouveau.`
            ),
            { statusCode: 409, code: 'MATRICULE_USER_LINKED' }
          );
        }

        if (isCallerSuperAdmin && parsed.userRole) {
          await tx.execute(sql`SET LOCAL scodi.allow_superadmin_role_change = 'on'`);
        }

        const cleanCreateRegion = sanitizeZonePlaceholder(parsed.region);
        const cleanCreateDept = effectiveRole === 'agent' ? null : sanitizeZonePlaceholder(parsed.departement);
        const defaultServiceLoc = effectiveRole === 'agent' ? 'IREF' : effectiveRole === 'sub-agent' ? 'Secteur' : null;

        // Compte utilisateur orphelin (suppression agent seule) : réutiliser le compte
        await tx
          .update(users)
          .set({
            email: normalizedEmail,
            firstName: (parsed.firstName ?? parsed.prenom ?? null) as any,
            lastName: (parsed.lastName ?? parsed.nom ?? null) as any,
            phone: (parsed.phone ?? null) as any,
            matricule: userMatricule as any,
            role: effectiveRole as any,
            ...(defaultServiceLoc ? { serviceLocation: defaultServiceLoc as any } : {}),
            ...(isCallerSuperAdmin && parsed.userRole
              ? { isSuperAdmin: requestedRole === 'super-admin' }
              : {}),
            region: cleanCreateRegion as any,
            departement: cleanCreateDept as any,
            commune: (parsed.commune ?? null) as any,
            arrondissement: (parsed.arrondissement ?? null) as any,
          } as any)
          .where(eq(users.id as any, existingUser.id as any));

        userId = existingUser.id;
      } else {
        const defaultPassword = "0000";
        const hashedPassword = await hashPassword(defaultPassword, 10);
        const cleanCreateRegion = sanitizeZonePlaceholder(parsed.region);
        const cleanCreateDept = effectiveRole === 'agent' ? null : sanitizeZonePlaceholder(parsed.departement);
        const defaultServiceLoc = effectiveRole === 'agent' ? 'IREF' : effectiveRole === 'sub-agent' ? 'Secteur' : null;

        const [createdUser] = await tx
          .insert(users)
          .values({
            username: userMatricule,
            password: hashedPassword,
            email: normalizedEmail,
            firstName: (parsed.firstName ?? parsed.prenom ?? null) as any,
            lastName: (parsed.lastName ?? parsed.nom ?? null) as any,
            phone: (parsed.phone ?? null) as any,
            matricule: userMatricule as any,
            role: effectiveRole as any,
            ...(defaultServiceLoc ? { serviceLocation: defaultServiceLoc as any } : {}),
            isSuperAdmin: (isCallerSuperAdmin && requestedRole === 'super-admin') as any,
            isActive: shouldPromoteActive as any,
            active: shouldPromoteActive as any,
            region: cleanCreateRegion as any,
            departement: cleanCreateDept as any,
            commune: (parsed.commune ?? null) as any,
            arrondissement: (parsed.arrondissement ?? null) as any,
          } as any)
          .returning({ id: users.id });

        if (!createdUser?.id) {
          throw Object.assign(new Error("Erreur lors de la création de l'utilisateur"), { statusCode: 500 });
        }
        userId = createdUser.id;
        createdNewUserInfo = {
          userId: createdUser.id,
          email: normalizedEmail,
          username: userMatricule,
          matricule: userMatricule,
          firstName: parsed.firstName ?? parsed.prenom ?? null,
          lastName: parsed.lastName ?? parsed.nom ?? null,
          role: effectiveRole,
        };
      }

      // Vérifier si le rôle métier attribué est un Observateur KPI (portée territoriale renseignée)
      let isKpiObserverRole = false;
      if (parsed.roleMetierId) {
        const [rm] = await tx
          .select({ territorialScope: rolesMetier.territorialScope })
          .from(rolesMetier)
          .where(eq(rolesMetier.id as any, parsed.roleMetierId as any))
          .limit(1);
        isKpiObserverRole = Boolean(rm?.territorialScope);
      }

      const callerUserId = Number((req.session as any)?.user?.id || (req as any).user?.id || 0);
      if (isCallerSuperAdmin && parsed.userRole && !isKpiObserverRole) {
        await syncPromotedSystemRoleAndDomain(tx, {
          userId,
          userRole: parsed.userRole,
          adminDomainId: parsed.adminDomainId ?? null,
        });
      } else if (!isCallerSuperAdmin && callerUserId > 0 && !isKpiObserverRole) {
        // Hériter automatiquement du/des domaine(s) actif(s) du compte agent/admin créateur
        // (strictement ignoré pour un Observateur KPI afin de ne pas lui ouvrir de compte opérationnel)
        const creatorDomains = await resolveUserActiveDomains(tx, callerUserId);
        for (const cd of creatorDomains) {
          const existingUD = await tx
            .select({ id: userDomains.id })
            .from(userDomains)
            .where(and(eq(userDomains.userId as any, userId as any), eq(userDomains.domain as any, cd.domain as any)))
            .limit(1);
          if (existingUD.length === 0) {
            await tx.insert(userDomains).values({
              userId,
              domain: cd.domain,
              domaineId: cd.domaineId ?? null,
              role: effectiveRole,
              active: true,
            } as any);
          }
        }
      }

      const [createdAgent] = await tx
        .insert(agents)
        .values({
          userId,
          matriculeSol: normalizedMatriculeSol,
          nom: parsed.nom ?? null,
          prenom: parsed.prenom ?? null,
          grade: officialGrade ?? null,
          genre: parsed.genre ?? null,
          roleMetierId: parsed.roleMetierId ?? null,
          contact: parsed.contact ?? null,
        } as any)
        .onConflictDoUpdate({
          target: agents.userId as any,
          set: {
            matriculeSol: normalizedMatriculeSol,
            nom: parsed.nom ?? null,
            prenom: parsed.prenom ?? null,
            grade: officialGrade ?? null,
            genre: parsed.genre ?? null,
            roleMetierId: parsed.roleMetierId ?? null,
            contact: parsed.contact ?? null,
          } as any,
        })
        .returning({ idAgent: agents.idAgent });

      if (!createdAgent?.idAgent) {
        throw Object.assign(new Error("Erreur lors de la création de l'agent"), { statusCode: 500 });
      }

      await syncAgentChangesToAffectations(tx, {
        agentId: Number(createdAgent.idAgent),
        userId,
        region: parsed.region ?? null,
        departement: parsed.departement ?? null,
        userRole: parsed.userRole ?? 'agent',
        roleMetierId: parsed.roleMetierId ?? null,
        adminDomainId: parsed.adminDomainId ?? null,
      });

      return createdAgent;
    });

    if (createdNewUserInfo) {
      notifyNewAccountWelcomeActivation({
        ...createdNewUserInfo,
        domain: String(req.headers['x-domain'] || 'CHASSE'),
      });
    }

    const joined = await getAgentJoinedRow(Number(created.idAgent));
    return res.status(201).json(joined || created);
  } catch (e: any) {
    console.error('Erreur createAgent:', e);
    if (e?.name === 'ZodError') return res.status(400).json({ message: 'Validation invalide', errors: e.errors });
    if (typeof e?.statusCode === 'number') {
      return res.status(e.statusCode).json({ message: e?.message || 'Erreur' });
    }
    if (String(e?.message || '').toLowerCase().includes('unique') || e?.code === '23505') {
      const detail = String(e?.detail || e?.message || '');
      let hint = 'Conflit: une valeur unique existe déjà (matricule, email ou username).';
      if (detail.includes('matricule')) hint = 'Ce matricule existe déjà dans la base (format différent possible : espaces, casse).';
      if (detail.includes('email')) hint = 'Cet email est déjà utilisé par un autre compte.';
      if (detail.includes('matricule_sol')) hint = 'Ce matricule solde est déjà utilisé par un autre agent.';
      return res.status(409).json({ message: hint, detail });
    }
    return res.status(500).json({ message: e?.message || "Erreur lors de la création de l'agent" });
  }
}

export async function updateAgent(req: Request, res: Response) {
  try {
    const idAgent = Number(req.params.idAgent);
    if (!idAgent || !Number.isFinite(idAgent)) return res.status(400).json({ message: 'ID agent invalide' });

    const parsed = updateAgentSchema.parse(req.body);
    const officialGrade = await resolveOfficialAgentGrade(db, parsed.grade);
    const updateData: any = {};

    if (parsed.matriculeSol !== undefined && parsed.matriculeSol !== null) {
      updateData.matriculeSol = parsed.matriculeSol.trim();
    }
    if (parsed.nom !== undefined) updateData.nom = parsed.nom;
    if (parsed.prenom !== undefined) updateData.prenom = parsed.prenom;
    if (officialGrade !== undefined) updateData.grade = officialGrade;
    if (parsed.genre !== undefined) updateData.genre = parsed.genre;
    if (parsed.roleMetierId !== undefined) updateData.roleMetierId = parsed.roleMetierId;
    if (parsed.contact !== undefined) updateData.contact = parsed.contact;

    const userUpdateData: any = {};
    if (parsed.matriculeSol !== undefined && parsed.matriculeSol !== null) {
      userUpdateData.matricule = parsed.matriculeSol.trim();
    }
    if (parsed.nom !== undefined) userUpdateData.lastName = parsed.nom;
    if (parsed.prenom !== undefined) userUpdateData.firstName = parsed.prenom;
    if (parsed.contact !== undefined && parsed.contact) {
      if (parsed.contact.telephone !== undefined) userUpdateData.phone = parsed.contact.telephone;
      if (parsed.contact.email !== undefined) userUpdateData.email = parsed.contact.email;
    }
    if (parsed.phone !== undefined) userUpdateData.phone = parsed.phone;
    if (parsed.email !== undefined) userUpdateData.email = parsed.email;
    if (parsed.region !== undefined) userUpdateData.region = sanitizeZonePlaceholder(parsed.region);
    if (parsed.departement !== undefined) userUpdateData.departement = sanitizeZonePlaceholder(parsed.departement);
    if (parsed.commune !== undefined) userUpdateData.commune = parsed.commune;
    if (parsed.arrondissement !== undefined) userUpdateData.arrondissement = parsed.arrondissement;

    if (parsed.userRole !== undefined && parsed.userRole !== null && (req.session as any)?.user?.isSuperAdmin) {
       userUpdateData.role = parsed.userRole;
       if (parsed.userRole === 'super-admin') {
           userUpdateData.isSuperAdmin = true;
           userUpdateData.role = 'admin';
       } else {
           userUpdateData.isSuperAdmin = false;
           if (parsed.userRole === 'agent') {
             userUpdateData.departement = null;
             userUpdateData.serviceLocation = 'IREF';
           } else if (parsed.userRole === 'sub-agent') {
             userUpdateData.serviceLocation = 'Secteur';
           }
       }
    }

    if (parsed.password) {
      userUpdateData.password = await hashPassword(parsed.password, 10);
    }

    if (Object.keys(updateData).length === 0 && Object.keys(userUpdateData).length === 0) {
      return res.status(400).json({ message: 'Aucune donnée à mettre à jour' });
    }

    if (typeof userUpdateData.email === 'string' && userUpdateData.email.trim().length > 0) {
      userUpdateData.email = userUpdateData.email.trim().toLowerCase();
      const emailCheck = await validateEmailDomainDeliverable(userUpdateData.email);
      if (!emailCheck.valid) {
        return res.status(400).json({
          code: 'INVALID_EMAIL_DOMAIN',
          message: emailCheck.message || "L'adresse e-mail saisie est invalide.",
          ...(emailCheck.suggestion ? { suggestion: emailCheck.suggestion } : {}),
        });
      }
    }

    const updated = await db.transaction(async (tx) => {
      let agentRow: { idAgent: number; userId: number } | null = null;

      if (Object.keys(updateData).length > 0) {
        const rows = await tx
          .update(agents)
          .set(updateData)
          .where(eq(agents.idAgent, idAgent))
          .returning({ idAgent: agents.idAgent, userId: agents.userId });
        agentRow = (rows?.[0] as any) || null;
      } else {
        const rows = await tx
          .select({ idAgent: agents.idAgent, userId: agents.userId })
          .from(agents)
          .where(eq(agents.idAgent, idAgent))
          .limit(1);
        agentRow = (rows?.[0] as any) || null;
      }

      if (!agentRow) return null;

      if ((req.session as any)?.user?.isSuperAdmin && parsed.userRole !== undefined && parsed.userRole !== null) {
        await tx.execute(sql`SET LOCAL scodi.allow_superadmin_role_change = 'on'`);
      }

      if (Object.keys(userUpdateData).length > 0) {
        await tx.update(users).set(userUpdateData).where(eq(users.id as any, agentRow.userId as any));
      }

      const [agentRoleRow] = await tx
        .select({ territorialScope: rolesMetier.territorialScope })
        .from(agents)
        .leftJoin(rolesMetier, eq(agents.roleMetierId as any, rolesMetier.id as any))
        .where(eq(agents.idAgent, idAgent))
        .limit(1);
      const isKpiObserverAgent = Boolean(agentRoleRow?.territorialScope);

      if (parsed.userRole !== undefined && parsed.userRole !== null && (req.session as any)?.user?.isSuperAdmin && !isKpiObserverAgent) {
         await syncPromotedSystemRoleAndDomain(tx, {
           userId: Number(agentRow.userId),
           userRole: parsed.userRole,
           adminDomainId: parsed.adminDomainId ?? null,
         });
      }

      const [latestUser] = await tx
        .select({ region: users.region, departement: users.departement, role: users.role })
        .from(users)
        .where(eq(users.id as any, agentRow.userId as any))
        .limit(1);

      if (!isKpiObserverAgent) {
        await syncAgentChangesToAffectations(tx, {
          agentId: Number(agentRow.idAgent),
          userId: Number(agentRow.userId),
          region: latestUser?.region,
          departement: latestUser?.departement,
          userRole: latestUser?.role,
          roleMetierId: parsed.roleMetierId !== undefined ? parsed.roleMetierId : undefined,
          adminDomainId: parsed.adminDomainId ?? undefined,
        });
      }

      return agentRow;
    });

    if (!updated) return res.status(404).json({ message: 'Non trouvé' });

    if (parsed.password) {
      await ensureNavMenuAndPasswordAuditSchema().catch(() => {});
      await db.execute(
        sql`UPDATE users SET password_change_count = COALESCE(password_change_count, 0) + 1 WHERE id = ${Number(updated.userId)}`
      ).catch(() => {});
    }

    if (typeof userUpdateData.email === 'string' && userUpdateData.email.trim().length > 0) {
      maybeSendDeferredWelcomeOnEmailFix({
        userId: Number(updated.userId),
        newEmail: userUpdateData.email,
        domain: String(req.headers['x-domain'] || 'CHASSE'),
      });
    }

    const joined = await getAgentJoinedRow(idAgent);
    return res.json(joined || updated);
  } catch (e: any) {
    console.error('Erreur updateAgent:', e);
    if (e?.name === 'ZodError') return res.status(400).json({ message: 'Validation invalide', errors: e.errors });
    if (typeof e?.statusCode === 'number') return res.status(e.statusCode).json({ message: e?.message || 'Erreur' });
    if (String(e?.message || '').toLowerCase().includes('unique') || e?.code === '23505') {
      return res.status(409).json({ message: 'Conflit: valeur unique déjà existante.' });
    }
    return res.status(500).json({ message: e?.message || "Erreur lors de la mise à jour de l'agent" });
  }
}
