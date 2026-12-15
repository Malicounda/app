import { and, desc, eq, ilike } from 'drizzle-orm';
import { Request, Response } from 'express';
import { z } from 'zod';
import { affectations, agents, domaines, rolesMetier, userDomains, users } from '../../shared/schema.js';
import { db } from '../db.js';
import { invalidateUserDomainsCache } from '../lib/userDomainsCache.js';
import {
  inferLevelAndZoneFromAgent,
  inferUserLocationFromAffectation,
  syncAffectationToAgentUser,
} from '../lib/agentSyncUtils.js';

const createAffectationSchema = z.object({
  agentId: z.number().int().positive(),
  domaineId: z.number().int().positive(),
  niveauHierarchique: z.enum(['NATIONAL', 'REGIONAL', 'SECTEUR']),
  roleMetierId: z.number().int().positive().optional().nullable(),
  codeZone: z.string().optional().nullable(),
  active: z.boolean().optional().default(true),
  dateAffectation: z.string().optional(),
});

const updateAffectationSchema = z.object({
  niveauHierarchique: z.enum(['NATIONAL', 'REGIONAL', 'SECTEUR']).optional(),
  roleMetierId: z.number().int().positive().optional().nullable(),
  codeZone: z.string().min(1).optional(),
  active: z.boolean().optional(),
  dateAffectation: z.string().optional().nullable(),
});

export async function listAffectations(req: Request, res: Response) {
  try {
    const agentId = req.query.agentId ? Number(req.query.agentId) : undefined;
    const domaineId = req.query.domaineId ? Number(req.query.domaineId) : undefined;
    const active = req.query.active === 'true' ? true : req.query.active === 'false' ? false : undefined;
    const searchMatricule = typeof req.query.searchMatricule === 'string' ? req.query.searchMatricule.trim() : '';

    const conditions: any[] = [];
    if (agentId) conditions.push(eq(affectations.agentId, agentId));
    if (domaineId) conditions.push(eq(affectations.domaineId, domaineId));
    if (active !== undefined) conditions.push(eq(affectations.active, active));
    if (searchMatricule) conditions.push(ilike(agents.matriculeSol as any, `%${searchMatricule}%`) as any);

    const query = db
      .select({
        id: affectations.id,
        agentId: affectations.agentId,
        domaineId: affectations.domaineId,
        niveauHierarchique: affectations.niveauHierarchique,
        roleMetierId: affectations.roleMetierId,
        codeZone: affectations.codeZone,
        active: affectations.active,
        dateAffectation: affectations.dateAffectation,
        agentMatricule: agents.matriculeSol,
        agentNom: agents.nom,
        agentPrenom: agents.prenom,
        agentGrade: agents.grade,
        agentRegion: users.region,
        agentDepartement: users.departement,
        roleMetierLabel: rolesMetier.labelFr,
        domaineNom: domaines.nomDomaine,
      })
      .from(affectations)
      .leftJoin(agents, eq(affectations.agentId, agents.idAgent))
      .leftJoin(users, eq(agents.userId as any, users.id as any))
      .leftJoin(rolesMetier, eq(agents.roleMetierId as any, rolesMetier.id as any))
      .leftJoin(domaines, eq(affectations.domaineId, domaines.id))
      .orderBy(desc(affectations.dateAffectation), desc(affectations.id));

    const list = conditions.length > 0 ? await query.where(and(...conditions)) : await query;
    return res.json(list);
  } catch (e: any) {
    console.error('Erreur listAffectations:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la récupération' });
  }
}

export async function getAffectationById(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!id || !Number.isFinite(id)) return res.status(400).json({ message: 'ID invalide' });
    const [item] = await db.select().from(affectations).where(eq(affectations.id, id));
    if (!item) return res.status(404).json({ message: 'Affectation non trouvée' });
    return res.json(item);
  } catch (e: any) {
    console.error('Erreur getAffectationById:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la récupération' });
  }
}

export async function getAffectationsByAgent(req: Request, res: Response) {
  try {
    const agentId = Number(req.params.agentId);
    if (!agentId || !Number.isFinite(agentId)) return res.status(400).json({ message: 'agentId invalide' });
    const list = await db.select().from(affectations).where(eq(affectations.agentId, agentId));
    return res.json(list);
  } catch (e: any) {
    console.error('Erreur getAffectationsByAgent:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la récupération' });
  }
}

