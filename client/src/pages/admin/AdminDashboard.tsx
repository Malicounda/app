import {
  ChasseSynthesisBoard,
  type BreakdownRow,
} from "@/components/dashboard/ChasseSynthesisBoard";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest } from "@/lib/queryClient";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

const AdminDashboard = () => {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [selectedRegion, setSelectedRegion] = useState<string>("");

  // Récupération dynamique des régions depuis l'API (/api/regions)
  type RegionsFC = {
    type: "FeatureCollection";
    features: Array<{ properties?: { nom?: string; code?: string; NOM_REGION?: string } }>;
  };
  const { data: regionsFC } = useQuery({
    queryKey: ["regions-list"],
    queryFn: async () => (await apiRequest({ url: "/regions", method: "GET" })) as RegionsFC,
    enabled: isAuthenticated && !authLoading,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  // Charger la campagne active pour la note et le sous-titre
  const { data: activeCampaign } = useQuery<any>({
    queryKey: ["/api/settings/campaign"],
    queryFn: () => apiRequest({ url: "/api/settings/campaign", method: "GET" }),
    enabled: isAuthenticated && !authLoading,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    staleTime: 30_000,
  });

  // Admin overview (agents, guides, hunters, prélèvements, alerts)
  const { data: adminOverview, isLoading: loadingOverview } = useQuery({
    queryKey: ["admin-overview"],
    queryFn: async () => (await apiRequest({ url: "/stats/admin/overview", method: "GET" })) as any,
    enabled: isAuthenticated && !authLoading,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
    refetchIntervalInBackground: false,
    staleTime: 5_000,
  });

  const regionOptions = useMemo(() => {
    const feats = regionsFC?.features || [];
    const normalize = (s: string) =>
      (s || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase();
    return feats
      .map((f) => f?.properties?.nom || f?.properties?.NOM_REGION || f?.properties?.code)
      .filter((v): v is string => !!v && v.trim().length > 0)
      .map((v) => normalize(v))
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .sort((a, b) => a.localeCompare(b));
  }, [regionsFC]);

  const { data: regionalRevenueByType } = useQuery({
    queryKey: ["regional-revenue-by-type", selectedRegion],
    queryFn: async () =>
      (await apiRequest({
        url: `/stats/regional/revenue-by-type?region=${encodeURIComponent(selectedRegion)}`,
        method: "GET",
      })) as any,
    enabled: isAuthenticated && !authLoading && !!selectedRegion,
    placeholderData: keepPreviousData,
    staleTime: 5_000,
  });

  const { data: regionStatsByHunter } = useQuery({
    queryKey: ["region-stats-by-hunter", selectedRegion],
    queryFn: async () =>
      (await apiRequest({
        url: `/stats/region/${encodeURIComponent(selectedRegion)}`,
        method: "GET",
      })) as any,
    enabled: isAuthenticated && !authLoading && !!selectedRegion,
  });

  const kpiTaxesAmount = useMemo(() => {
    if (!selectedRegion) return 0;
    const byHunter = Number(regionStatsByHunter?.taxesAmount ?? 0);
    if (byHunter > 0) return byHunter;
    const revenueArr = Array.isArray(regionalRevenueByType) ? regionalRevenueByType : [];
    const taxesItem = revenueArr.find((d: any) => (d.name || "").toLowerCase().includes("taxes"));
    return Number(taxesItem?.value || 0);
  }, [selectedRegion, regionStatsByHunter, regionalRevenueByType]);

  const { data: categoriesBreakdown, isLoading: loadingBreakdown } = useQuery({
    queryKey: ["permit-categories-breakdown", selectedRegion],
    queryFn: async () => {
      const qs = selectedRegion ? `?region=${encodeURIComponent(selectedRegion)}` : "";
      return (await apiRequest({
        url: `/stats/national/permit-categories-breakdown${qs}`,
        method: "GET",
      })) as BreakdownRow[];
    },
    enabled: isAuthenticated && !authLoading,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
    refetchIntervalInBackground: false,
    staleTime: 5_000,
  });

  const { data: nationalByRegion } = useQuery({
    queryKey: ["admin-national-by-region"],
    queryFn: async () =>
      (await apiRequest({
        url: "/stats/national/by-region",
        method: "GET",
      })) as any[],
    enabled: isAuthenticated && !authLoading && !!selectedRegion,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });

  const selectedRegionRow = useMemo(() => {
    if (!selectedRegion || !Array.isArray(nationalByRegion)) return null;
    const norm = (s: string) =>
      (s || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase()
        .trim();
    const target = norm(selectedRegion);
    return nationalByRegion.find((r: any) => norm(r?.region || "") === target) || null;
  }, [selectedRegion, nationalByRegion]);

  const totalTaxesCount = Number(adminOverview?.counts?.taxes ?? 0);
  const displayedTaxesAmount = selectedRegion
    ? kpiTaxesAmount
    : Number(adminOverview?.taxesTotalAmount ?? 0);
  const displayedAmodiationAmount = selectedRegion
    ? Number(selectedRegionRow?.amodiationAmount ?? 0)
    : Number(adminOverview?.amodiationTotalAmount ?? 0);
  const displayedInfractionsAmount = selectedRegion
    ? Number(selectedRegionRow?.infractionAmount ?? 0)
    : Number(adminOverview?.infractionsTotalAmount ?? 0);

  return (
    <ChasseSynthesisBoard
      campaign={activeCampaign}
      loadingOverview={loadingOverview}
      loadingBreakdown={loadingBreakdown}
      showAlerts={true}
      counts={{
        agentsLabel: "Agents du domaine",
        agents: Number(adminOverview?.counts?.agents ?? 0),
        coutumiers: Number(adminOverview?.counts?.coutumiers ?? 0),
        residents: Number(adminOverview?.counts?.residents ?? 0),
        touristes: Number(adminOverview?.counts?.touristes ?? 0),
        amodiataires: Number(adminOverview?.counts?.amodiataires ?? 0),
        guides: Number(adminOverview?.counts?.guides ?? 0),
        prelevements: Number(adminOverview?.counts?.prelevements ?? 0),
        taxes: totalTaxesCount,
        infractions: Number(adminOverview?.counts?.infractions ?? 0),
        alerts: Number(adminOverview?.counts?.alerts ?? 0),
      }}
      categoriesBreakdown={(categoriesBreakdown as BreakdownRow[] | undefined) || []}
      taxesAmount={displayedTaxesAmount}
      amodiationAmount={displayedAmodiationAmount}
      infractionsAmount={displayedInfractionsAmount}
      filterSlot={
        <>
          <label htmlFor="region" className="text-xs sm:text-sm text-slate-900 font-semibold">
            Région :
          </label>
          <select
            id="region"
            className="border border-slate-300 rounded-md px-2.5 py-1.5 text-xs sm:text-sm font-medium bg-white text-slate-950 focus:outline-none focus:border-emerald-700"
            value={selectedRegion}
            onChange={(e) => setSelectedRegion(e.target.value)}
          >
            <option value="">National (toutes)</option>
            {regionOptions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </>
      }
    />
  );
};

export default AdminDashboard;
