import { and, eq, inArray } from 'drizzle-orm';
import { affectations, agentGrades, agents, domaines, userDomains, users } from '../../shared/schema.js';
import { invalidateUserDomainsCache } from './userDomainsCache.js';

export type NiveauHierarchique = 'NATIONAL' | 'REGIONAL' | 'SECTEUR';

const PLACEHOLDER_ZONE_VALUES = new Set(['', '-', '—', '–', 'n/a', 'na', 'null', 'undefined', 'non defini', 'non défini']);

/**
 * Nettoie une valeur géographique (région ou département) en transformant
 * tout placeholder visuel ('-', '—', 'N/A', '', etc.) en null.
 */
export function sanitizeZonePlaceholder(raw?: string | null): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const lowered = trimmed.toLowerCase();
  if (PLACEHOLDER_ZONE_VALUES.has(lowered) || /^[-—–_\s]+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

const REGIONS: Array<{ value: string; label: string }> = [
  { value: 'dakar', label: 'DAKAR' },
  { value: 'thies', label: 'THIÈS' },
  { value: 'saint-louis', label: 'SAINT-LOUIS' },
  { value: 'louga', label: 'LOUGA' },
  { value: 'fatick', label: 'FATICK' },
  { value: 'kaolack', label: 'KAOLACK' },
  { value: 'kaffrine', label: 'KAFFRINE' },
  { value: 'matam', label: 'MATAM' },
  { value: 'tambacounda', label: 'TAMBACOUNDA' },
  { value: 'kedougou', label: 'KÉDOUGOU' },
  { value: 'kolda', label: 'KOLDA' },
  { value: 'sedhiou', label: 'SÉDHIOU' },
  { value: 'ziguinchor', label: 'ZIGUINCHOR' },
  { value: 'diourbel', label: 'DIOURBEL' },
];

const DEPARTMENTS_BY_REGION: Record<string, Array<{ value: string; label: string }>> = {
  dakar: [
    { value: 'dakar', label: 'DAKAR' },
    { value: 'pikine', label: 'PIKINE' },
    { value: 'rufisque', label: 'RUFISQUE' },
    { value: 'guediawaye', label: 'GUÉDIAWAYE' },
    { value: 'keur-massar', label: 'KEUR MASSAR' },
  ],
  thies: [
    { value: 'thies', label: 'THIÈS' },
    { value: 'tivaouane', label: 'TIVAOUANE' },
    { value: 'mbour', label: 'MBOUR' },
  ],
  'saint-louis': [
    { value: 'saint-louis', label: 'SAINT-LOUIS' },
    { value: 'dagana', label: 'DAGANA' },
    { value: 'podor', label: 'PODOR' },
  ],
  louga: [
    { value: 'louga', label: 'LOUGA' },
    { value: 'kebemer', label: 'KÉBÉMER' },
    { value: 'linguere', label: 'LINGUÈRE' },
  ],
  fatick: [
    { value: 'fatick', label: 'FATICK' },
    { value: 'foundiougne', label: 'FOUNDIOUGNE' },
    { value: 'gossas', label: 'GOSSAS' },
  ],
  kaolack: [
    { value: 'kaolack', label: 'KAOLACK' },
    { value: 'guinguineo', label: 'GUINGUINÉO' },
    { value: 'nioro-du-rip', label: 'NIORO DU RIP' },
  ],
  kaffrine: [
    { value: 'kaffrine', label: 'KAFFRINE' },
    { value: 'birkilane', label: 'BIRKILANE' },
    { value: 'koungheul', label: 'KOUNGHEUL' },
    { value: 'malem-hodar', label: 'MALEM HODDAR' },
  ],
  matam: [
    { value: 'matam', label: 'MATAM' },
    { value: 'kanel', label: 'KANEL' },
    { value: 'ranerou', label: 'RANÉROU' },
  ],
  tambacounda: [
    { value: 'tambacounda', label: 'TAMBACOUNDA' },
    { value: 'bakel', label: 'BAKEL' },
    { value: 'koumpentoum', label: 'KOUMPENTOUM' },
    { value: 'goudiry', label: 'GOUDIRY' },
  ],
  kedougou: [
    { value: 'kedougou', label: 'KÉDOUGOU' },
    { value: 'salemata', label: 'SALÉMATA' },
    { value: 'saraya', label: 'SARAYA' },
  ],
  kolda: [
    { value: 'kolda', label: 'KOLDA' },
    { value: 'medina-yoro-foulah', label: 'MÉDINA YORO FOULAH' },
    { value: 'velingara', label: 'VÉLINGARA' },
  ],
  sedhiou: [
    { value: 'sedhiou', label: 'SÉDHIOU' },
    { value: 'bounkiling', label: 'BOUNKILING' },
    { value: 'goudomp', label: 'GOUDOMP' },
  ],
  ziguinchor: [
    { value: 'ziguinchor', label: 'ZIGUINCHOR' },
    { value: 'bignona', label: 'BIGNONA' },
    { value: 'oussouye', label: 'OUSSOUYE' },
  ],
  diourbel: [
    { value: 'diourbel', label: 'DIOURBEL' },
    { value: 'bambey', label: 'BAMBEY' },
    { value: 'mbacke', label: 'MBACKÉ' },
  ],
};

export function normalizeKey(raw: string | null | undefined): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[-_\s]+/g, '')
    .trim();
}