export async function createAffectation(req: Request, res: Response) {
  try {
    const parsed = createAffectationSchema.parse(req.body);

    const created = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(affectations)
        .where(and(eq(affectations.agentId, parsed.agentId), eq(affectations.domaineId, parsed.domaineId)));

      if (existing) {
        throw Object.assign(new Error('Une affectation existe déjà pour cet agent sur ce domaine'), {
          statusCode: 409,
          existingId: existing.id,
        });
      }

      const [agentWithUser] = await tx
        .select({
          userId: agents.userId,
          roleMetierId: agents.roleMetierId,
          territorialScope: rolesMetier.territorialScope,
          region: users.region,
          departement: users.departement,
          userRole: users.role,
        })
        .from(agents)
        .leftJoin(users, eq(agents.userId as any, users.id as any))
        .leftJoin(rolesMetier, eq(agents.roleMetierId as any, rolesMetier.id as any))
        .where(eq(agents.idAgent, parsed.agentId))
        .limit(1);

      if (!agentWithUser?.userId) {
        throw Object.assign(new Error('Agent introuvable'), { statusCode: 404 });
      }

      // Séparation stricte : un Observateur KPI (territorial_scope non nul) ne peut pas recevoir
      // d'affectation opérationnelle (CHASSE, REBOISEMENT...), EXCEPTÉ l'habilitation explicite au domaine ALERTE
      // qui seule ouvre l'accès à l'APK / portail Alerte.
      const [targetDomaine] = await tx
        .select({
          nomDomaine: domaines.nomDomaine,
          codeSlug: domaines.codeSlug,
          isActive: domaines.isActive,
        })
        .from(domaines)
        .where(eq(domaines.id, parsed.domaineId))
        .limit(1);

      if (!targetDomaine) {
        throw Object.assign(new Error('Domaine introuvable'), { statusCode: 404 });
      }
      if (!targetDomaine.isActive) {
        throw Object.assign(
          new Error("Ce domaine est inactif et ne peut pas recevoir de nouvelle affectation."),
          { statusCode: 400 }
        );
      }

      const isAlerteDomaine =
        String(targetDomaine.nomDomaine || '').trim().toUpperCase() === 'ALERTE' ||
        String(targetDomaine.codeSlug || '').trim().toUpperCase() === 'ALERTE';

      let isKpiObserver = Boolean(agentWithUser.territorialScope);
      if (!isKpiObserver && parsed.roleMetierId) {
        const [rm] = await tx
          .select({ territorialScope: rolesMetier.territorialScope })
          .from(rolesMetier)
          .where(eq(rolesMetier.id as any, parsed.roleMetierId as any))
          .limit(1);
        isKpiObserver = Boolean(rm?.territorialScope);
      }
      if (isKpiObserver && !isAlerteDomaine) {
        throw Object.assign(
          new Error(
            "Cet agent dispose d'un rôle d'Observateur KPI (Pilotage territorial). Seule l'habilitation au domaine ALERTE est autorisée ici ; les autres domaines d'observation se configurent dans « Rôles Métier -> Portée KPI »."
          ),
          { statusCode: 400 }
        );
      }

      // Cohérence administrative unique : si l'agent possède déjà une affectation sur un autre domaine,
      // toute nouvelle affectation hérite automatiquement de sa circonscription (niveau + zone).
      const existingAgentAffs = await tx
        .select({
          niveauHierarchique: affectations.niveauHierarchique,
          codeZone: affectations.codeZone,
          active: affectations.active,
        })
        .from(affectations)
        .where(eq(affectations.agentId, parsed.agentId));

      const referenceAff = existingAgentAffs.find((a) => a.active) || existingAgentAffs[0] || null;
      const effectiveNiveau = (referenceAff?.niveauHierarchique || parsed.niveauHierarchique) as
        | 'NATIONAL'
        | 'REGIONAL'
        | 'SECTEUR';

      let rawZone = referenceAff?.codeZone ? String(referenceAff.codeZone).trim() : (parsed.codeZone || '').trim();
      if (!rawZone) {
        const inferred = inferLevelAndZoneFromAgent({
          region: agentWithUser.region,
          departement: agentWithUser.departement,
          userRole: agentWithUser.userRole,
        });
        rawZone = inferred?.codeZone || (effectiveNiveau === 'NATIONAL' ? 'NATIONAL' : 'NON DÉFINI');
      }

      const normalizedLoc = inferUserLocationFromAffectation({
        niveauHierarchique: effectiveNiveau,
        codeZone: rawZone,
      });

      const [inserted] = await tx
        .insert(affectations)
        .values({
          agentId: parsed.agentId,
          domaineId: parsed.domaineId,
          niveauHierarchique: effectiveNiveau as any,
          roleMetierId: parsed.roleMetierId ?? agentWithUser.roleMetierId ?? null,
          codeZone: normalizedLoc.codeZone,
          active: parsed.active ?? true,
          dateAffectation: parsed.dateAffectation ? new Date(parsed.dateAffectation) : new Date(),
        } as any)
        .returning();

      await syncAffectationToAgentUser(tx, {
        userId: Number(agentWithUser.userId),
        domaineId: parsed.domaineId,
        niveauHierarchique: effectiveNiveau,
        codeZone: normalizedLoc.codeZone,
        active: parsed.active ?? true,
      });

      return inserted;
    });

    return res.status(201).json(created);
  } catch (e: any) {
    console.error('Erreur createAffectation:', e);
    if (e?.name === 'ZodError') return res.status(400).json({ message: 'Données invalides', errors: e.errors });
    if (typeof e?.statusCode === 'number') {
      return res.status(e.statusCode).json({ message: e.message, existingId: e.existingId });
    }
    if (e?.message?.includes('Règle de Rang Unique')) {
      return res.status(409).json({
        message: "Cet agent possède déjà une affectation à un autre niveau hiérarchique. Modifiez son niveau existant pour conserver la cohérence.",
      });
    }
    if (e?.code === '23505' || e?.message?.includes('unique')) {
      return res.status(409).json({ message: 'Conflit: affectation déjà existante' });
    }
    return res.status(500).json({ message: e?.message || 'Erreur lors de la création' });
  }
}

