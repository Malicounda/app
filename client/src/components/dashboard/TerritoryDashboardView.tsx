import { CampaignStatusBanner } from "@/components/campaign/CampaignStatusBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useAdminDivisions } from "@/hooks/useAdminDivisions";
import { apiRequest } from "@/lib/queryClient";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Banknote,
  Compass,
  Crosshair,
  FileCheck2,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface TerritoryMonthlyPoint {
  monthKey: string;
  label: string;
  permitAmount: number;
  taxAmount: number;
  licenceAmodiationAmount: number;
  taxeAmodiationAmount: number;
  amodiationAmount: number;
  infractionAmount: number;
  totalRevenue: number;
  permitsResident: number;
  permitsResidentPetite: number;
  permitsResidentGrande: number;
  permitsResidentGibierEau: number;
  permitsCoutumier: number;
  permitsTouriste: number;
  permitsTouriste7: number;
  permitsTouriste15: number;
  permitsTouriste30: number;
  permitsTouristePetite: number;
  permitsTouristeGrande: number;
  permitsTouristeGibierEau: number;
  permitsTotal: number;
  prelevementsCount: number;
  taxesCount: number;
  infractionsCount: number;
}

export interface TerritoryDepartementRow {
  departementKey: string;
  departement: string;
  agentsCount: number;
  huntersCount: number;
  permitsResident: number;
  permitsCoutumier: number;
  permitsTouriste: number;
  permitsTotal: number;
  permitAmount: number;
  prelevementsCount: number;
  taxesCount: number;
  taxAmount: number;
  licenceAmodiationAmount: number;
  taxeAmodiationAmount: number;
  amodiationAmount: number;
  infractionsCount: number;
  contrevenantsCount: number;
  infractionAmount: number;
  totalRevenue: number;
}

export interface TerritorySpeciesRow {
  species: string;
  prelevementsCount: number;
  taxesCount: number;
  taxAmount: number;
}

export interface TerritoryDashboardResponse {
  scope: {
    level?: "sector" | "region";
    region: string | null;
    departement: string | null;
  };
  hunters: {
    total: number;
    withPermit: number;
    resident: number;
    coutumier: number;
    touriste: number;
    touriste7: number;
    touriste15: number;
    touriste30: number;
  };
  permits: {
    total: number;
    active: number;
    resident: number;
    residentPetite: number;
    residentGrande: number;
    residentGibierEau: number;
    coutumier: number;
    touriste: number;
    touriste7: number;
    touriste15: number;
    touriste30: number;
    touristePetite: number;
    touristePetite7: number;
    touristePetite15: number;
    touristePetite30: number;
    touristeGrande: number;
    touristeGrande7: number;
    touristeGrande15: number;
    touristeGrande30: number;
    touristeGibierEau: number;
    touristeGibierEau7: number;
    touristeGibierEau15: number;
    touristeGibierEau30: number;
    other: number;
  };
  revenues: {
    total: number;
    permitAmount: number;
    taxAmount: number;
    licenceAmodiationAmount: number;
    licenceAmodiationCount: number;
    taxeAmodiationAmount: number;
    taxeAmodiationCount: number;
    infractionAmount: number;
    residentAmount: number;
    residentPetiteAmount?: number;
    residentGrandeAmount?: number;
    residentGibierEauAmount?: number;
    coutumierAmount: number;
    touristeAmount: number;
    touristePetiteAmount?: number;
    touristeGrandeAmount?: number;
    touristeGibierEauAmount?: number;
  };
  activity: {
    prelevementsCount: number;
    taxesCount: number;
    taxesAmount: number;
    infractionsCount: number;
    contrevenantsCount: number;
    subAgentsCount: number;
    amodiatairesCount?: number;
    guidesCount?: number;
    alertsCount?: number;
    sectorsCount?: number;
    pendingPermitRequestsCount: number;
  };
  categoriesBreakdown?: Array<{
    groupe: string;
    genre: string | null;
    sousCategorie: string | null;
    categoryKey: string;
    labelFr: string;
    displayOrder?: number;
    huntersCount: number;
    permitsCount: number;
    totalAmount: number;
  }>;
  monthly: TerritoryMonthlyPoint[];
  byDepartement?: TerritoryDepartementRow[];
  bySpecies?: TerritorySpeciesRow[];
}

