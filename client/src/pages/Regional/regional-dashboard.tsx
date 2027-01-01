import { AgentSynthesisDashboard } from "@/components/dashboard/ChasseSynthesisBoard";
import {
  formatXof,
  pctOf,
  type TerritoryDashboardResponse,
  type TerritoryDepartementRow,
} from "@/components/dashboard/TerritoryDashboardView";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useAdminDivisions } from "@/hooks/useAdminDivisions";
import { apiRequest } from "@/lib/queryClient";
import RegionalStatsPage from "@/pages/Regional/RegionalStats";
import { exportMultiSheetXlsx, type ExcelSheetData } from "@/utils/export";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, LineChart, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";

type StatsTab = "sectors" | "permits" | "species";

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

export default function RegionalDashboard() {
  const { user } = useAuth();
  const { showExportCsv, canExportCsv, guardExportCsv } = useActionPolicy("statistics");

  const [activeTab, setActiveTab] = useState<StatsTab>("sectors");
  const [selectedDept, setSelectedDept] = useState<string>("");
  const [showGraphs, setShowGraphs] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const queryUrl = selectedDept
    ? `/api/stats/regional/dashboard?departement=${encodeURIComponent(selectedDept)}`
    : "/api/stats/regional/dashboard";

  const { data: dashboard, isLoading } = useQuery<TerritoryDashboardResponse>({
    queryKey: ["/api/stats/regional/dashboard", (user as any)?.id, selectedDept],
    queryFn: () => apiRequest<TerritoryDashboardResponse>({ url: queryUrl, method: "GET" }),
    enabled: Boolean(user),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
    staleTime: 15_000,
  });

  const { departmentsByRegion } = useAdminDivisions();

  const officialDepts = useMemo(() => {
    const rawRegion = (user?.region || dashboard?.scope?.region || "").trim();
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
  }, [user?.region, dashboard?.scope?.region, departmentsByRegion]);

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
        existing.agentsCount += row.agentsCount;
        existing.huntersCount += row.huntersCount;
        existing.permitsResident += row.permitsResident;
        existing.permitsCoutumier += row.permitsCoutumier;
        existing.permitsTouriste += row.permitsTouriste;
        existing.permitsTotal += row.permitsTotal;
        existing.permitAmount += row.permitAmount;
        existing.prelevementsCount += row.prelevementsCount;
        existing.taxesCount += row.taxesCount;
        existing.taxAmount += row.taxAmount;
        existing.licenceAmodiationAmount += row.licenceAmodiationAmount;
        existing.taxeAmodiationAmount += row.taxeAmodiationAmount;
        existing.amodiationAmount += row.amodiationAmount;
        existing.infractionsCount += row.infractionsCount;
        existing.contrevenantsCount += row.contrevenantsCount;
        existing.infractionAmount += row.infractionAmount;
        existing.totalRevenue += row.totalRevenue;
      } else {
        byKey.set(k || row.departement, { ...row });
      }
    }

    return Array.from(byKey.values()).sort(
      (a, b) => b.totalRevenue - a.totalRevenue || b.permitsTotal - a.permitsTotal || a.departement.localeCompare(b.departement)
    );
  }, [dashboard?.byDepartement, officialDepts, selectedDept]);

  const permits = dashboard?.permits;
  const revenues = dashboard?.revenues;
  const speciesRows = dashboard?.bySpecies || [];

  const permitDetailRows = useMemo(() => {
    const totalCount = permits?.total ?? 0;
    return [
      { label: "Résident - Petite chasse", sub: null as string | null, count: permits?.residentPetite ?? 0, amount: revenues?.residentPetiteAmount ?? 0, color: "#15803d" },
      { label: "Résident - Grande chasse", sub: null as string | null, count: permits?.residentGrande ?? 0, amount: revenues?.residentGrandeAmount ?? 0, color: "#166534" },
      { label: "Résident - Gibier d'eau", sub: null as string | null, count: permits?.residentGibierEau ?? 0, amount: revenues?.residentGibierEauAmount ?? 0, color: "#10b981" },
      { label: "Coutumier", sub: null as string | null, count: permits?.coutumier ?? 0, amount: revenues?.coutumierAmount ?? 0, color: "#d97706" },
      {
        label: "Touriste - Petite chasse",
        sub: `T-7: ${permits?.touristePetite7 ?? 0} · T-15: ${permits?.touristePetite15 ?? 0} · T-30: ${permits?.touristePetite30 ?? 0}`,
        count: permits?.touristePetite ?? 0,
        amount: revenues?.touristePetiteAmount ?? 0,
        color: "#2563eb",
      },
      {
        label: "Touriste - Grande chasse",
        sub: `T-7: ${permits?.touristeGrande7 ?? 0} · T-15: ${permits?.touristeGrande15 ?? 0} · T-30: ${permits?.touristeGrande30 ?? 0}`,
        count: permits?.touristeGrande ?? 0,
        amount: revenues?.touristeGrandeAmount ?? 0,
        color: "#0284c7",
      },
      {
        label: "Touriste - Gibier d'eau",
        sub: `T-7: ${permits?.touristeGibierEau7 ?? 0} · T-15: ${permits?.touristeGibierEau15 ?? 0} · T-30: ${permits?.touristeGibierEau30 ?? 0}`,
        count: permits?.touristeGibierEau ?? 0,
        amount: revenues?.touristeGibierEauAmount ?? 0,
        color: "#0f766e",
      },
    ].map((r) => ({ ...r, pct: pctOf(r.count, totalCount) }));
  }, [permits, revenues]);

  const financeRows = useMemo(() => {
    const totalRev = revenues?.total ?? 0;
    const permitTotal = revenues?.permitAmount ?? 0;
    const touristeAmt = revenues?.touristeAmount ?? 0;
    const residentAmt = Math.max(0, permitTotal - touristeAmt);

    return [
      {
        label: "Permis de chasse",
        sub: `Résident : ${formatXof(residentAmt)} (${pctOf(residentAmt, permitTotal)}) · Touriste : ${formatXof(touristeAmt)} (${pctOf(touristeAmt, permitTotal)})`,
        volume: `${permits?.total ?? 0} permis`,
        amount: permitTotal,
        color: "#15803d",
      },
      { label: "Taxes d'abattage", sub: null as string | null, volume: `${dashboard?.activity?.taxesCount ?? 0} taxe(s)`, amount: revenues?.taxAmount ?? 0, color: "#0284c7" },
      { label: "Licences d'amodiation", sub: "Rattachées au secteur d'enregistrement", volume: `${revenues?.licenceAmodiationCount ?? 0} licence(s)`, amount: revenues?.licenceAmodiationAmount ?? 0, color: "#7c3aed" },
      { label: "Taxes d'amodiation", sub: "Rattachées au secteur d'enregistrement", volume: `${revenues?.taxeAmodiationCount ?? 0} paiement(s)`, amount: revenues?.taxeAmodiationAmount ?? 0, color: "#0d9488" },
      { label: "Infractions (Contentieux)", sub: null as string | null, volume: `${dashboard?.activity?.infractionsCount ?? 0} infraction(s)`, amount: revenues?.infractionAmount ?? 0, color: "#dc2626" },
    ].map((r) => ({ ...r, pct: pctOf(r.amount, totalRev) }));
  }, [revenues, permits, dashboard?.activity]);

  const totalsBySector = useMemo(
    () =>
      sectorRows.reduce(
        (acc, r) => {
          acc.agentsCount += r.agentsCount;
          acc.huntersCount += r.huntersCount;
          acc.permitsResident += r.permitsResident;
          acc.permitsCoutumier += r.permitsCoutumier;
          acc.permitsTouriste += r.permitsTouriste;
          acc.permitsTotal += r.permitsTotal;
          acc.permitAmount += r.permitAmount;
          acc.prelevementsCount += r.prelevementsCount;
          acc.taxesCount += r.taxesCount;
          acc.taxAmount += r.taxAmount;
          acc.amodiationAmount += r.amodiationAmount;
          acc.infractionsCount += r.infractionsCount;
          acc.contrevenantsCount += r.contrevenantsCount;
          acc.infractionAmount += r.infractionAmount;
          acc.totalRevenue += r.totalRevenue;
          return acc;
        },
        {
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
          amodiationAmount: 0,
          infractionsCount: 0,
          contrevenantsCount: 0,
          infractionAmount: 0,
          totalRevenue: 0,
        }
      ),
    [sectorRows]
  );

  const totalSpeciesTaxAmount = useMemo(() => speciesRows.reduce((acc, s) => acc + (s.taxAmount || 0), 0), [speciesRows]);
  const totalSpeciesPieces = useMemo(() => speciesRows.reduce((acc, s) => acc + (s.prelevementsCount || 0), 0), [speciesRows]);
  const totalSpeciesTaxes = useMemo(() => speciesRows.reduce((acc, s) => acc + (s.taxesCount || 0), 0), [speciesRows]);

  const handleExportExcel = async () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    if (isExporting || !dashboard) return;
    setIsExporting(true);
    try {
      const regionName = (user?.region || dashboard.scope.region || "REGION").toUpperCase();
      const sheets: ExcelSheetData[] = [
        {
          name: "Par Secteur",
          headers: [
            "Secteur", "Agents", "Chasseurs", "Permis Résidents", "Permis Coutumiers", "Permis Touristes",
            "Total Permis", "Recette Permis (XOF)", "Prélèvements", "Taxes Abattage (nb)", "Taxes Abattage (XOF)",
            "Amodiation (XOF)", "Infractions (nb)", "Contrevenants", "Infractions (XOF)", "Recette Totale (XOF)",
          ],
          rows: [
            ...sectorRows.map((r) => [
              r.departement, r.agentsCount, r.huntersCount, r.permitsResident, r.permitsCoutumier, r.permitsTouriste,
              r.permitsTotal, Math.round(r.permitAmount), r.prelevementsCount, r.taxesCount, Math.round(r.taxAmount),
              Math.round(r.amodiationAmount), r.infractionsCount, r.contrevenantsCount, Math.round(r.infractionAmount),
              Math.round(r.totalRevenue),
            ]),
            [
              "TOTAL", totalsBySector.agentsCount, totalsBySector.huntersCount, totalsBySector.permitsResident,
              totalsBySector.permitsCoutumier, totalsBySector.permitsTouriste, totalsBySector.permitsTotal,
              Math.round(totalsBySector.permitAmount), totalsBySector.prelevementsCount, totalsBySector.taxesCount,
              Math.round(totalsBySector.taxAmount), Math.round(totalsBySector.amodiationAmount),
              totalsBySector.infractionsCount, totalsBySector.contrevenantsCount, Math.round(totalsBySector.infractionAmount),
              Math.round(totalsBySector.totalRevenue),
            ],
          ],
        },
        {
          name: "Détail Permis",
          headers: ["Catégorie", "Détail Durée", "Effectif", "Part", "Montant (XOF)"],
          rows: [
            ...permitDetailRows.map((r) => [r.label, r.sub || "-", r.count, r.pct, Math.round(r.amount)]),
            ["TOTAL PERMIS", "-", permits?.total ?? 0, "100%", Math.round(revenues?.permitAmount ?? 0)],
          ],
        },
        {
          name: "Structure Recettes",
          headers: ["Poste", "Volume", "Montant (XOF)", "Part"],
          rows: [
            ...financeRows.map((r) => [r.label, r.volume, Math.round(r.amount), r.pct]),
            ["TOTAL RECETTES", "-", Math.round(revenues?.total ?? 0), "100%"],
          ],
        },
        {
          name: "Espèces et Abattages",
          headers: ["Espèce", "Pièces prélevées", "Taxes abattage", "Montant (XOF)"],
          rows: speciesRows.map((s) => [s.species, s.prelevementsCount, s.taxesCount, Math.round(s.taxAmount)]),
        },
      ];

      await exportMultiSheetXlsx(`Tableau_Bord_Regional_${regionName}`, sheets);
    } finally {
      setIsExporting(false);
    }
  };

  const disaggregatedSection = (
    <div className="space-y-3.5">
      {/* Barre d'onglets + filtre périmètre + export */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "sectors", label: "Par Secteur" },
              { id: "permits", label: "Détail Permis et Recettes" },
              { id: "species", label: "Abattages et Contentieux" },
            ] as Array<{ id: StatsTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold border transition-colors ${
                activeTab === tab.id
                  ? "bg-emerald-800 text-white border-emerald-800"
                  : "bg-white text-slate-900 border-slate-300 hover:bg-slate-100 hover:text-slate-950"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <label htmlFor="regional-dash-sector-filter" className="text-xs font-semibold text-slate-900 whitespace-nowrap">
              Périmètre :
            </label>
            <select
              id="regional-dash-sector-filter"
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

          {showExportCsv && (
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={isExporting || !canExportCsv || !dashboard}
              title={!canExportCsv ? "Export désactivé par l'administrateur" : "Exporter en Excel"}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold bg-white border border-slate-300 text-slate-950 hover:bg-emerald-50 hover:border-emerald-700 hover:text-emerald-950 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isExporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              <span>{isExporting ? "Export..." : "Exporter Excel"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Onglet 1 : Par Secteur */}
      {activeTab === "sectors" && (
        <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
          <CardHeader className="pb-3 pt-4 px-4 sm:px-5 border-b border-slate-200">
            <CardTitle className="text-sm font-bold text-slate-950">
              Ventilation désagrégée par secteur (département)
            </CardTitle>
            <p className="text-xs font-medium text-slate-800 mt-0.5">
              Comparaison des effectifs, permis délivrés, activités terrain et recettes consolidées par secteur
            </p>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm border-collapse min-w-[820px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-900">
                    <th className="text-left px-4 py-2.5">Secteur</th>
                    <th className="text-right px-3 py-2.5">Agents</th>
                    <th className="text-right px-3 py-2.5">Chasseurs</th>
                    <th className="text-right px-3 py-2.5">Permis (R / C / T)</th>
                    <th className="text-right px-3 py-2.5">Prélèv.</th>
                    <th className="text-right px-3 py-2.5">Taxes abatt.</th>
                    <th className="text-right px-3 py-2.5">Amodiation</th>
                    <th className="text-right px-3 py-2.5">Infractions</th>
                    <th className="text-right px-4 py-2.5">Recette totale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {isLoading && sectorRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-xs font-medium text-slate-800">
                        Chargement des données par secteur...
                      </td>
                    </tr>
                  ) : sectorRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-xs font-medium text-slate-800">
                        Aucune donnée enregistrée pour ce périmètre.
                      </td>
                    </tr>
                  ) : (
                    sectorRows.map((row) => (
                      <tr key={row.departementKey} className="hover:bg-slate-50 transition-colors">
                        <td className="px-4 py-2.5 font-bold text-slate-950 whitespace-nowrap">{row.departement}</td>
                        <td className="px-3 py-2.5 text-right font-medium text-slate-900 tabular-nums">{row.agentsCount.toLocaleString("fr-FR")}</td>
                        <td className="px-3 py-2.5 text-right font-medium text-slate-900 tabular-nums">{row.huntersCount.toLocaleString("fr-FR")}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                          <span className="font-bold text-slate-950">{row.permitsTotal}</span>{" "}
                          <span className="text-[11px] font-medium text-slate-700">
                            ({row.permitsResident}/{row.permitsCoutumier}/{row.permitsTouriste})
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-slate-950 tabular-nums">{row.prelevementsCount.toLocaleString("fr-FR")}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                          <div className="font-bold text-slate-950">{formatXof(row.taxAmount)}</div>
                          <div className="text-[11px] font-medium text-slate-700">{row.taxesCount} taxe(s)</div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-slate-950 tabular-nums whitespace-nowrap">{formatXof(row.amodiationAmount)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                          <div className="font-bold text-slate-950">{formatXof(row.infractionAmount)}</div>
                          <div className="text-[11px] font-medium text-slate-700">{row.infractionsCount} inf.</div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-bold text-slate-950 tabular-nums whitespace-nowrap">{formatXof(row.totalRevenue)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {sectorRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-emerald-50 border-t-2 border-slate-300 font-bold text-slate-950">
                      <td className="px-4 py-2.5 uppercase text-xs">Total {selectedDept ? `Secteur ${selectedDept}` : "Région"}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{totalsBySector.agentsCount.toLocaleString("fr-FR")}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{totalsBySector.huntersCount.toLocaleString("fr-FR")}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                        {totalsBySector.permitsTotal}{" "}
                        <span className="text-[11px] font-semibold text-slate-800">
                          ({totalsBySector.permitsResident}/{totalsBySector.permitsCoutumier}/{totalsBySector.permitsTouriste})
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{totalsBySector.prelevementsCount.toLocaleString("fr-FR")}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">{formatXof(totalsBySector.taxAmount)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">{formatXof(totalsBySector.amodiationAmount)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">{formatXof(totalsBySector.infractionAmount)}</td>
                      <td className="px-4 py-2.5 text-right text-slate-950 tabular-nums whitespace-nowrap">{formatXof(totalsBySector.totalRevenue)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Onglet 2 : Détail Permis & Recettes */}
      {activeTab === "permits" && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
            <CardHeader className="pb-3 pt-4 px-4 sm:px-5 border-b border-slate-200">
              <CardTitle className="text-sm font-bold text-slate-950">Permis par catégorie et sous-catégorie</CardTitle>
              <p className="text-xs font-medium text-slate-800 mt-0.5">
                Effectifs, part (%) et montant cumulé (avec ventilation T-7 / T-15 / T-30 pour Touristes)
              </p>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-900">
                      <th className="text-left px-4 py-2.5">Catégorie</th>
                      <th className="text-right px-3 py-2.5">Effectif</th>
                      <th className="text-right px-3 py-2.5">Part</th>
                      <th className="text-right px-4 py-2.5">Montant</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {permitDetailRows.map((row) => (
                      <tr key={row.label} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <div className="flex items-start gap-2">
                            <span className="h-2.5 w-2.5 rounded-full shrink-0 mt-1" style={{ backgroundColor: row.color }} />
                            <div>
                              <div className="font-semibold text-slate-950">{row.label}</div>
                              {row.sub && <div className="text-[11px] font-medium text-slate-700 tabular-nums mt-0.5">{row.sub}</div>}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-slate-950 tabular-nums">{row.count.toLocaleString("fr-FR")}</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-slate-900 tabular-nums">{row.pct}</td>
                        <td className="px-4 py-2.5 text-right font-bold text-slate-950 tabular-nums whitespace-nowrap">{formatXof(row.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-emerald-50 border-t-2 border-slate-300 font-bold text-slate-950">
                      <td className="px-4 py-2.5 uppercase text-xs">Total Permis</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{(permits?.total ?? 0).toLocaleString("fr-FR")}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">100%</td>
                      <td className="px-4 py-2.5 text-right text-slate-950 tabular-nums whitespace-nowrap">{formatXof(revenues?.permitAmount ?? 0)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
            <CardHeader className="pb-3 pt-4 px-4 sm:px-5 border-b border-slate-200">
              <CardTitle className="text-sm font-bold text-slate-950">Structure détaillée des recettes</CardTitle>
              <p className="text-xs font-medium text-slate-800 mt-0.5">
                Montants consolidés sans double comptage (amodiation rattachée au secteur d&apos;inscription)
              </p>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-900">
                      <th className="text-left px-4 py-2.5">Source financière</th>
                      <th className="text-right px-3 py-2.5">Volume</th>
                      <th className="text-right px-3 py-2.5">Part</th>
                      <th className="text-right px-4 py-2.5">Montant</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {financeRows.map((row) => (
                      <tr key={row.label} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <div className="flex items-start gap-2">
                            <span className="h-2.5 w-2.5 rounded-full shrink-0 mt-1" style={{ backgroundColor: row.color }} />
                            <div>
                              <div className="font-semibold text-slate-950">{row.label}</div>
                              {row.sub && <div className="text-[11px] font-medium text-slate-700 mt-0.5">{row.sub}</div>}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-medium text-slate-900 tabular-nums whitespace-nowrap">{row.volume}</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-slate-900 tabular-nums">{row.pct}</td>
                        <td className="px-4 py-2.5 text-right font-bold text-slate-950 tabular-nums whitespace-nowrap">{formatXof(row.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-emerald-50 border-t-2 border-slate-300 font-bold text-slate-950">
                      <td className="px-4 py-2.5 uppercase text-xs">Total Recettes</td>
                      <td className="px-3 py-2.5 text-right">-</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">100%</td>
                      <td className="px-4 py-2.5 text-right text-slate-950 tabular-nums whitespace-nowrap">{formatXof(revenues?.total ?? 0)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Onglet 3 : Abattages & Contentieux */}
      {activeTab === "species" && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
            <CardHeader className="pb-3 pt-4 px-4 sm:px-5 border-b border-slate-200">
              <CardTitle className="text-sm font-bold text-slate-950">Espèces prélevées et taxes d&apos;abattage</CardTitle>
              <p className="text-xs font-medium text-slate-800 mt-0.5">Ventilation par espèce faunique sur le périmètre sélectionné</p>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto max-h-[246px] overflow-y-auto">
                <table className="w-full text-xs sm:text-sm border-collapse">
                  <thead className="sticky top-0 bg-slate-50 z-10">
                    <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-900">
                      <th className="text-left px-4 py-2.5">Espèce</th>
                      <th className="text-right px-3 py-2.5">Prélèv.</th>
                      <th className="text-right px-3 py-2.5">Taxes</th>
                      <th className="text-right px-3 py-2.5">Part</th>
                      <th className="text-right px-4 py-2.5">Montant</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {speciesRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-xs font-medium text-slate-800">
                          Aucun prélèvement ou taxe d&apos;abattage enregistré sur ce périmètre.
                        </td>
                      </tr>
                    ) : (
                      speciesRows.map((sp) => (
                        <tr key={sp.species} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-semibold text-slate-950">{sp.species}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-slate-950 tabular-nums">{sp.prelevementsCount.toLocaleString("fr-FR")}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-slate-950 tabular-nums">{sp.taxesCount.toLocaleString("fr-FR")}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-900 tabular-nums">{pctOf(sp.taxAmount, totalSpeciesTaxAmount)}</td>
                          <td className="px-4 py-2.5 text-right font-bold text-slate-950 tabular-nums whitespace-nowrap">{formatXof(sp.taxAmount)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {speciesRows.length > 0 && (
                    <tfoot className="sticky bottom-0 z-10">
                      <tr className="bg-emerald-50 border-t-2 border-slate-300 font-bold text-slate-950">
                        <td className="px-4 py-2.5 uppercase text-xs">Total</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{totalSpeciesPieces.toLocaleString("fr-FR")}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{totalSpeciesTaxes.toLocaleString("fr-FR")}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">100%</td>
                        <td className="px-4 py-2.5 text-right text-slate-950 tabular-nums whitespace-nowrap">{formatXof(totalSpeciesTaxAmount)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
            <CardHeader className="pb-3 pt-4 px-4 sm:px-5 border-b border-slate-200">
              <CardTitle className="text-sm font-bold text-slate-950">Suivi du contentieux par secteur</CardTitle>
              <p className="text-xs font-medium text-slate-800 mt-0.5">Infractions constatées, contrevenants et montants recouvrés par département</p>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-900">
                      <th className="text-left px-4 py-2.5">Secteur</th>
                      <th className="text-right px-3 py-2.5">Infractions</th>
                      <th className="text-right px-3 py-2.5">Contrevenants</th>
                      <th className="text-right px-3 py-2.5">Part</th>
                      <th className="text-right px-4 py-2.5">Montant</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {sectorRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-xs font-medium text-slate-800">
                          Aucune donnée contentieuse enregistrée.
                        </td>
                      </tr>
                    ) : (
                      sectorRows.map((row) => (
                        <tr key={row.departementKey} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-semibold text-slate-950">{row.departement}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-slate-950 tabular-nums">{row.infractionsCount.toLocaleString("fr-FR")}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-900 tabular-nums">{row.contrevenantsCount.toLocaleString("fr-FR")}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-900 tabular-nums">{pctOf(row.infractionAmount, totalsBySector.infractionAmount)}</td>
                          <td className="px-4 py-2.5 text-right font-bold text-slate-950 tabular-nums whitespace-nowrap">{formatXof(row.infractionAmount)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {sectorRows.length > 0 && (
                    <tfoot>
                      <tr className="bg-emerald-50 border-t-2 border-slate-300 font-bold text-slate-950">
                        <td className="px-4 py-2.5 uppercase text-xs">Total Contentieux</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{totalsBySector.infractionsCount.toLocaleString("fr-FR")}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{totalsBySector.contrevenantsCount.toLocaleString("fr-FR")}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">100%</td>
                        <td className="px-4 py-2.5 text-right text-slate-950 tabular-nums whitespace-nowrap">{formatXof(totalsBySector.infractionAmount)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );

  const synthesisSectorFilter = (
    <>
      <label htmlFor="regional-synthesis-sector" className="text-xs sm:text-sm text-slate-900 font-semibold">
        Secteur :
      </label>
      <select
        id="regional-synthesis-sector"
        value={selectedDept}
        onChange={(e) => setSelectedDept(e.target.value)}
        className="border border-slate-300 rounded-md px-2.5 py-1.5 text-xs sm:text-sm font-medium bg-white text-slate-950 focus:outline-none focus:border-emerald-700"
      >
        <option value="">Toute la région</option>
        {officialDepts.map((d) => (
          <option key={d.value} value={d.label}>
            {d.label}
          </option>
        ))}
      </select>
    </>
  );

  const graphButton = (
    <button
      type="button"
      onClick={() => setShowGraphs((v) => !v)}
      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold border transition-colors ${
        showGraphs
          ? "bg-emerald-800 border-emerald-800 text-white hover:bg-emerald-900"
          : "bg-white border-emerald-700 text-emerald-900 hover:bg-emerald-50"
      }`}
    >
      <LineChart className="h-4 w-4" />
      <span>Graph</span>
    </button>
  );

  return (
    <AgentSynthesisDashboard
      mode="region"
      showAlerts={true}
      externalDashboard={dashboard}
      externalLoading={isLoading}
      filterSlot={synthesisSectorFilter}
      analysisHeaderActions={graphButton}
      analysisOverrideSlot={showGraphs ? <RegionalStatsPage embedded /> : undefined}
      analysisBottomSlot={disaggregatedSection}
      onAnalysisChange={(isAnalysis) => {
        if (!isAnalysis) setShowGraphs(false);
      }}
    />
  );
}
