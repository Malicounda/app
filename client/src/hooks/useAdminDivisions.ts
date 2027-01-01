import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  type AdminDepartementOption,
  type AdminDivisionsPayload,
  type AdminRegionOption,
  normalizeAdminDivisionKey,
  slugifyAdminDivision,
} from "@shared/adminDivisions";
import { apiRequest } from "@/lib/queryClient";

const CACHE_KEY = "scodi_admin_divisions_cache_v2";

let latestDivisionsSnapshot: AdminDivisionsPayload | null = null;

function isUsableCache(payload: AdminDivisionsPayload | null | undefined): payload is AdminDivisionsPayload {
  if (!payload || !Array.isArray(payload.regions) || payload.regions.length === 0) return false;
  // Rejeter un ancien cache dont les départements n'étaient pas encore rattachés à leur région
  if (Array.isArray(payload.departements) && payload.departements.length > 0) {
    if (!payload.departmentsByRegion || Object.keys(payload.departmentsByRegion).length === 0) {
      return false;
    }
  }
  return true;
}

function readCachedDivisions(): AdminDivisionsPayload | undefined {
  if (isUsableCache(latestDivisionsSnapshot)) {
    return latestDivisionsSnapshot;
  }
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as AdminDivisionsPayload;
    if (isUsableCache(parsed)) {
      latestDivisionsSnapshot = parsed;
      return parsed;
    }
  } catch {
    // Ignore malformed cache
  }
  return undefined;
}

function writeCachedDivisions(payload: AdminDivisionsPayload): void {
  if (isUsableCache(payload)) {
    latestDivisionsSnapshot = payload;
  }
  try {
    if (isUsableCache(payload)) {
      localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getAdminDivisionsSnapshot(): AdminDivisionsPayload {
  const cached = readCachedDivisions();
  return cached ?? { regions: [], departements: [], departmentsByRegion: {}, updatedAt: "" };
}

export interface UseAdminDivisionsResult {
  regions: AdminRegionOption[];
  departements: AdminDepartementOption[];
  /** Dictionnaire indexé par slug de région (ex. "thies") avec libellé "Secteur ..." compatible écrans sectoriels */
  departmentsByRegion: Record<string, Array<{ value: string; label: string; rawLabel: string; id: number | null; nom: string }>>;
  getDepartmentsForRegion: (region?: string | null) => AdminDepartementOption[];
  resolveRegionLabel: (region?: string | null) => string;
  isLoading: boolean;
}

/**
 * Hook partagé pour charger dynamiquement les divisions administratives (régions et départements)
 * depuis les tables PostgreSQL référentielles via `GET /api/admin-divisions`, avec cache local hors-ligne.
 */
export function useAdminDivisions(): UseAdminDivisionsResult {
  const initialData = useMemo(() => readCachedDivisions(), []);

  const query = useQuery<AdminDivisionsPayload>({
    queryKey: ["/api/admin-divisions"],
    queryFn: async () => {
      const data = await apiRequest<AdminDivisionsPayload>({
        url: "/api/admin-divisions",
        method: "GET",
      });
      if (data && Array.isArray(data.regions)) {
        writeCachedDivisions(data);
        return data;
      }
      return { regions: [], departements: [], departmentsByRegion: {}, updatedAt: new Date().toISOString() };
    },
    initialData,
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const regions = useMemo<AdminRegionOption[]>(() => query.data?.regions ?? [], [query.data]);
  const departements = useMemo<AdminDepartementOption[]>(() => query.data?.departements ?? [], [query.data]);

  const departmentsByRegion = useMemo(() => {
    const map: Record<string, Array<{ value: string; label: string; rawLabel: string; id: number | null; nom: string }>> = {};
    const rawMap = query.data?.departmentsByRegion ?? {};
    for (const [regKey, list] of Object.entries(rawMap)) {
      map[regKey] = list.map((d) => ({
        id: d.id,
        nom: d.nom,
        value: d.value,
        label: d.sectorLabel || `Secteur ${d.label}`,
        rawLabel: d.label,
      }));
    }
    return map;
  }, [query.data]);

  const getDepartmentsForRegion = useCallback(
    (region?: string | null): AdminDepartementOption[] => {
      if (!region) return [];
      const slug = slugifyAdminDivision(region);
      const rawMap = query.data?.departmentsByRegion ?? {};
      if (rawMap[slug]) return rawMap[slug];
      const norm = normalizeAdminDivisionKey(region);
      for (const [regKey, list] of Object.entries(rawMap)) {
        if (normalizeAdminDivisionKey(regKey) === norm) {
          return list;
        }
      }
      return [];
    },
    [query.data]
  );

  const resolveRegionLabel = useCallback(
    (region?: string | null): string => {
      if (!region) return "";
      const norm = normalizeAdminDivisionKey(region);
      const found = regions.find(
        (r) => normalizeAdminDivisionKey(r.value) === norm || normalizeAdminDivisionKey(r.label) === norm
      );
      return found ? found.label : String(region).trim().toLocaleUpperCase("fr-FR");
    },
    [regions]
  );

  return {
    regions,
    departements,
    departmentsByRegion,
    getDepartmentsForRegion,
    resolveRegionLabel,
    isLoading: query.isLoading && regions.length === 0,
  };
}