export async function updateAffectation(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!id || !Number.isFinite(id)) return res.status(400).json({ message: 'ID invalide' });

    const parsed = updateAffectationSchema.parse(req.body);

    const updated = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(affectations).where(eq(affectations.id, id)).limit(1);
      if (!current) return null;

      const targetNiveau = (parsed.niveauHierarchique || current.niveauHierarchique) as 'NATIONAL' | 'REGIONAL' | 'SECTEUR';
      const rawZone = parsed.codeZone ?? current.codeZone;
      const normalizedLoc = inferUserLocationFromAffectation({
        niveauHierarchique: targetNiveau,
        codeZone: rawZone,
      });

      const updateData: any = {};
      if (parsed.niveauHierarchique) updateData.niveauHierarchique = parsed.niveauHierarchique;
      if (parsed.roleMetierId !== undefined) updateData.roleMetierId = parsed.roleMetierId;
      if (parsed.codeZone !== undefined || parsed.niveauHierarchique !== undefined) {
        updateData.codeZone = normalizedLoc.codeZone;
      }
      if (parsed.active !== undefined) updateData.active = parsed.active;
      if (parsed.dateAffectation !== undefined) {
        updateData.dateAffectation = parsed.dateAffectation ? new Date(parsed.dateAffectation) : null;
      }

      if (Object.keys(updateData).length === 0) {
        throw Object.assign(new Error('Aucune donnée à mettre à jour'), { statusCode: 400 });
      }

      const [row] = await tx.update(affectations).set(updateData).where(eq(affectations.id, id)).returning();
      if (!row) return null;

      // Si le niveau ou la zone change, propager la nouvelle circonscription à toutes les autres affectations
      // de cet agent afin de maintenir une circonscription administrative unique sur tous ses domaines.
      const circonscriptionChanged =
        parsed.niveauHierarchique !== undefined || parsed.codeZone !== undefined;
      let siblingRows: Array<{ id: number; domaineId: number; active: boolean }> = [];
      if (circonscriptionChanged) {
        const allAgentAffs = await tx
          .select({
            id: affectations.id,
            domaineId: affectations.domaineId,
            active: affectations.active,
          })
          .from(affectations)
          .where(eq(affectations.agentId, row.agentId));
        siblingRows = allAgentAffs.filter((a) => a.id !== row.id);
        if (siblingRows.length > 0) {
          await tx
            .update(affectations)
            .set({
              niveauHierarchique: row.niveauHierarchique as any,
              codeZone: row.codeZone,
            } as any)
            .where(eq(affectations.agentId, row.agentId));
        }
      }

      const [agentRow] = await tx
        .select({ userId: agents.userId })
        .from(agents)
        .where(eq(agents.idAgent, row.agentId))
        .limit(1);

      if (agentRow?.userId) {
        await syncAffectationToAgentUser(tx, {
          userId: Number(agentRow.userId),
          domaineId: Number(row.domaineId),
          niveauHierarchique: row.niveauHierarchique as any,
          codeZone: row.codeZone,
          active: !!row.active,
        });
        for (const sib of siblingRows) {
          await syncAffectationToAgentUser(tx, {
            userId: Number(agentRow.userId),
            domaineId: Number(sib.domaineId),
            niveauHierarchique: row.niveauHierarchique as any,
            codeZone: row.codeZone,
            active: !!sib.active,
          });
        }
      }

      return row;
    });

    if (!updated) return res.status(404).json({ message: 'Affectation non trouvée' });
    return res.json(updated);
  } catch (e: any) {
    console.error('Erreur updateAffectation:', e);
    if (e?.name === 'ZodError') return res.status(400).json({ message: 'Données invalides', errors: e.errors });
    if (typeof e?.statusCode === 'number') return res.status(e.statusCode).json({ message: e.message });
    if (e?.message?.includes('Règle de Rang Unique')) {
      return res.status(409).json({
        message: "Impossible de changer uniquement cette ligne : l'agent possède d'autres affectations sur un autre niveau.",
      });
    }
    return res.status(500).json({ message: e?.message || 'Erreur lors de la mise à jour' });
  }
}

