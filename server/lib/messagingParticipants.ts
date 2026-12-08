// @ts-nocheck
import { eq, inArray } from 'drizzle-orm';
import {
  agents,
  hunters,
  huntingGuides,
  protectedZones,
  rolesMetier,
  users,
} from '../../shared/schema.js';
import { db } from '../db.js';
import { storage } from '../storage.js';

export interface MessagingParticipant {
  id: number;
  username?: string | null;
  email?: string | null;
  matricule?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  grade?: string | null;
  role?: string | null;
  roleMetierLabel?: string | null;
  role_metier_label?: string | null;
  nationality?: string | null;
  zoneAmodieeName?: string | null;
  region?: string | null;
  departement?: string | null;
  label?: string | null;
  isSuperAdmin?: boolean;
}

const EXTERNAL_VIEWER_ROLES = new Set([
  'hunter',
  'hunting-guide',
  'hunting_guide',
  'guide',
]);

export function normalizeMessagingRole(role?: string | null): string {
  return String(role || '').trim().toLowerCase();
}

export function isExternalHunterOrGuideViewer(viewerRole?: string | null): boolean {
  return EXTERNAL_VIEWER_ROLES.has(normalizeMessagingRole(viewerRole));
}

export function isAmodiataireViewer(viewerRole?: string | null): boolean {
  return normalizeMessagingRole(viewerRole) === 'amodiataire';
}

export function isHunterRole(role?: string | null): boolean {
  return normalizeMessagingRole(role) === 'hunter';
}

export function isGuideRole(role?: string | null): boolean {
  const norm = normalizeMessagingRole(role);
  return norm === 'hunting-guide' || norm === 'hunting_guide' || norm === 'guide';
}

export function resolveFallbackRoleMetierLabel(
  role?: string | null,
  isSuperAdmin = false,
): string {
  const norm = normalizeMessagingRole(role);
  if (isSuperAdmin || norm === 'support' || norm === 'super-admin') {
    return 'Support Technique';
  }
  switch (norm) {
    case 'admin':
      return 'Administrateur';
    case 'agent':
      return 'Chef de division régional';
    case 'sub-agent':
    case 'sub_agent':
    case 'sector':
      return 'Agent de Secteur';
    case 'brigade':
      return 'Chef de Brigade';
    case 'triage':
      return 'Chef de Triage';
    case 'poste-control':
    case 'poste_controle':
      return 'Chef de Poste de Contrôle';
    case 'sous-secteur':
      return 'Agent de Sous-Secteur';
    default:
      return '';
  }
}

function normalizeText(value: unknown): string | null {
  const str = String(value ?? '').trim();
  return str.length > 0 ? str : null;
}

/**
 * Enrichit une liste d'utilisateurs pour la messagerie selon les règles de visibilité :
 * - Chasseur : Prénom, Nom, Nationalité
 * - Guide : Prénom, Nom, Zone amodiée
 * - Agent / Admin / Support :
 *     * Vu par Chasseur ou Guide -> uniquement le rôle métier (aucune donnée personnelle)
 *     * Vu par Agent / Admin -> Grade + Prénom + Nom + Rôle métier
 */
