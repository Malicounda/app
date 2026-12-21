// @ts-nocheck
import { eq } from 'drizzle-orm';
import { agents, rolesMetier, users } from '../../shared/schema.js';
import { db } from '../db.js';

export type TerritorialPilotageLevel =
  | 'national'
  | 'regional'
  | 'departemental'
  | 'arrondissement';

export interface UserTerritorialPilotage {
  level: TerritorialPilotageLevel | null;
  domains: string[];
  region: string | null;
  departement: string | null;
  arrondissement: string | null;
  commune: string | null;
}

const VALID_LEVELS = new Set<TerritorialPilotageLevel>([
  'national',
  'regional',
  'departemental',
  'arrondissement',
]);

function normalizeKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s-]+/g, '_');
}

function canonicalDomainFamily(value: unknown): string {
  const k = normalizeKey(value);
  if (!k) return '';
  if (k === 'ALL') return 'ALL';
  if (k.includes('CHASSE') || k.includes('FAUNE')) return 'CHASSE';
  if (k.includes('REBOISEMENT') || k.includes('PEPINI') || k.includes('REFOREST')) return 'REBOISEMENT';
  if (k.includes('PRODUIT') && k.includes('FOREST')) return 'PRODUITS_FORESTIERS';
  if (k.includes('ALERTE')) return 'ALERTE';
  if (k.includes('CITES')) return 'CITES';
  if (k.includes('PILOTAGE') || k.includes('KPI')) return 'PILOTAGE';
  if (k.includes('INFRACTION')) return 'INFRACTIONS';
  return k;
}

export function pilotageCoversDomains(
  pilotageDomains: string[],
  requiredDomains: string | string[],
): boolean {
  if (!Array.isArray(pilotageDomains) || pilotageDomains.length === 0) return false;
  const normalizedOwned = new Set(pilotageDomains.map(canonicalDomainFamily).filter(Boolean));
  if (normalizedOwned.has('ALL')) return true;

  const targets = (Array.isArray(requiredDomains) ? requiredDomains : [requiredDomains])
    .map(canonicalDomainFamily)
    .filter(Boolean);
  if (targets.length === 0) return true;

  // Infractions et Pilotage carte peuvent être lus si le rôle pilote au moins un domaine métier
  if (targets.some((t) => t === 'PILOTAGE' || t === 'INFRACTIONS') && normalizedOwned.size > 0) {
    return true;
  }

  return targets.some((t) => normalizedOwned.has(t));
}

export async function resolveUserTerritorialPilotage(
  userId: number,
): Promise<UserTerritorialPilotage | null> {
  if (!Number.isFinite(userId) || userId <= 0) return null;

  try {
    const query = db
      .select({
        region: users.region,
        departement: users.departement,
        arrondissement: users.arrondissement,
        commune: users.commune,
        territorialScope: rolesMetier.territorialScope,
        pilotageDomains: rolesMetier.pilotageDomains,
      })
      .from(users);

    if (typeof (query as any)?.leftJoin !== 'function') {
      return null;
    }

    const rows = await (query as any)
      .leftJoin(agents, eq(agents.userId as any, users.id as any))
      .leftJoin(rolesMetier, eq(agents.roleMetierId as any, rolesMetier.id as any))
      .where(eq(users.id as any, userId as any))
      .limit(1);

    const row = rows?.[0];
    if (!row) return null;

    const rawLevel = String((row as any).territorialScope || '').trim().toLowerCase();
    const level = VALID_LEVELS.has(rawLevel as TerritorialPilotageLevel)
      ? (rawLevel as TerritorialPilotageLevel)
      : null;

    const rawDomains = Array.isArray((row as any).pilotageDomains)
      ? ((row as any).pilotageDomains as unknown[]).map((d) => String(d || '').trim().toUpperCase()).filter(Boolean)
      : [];

    return {
      level,
      domains: rawDomains,
      region: row.region ? String(row.region).trim() : null,
      departement: row.departement ? String(row.departement).trim() : null,
      arrondissement: row.arrondissement ? String(row.arrondissement).trim() : null,
      commune: row.commune ? String(row.commune).trim() : null,
    };
  } catch {
    return null;
  }
}