export async function deleteAffectation(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!id || !Number.isFinite(id)) return res.status(400).json({ message: 'ID invalide' });

    const deleted = await db.transaction(async (tx) => {
      const [row] = await tx.delete(affectations).where(eq(affectations.id, id)).returning();
      if (!row) return null;

      const [agentRow] = await tx
        .select({ userId: agents.userId })
        .from(agents)
        .where(eq(agents.idAgent, row.agentId))
        .limit(1);

      if (agentRow?.userId) {
        await tx
          .update(userDomains)
          .set({ active: false as any } as any)
          .where(
            and(
              eq(userDomains.userId as any, Number(agentRow.userId) as any),
              eq(userDomains.domaineId as any, Number(row.domaineId) as any)
            )
          );
      }

      return { row, userId: agentRow?.userId ? Number(agentRow.userId) : undefined };
    });

    if (!deleted) return res.status(404).json({ message: 'Affectation non trouvée' });
    if (deleted.userId) {
      invalidateUserDomainsCache(deleted.userId);
    }
    return res.json({ success: true, deleted: deleted.row });
  } catch (e: any) {
    console.error('Erreur deleteAffectation:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la suppression' });
  }
}

export async function setAffectationActive(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    const active = req.params.active === 'true';
    if (!id || !Number.isFinite(id)) return res.status(400).json({ message: 'ID invalide' });

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(affectations)
        .set({ active } as any)
        .where(eq(affectations.id, id))
        .returning();

      if (!row) return null;

      const [agentRow] = await tx
        .select({ userId: agents.userId })
        .from(agents)
        .where(eq(agents.idAgent, row.agentId))
        .limit(1);

      if (agentRow?.userId) {
        await syncAffectationToAgentUser(tx, {
          userId: Number(agentRow.userId),
          domaineId: Number(row.domaineId),
          niveauHierarchique: row.niveauHierarchique as any,
          codeZone: row.codeZone,
          active,
        });
      }

      return row;
    });

    if (!updated) return res.status(404).json({ message: 'Affectation non trouvée' });
    return res.json(updated);
  } catch (e: any) {
    console.error('Erreur setAffectationActive:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la mise à jour' });
  }
}

export async function getAgentNiveauHierarchique(req: Request, res: Response) {
  try {
    const agentId = Number(req.params.agentId);
    if (!agentId || !Number.isFinite(agentId)) return res.status(400).json({ message: 'agentId invalide' });
    const [affectation] = await db
      .select({ niveau: affectations.niveauHierarchique })
      .from(affectations)
      .where(eq(affectations.agentId, agentId))
      .limit(1);

    if (!affectation) return res.json({ niveau: null, message: 'Aucune affectation trouvée pour cet agent' });
    return res.json({ niveau: affectation.niveau });
  } catch (e: any) {
    console.error('Erreur getAgentNiveauHierarchique:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la vérification' });
  }
}