export async function buildParticipantMap(
  rawUserIds: number[],
  viewerRole?: string | null,
): Promise<Map<number, MessagingParticipant>> {
  const uniqueIds = Array.from(
    new Set(
      rawUserIds
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n) && n > 0),
    ),
  );
  const result = new Map<number, MessagingParticipant>();
  if (uniqueIds.length === 0) return result;

  const hideAgentIdentity = isExternalHunterOrGuideViewer(viewerRole);
  const viewerIsAmodiataire = isAmodiataireViewer(viewerRole);

  const [userRows, superAdminIdList] = await Promise.all([
    db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        matricule: users.matricule,
        firstName: users.firstName,
        lastName: users.lastName,
        role: users.role,
        region: users.region,
        departement: users.departement,
        hunterId: users.hunterId,
      })
      .from(users)
      .where(inArray(users.id, uniqueIds)),
    storage.getSuperAdminUserIds().catch(() => [] as number[]),
  ]);

  const superAdminIds = new Set(
    (Array.isArray(superAdminIdList) ? superAdminIdList : [])
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n > 0),
  );

  const hunterIds = Array.from(
    new Set(
      userRows
        .map((u: any) => Number(u.hunterId))
        .filter((n: number) => Number.isFinite(n) && n > 0),
    ),
  );

  const [agentRows, hunterRows, guideRows] = await Promise.all([
    db
      .select({
        userId: agents.userId,
        grade: agents.grade,
        roleMetierLabel: rolesMetier.labelFr,
      })
      .from(agents)
      .leftJoin(rolesMetier, eq(agents.roleMetierId, rolesMetier.id))
      .where(inArray(agents.userId, uniqueIds))
      .catch(() => [] as any[]),
    hunterIds.length > 0
      ? db
          .select({
            id: hunters.id,
            firstName: hunters.firstName,
            lastName: hunters.lastName,
            nationality: hunters.nationality,
            pays: hunters.pays,
          })
          .from(hunters)
          .where(inArray(hunters.id, hunterIds))
          .catch(() => [] as any[])
      : Promise.resolve([] as any[]),
    db
      .select({
        userId: huntingGuides.userId,
        firstName: huntingGuides.firstName,
        lastName: huntingGuides.lastName,
        zoneAmodieeName: protectedZones.name,
      })
      .from(huntingGuides)
      .leftJoin(protectedZones, eq(huntingGuides.zoneId, protectedZones.id))
      .where(inArray(huntingGuides.userId, uniqueIds))
      .catch(() => [] as any[]),
  ]);

  const agentMap = new Map<number, { grade: string | null; roleMetierLabel: string | null }>();
  for (const row of agentRows || []) {
    agentMap.set(Number(row.userId), {
      grade: normalizeText(row.grade),
      roleMetierLabel: normalizeText(row.roleMetierLabel),
    });
  }

  const hunterMap = new Map<number, any>();
  for (const row of hunterRows || []) {
    hunterMap.set(Number(row.id), row);
  }

  const guideMap = new Map<number, any>();
  for (const row of guideRows || []) {
    if (row.userId) guideMap.set(Number(row.userId), row);
  }

  for (const u of userRows || []) {
    const uid = Number(u.id);
    const isSuper = superAdminIds.has(uid);

    if (!isSuper && isHunterRole(u.role)) {
      const h = u.hunterId ? hunterMap.get(Number(u.hunterId)) : null;
      const firstName = normalizeText(h?.firstName) ?? normalizeText(u.firstName);
      const lastName = normalizeText(h?.lastName) ?? normalizeText(u.lastName);
      const nationality = normalizeText(h?.nationality) ?? normalizeText(h?.pays);
      result.set(uid, {
        id: uid,
        username: u.username ?? null,
        email: u.email ?? null,
        matricule: null,
        firstName,
        lastName,
        grade: null,
        role: 'hunter',
        roleMetierLabel: 'Chasseur',
        role_metier_label: 'Chasseur',
        nationality,
        zoneAmodieeName: null,
        region: u.region ?? null,
        departement: u.departement ?? null,
        isSuperAdmin: false,
      });
      continue;
    }

    if (!isSuper && isGuideRole(u.role)) {
      const g = guideMap.get(uid);
      const firstName = normalizeText(g?.firstName) ?? normalizeText(u.firstName);
      const lastName = normalizeText(g?.lastName) ?? normalizeText(u.lastName);
      const zoneAmodieeName = normalizeText(g?.zoneAmodieeName);
      result.set(uid, {
        id: uid,
        username: u.username ?? null,
        email: u.email ?? null,
        matricule: null,
        firstName,
        lastName,
        grade: null,
        role: u.role,
        roleMetierLabel: 'Guide de chasse',
        role_metier_label: 'Guide de chasse',
        nationality: null,
        zoneAmodieeName,
        region: u.region ?? null,
        departement: u.departement ?? null,
        isSuperAdmin: false,
      });
      continue;
    }

    const agentInfo = agentMap.get(uid);
    const roleLabel =
      (isSuper ? 'Support Technique' : agentInfo?.roleMetierLabel) ||
      resolveFallbackRoleMetierLabel(u.role, isSuper) ||
      'Agent';

    if (hideAgentIdentity) {
      result.set(uid, {
        id: uid,
        username: null,
        email: null,
        matricule: null,
        firstName: null,
        lastName: null,
        grade: null,
        role: isSuper ? 'support' : (u.role ?? null),
        roleMetierLabel: roleLabel,
        role_metier_label: roleLabel,
        nationality: null,
        zoneAmodieeName: null,
        region: null,
        departement: null,
        label: roleLabel,
        isSuperAdmin: isSuper,
      });
      continue;
    }

    if (viewerIsAmodiataire && normalizeMessagingRole(u.role) !== 'amodiataire') {
      const grade = isSuper ? null : (agentInfo?.grade ?? null);
      const nom = isSuper
        ? null
        : (normalizeText(u.lastName) ?? normalizeText(u.firstName));
      const label = isSuper
        ? 'Support Technique'
        : ([grade, nom].filter(Boolean).join(' ').trim() || 'Agent');
      result.set(uid, {
        id: uid,
        username: null,
        email: null,
        matricule: null,
        firstName: null,
        lastName: nom,
        grade,
        role: isSuper ? 'support' : (u.role ?? null),
        roleMetierLabel: isSuper ? 'Support Technique' : null,
        role_metier_label: isSuper ? 'Support Technique' : null,
        nationality: null,
        zoneAmodieeName: null,
        region: null,
        departement: null,
        label,
        isSuperAdmin: isSuper,
      });
      continue;
    }

    const firstName = isSuper ? 'Équipe' : normalizeText(u.firstName);
    const lastName = isSuper ? 'Support' : normalizeText(u.lastName);
    result.set(uid, {
      id: uid,
      username: u.username ?? null,
      email: u.email ?? null,
      matricule: u.matricule ?? null,
      firstName,
      lastName,
      grade: isSuper ? null : (agentInfo?.grade ?? null),
      role: isSuper ? 'support' : (u.role ?? null),
      roleMetierLabel: isSuper ? 'Support Système' : roleLabel,
      role_metier_label: isSuper ? 'Support Système' : roleLabel,
      nationality: null,
      zoneAmodieeName: null,
      region: isSuper ? null : (u.region ?? null),
      departement: isSuper ? null : (u.departement ?? null),
      label: isSuper
        ? 'Support Technique'
        : ([firstName, lastName].filter(Boolean).join(' ').trim() || u.username || `#${uid}`),
      isSuperAdmin: isSuper,
    });
  }

  return result;
}