type TrendMetric = "revenues" | "permits" | "prelevements" | "infractions";
type PeriodSpan = "3m" | "6m";
type BreakdownMode = "categories" | "revenues";

export function formatXof(val: number): string {
  return `${Math.round(val || 0).toLocaleString("fr-FR")} XOF`;
}

export function formatCompactAxis(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${Math.round(val / 1_000)}k`;
  return String(val);
}

export function pctOf(part: number, total: number): string {
  if (!total || total <= 0) return "0%";
  const pct = (part / total) * 100;
  return pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`;
}

export function buildFallbackMonths(count: number): TerritoryMonthlyPoint[] {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("fr-FR", { month: "short", year: "2-digit" });
  const out: TerritoryMonthlyPoint[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({
      monthKey: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      label: fmt.format(d),
      permitAmount: 0,
      taxAmount: 0,
      licenceAmodiationAmount: 0,
      taxeAmodiationAmount: 0,
      amodiationAmount: 0,
      infractionAmount: 0,
      totalRevenue: 0,
      permitsResident: 0,
      permitsResidentPetite: 0,
      permitsResidentGrande: 0,
      permitsResidentGibierEau: 0,
      permitsCoutumier: 0,
      permitsTouriste: 0,
      permitsTouriste7: 0,
      permitsTouriste15: 0,
      permitsTouriste30: 0,
      permitsTouristePetite: 0,
      permitsTouristeGrande: 0,
      permitsTouristeGibierEau: 0,
      permitsTotal: 0,
      prelevementsCount: 0,
      taxesCount: 0,
      infractionsCount: 0,
    });
  }
  return out;
}

interface MonthlyEvolutionCardProps {
  title: string;
  scopeNoun: string;
  monthly?: TerritoryMonthlyPoint[];
  className?: string;
}