/** Valide et normalise un grade contre le référentiel officiel `agent_grades`. */
export async function resolveOfficialAgentGrade(
  dbLike: any,
  rawGrade: string | null | undefined
): Promise<string | null | undefined> {
  if (rawGrade === undefined) return undefined;
  const cleaned = String(rawGrade ?? '').trim();
  if (!cleaned) return null;

  const activeGrades = await dbLike
    .select({ code: agentGrades.code, label: agentGrades.label })
    .from(agentGrades)
    .where(eq(agentGrades.isActive, true));

  const targetKey = normalizeKey(cleaned);
  const match = (activeGrades as Array<{ code: string; label: string }>).find(
    (g) => normalizeKey(g.label) === targetKey || normalizeKey(g.code) === targetKey
  );

  if (!match) {
    throw Object.assign(
      new Error(`Le grade « ${cleaned} » ne figure pas dans la liste officielle des grades.`),
      { statusCode: 400 }
    );
  }

  return match.label;
}

export function resolveRegionEntry(rawRegion?: string | null): { value: string; label: string } | null {
  const cleaned = sanitizeZonePlaceholder(rawRegion);
  const norm = normalizeKey(cleaned);
  if (!norm) return null;
  if (norm === 'national') return { value: 'national', label: 'NATIONAL' };
  const exact = REGIONS.find((r) => normalizeKey(r.value) === norm || normalizeKey(r.label) === norm);
  if (exact) return exact;
  // Tolérer d'anciens codes tronqués comme "thi" -> "THIÈS"
  const prefixMatches = REGIONS.filter(
    (r) => norm.length >= 3 && (normalizeKey(r.value).startsWith(norm) || normalizeKey(r.label).startsWith(norm))
  );
  return prefixMatches.length === 1 ? prefixMatches[0] : null;
}

export function resolveDepartmentEntry(
  rawDep?: string | null,
  hintRegionValue?: string | null
): { regionValue: string; regionLabel: string; value: string; label: string } | null {
  const cleaned = sanitizeZonePlaceholder(rawDep);
  if (!cleaned) return null;
  const stripped = cleaned.replace(/^secteur\s+/i, '').trim();
  const norm = normalizeKey(stripped);
  if (!norm) return null;

  const entries = Object.entries(DEPARTMENTS_BY_REGION);
  const ordered = hintRegionValue
    ? [...entries.filter(([k]) => k === hintRegionValue), ...entries.filter(([k]) => k !== hintRegionValue)]
    : entries;

  for (const [regKey, depts] of ordered) {
    const found = depts.find((d) => normalizeKey(d.value) === norm || normalizeKey(d.label) === norm);
    if (found) {
      const regEntry = REGIONS.find((r) => r.value === regKey);
      return {
        regionValue: regKey,
        regionLabel: regEntry ? regEntry.label : regKey.toUpperCase(),
        value: found.value,
        label: found.label,
      };
    }
  }
  return null;
}

