import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Award, BarChart3, Download, Loader2, Users } from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { exportArrayToCsv } from "@/utils/export";
import type { AmodiataireCampaignAnalyticsResponse } from "@/components/archives/AmodiatairesCampaignPanel";

interface AmodiatairesAnalyticsTabProps {
  regionScope?: string | null;
}

function formatFcfa(v?: number | null): string {
  const n = Math.round(Number(v || 0));
  if (!Number.isFinite(n) || n <= 0) return "0 FCFA";
  return `${n.toLocaleString("fr-FR")} FCFA`;
}

function formatMillions(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(".", ",")} M`;
  if (Math.abs(v) >= 1_000) return `${Math.round(v / 1_000)} k`;
  return String(Math.round(v));
}

export default function AmodiatairesAnalyticsTab({ regionScope }: AmodiatairesAnalyticsTabProps) {
  const [selectedYear, setSelectedYear] = useState<string>("all");
  const [chartMetric, setChartMetric] = useState<"revenues" | "hunters">("revenues");
  const [sortBy, setSortBy] = useState<"contribution" | "hunters" | "direct" | "investments">("contribution");
  const [syntheseOpen, setSyntheseOpen] = useState(false);

  const { data, isLoading, isError } = useQuery<AmodiataireCampaignAnalyticsResponse>({
    queryKey: ["/api/stats/national/amodiataires-analytics", regionScope || "all", selectedYear],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (regionScope && regionScope !== "toutes" && regionScope !== "all") {
        params.set("region", regionScope);
      }
      if (selectedYear !== "all") {
        params.set("year", selectedYear);
      }
      const qs = params.toString() ? `?${params.toString()}` : "";
      const res = await authenticatedFetch(`/api/stats/national/amodiataires-analytics${qs}`);
      if (!res.ok) throw new Error("Impossible de charger l'analyse des amodiataires.");
      return res.json() as Promise<AmodiataireCampaignAnalyticsResponse>;
    },
    staleTime: 25_000,
  });

  const chartData = useMemo(() => {
    const list = [...(data?.campaigns || [])].sort((a, b) => a.year - b.year);
    return list.map((c) => ({
      label: c.campaignLabel,
      directRevenueFcfa: c.directRevenueFcfa,
      huntersRevenueFcfa: c.huntersRevenueFcfa,
      habitatFcfa: c.habitatFcfa || 0,
      socioFcfa: c.socioFcfa || 0,
      investmentsTotalFcfa: c.investmentsTotalFcfa || 0,
      totalContributionFcfa: c.totalContributionFcfa,
      huntersTouristes: c.huntersTouristes,
      huntersResidents: c.huntersResidents,
      huntersTotal: c.huntersTotal,
      zonesCount: c.zonesCount,
    }));
  }, [data?.campaigns]);

  const rankedRows = useMemo(() => {
    const raw = [...(data?.rows || [])];
    raw.sort((a, b) => {
      if (sortBy === "hunters") {
        return b.huntersTouristes - a.huntersTouristes || b.totalContributionFcfa - a.totalContributionFcfa;
      }
      if (sortBy === "direct") {
        return b.directRevenueFcfa - a.directRevenueFcfa || b.totalContributionFcfa - a.totalContributionFcfa;
      }
      if (sortBy === "investments") {
        return (b.investmentsTotalFcfa || 0) - (a.investmentsTotalFcfa || 0) || b.totalContributionFcfa - a.totalContributionFcfa;
      }
      return b.totalContributionFcfa - a.totalContributionFcfa || b.huntersTouristes - a.huntersTouristes;
    });
    return raw.map((r, i) => ({ ...r, rank: i + 1 }));
  }, [data?.rows, sortBy]);

  const handleExport = () => {
    const headers = [
      "Rang",
      "Zone amodiée",
      "Amodiataire",
      "Région",
      "Département",
      "Chasseurs Touristes",
      "Redevances directes (FCFA)",
      "Recettes chasseurs (FCFA)",
      "Habitat de la Faune (FCFA)",
      "Investissements Socio-Éco (FCFA)",
      "Total Investissements (FCFA)",
      "Contribution totale (FCFA)",
      "Prélèvements",
    ];
    const rows = rankedRows.map((r) => [
      String(r.rank),
      r.zoneName,
      r.amodiataireName,
      r.region || "-",
      r.departement || "-",
      String(r.huntersTouristes),
      String(r.directRevenueFcfa),
      String(r.huntersRevenueFcfa),
      String(r.habitatFcfa || 0),
      String(r.socioFcfa || 0),
      String(r.investmentsTotalFcfa || 0),
      String(r.totalContributionFcfa),
      String(r.prelevementsPieces),
    ]);
    exportArrayToCsv(`analyse_zones_amodiees_${selectedYear}.csv`, headers, rows);
  };

  if (isLoading && !data) {
    return (
      <div className="h-[320px] flex items-center justify-center gap-2 text-xs text-slate-600">
        <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
        Chargement de l&apos;analyse pluriannuelle des zones amodiées...
      </div>
    );
  }

  if (isError) {
    return (
      <div className="h-[220px] flex items-center justify-center text-xs text-red-600">
        Impossible de charger l&apos;analyse des zones amodiées.
      </div>
    );
  }

  const totals = data?.totals;

  return (
    <div className="space-y-4">
      {/* Filtres et résumé compact */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
            aria-label="Filtrer par campagne"
          >
            <option value="all">Toutes campagnes ({data?.campaigns.length || 0})</option>
            {(data?.campaigns || []).map((c) => (
              <option key={c.year} value={String(c.year)}>
                Campagne {c.campaignLabel}
                {c.isLive ? " (En cours Live)" : ""}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setChartMetric("revenues")}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                chartMetric === "revenues"
                  ? "bg-emerald-100 text-emerald-950 border border-emerald-300"
                  : "text-slate-700 hover:text-slate-950 border border-transparent"
              }`}
            >
              Évolution Recettes
            </button>
            <button
              type="button"
              onClick={() => setChartMetric("hunters")}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                chartMetric === "hunters"
                  ? "bg-emerald-100 text-emerald-950 border border-emerald-300"
                  : "text-slate-700 hover:text-slate-950 border border-transparent"
              }`}
            >
              Évolution Chasseurs touristes
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {totals && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSyntheseOpen(true)}
              className="h-8 px-2.5 text-xs font-semibold border-emerald-300 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
            >
              <BarChart3 className="h-3.5 w-3.5 mr-1.5 text-emerald-700 shrink-0" />
              Synthèse
            </Button>
          )}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as "contribution" | "hunters" | "direct" | "investments")}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
            aria-label="Critère de classement"
          >
            <option value="contribution">Classement : Contribution totale</option>
            <option value="hunters">Classement : Chasseurs touristes</option>
            <option value="direct">Classement : Redevances directes</option>
            <option value="investments">Classement : Habitat et Socio-Éco</option>
          </select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={rankedRows.length === 0}
            onClick={handleExport}
            className="h-8 px-2.5 text-xs whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5 mr-1 text-emerald-700 shrink-0" />
            CSV
          </Button>
        </div>
      </div>

      {/* Modale Synthèse : les 4 cartes KPI rangées hors du flux principal (standard SCODI) */}
      <Dialog open={syntheseOpen} onOpenChange={setSyntheseOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-2xl max-h-[min(85dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl bg-white text-slate-950">
          <DialogHeader className="shrink-0 px-5 py-4 border-b border-slate-200 bg-slate-50/70 text-left pr-10">
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-950">
              <BarChart3 className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>Synthèse des Zones Amodiées</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-600 text-left">
              Indicateurs consolidés pour la sélection en cours ({selectedYear === "all" ? "Toutes campagnes" : `Campagne ${Number(selectedYear) - 1}-${selectedYear}`}).
            </DialogDescription>
          </DialogHeader>

          {totals && (
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col items-center justify-center text-center">
                  <div className="text-xs font-medium text-slate-600">Zones Amodiées suivies</div>
                  <div className="text-2xl font-bold text-slate-950 tabular-nums mt-1">{totals.zonesCount}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {totals.amodiatairesCount} amodiataire{totals.amodiatairesCount > 1 ? "s" : ""}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col items-center justify-center text-center">
                  <div className="text-xs font-medium text-slate-600">Chasseurs touristes accueillis</div>
                  <div className="text-2xl font-bold text-slate-950 tabular-nums mt-1">{totals.huntersTouristes}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Tourisme cynégétique en zones amodiées</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col items-center justify-center text-center">
                  <div className="text-xs font-medium text-slate-600">Redevances directes</div>
                  <div className="text-2xl font-bold text-slate-950 tabular-nums mt-1">
                    {formatFcfa(totals.directRevenueFcfa)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Licences et taxes d&apos;amodiation</div>
                </div>
                <div className="rounded-xl border border-purple-200 bg-purple-50/60 p-4 flex flex-col items-center justify-center text-center">
                  <div className="text-xs font-semibold text-purple-900">Habitat Faune et Socio-Éco</div>
                  <div className="text-2xl font-bold text-purple-900 tabular-nums mt-1">
                    {formatFcfa(totals.investmentsTotalFcfa)}
                  </div>
                  <div className="text-[11px] text-purple-800 mt-0.5">
                    Habitat {formatFcfa(totals.habitatFcfa)} · Socio-Éco {formatFcfa(totals.socioFcfa)}
                  </div>
                </div>
                <div className="sm:col-span-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 flex flex-col items-center justify-center text-center">
                  <div className="text-xs font-semibold text-emerald-900">Contribution totale estimée</div>
                  <div className="text-2xl font-bold text-emerald-900 tabular-nums mt-1">
                    {formatFcfa(totals.totalContributionFcfa)}
                  </div>
                  <div className="text-[11px] text-emerald-800 mt-0.5">
                    Redevances directes + Permis/Taxes chasseurs ({formatFcfa(totals.huntersRevenueFcfa)}) + Investissements terrain
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50/60 flex justify-end">
            <Button type="button" variant="outline" size="sm" onClick={() => setSyntheseOpen(false)}>
              Fermer
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Graphique d'évolution multi-annuelle */}
      {chartData.length > 0 && (
        <div className="h-[250px] w-full rounded-xl border border-slate-200 bg-white p-3">
          <ResponsiveContainer width="100%" height="100%">
            {chartMetric === "revenues" ? (
              <BarChart data={chartData} margin={{ top: 10, right: 16, left: 6, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#0f172a", fontWeight: 600 }} />
                <YAxis tickFormatter={formatMillions} tick={{ fontSize: 11, fill: "#475569" }} width={56} />
                <Tooltip
                  formatter={(value: any, name: string) => [formatFcfa(Number(value)), name]}
                  contentStyle={{ fontSize: 12, borderRadius: 10 }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar
                  dataKey="directRevenueFcfa"
                  name="Redevances directes (Licence et Taxe amodiation)"
                  stackId="rev"
                  fill="#047857"
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="huntersRevenueFcfa"
                  name="Recettes chasseurs accueillis (Permis et Taxes)"
                  stackId="rev"
                  fill="#2563eb"
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="investmentsTotalFcfa"
                  name="Investissements (Habitat Faune et Socio-Éco)"
                  stackId="rev"
                  fill="#7c3aed"
                  radius={[6, 6, 0, 0]}
                />
              </BarChart>
            ) : (
              <BarChart data={chartData} margin={{ top: 10, right: 16, left: 6, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#0f172a", fontWeight: 600 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#475569" }} width={44} />
                <Tooltip contentStyle={{ fontSize: 12, borderRadius: 10 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar
                  dataKey="huntersTouristes"
                  name="Chasseurs Touristes"
                  fill="#0ea5e9"
                  radius={[6, 6, 0, 0]}
                />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}

      {/* Classement des zones amodiées (défilement interne automatique dès que plus de 4 zones) */}
      <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
        <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <Award className="h-4 w-4 text-emerald-700 shrink-0" />
            <span>Classement des Zones Amodiées</span>
          </div>
          <Badge variant="outline" className="text-[10.5px]">
            {rankedRows.length} zone{rankedRows.length > 1 ? "s" : ""}
          </Badge>
        </div>
        <div className="overflow-x-auto max-h-[256px] overflow-y-auto">
          <table className="w-full min-w-[940px] table-fixed text-xs border-collapse">
            <colgroup>
              <col className="w-[52px]" />
              <col className="w-[200px]" />
              <col className="w-[115px]" />
              <col className="w-[120px]" />
              <col className="w-[125px]" />
              <col className="w-[125px]" />
              <col className="w-[135px]" />
              <col className="w-[130px]" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
              <tr>
                <th className="text-center px-2 py-2 font-semibold">Rang</th>
                <th className="text-left px-3 py-2 font-semibold">Zone amodiée et Amodiataire</th>
                <th className="text-left px-2.5 py-2 font-semibold">Région</th>
                <th className="text-right px-2.5 py-2 font-semibold">Chasseurs touristes</th>
                <th className="text-right px-2.5 py-2 font-semibold">Directes</th>
                <th className="text-right px-2.5 py-2 font-semibold">Chasseurs</th>
                <th className="text-right px-2.5 py-2 font-semibold">Habitat et Socio-Éco</th>
                <th className="text-right px-3 py-2 font-semibold">Contribution totale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rankedRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    Aucune zone amodiée enregistrée pour cette sélection.
                  </td>
                </tr>
              ) : (
                rankedRows.map((r) => (
                  <tr key={`${r.zoneId}-${r.amodiataireId}`} className="h-[52px] hover:bg-slate-50/70">
                    <td className="px-2 py-2 text-center font-bold text-slate-700">#{r.rank}</td>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-slate-900 truncate">{r.zoneName}</div>
                      <div className="text-[10.5px] text-slate-500 truncate">{r.amodiataireName}</div>
                    </td>
                    <td className="px-2.5 py-2 text-slate-700 truncate">{r.region || "-"}</td>
                    <td className="px-2.5 py-2 text-right tabular-nums">
                      <span className="font-bold text-slate-900 inline-flex items-center gap-1">
                        <Users className="h-3 w-3 text-sky-600" />
                        {r.huntersTouristes}
                      </span>
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums font-medium text-slate-800">
                      {formatFcfa(r.directRevenueFcfa)}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums font-medium text-blue-800">
                      {formatFcfa(r.huntersRevenueFcfa)}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums font-medium text-purple-800">
                      {formatFcfa(r.investmentsTotalFcfa)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-bold text-emerald-800">
                      {formatFcfa(r.totalContributionFcfa)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
