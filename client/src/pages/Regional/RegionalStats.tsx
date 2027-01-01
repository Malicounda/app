import { HorizontalRankingChart } from "@/components/dashboard/HorizontalRankingChart";
import {
  formatCompactAxis,
  formatXof,
  MonthlyEvolutionCard,
  type TerritoryDashboardResponse,
  type TerritoryDepartementRow,
} from "@/components/dashboard/TerritoryDashboardView";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useAdminDivisions } from "@/hooks/useAdminDivisions";
import { apiRequest } from "@/lib/queryClient";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

function normalizeKey(val?: string | null): string {
  return String(val || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^secteur\s+/i, "")
    .replace(/[^a-z0-9]+/g, "");
}

function prettyDeptName(raw: string): string {
  return raw
    .replace(/^secteur\s+/i, "")
    .replace(/-/g, " ")
    .trim()
    .toLowerCase()
    .replace(/(^|\s)(\S)/g, (_, s, c) => s + c.toUpperCase());
}

export interface RegionalStatsPageProps {
  embedded?: boolean;
}

export default function RegionalStatsPage({ embedded = false }: RegionalStatsPageProps = {}) {
  const { user } = useAuth();
  const [selectedDept, setSelectedDept] = useState<string>("");
  const [deptPressureLimit, setDeptPressureLimit] = useState<number | "all">("all");
  const [speciesPressureLimit, setSpeciesPressureLimit] = useState<number | "all">(5);

  const queryUrl = selectedDept
    ? `/api/stats/regional/dashboard?departement=${encodeURIComponent(selectedDept)}`
    : "/api/stats/regional/dashboard";

  const { data: dashboard } = useQuery<TerritoryDashboardResponse>({
    queryKey: ["/api/stats/regional/dashboard", (user as any)?.id, selectedDept],
    queryFn: () => apiRequest<TerritoryDashboardResponse>({ url: queryUrl, method: "GET" }),
    enabled: Boolean(user),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
    staleTime: 15_000,
  });

  const rawRegion = (user?.region || dashboard?.scope?.region || "").trim();
  const regionTitle = selectedDept
    ? `Secteur ${selectedDept}`
    : rawRegion
      ? `Région ${rawRegion.toUpperCase()}`
      : "Région";

  const { departmentsByRegion } = useAdminDivisions();

  const officialDepts = useMemo(() => {
    const regionSlug = rawRegion
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, "-");
    const list = (departmentsByRegion as Record<string, Array<{ value: string; label: string }>>)[regionSlug] || [];
    return list.map((d) => ({
      value: d.value,
      key: normalizeKey(d.value),
      label: prettyDeptName(d.label),
    }));
  }, [rawRegion, departmentsByRegion]);

  const sectorRows = useMemo<TerritoryDepartementRow[]>(() => {
    const apiRows = dashboard?.byDepartement || [];
    if (selectedDept) return apiRows;

    const byKey = new Map<string, TerritoryDepartementRow>();
    for (const d of officialDepts) {
      byKey.set(d.key, {
        departementKey: d.key,
        departement: d.label,
        agentsCount: 0,
        huntersCount: 0,
        permitsResident: 0,
        permitsCoutumier: 0,
        permitsTouriste: 0,
        permitsTotal: 0,
        permitAmount: 0,
        prelevementsCount: 0,
        taxesCount: 0,
        taxAmount: 0,
        licenceAmodiationAmount: 0,
        taxeAmodiationAmount: 0,
        amodiationAmount: 0,
        infractionsCount: 0,
        contrevenantsCount: 0,
        infractionAmount: 0,
        totalRevenue: 0,
      });
    }

    for (const row of apiRows) {
      const k = normalizeKey(row.departementKey || row.departement);
      let targetKey = k;
      if (!byKey.has(targetKey)) {
        for (const existingKey of Array.from(byKey.keys())) {
          if (k && existingKey && (k.includes(existingKey) || existingKey.includes(k))) {
            targetKey = existingKey;
            break;
          }
        }
      }
      const existing = byKey.get(targetKey);
      if (existing) {
        existing.prelevementsCount += row.prelevementsCount;
        existing.permitAmount += row.permitAmount;
        existing.taxAmount += row.taxAmount;
        existing.amodiationAmount += row.amodiationAmount;
        existing.infractionAmount += row.infractionAmount;
        existing.totalRevenue += row.totalRevenue;
      } else {
        byKey.set(k || row.departement, { ...row });
      }
    }

    return Array.from(byKey.values()).sort(
      (a, b) => b.totalRevenue - a.totalRevenue || a.departement.localeCompare(b.departement)
    );
  }, [dashboard?.byDepartement, officialDepts, selectedDept]);

  return (
    <div className={embedded ? "space-y-4 sm:space-y-5 w-full min-w-0 text-slate-950" : "space-y-4 sm:space-y-5 p-3 sm:p-5 w-full min-w-0 text-slate-950"}>
      {/* Filtre périmètre sobre */}
      <div className="flex justify-end">
        <div className="flex items-center gap-2">
          <label htmlFor="regional-stats-sector-filter" className="text-xs font-semibold text-slate-900 whitespace-nowrap">
            Périmètre :
          </label>
          <select
            id="regional-stats-sector-filter"
            value={selectedDept}
            onChange={(e) => setSelectedDept(e.target.value)}
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs sm:text-sm font-medium bg-white text-slate-950 focus:outline-none focus:border-emerald-700"
          >
            <option value="">Tous les secteurs (Région)</option>
            {officialDepts.map((d) => (
              <option key={d.value} value={d.label}>
                Secteur {d.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 1. Évolution mensuelle (permutée depuis le Tableau de bord régional) */}
      <MonthlyEvolutionCard
        title={`Évolution mensuelle - ${regionTitle}`}
        scopeNoun={selectedDept ? "le secteur" : "la région"}
        monthly={dashboard?.monthly}
      />

      {/* 2. Comparaison des recettes par secteur */}
      <Card className="bg-white border border-slate-300 shadow-none rounded-xl">
        <CardHeader className="pb-3 pt-4 px-4 sm:px-5 border-b border-slate-200">
          <CardTitle className="text-sm font-bold text-slate-950">
            Comparaison des recettes par secteur (XOF)
          </CardTitle>
          <p className="text-xs font-medium text-slate-800 mt-0.5">
            Décomposition Permis, Taxes d&apos;abattage, Amodiation et Infractions par département
          </p>
        </CardHeader>
        <CardContent className="px-3 sm:px-5 pt-4 pb-4">
          <div className="h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sectorRows} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#cbd5e1" />
                <XAxis dataKey="departement" tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }} axisLine={{ stroke: "#cbd5e1" }} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }} axisLine={false} tickLine={false} tickFormatter={formatCompactAxis} />
                <Tooltip
                  formatter={(val: any, name: string) => [formatXof(Number(val || 0)), name]}
                  contentStyle={{ borderRadius: 8, borderColor: "#cbd5e1", fontSize: 12, color: "#0f172a", backgroundColor: "#ffffff" }}
                />
                <Legend wrapperStyle={{ fontSize: 12, color: "#0f172a", fontWeight: 600 }} />
                <Bar dataKey="permitAmount" name="Permis" stackId="rev" fill="#15803d" />
                <Bar dataKey="taxAmount" name="Taxes d'abattage" stackId="rev" fill="#0284c7" />
                <Bar dataKey="amodiationAmount" name="Amodiation" stackId="rev" fill="#7c3aed" />
                <Bar dataKey="infractionAmount" name="Infractions" stackId="rev" fill="#dc2626" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* 3. Suivi cynégétique : par département + par espèce */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
          <HorizontalRankingChart
            title={
              selectedDept
                ? `Suivi cynégétique - Secteur ${selectedDept}`
                : `Répartition départementale du suivi cynégétique - ${regionTitle}`
            }
            subtitle="Nombre total de pièces abattues"
            boxedSubtitle
            items={sectorRows.map((row) => ({
              label: row.departement,
              value: Number(row.prelevementsCount || 0),
            }))}
            limit={deptPressureLimit}
            onLimitChange={setDeptPressureLimit}
            emptyMessage="Aucun abattage enregistré sur ce périmètre."
          />
        </Card>

        <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
          <HorizontalRankingChart
            title={
              speciesPressureLimit === "all"
                ? `Classement des espèces les plus touchées - ${regionTitle}`
                : `Classement des ${speciesPressureLimit} espèces les plus touchées - ${regionTitle}`
            }
            subtitle="Nombre de pièces abattues"
            items={(dashboard?.bySpecies || []).map((sp) => ({
              label: sp.species || "Non précisée",
              value: Number(sp.prelevementsCount || 0),
            }))}
            limit={speciesPressureLimit}
            onLimitChange={setSpeciesPressureLimit}
            emptyMessage="Aucun prélèvement d'espèce enregistré sur ce périmètre."
          />
        </Card>
      </div>
    </div>
  );
}