/** Déduit le niveau et le codeZone propres à partir de la localisation Agent/User. */
export function inferLevelAndZoneFromAgent(opts: {
  region?: string | null;
  departement?: string | null;
  userRole?: string | null;
}): { niveauHierarchique: NiveauHierarchique; codeZone: string } | null {
  const roleLower = String(opts.userRole || '').trim().toLowerCase().replace(/_/g, '-');
  const cleanRegion = sanitizeZonePlaceholder(opts.region);
  const cleanDep = sanitizeZonePlaceholder(opts.departement);
  const regionEntry = resolveRegionEntry(cleanRegion);
  const depEntry = resolveDepartmentEntry(cleanDep, regionEntry?.value);

  if (regionEntry?.value === 'national') {
    return { niveauHierarchique: 'NATIONAL', codeZone: 'NATIONAL' };
  }
  // Un Agent Régional ('agent') muni d'une région reste strictement REGIONAL
  // même si un ancien département ou placeholder traîne encore en base.
  if (roleLower === 'agent' && (regionEntry || cleanRegion)) {
    return {
      niveauHierarchique: 'REGIONAL',
      codeZone: regionEntry ? regionEntry.label : String(cleanRegion).toUpperCase(),
    };
  }
  if (depEntry) {
    return { niveauHierarchique: 'SECTEUR', codeZone: depEntry.label };
  }
  if (cleanDep) {
    return {
      niveauHierarchique: 'SECTEUR',
      codeZone: cleanDep.replace(/^secteur\s+/i, '').trim().toUpperCase(),
    };
  }
  if (regionEntry) {
    return { niveauHierarchique: 'REGIONAL', codeZone: regionEntry.label };
  }
  if (cleanRegion) {
    return {
      niveauHierarchique: 'REGIONAL',
      codeZone: cleanRegion.toUpperCase(),
    };
  }
  if (roleLower === 'admin') {
    return { niveauHierarchique: 'NATIONAL', codeZone: 'NATIONAL' };
  }
  return null;
}

/** Déduit les champs `users` (`region`, `departement`, `role`) à partir d'une affectation. */
export function inferUserLocationFromAffectation(opts: {
  niveauHierarchique: NiveauHierarchique;
  codeZone?: string | null;
}): {
  codeZone: string;
  region: string | null;
  departement: string | null;
  suggestedUserRole: 'agent' | 'sub-agent';
} {
  if (opts.niveauHierarchique === 'NATIONAL') {
    return {
      codeZone: 'NATIONAL',
      region: 'national',
      departement: null,
      suggestedUserRole: 'agent',
    };
  }

  if (opts.niveauHierarchique === 'REGIONAL') {
    const reg = resolveRegionEntry(opts.codeZone);
    return {
      codeZone: reg ? reg.label : String(opts.codeZone || '').trim().toUpperCase() || 'NON DÉFINI',
      region: reg ? reg.label : String(opts.codeZone || '').trim().toUpperCase() || null,
      departement: null,
      suggestedUserRole: 'agent',
    };
  }

  const dep = resolveDepartmentEntry(opts.codeZone);
  if (dep) {
    return {
      codeZone: dep.label,
      region: dep.regionLabel,
      departement: dep.label,
      suggestedUserRole: 'sub-agent',
    };
  }

  const fallbackReg = resolveRegionEntry(opts.codeZone);
  if (fallbackReg && fallbackReg.value !== 'national') {
    return {
      codeZone: fallbackReg.label,
      region: fallbackReg.label,
      departement: fallbackReg.label,
      suggestedUserRole: 'sub-agent',
    };
  }

  const clean = String(opts.codeZone || '').trim().toUpperCase();
  return {
    codeZone: clean || 'NON DÉFINI',
    region: null,
    departement: clean || null,
    suggestedUserRole: 'sub-agent',
  };
}

/**
 * Synchronise l'état d'une affectation vers `users` (region/departement/role si non-admin)
 * et `user_domains` pour que les pages Agents et Affectations restent 100% cohérentes.
 */