export function MonthlyEvolutionCard({
  title,
  scopeNoun,
  monthly,
  className = "w-full",
}: MonthlyEvolutionCardProps) {
  const [trendMetric, setTrendMetric] = useState<TrendMetric>("revenues");
  const [periodSpan, setPeriodSpan] = useState<PeriodSpan>("6m");

  const filteredMonthly = useMemo(() => {
    const targetCount = periodSpan === "3m" ? 3 : 6;
    const list = monthly && monthly.length > 0 ? monthly : buildFallbackMonths(6);
    return list.slice(-targetCount);
  }, [monthly, periodSpan]);

  return (
    <Card className={`${className} bg-white border border-slate-300 shadow-none rounded-xl`}>
      <CardHeader className="pb-3 pt-4 px-4 sm:px-5 border-b border-slate-200 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-bold text-slate-950">{title}</CardTitle>
            <p className="text-xs font-medium text-slate-800 mt-0.5">
              {trendMetric === "revenues" &&
                `Recettes encaissées (Permis, Taxes d'abattage, Licences/Amodiation de ${scopeNoun}, Infractions)`}
              {trendMetric === "permits" &&
                "Permis par catégorie et type de chasse (Résident et Touriste PC/GC/GE, Coutumier)"}
              {trendMetric === "prelevements" && "Prélèvements déclarés et taxes d'abattage par mois"}
              {trendMetric === "infractions" && `Infractions constatées dans ${scopeNoun}`}
            </p>
          </div>

          {/* Filtre période : 3 mois | 6 mois */}
          <div className="inline-flex items-center rounded-lg bg-slate-100 border border-slate-200 p-0.5 self-start sm:self-auto shrink-0">
            {(["3m", "6m"] as PeriodSpan[]).map((span) => (
              <button
                key={span}
                type="button"
                onClick={() => setPeriodSpan(span)}
                className={`px-2.5 py-1 rounded-md text-xs transition-colors ${
                  periodSpan === span
                    ? "bg-white text-slate-950 font-bold border border-slate-300"
                    : "text-slate-800 font-medium hover:text-slate-950 border border-transparent"
                }`}
              >
                {span === "3m" ? "3 mois" : "6 mois"}
              </button>
            ))}
          </div>
        </div>

        {/* Filtres de métrique */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "revenues", label: "Recettes (XOF)" },
              { id: "permits", label: "Permis par catégorie" },
              { id: "prelevements", label: "Prélèvements et Taxes" },
              { id: "infractions", label: "Infractions" },
            ] as Array<{ id: TrendMetric; label: string }>
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setTrendMetric(m.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                trendMetric === m.id
                  ? "bg-emerald-800 text-white border-emerald-800"
                  : "bg-white text-slate-900 border-slate-300 hover:bg-slate-100 hover:text-slate-950"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </CardHeader>

      <CardContent className="px-3 sm:px-5 pt-4 pb-4">
        <div className="h-[310px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            {trendMetric === "revenues" ? (
              <AreaChart data={filteredMonthly} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#cbd5e1" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }} axisLine={{ stroke: "#cbd5e1" }} tickLine={false} />
                <YAxis
                  tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={formatCompactAxis}
                />
                <Tooltip
                  formatter={(val: any, name: string) => [formatXof(Number(val || 0)), name]}
                  contentStyle={{ borderRadius: 8, borderColor: "#cbd5e1", fontSize: 12, color: "#0f172a", backgroundColor: "#ffffff" }}
                />
                <Legend wrapperStyle={{ fontSize: 12, color: "#0f172a", fontWeight: 600 }} />
                <Area type="monotone" dataKey="permitAmount" name="Permis" stroke="#15803d" fill="#15803d" fillOpacity={0.08} strokeWidth={2} />
                <Area type="monotone" dataKey="taxAmount" name="Taxes d'abattage" stroke="#0284c7" fill="#0284c7" fillOpacity={0.08} strokeWidth={2} />
                <Area type="monotone" dataKey="amodiationAmount" name="Licences et Amodiation" stroke="#7c3aed" fill="#7c3aed" fillOpacity={0.06} strokeWidth={2} />
                <Area type="monotone" dataKey="infractionAmount" name="Infractions" stroke="#dc2626" fill="#dc2626" fillOpacity={0.06} strokeWidth={2} />
              </AreaChart>
            ) : trendMetric === "permits" ? (
              <BarChart data={filteredMonthly} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#cbd5e1" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }} axisLine={{ stroke: "#cbd5e1" }} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: "#cbd5e1", fontSize: 12, color: "#0f172a", backgroundColor: "#ffffff" }} />
                <Legend wrapperStyle={{ fontSize: 12, color: "#0f172a", fontWeight: 600 }} />
                <Bar dataKey="permitsResidentPetite" name="Rés. Petite chasse" stackId="p" fill="#15803d" />
                <Bar dataKey="permitsResidentGrande" name="Rés. Grande chasse" stackId="p" fill="#166534" />
                <Bar dataKey="permitsResidentGibierEau" name="Rés. Gibier d'eau" stackId="p" fill="#10b981" />
                <Bar dataKey="permitsCoutumier" name="Coutumier" stackId="p" fill="#d97706" />
                <Bar dataKey="permitsTouristePetite" name="Tour. Petite chasse" stackId="p" fill="#2563eb" />
                <Bar dataKey="permitsTouristeGrande" name="Tour. Grande chasse" stackId="p" fill="#0284c7" />
                <Bar dataKey="permitsTouristeGibierEau" name="Tour. Gibier d'eau" stackId="p" fill="#0f766e" radius={[4, 4, 0, 0]} />
              </BarChart>
            ) : trendMetric === "prelevements" ? (
              <BarChart data={filteredMonthly} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#cbd5e1" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }} axisLine={{ stroke: "#cbd5e1" }} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: "#cbd5e1", fontSize: 12, color: "#0f172a", backgroundColor: "#ffffff" }} />
                <Legend wrapperStyle={{ fontSize: 12, color: "#0f172a", fontWeight: 600 }} />
                <Bar dataKey="prelevementsCount" name="Prélèvements" fill="#d97706" radius={[4, 4, 0, 0]} />
                <Bar dataKey="taxesCount" name="Taxes d'abattage" fill="#0284c7" radius={[4, 4, 0, 0]} />
              </BarChart>
            ) : (
              <AreaChart data={filteredMonthly} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#cbd5e1" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }} axisLine={{ stroke: "#cbd5e1" }} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: "#cbd5e1", fontSize: 12, color: "#0f172a", backgroundColor: "#ffffff" }} />
                <Legend wrapperStyle={{ fontSize: 12, color: "#0f172a", fontWeight: 600 }} />
                <Area type="monotone" dataKey="infractionsCount" name="Infractions" stroke="#dc2626" fill="#dc2626" fillOpacity={0.08} strokeWidth={2} />
              </AreaChart>
            )}
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

