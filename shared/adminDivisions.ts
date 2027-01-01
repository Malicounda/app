/**
 * Référentiel dynamique des divisions administratives (niveaux locaux).
 * Partagé entre le serveur (PostgreSQL `regions` / `departements`) et le client.
 * Aucune liste de régions ou de pays codée en dur.
 */

export interface AdminRegionOption {
  id: number | null;
  code: string | null;
  /** Identifiant normalisé (slug sans accents, ex. "thies", "saint-louis") */
  value: string;
  /** Nom officiel issu de la table référentielle */
  nom: string;
  /** Libellé d'affichage en majuscules (ex. "THIÈS", "SAINT-LOUIS") */
  label: string;
  pays: string | null;
}

export interface AdminDepartementOption {
  id: number | null;
  code: string | null;
  /** Identifiant normalisé (slug sans accents, ex. "tivaouane", "nioro-du-rip") */
  value: string;
  /** Nom officiel issu de la table référentielle */
  nom: string;
  /** Libellé d'affichage en majuscules (ex. "TIVAOUANE") */
  label: string;
  /** Libellé préfixé Secteur pour les écrans sectoriels (ex. "Secteur TIVAOUANE") */
  sectorLabel: string;
  regionId: number | null;
  /** Slug normalisé de la région parente */
  regionValue: string;
  regionLabel: string;
}

export interface AdminDivisionsPayload {
  regions: AdminRegionOption[];
  departements: AdminDepartementOption[];
  departmentsByRegion: Record<string, AdminDepartementOption[]>;
  updatedAt: string;
}

/**
 * Normalise un nom administratif en slug stable (minuscules, sans accents, tirets simples).
 * Ex. "THIÈS" -> "thies", "Nioro du Rip" -> "nioro-du-rip", "Saint-Louis" -> "saint-louis".
 */
export function slugifyAdminDivision(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Clé de comparaison souple (ignore accents, espaces, tirets et casse).
 */
export function normalizeAdminDivisionKey(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

/**
 * Construit le dictionnaire `departmentsByRegion` indexé par slug de région.
 */
export function groupDepartmentsByRegion(
  departements: AdminDepartementOption[]
): Record<string, AdminDepartementOption[]> {
  const map: Record<string, AdminDepartementOption[]> = {};
  for (const dep of departements) {
    const key = dep.regionValue;
    if (!key) continue;
    if (!map[key]) map[key] = [];
    map[key].push(dep);
  }
  return map;
}