export async function syncAffectationToAgentUser(
  tx: any,
  opts: {
    userId: number;
    domaineId: number;
    niveauHierarchique: NiveauHierarchique;
    codeZone: string;
    active: boolean;
  }
): Promise<string> {
  const resolved = inferUserLocationFromAffectation({
    niveauHierarchique: opts.niveauHierarchique,
    codeZone: opts.codeZone,
  });

  const [userRow] = await tx
    .select({ id: users.id, role: users.role, isSuperAdmin: users.isSuperAdmin, serviceLocation: users.serviceLocation })
    .from(users)
    .where(eq(users.id as any, opts.userId as any))
    .limit(1);

  if (userRow && !userRow.isSuperAdmin) {
    const currentRole = String(userRow.role || '').toLowerCase();
    const nextUserRole = currentRole === 'admin' ? 'admin' : resolved.suggestedUserRole;
    const currentLoc = String(userRow.serviceLocation || '').trim().toLowerCase();
    const nextServiceLocation =
      currentRole === 'admin'
        ? undefined
        : opts.niveauHierarchique === 'REGIONAL'
          ? 'IREF'
          : opts.niveauHierarchique === 'SECTEUR'
            ? (!currentLoc || currentLoc === 'iref' ? 'Secteur' : undefined)
            : undefined;

    if (opts.active) {
      await tx
        .update(users)
        .set({
          region: resolved.region as any,
          departement: resolved.departement as any,
          ...(currentRole !== 'admin' ? { role: nextUserRole as any } : {}),
          ...(nextServiceLocation !== undefined ? { serviceLocation: nextServiceLocation as any } : {}),
        } as any)
        .where(eq(users.id as any, opts.userId as any));
    }

    const [domRow] = await tx
      .select({ id: domaines.id, nomDomaine: domaines.nomDomaine })
      .from(domaines)
      .where(eq(domaines.id as any, opts.domaineId as any))
      .limit(1);

    if (domRow) {
      const [existingUD] = await tx
        .select({ id: userDomains.id, role: userDomains.role })
        .from(userDomains)
        .where(
          and(
            eq(userDomains.userId as any, opts.userId as any),
            eq(userDomains.domaineId as any, opts.domaineId as any)
          )
        )
        .limit(1);

      if (existingUD) {
        await tx
          .update(userDomains)
          .set({
            active: opts.active as any,
            domain: domRow.nomDomaine as any,
            role: (currentRole === 'admin' ? 'admin' : nextUserRole) as any,
          } as any)
          .where(eq(userDomains.id as any, existingUD.id as any));
      } else if (opts.active) {
        await tx.insert(userDomains).values({
          userId: opts.userId,
          domaineId: opts.domaineId,
          domain: domRow.nomDomaine,
          role: currentRole === 'admin' ? 'admin' : nextUserRole,
          active: true,
        } as any);
      }
      invalidateUserDomainsCache(opts.userId);
    }
  }

  return resolved.codeZone;
}

/**
 * Synchronise les modifications d'un agent (lieu, rôle métier, domaine admin ou domaines actifs)
 * vers la table `affectations` afin que le Journal reflète chaque changement fait sur la page Agents.
 */
