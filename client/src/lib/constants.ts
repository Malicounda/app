import { getAdminDivisionsSnapshot } from "@/hooks/useAdminDivisions";

/**
 * Compatibilité descendante : les divisions administratives (régions et départements)
 * ne sont plus codées en dur mais chargées dynamiquement depuis les tables PostgreSQL
 * référentielles via le hook `useAdminDivisions()` (`/api/admin-divisions`).
 */
export function getDynamicRegionOptions(): Array<{ value: string; label: string }> {
  return getAdminDivisionsSnapshot().regions.map((r) => ({
    value: r.value,
    label: r.label,
  }));
}

export function getDynamicDepartmentsByRegion(): Record<string, Array<{ value: string; label: string }>> {
  const raw = getAdminDivisionsSnapshot().departmentsByRegion;
  const out: Record<string, Array<{ value: string; label: string }>> = {};
  for (const [regKey, list] of Object.entries(raw)) {
    out[regKey] = list.map((d) => ({
      value: d.value,
      label: d.sectorLabel || `Secteur ${d.label}`,
    }));
  }
  return out;
}