export interface TerritoryDashboardViewProps {
  mode: "sector" | "region";
  bottomSlot?: React.ReactNode;
  hideCampaignBanner?: boolean;
  embedded?: boolean;
}

export function TerritoryDashboardView({
  mode,
  bottomSlot,
  hideCampaignBanner = false,
  embedded = false,
}: TerritoryDashboardViewProps) {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const { departmentsByRegion } = useAdminDivisions();
  const isRegion = mode === "region";

  const [breakdownMode, setBreakdownMode] = useState<BreakdownMode>("categories");

  const endpoint = isRegion ? "/api/stats/regional/dashboard" : "/api/stats/sector/dashboard";
  const pendingRequestsRoute = isRegion ? "/permit-requests-reception" : "/sector-requests";

  const { data: dashboard, isLoading } = useQuery<TerritoryDashboardResponse>({
    queryKey: [endpoint, (user as any)?.id],
    queryFn: () => apiRequest<TerritoryDashboardResponse>({ url: endpoint, method: "GET" }),
    enabled: Boolean(user),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
    staleTime: 15_000,
  });

  const { data: activeCampaign } = useQuery<any>({
    queryKey: ["/api/settings/campaign"],
    queryFn: () => apiRequest({ url: "/api/settings/campaign", method: "GET" }),
    staleTime: 30_000,
  });

  const territoryLabel = useMemo(() => {
    const rawRegion = (user?.region || dashboard?.scope?.region || "").trim();
    if (isRegion) {
      return rawRegion ? `Région ${rawRegion.toUpperCase()}` : "Région";
    }
    const regionKey = rawRegion
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/\s+/g, "-");
    const sectorValue = (
      (user as any)?.zone ||
      (user as any)?.departement ||
      dashboard?.scope?.departement ||
      ""
    )
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/\s+/g, "-");
    const list = (departmentsByRegion as any)[regionKey] as
      | Array<{ value: string; label: string }>
      | undefined;
    const found = list?.find((d) => d.value === sectorValue);
    const label = found?.label?.replace(/^Secteur\s+/i, "");
    const fallback = sectorValue
      ? sectorValue.replace(/-/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase())
      : "";
    return `Secteur ${label || fallback || "Non spécifié"}`;
  }, [isRegion, user, dashboard?.scope, departmentsByRegion]);

  const permits = dashboard?.permits;
  const hunters = dashboard?.hunters;
  const revenues = dashboard?.revenues;
  const activity = dashboard?.activity;

  const residentTotal = permits?.resident ?? 0;
  const coutumierTotal = permits?.coutumier ?? 0;
  const residentPlusCoutumier = residentTotal + coutumierTotal;
  const touristeTotal = permits?.touriste ?? 0;
  const amodiationTotal = (revenues?.licenceAmodiationAmount ?? 0) + (revenues?.taxeAmodiationAmount ?? 0);

  const categoryBreakdown = useMemo(() => {
    return [
      { name: "Résident - Petite chasse", value: permits?.residentPetite ?? 0, color: "#15803d", subDetail: null as string | null },
      { name: "Résident - Grande chasse", value: permits?.residentGrande ?? 0, color: "#166534", subDetail: null as string | null },
      { name: "Résident - Gibier d'eau", value: permits?.residentGibierEau ?? 0, color: "#10b981", subDetail: null as string | null },
      { name: "Coutumier", value: permits?.coutumier ?? 0, color: "#d97706", subDetail: null as string | null },
      {
        name: "Touriste - Petite chasse",
        value: permits?.touristePetite ?? 0,
        color: "#2563eb",
        subDetail: `T-7: ${permits?.touristePetite7 ?? 0} · T-15: ${permits?.touristePetite15 ?? 0} · T-30: ${permits?.touristePetite30 ?? 0}`,
      },
      {
        name: "Touriste - Grande chasse",
        value: permits?.touristeGrande ?? 0,
        color: "#0284c7",
        subDetail: `T-7: ${permits?.touristeGrande7 ?? 0} · T-15: ${permits?.touristeGrande15 ?? 0} · T-30: ${permits?.touristeGrande30 ?? 0}`,
      },
      {
        name: "Touriste - Gibier d'eau",
        value: permits?.touristeGibierEau ?? 0,
        color: "#0f766e",
        subDetail: `T-7: ${permits?.touristeGibierEau7 ?? 0} · T-15: ${permits?.touristeGibierEau15 ?? 0} · T-30: ${permits?.touristeGibierEau30 ?? 0}`,
      },
    ];
  }, [permits]);

  const revenueBreakdown = useMemo(() => {
    const permitTotal = revenues?.permitAmount ?? 0;
    const touristePermitAmount = revenues?.touristeAmount ?? 0;
    // Pour les recettes, les permis coutumiers sont intégrés dans les permis Résidents
    const residentPermitAmount = Math.max(0, permitTotal - touristePermitAmount);

    return [
      {
        name: "Permis de chasse",
        value: permitTotal,
        color: "#15803d",
        subDetail: `Résident : ${formatXof(residentPermitAmount)} (${pctOf(residentPermitAmount, permitTotal)}) · Touriste : ${formatXof(touristePermitAmount)} (${pctOf(touristePermitAmount, permitTotal)})`,
      },
      { name: "Taxes d'abattage", value: revenues?.taxAmount ?? 0, color: "#0284c7", subDetail: null as string | null },
      { name: "Licences d'amodiation", value: revenues?.licenceAmodiationAmount ?? 0, color: "#7c3aed", subDetail: null as string | null },
      { name: "Taxes d'amodiation", value: revenues?.taxeAmodiationAmount ?? 0, color: "#0d9488", subDetail: null as string | null },
      { name: "Infractions", value: revenues?.infractionAmount ?? 0, color: "#dc2626", subDetail: null as string | null },
    ];
  }, [revenues]);

  const activePieItems = breakdownMode === "categories" ? categoryBreakdown : revenueBreakdown;
  const activePieTotal = activePieItems.reduce((acc, i) => acc + i.value, 0);
  const nonZeroPieItems = activePieItems.filter((i) => i.value > 0);

  const revenueCardTitle = isRegion ? "Recettes de la Région" : "Recettes du Secteur";
  const scopeNoun = isRegion ? "la région" : "le secteur";
  const activityBadge = isRegion
    ? `${activity?.sectorsCount ?? 0} sect. · ${activity?.subAgentsCount ?? 0} agent(s)`
    : `${activity?.subAgentsCount ?? 0} agent(s)`;

  return (
    <div className={embedded ? "space-y-4 sm:space-y-5 w-full min-w-0 text-slate-950" : "space-y-4 sm:space-y-5 p-3 sm:p-5 w-full min-w-0 text-slate-950"}>
      {/* Barre supérieure sobre : campagne centrée + demandes en attente si > 0 */}
      {!hideCampaignBanner && ((activity?.pendingPermitRequestsCount ?? 0) > 0 || activeCampaign) && (
        <div className="flex flex-col items-center gap-2.5 w-full">
          <CampaignStatusBanner campaign={activeCampaign} fallbackToDefaultText />

          {(activity?.pendingPermitRequestsCount ?? 0) > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setLocation(pendingRequestsRoute)}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 transition-colors"
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                {activity!.pendingPermitRequestsCount} demande(s) en attente
              </button>
            </div>
          )}
        </div>
      )}

      {/* LIGNE 1 : 4 CARTES KPI STRUCTURÉES */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* Carte 1 : Résidents & Coutumiers */}
        <Card className="bg-white border border-slate-300 shadow-none rounded-xl">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 pt-3.5 px-4">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="h-4 w-4 text-emerald-800 shrink-0" />
              <CardTitle className="text-xs font-bold text-slate-950 uppercase tracking-wide truncate">
                Résidents et Coutumiers
              </CardTitle>
            </div>
            <span
              className="text-xs font-bold tabular-nums px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-950 border border-emerald-300 shrink-0"
              title="Total permis Résidents + Coutumiers"
            >
              Total : {isLoading ? "..." : residentPlusCoutumier.toLocaleString("fr-FR")}
            </span>
          </CardHeader>
          <CardContent className="px-4 pb-3.5 pt-1">
            <div className="grid grid-cols-[1.35fr_0.95fr] divide-x divide-slate-200">
              <div className="pr-2.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-semibold text-slate-900">Résidents</span>
                  <span className="text-lg font-bold text-slate-950 tabular-nums">
                    {isLoading ? "..." : residentTotal.toLocaleString("fr-FR")}
                  </span>
                </div>
                <div className="mt-1.5 space-y-1 text-[11px] text-slate-900">
                  <div className="flex justify-between gap-1">
                    <span className="truncate font-medium">Petite chasse</span>
                    <span className="font-bold text-slate-950 tabular-nums">
                      {permits?.residentPetite ?? 0}{" "}
                      <span className="text-slate-700 font-medium">({pctOf(permits?.residentPetite ?? 0, residentTotal)})</span>
                    </span>
                  </div>
                  <div className="flex justify-between gap-1">
                    <span className="truncate font-medium">Grande chasse</span>
                    <span className="font-bold text-slate-950 tabular-nums">
                      {permits?.residentGrande ?? 0}{" "}
                      <span className="text-slate-700 font-medium">({pctOf(permits?.residentGrande ?? 0, residentTotal)})</span>
                    </span>
                  </div>
                  <div className="flex justify-between gap-1">
                    <span className="truncate font-medium">Gibier d&apos;eau</span>
                    <span className="font-bold text-slate-950 tabular-nums">
                      {permits?.residentGibierEau ?? 0}{" "}
                      <span className="text-slate-700 font-medium">({pctOf(permits?.residentGibierEau ?? 0, residentTotal)})</span>
                    </span>
                  </div>
                </div>
              </div>
              <div className="pl-2.5 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-semibold text-slate-900">Coutumiers</div>
                  <div className="text-2xl font-bold text-amber-800 tabular-nums mt-0.5">
                    {isLoading ? "..." : coutumierTotal.toLocaleString("fr-FR")}
                  </div>
                </div>
                <div className="text-[11px] text-slate-900 mt-1 space-y-0.5">
                  <div>
                    Part : <strong className="text-slate-950">{pctOf(coutumierTotal, residentPlusCoutumier)}</strong>
                  </div>
                  <div className="text-slate-800 font-medium">
                    Inscrits : {(hunters?.coutumier ?? 0).toLocaleString("fr-FR")}
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Carte 2 : Touristes (Durée) */}
        <Card className="bg-white border border-slate-300 shadow-none rounded-xl">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 pt-3.5 px-4">
            <div className="flex items-center gap-2 min-w-0">
              <Compass className="h-4 w-4 text-sky-800 shrink-0" />
              <CardTitle className="text-xs font-bold text-slate-950 uppercase tracking-wide truncate">
                Touristes (Durée)
              </CardTitle>
            </div>
            <span
              className="text-xs font-bold tabular-nums px-2 py-0.5 rounded-md bg-sky-50 text-sky-950 border border-sky-300 shrink-0"
              title="Total permis Touristes"
            >
              Total : {isLoading ? "..." : touristeTotal.toLocaleString("fr-FR")}
            </span>
          </CardHeader>
          <CardContent className="px-4 pb-3.5 pt-1">
            <div className="grid grid-cols-3 divide-x divide-slate-200">
              <div className="pr-2 text-center" title="Touriste 1 semaine (7 jours)">
                <div className="text-xs font-semibold text-slate-900">T-7</div>
                <div className="text-xl font-bold text-sky-900 tabular-nums mt-0.5">
                  {isLoading ? "..." : (permits?.touriste7 ?? 0).toLocaleString("fr-FR")}
                </div>
                <div className="text-[11px] font-semibold text-slate-900 tabular-nums">
                  {pctOf(permits?.touriste7 ?? 0, touristeTotal)}
                </div>
                <div className="text-[11px] font-medium text-slate-700">1 sem.</div>
              </div>
              <div className="px-2 text-center" title="Touriste 2 semaines (15 jours)">
                <div className="text-xs font-semibold text-slate-900">T-15</div>
                <div className="text-xl font-bold text-sky-900 tabular-nums mt-0.5">
                  {isLoading ? "..." : (permits?.touriste15 ?? 0).toLocaleString("fr-FR")}
                </div>
                <div className="text-[11px] font-semibold text-slate-900 tabular-nums">
                  {pctOf(permits?.touriste15 ?? 0, touristeTotal)}
                </div>
                <div className="text-[11px] font-medium text-slate-700">15 jours</div>
              </div>
              <div className="pl-2 text-center" title="Touriste 1 mois (30 jours)">
                <div className="text-xs font-semibold text-slate-900">T-30</div>
                <div className="text-xl font-bold text-teal-800 tabular-nums mt-0.5">
                  {isLoading ? "..." : (permits?.touriste30 ?? 0).toLocaleString("fr-FR")}
                </div>
                <div className="text-[11px] font-semibold text-slate-900 tabular-nums">
                  {pctOf(permits?.touriste30 ?? 0, touristeTotal)}
                </div>
                <div className="text-[11px] font-medium text-slate-700">1 mois</div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Carte 3 : Activité & Contrôle */}
        <Card className="bg-white border border-slate-300 shadow-none rounded-xl">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 pt-3.5 px-4">
            <div className="flex items-center gap-2 min-w-0">
              <Crosshair className="h-4 w-4 text-amber-800 shrink-0" />
              <CardTitle className="text-xs font-bold text-slate-950 uppercase tracking-wide truncate">
                Activité et Contrôle
              </CardTitle>
            </div>
            <span className="text-xs font-semibold text-slate-900 tabular-nums shrink-0">
              {activityBadge}
            </span>
          </CardHeader>
          <CardContent className="px-4 pb-3.5 pt-1">
            <div className="grid grid-cols-3 divide-x divide-slate-200">
              <div className="pr-2">
                <div className="text-xs font-semibold text-slate-900 truncate">Prélèv.</div>
                <div className="text-xl font-bold text-amber-800 tabular-nums mt-0.5">
                  {isLoading ? "..." : (activity?.prelevementsCount ?? 0).toLocaleString("fr-FR")}
                </div>
                <div className="text-[11px] font-medium text-slate-700 mt-0.5">déclarés</div>
              </div>
              <div className="px-2">
                <div className="text-xs font-semibold text-slate-900 truncate">Taxes</div>
                <div className="text-xl font-bold text-sky-800 tabular-nums mt-0.5">
                  {isLoading ? "..." : (activity?.taxesCount ?? 0).toLocaleString("fr-FR")}
                </div>
                <div className="text-[11px] font-medium text-slate-700 mt-0.5">abattage</div>
              </div>
              <div className="pl-2">
                <div className="text-xs font-semibold text-slate-900 truncate">Infract.</div>
                <div className="text-xl font-bold text-rose-800 tabular-nums mt-0.5">
                  {isLoading ? "..." : (activity?.infractionsCount ?? 0).toLocaleString("fr-FR")}
                </div>
                <div className="text-[11px] font-medium text-slate-700 mt-0.5 truncate">
                  {activity?.contrevenantsCount ?? 0} contr.
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Carte 4 : Recettes du Secteur / de la Région */}
        <Card className="bg-white border border-slate-300 shadow-none rounded-xl">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 pt-3.5 px-4">
            <div className="flex items-center gap-2 min-w-0">
              <Banknote className="h-4 w-4 text-emerald-800 shrink-0" />
              <CardTitle className="text-xs font-bold text-slate-950 uppercase tracking-wide truncate">
                {revenueCardTitle}
              </CardTitle>
            </div>
            <span className="text-xs font-semibold text-slate-900 tabular-nums">
              {permits?.total ?? 0} permis
            </span>
          </CardHeader>
          <CardContent className="px-4 pb-3.5 pt-1">
            <div className="text-2xl font-bold text-slate-950 tabular-nums tracking-tight">
              {isLoading ? "..." : formatXof(revenues?.total ?? 0)}
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 mt-2 pt-2 border-t border-slate-200 text-[11px]">
              <div className="flex justify-between gap-1">
                <span className="font-medium text-slate-800">Permis</span>
                <span className="font-bold text-emerald-800 tabular-nums">
                  {Math.round(revenues?.permitAmount ?? 0).toLocaleString("fr-FR")}
                </span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="font-medium text-slate-800">Taxes abatt.</span>
                <span className="font-bold text-sky-800 tabular-nums">
                  {Math.round(revenues?.taxAmount ?? 0).toLocaleString("fr-FR")}
                </span>
              </div>
              <div
                className="flex justify-between gap-1"
                title="Licences et taxes d'amodiation des amodiataires enregistrés dans ce périmètre (sans double comptage)"
              >
                <span className="font-medium text-slate-800">Amodiation</span>
                <span className="font-bold text-violet-800 tabular-nums">
                  {Math.round(amodiationTotal).toLocaleString("fr-FR")}
                </span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="font-medium text-slate-800">Infractions</span>
                <span className="font-bold text-rose-800 tabular-nums">
                  {Math.round(revenues?.infractionAmount ?? 0).toLocaleString("fr-FR")}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* LIGNE 2 : Slot personnalisé (ex: Ventilation désagrégée en Région) ou Graphiques Secteur */}
      {bottomSlot ? (
        bottomSlot
      ) : (
        <div className={isRegion ? "w-full" : "grid grid-cols-1 xl:grid-cols-12 gap-4"}>
          <MonthlyEvolutionCard
            title={`Évolution mensuelle - ${territoryLabel}`}
            scopeNoun={scopeNoun}
            monthly={dashboard?.monthly}
            className={isRegion ? "w-full" : "xl:col-span-7"}
          />

          {/* Graphique secondaire (droite 5/12) : affiché uniquement pour Agent Secteur */}
          {!isRegion && (
            <Card className="xl:col-span-5 bg-white border border-slate-300 shadow-none rounded-xl flex flex-col min-h-0">
              <CardHeader className="pb-3 pt-4 px-4 sm:px-5 border-b border-slate-200 flex flex-row items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <CardTitle className="text-sm font-bold text-slate-950 truncate">
                    {breakdownMode === "categories" ? "Répartition des Permis" : "Structure des Recettes"}
                  </CardTitle>
                  <p className="text-xs font-medium text-slate-800 mt-0.5">
                    {breakdownMode === "categories"
                      ? "Nombre et pourcentage par catégorie et sous-catégorie"
                      : `Recettes de ${scopeNoun} (amodiation rattachée au secteur d'inscription)`}
                  </p>
                </div>

                <div className="inline-flex items-center rounded-lg bg-slate-100 border border-slate-200 p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setBreakdownMode("categories")}
                    className={`px-2.5 py-1 rounded-md text-xs transition-colors ${
                      breakdownMode === "categories"
                        ? "bg-white text-slate-950 font-bold border border-slate-300"
                        : "text-slate-800 font-medium hover:text-slate-950 border border-transparent"
                    }`}
                  >
                    Permis
                  </button>
                  <button
                    type="button"
                    onClick={() => setBreakdownMode("revenues")}
                    className={`px-2.5 py-1 rounded-md text-xs transition-colors ${
                      breakdownMode === "revenues"
                        ? "bg-white text-slate-950 font-bold border border-slate-300"
                        : "text-slate-800 font-medium hover:text-slate-950 border border-transparent"
                    }`}
                  >
                    Recettes
                  </button>
                </div>
              </CardHeader>

              <CardContent className="px-4 sm:px-5 pt-3 pb-4 flex-1 min-h-0 flex flex-col gap-2.5">
                <div className="h-[150px] shrink-0 w-full flex items-center justify-center">
                  {nonZeroPieItems.length === 0 ? (
                    <div className="text-center text-xs font-medium text-slate-800">
                      Aucune donnée enregistrée pour {territoryLabel}.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={nonZeroPieItems}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={44}
                          outerRadius={68}
                          paddingAngle={2}
                        >
                          {nonZeroPieItems.map((entry, idx) => (
                            <Cell key={idx} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(val: any, name: string) => [
                            breakdownMode === "revenues"
                              ? `${formatXof(Number(val || 0))} (${pctOf(Number(val || 0), activePieTotal)})`
                              : `${Number(val || 0).toLocaleString("fr-FR")} permis (${pctOf(Number(val || 0), activePieTotal)})`,
                            name,
                          ]}
                          contentStyle={{ borderRadius: 8, borderColor: "#cbd5e1", fontSize: 12, color: "#0f172a", backgroundColor: "#ffffff" }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  )}
                </div>

                {/* Tableau de légende détaillé : défilement interne si débordement */}
                <div className="divide-y divide-slate-200 border-t border-slate-200 max-h-[210px] overflow-y-auto pr-1">
                  {activePieItems.map((item) => (
                    <div key={item.name} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-start gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0 mt-1"
                          style={{ backgroundColor: item.color }}
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-950 truncate">{item.name}</div>
                          {item.subDetail && (
                            <div className="text-[11px] font-medium text-slate-700 tabular-nums leading-tight mt-0.5">
                              {item.subDetail}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 tabular-nums">
                        <span className="font-bold text-slate-950">
                          {breakdownMode === "revenues"
                            ? formatXof(item.value)
                            : item.value.toLocaleString("fr-FR")}
                        </span>
                        <span className="text-xs font-semibold text-slate-800 w-11 text-right">
                          {pctOf(item.value, activePieTotal)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