export async function syncAgentChangesToAffectations(
  tx: any,
  opts: {
    agentId: number;
    userId: number;
    region?: string | null;
    departement?: string | null;
    userRole?: string | null;
    roleMetierId?: number | null;
    adminDomainId?: number | null;
  }
): Promise<void> {
  const inferred = inferLevelAndZoneFromAgent({
    region: opts.region,
    departement: opts.departement,
    userRole: opts.userRole,
  });

  const existingAffectations = await tx
    .select()
    .from(affectations)
    .where(eq(affectations.agentId as any, opts.agentId as any));

  if (existingAffectations.length > 0 && inferred) {
    const needsLevelChange = existingAffectations.some(
      (aff: any) => aff.niveauHierarchique !== inferred.niveauHierarchique
    );

    // Le trigger SQL trg_check_rang_unique interdit d'avoir 2 niveaux différents sur le même agent_id
    // pendant un UPDATE multi-lignes : si le niveau change avec >1 ligne, réinsérer atomiquement en tx.
    if (needsLevelChange && existingAffectations.length > 1) {
      await tx.delete(affectations).where(eq(affectations.agentId as any, opts.agentId as any));
      for (const aff of existingAffectations as any[]) {
        await tx.insert(affectations).values({
          agentId: opts.agentId,
          domaineId: aff.domaineId,
          niveauHierarchique: inferred.niveauHierarchique as any,
          roleMetierId: opts.roleMetierId !== undefined ? opts.roleMetierId : aff.roleMetierId,
          codeZone: inferred.codeZone,
          active: aff.active,
          dateAffectation: aff.dateAffectation || new Date(),
        } as any);
      }
    } else {
      for (const aff of existingAffectations as any[]) {
        await tx
          .update(affectations)
          .set({
            niveauHierarchique: inferred.niveauHierarchique as any,
            codeZone: inferred.codeZone,
            ...(opts.roleMetierId !== undefined ? { roleMetierId: opts.roleMetierId } : {}),
          } as any)
          .where(eq(affectations.id as any, aff.id as any));
      }
    }
  } else if (existingAffectations.length > 0 && opts.roleMetierId !== undefined) {
    await tx
      .update(affectations)
      .set({ roleMetierId: opts.roleMetierId } as any)
      .where(eq(affectations.agentId as any, opts.agentId as any));
  }

  // S'assurer qu'un admin de domaine ou agent lié à un user_domains actif dispose bien d'une entrée dans affectations
  if (!inferred) return;

  const domainIdsToEnsure = new Set<number>();
  if (opts.adminDomainId && Number.isFinite(Number(opts.adminDomainId))) {
    domainIdsToEnsure.add(Number(opts.adminDomainId));
  }

  const normalizedUserRole = String(opts.userRole || '').trim().toLowerCase().replace(/_/g, '-');
  if (normalizedUserRole === 'agent' || normalizedUserRole === 'sub-agent') {
    const oppositeRole = normalizedUserRole === 'agent' ? 'sub-agent' : 'agent';
    await tx
      .update(userDomains)
      .set({ role: normalizedUserRole as any } as any)
      .where(
        and(
          eq(userDomains.userId as any, opts.userId as any),
          inArray(userDomains.role as any, [oppositeRole, 'sub_agent'] as any)
        )
      );
    invalidateUserDomainsCache(opts.userId);
  }

  const activeUserDomains = await tx
    .select({ domaineId: userDomains.domaineId, role: userDomains.role })
    .from(userDomains)
    .where(and(eq(userDomains.userId as any, opts.userId as any), eq(userDomains.active as any, true as any)));

  for (const ud of activeUserDomains as any[]) {
    const rLow = String(ud?.role || '').toLowerCase();
    if (ud?.domaineId && !['hunter', 'hunting-guide'].includes(rLow)) {
      domainIdsToEnsure.add(Number(ud.domaineId));
    }
  }

  const currentAfterUpdate = await tx
    .select({ domaineId: affectations.domaineId })
    .from(affectations)
    .where(eq(affectations.agentId as any, opts.agentId as any));
  const alreadyCovered = new Set(currentAfterUpdate.map((a: any) => Number(a.domaineId)));

  for (const domId of Array.from(domainIdsToEnsure)) {
    if (alreadyCovered.has(domId)) continue;
    await tx.insert(affectations).values({
      agentId: opts.agentId,
      domaineId: domId,
      niveauHierarchique: inferred.niveauHierarchique as any,
      roleMetierId: opts.roleMetierId ?? null,
      codeZone: inferred.codeZone,
      active: true,
      dateAffectation: new Date(),
    } as any);
  }
}

/**
 * Résout les domaines actifs d'un utilisateur depuis `user_domains` ET `affectations`.
 */
export async function resolveUserActiveDomains(
  txOrDb: any,
  userId: number
): Promise<Array<{ domaineId: number | null; domain: string }>> {
  const byDomain = new Map<string, { domaineId: number | null; domain: string }>();

  const udRows = await txOrDb
    .select({
      domaineId: userDomains.domaineId,
      domain: userDomains.domain,
      role: userDomains.role,
    })
    .from(userDomains)
    .where(and(eq(userDomains.userId as any, userId as any), eq(userDomains.active as any, true as any)));

  for (const row of udRows as any[]) {
    const rLow = String(row?.role || '').toLowerCase();
    if (['hunter', 'hunting-guide'].includes(rLow)) continue;
    const domName = String(row?.domain || '').trim().toUpperCase();
    if (!domName) continue;
    byDomain.set(domName, {
      domaineId: row?.domaineId ? Number(row.domaineId) : null,
      domain: domName,
    });
  }

  const affRows = await txOrDb
    .select({
      domaineId: affectations.domaineId,
      domain: domaines.nomDomaine,
    })
    .from(affectations)
    .innerJoin(agents, eq(affectations.agentId as any, agents.idAgent as any))
    .innerJoin(domaines, eq(affectations.domaineId as any, domaines.id as any))
    .where(and(eq(agents.userId as any, userId as any), eq(affectations.active as any, true as any)));

  for (const row of affRows as any[]) {
    const domName = String(row?.domain || '').trim().toUpperCase();
    if (!domName) continue;
    if (!byDomain.has(domName)) {
      byDomain.set(domName, {
        domaineId: row?.domaineId ? Number(row.domaineId) : null,
        domain: domName,
      });
    }
  }

  return Array.from(byDomain.values());
}

/**
 * Synchronise un accès `user_domains` vers `affectations` lorsqu'un profil agent existe.
 */
export async function syncUserDomainToAffectation(
  txOrDb: any,
  opts: {
    userId: number;
    domaineId?: number | null;
    domainName?: string | null;
    active: boolean;
    roleMetierId?: number | null;
  }
): Promise<void> {
  const [agentRow] = await txOrDb
    .select({ idAgent: agents.idAgent, roleMetierId: agents.roleMetierId })
    .from(agents)
    .where(eq(agents.userId as any, opts.userId as any))
    .limit(1);

  if (!agentRow?.idAgent) return;

  let domaineId = opts.domaineId ? Number(opts.domaineId) : null;
  if (!domaineId && opts.domainName) {
    const normalized = String(opts.domainName).trim().toUpperCase();
    if (normalized) {
      const [dom] = await txOrDb
        .select({ id: domaines.id })
        .from(domaines)
        .where(eq(domaines.nomDomaine as any, normalized as any))
        .limit(1);
      if (dom?.id) domaineId = Number(dom.id);
    }
  }
  if (!domaineId) return;

  const [userRow] = await txOrDb
    .select({ region: users.region, departement: users.departement, role: users.role })
    .from(users)
    .where(eq(users.id as any, opts.userId as any))
    .limit(1);

  const inferred = inferLevelAndZoneFromAgent({
    region: userRow?.region,
    departement: userRow?.departement,
    userRole: userRow?.role,
  }) || { niveauHierarchique: 'NATIONAL' as NiveauHierarchique, codeZone: 'NATIONAL' };

  const existingAll = await txOrDb
    .select()
    .from(affectations)
    .where(eq(affectations.agentId as any, Number(agentRow.idAgent) as any));

  const existingPair = (existingAll as any[]).find((a) => Number(a.domaineId) === domaineId);
  if (existingPair) {
    await txOrDb
      .update(affectations)
      .set({
        active: Boolean(opts.active) as any,
        ...(opts.active ? { codeZone: inferred.codeZone } : {}),
        ...(opts.roleMetierId !== undefined ? { roleMetierId: opts.roleMetierId } : {}),
      } as any)
      .where(eq(affectations.id as any, Number(existingPair.id) as any));
    return;
  }

  if (!opts.active) return;

  // Respecter le trigger trg_check_rang_unique si d'autres affectations existent déjà sur cet agent
  const targetNiveau: NiveauHierarchique =
    existingAll.length > 0 && existingAll[0]?.niveauHierarchique
      ? (existingAll[0].niveauHierarchique as NiveauHierarchique)
      : inferred.niveauHierarchique;

  await txOrDb.insert(affectations).values({
    agentId: Number(agentRow.idAgent),
    domaineId,
    niveauHierarchique: targetNiveau as any,
    roleMetierId: opts.roleMetierId ?? agentRow.roleMetierId ?? null,
    codeZone: inferred.codeZone,
    active: true,
    dateAffectation: new Date(),
  } as any);
}
