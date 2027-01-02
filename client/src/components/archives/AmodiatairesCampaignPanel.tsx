import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Award,
  Download,
  Folder,
  Loader2,
  Search,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { exportArrayToCsv } from "@/utils/export";

export interface AmodiataireZoneCampaignRow {
  rank: number;
  year: number | null;
  campaignLabel: string;
  zoneId: number;
  zoneName: string;
  zoneType: string;
  amodiataireId: number;
  amodiataireName: string;
  companyName: string | null;
  region: string | null;
  departement: string | null;
  commune: string | null;
  areaHa: number;
  guidesCount: number;
  huntersTouristes: number;
  huntersResidents: number;
  huntersTotal: number;
  licenceFcfa: number;
  taxeAmodiationFcfa: number;
  directRevenueFcfa: number;
  huntersPermitsCount: number;
  huntersPermitsFcfa: number;
  huntersTaxesCount: number;
  huntersTaxesFcfa: number;
  huntersRevenueFcfa: number;
  habitatCount: number;
  habitatFcfa: number;
  socioCount: number;
  socioFcfa: number;
  investmentsTotalFcfa: number;
  totalContributionFcfa: number;
  prelevementsPieces: number;
  source: "live" | "snapshot";
}

export interface AmodiataireCampaignSummaryPoint {
  year: number;
  campaignLabel: string;
  isLive: boolean;
  zonesCount: number;
  amodiatairesCount: number;
  huntersTouristes: number;
  huntersResidents: number;
  huntersTotal: number;
  directRevenueFcfa: number;
  huntersRevenueFcfa: number;
  habitatCount: number;
  habitatFcfa: number;
  socioCount: number;
  socioFcfa: number;
  investmentsTotalFcfa: number;
  totalContributionFcfa: number;
  prelevementsPieces: number;
}

export interface AmodiataireCampaignAnalyticsResponse {
  selectedYear: number | null;
  campaigns: AmodiataireCampaignSummaryPoint[];
  rows: AmodiataireZoneCampaignRow[];
  totals: {
    zonesCount: number;
    amodiatairesCount: number;
    huntersTouristes: number;
    huntersResidents: number;
    huntersTotal: number;
    licenceFcfa: number;
    taxeAmodiationFcfa: number;
    directRevenueFcfa: number;
    huntersPermitsCount: number;
    huntersPermitsFcfa: number;
    huntersTaxesCount: number;
    huntersTaxesFcfa: number;
    huntersRevenueFcfa: number;
    habitatCount: number;
    habitatFcfa: number;
    socioCount: number;
    socioFcfa: number;
    investmentsTotalFcfa: number;
    totalContributionFcfa: number;
    prelevementsPieces: number;
  };
  scope?: {
    level: string;
    label: string;
    readOnly: boolean;
  };
}

function formatFcfa(v?: number | null): string {
  const n = Math.round(Number(v || 0));
  if (!Number.isFinite(n) || n <= 0) return "0 FCFA";
  return `${n.toLocaleString("fr-FR")} FCFA`;
}

function formatShortFcfa(v?: number | null): string {
  const n = Math.round(Number(v || 0));
  if (!Number.isFinite(n) || n <= 0) return "0 FCFA";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2).replace(".", ",")} Md FCFA`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(".", ",")} M FCFA`;
  return `${n.toLocaleString("fr-FR")} FCFA`;
}

interface AmodiatairesCampaignPanelProps {
  /** Année de fin de campagne ciblée (null/undefined = consolidé toutes campagnes). */
  year?: number | null;
  /** Libellé affiché (ex. "Campagne 2026-2027" ou "Toutes campagnes"). */
  campaignLabel?: string | null;
  /** Mode "folders" pour l'espace Amodiataire (explorateur de dossiers de campagnes en lecture seule). */
  mode?: "archive-tab" | "amodiataire-folders";
  /** Filtrer côté client sur un amodiataire précis (utile dans le classeur Admin d'un amodiataire). */
  filterAmodiataireId?: number | null;
}

export default function AmodiatairesCampaignPanel({
  year = null,
  campaignLabel,
  mode = "archive-tab",
  filterAmodiataireId = null,
}: AmodiatairesCampaignPanelProps) {
  const [folderYear, setFolderYear] = useState<number | "all" | null>(
    mode === "amodiataire-folders" ? null : year ?? "all"
  );
  const [search, setSearch] = useState("");
  const [regionFilter, setRegionFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"contribution" | "hunters" | "direct" | "investments">("contribution");

  const effectiveYear =
    mode === "amodiataire-folders"
      ? folderYear === "all" || folderYear === null
        ? null
        : folderYear
      : year ?? null;

  const { data, isLoading, isError } = useQuery<AmodiataireCampaignAnalyticsResponse>({
    queryKey: ["/api/archives/chasse/amodiataires", effectiveYear ?? "all"],
    queryFn: async () => {
      const qs = effectiveYear ? `?year=${effectiveYear}` : "";
      const res = await authenticatedFetch(`/api/archives/chasse/amodiataires${qs}`);
      if (!res.ok) throw new Error("Impossible de charger le suivi des zones amodiées.");
      return res.json();
    },
    staleTime: 25_000,
  });

  const baseRows = useMemo(() => {
    const raw = data?.rows || [];
    if (filterAmodiataireId) {
      return raw.filter((r) => Number(r.amodiataireId) === Number(filterAmodiataireId));
    }
    return raw;
  }, [data?.rows, filterAmodiataireId]);

  const regionOptions = useMemo(() => {
    const set = new Set<string>();
    baseRows.forEach((r) => {
      if (r.region && r.region.trim()) set.add(r.region.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "fr"));
  }, [baseRows]);

  const filteredAndRankedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = baseRows.filter((r) => {
      if (regionFilter !== "all" && (r.region || "").toLowerCase() !== regionFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        r.zoneName.toLowerCase().includes(q) ||
        r.amodiataireName.toLowerCase().includes(q) ||
        (r.companyName || "").toLowerCase().includes(q) ||
        (r.region || "").toLowerCase().includes(q) ||
        (r.departement || "").toLowerCase().includes(q)
      );
    });

    const sorted = [...list].sort((a, b) => {
      if (sortBy === "hunters") {
        return (
          b.huntersTouristes - a.huntersTouristes ||
          b.totalContributionFcfa - a.totalContributionFcfa ||
          a.zoneName.localeCompare(b.zoneName, "fr")
        );
      }
      if (sortBy === "direct") {
        return (
          b.directRevenueFcfa - a.directRevenueFcfa ||
          b.totalContributionFcfa - a.totalContributionFcfa ||
          a.zoneName.localeCompare(b.zoneName, "fr")
        );
      }
      if (sortBy === "investments") {
        return (
          (b.investmentsTotalFcfa || 0) - (a.investmentsTotalFcfa || 0) ||
          b.totalContributionFcfa - a.totalContributionFcfa ||
          a.zoneName.localeCompare(b.zoneName, "fr")
        );
      }
      return (
        b.totalContributionFcfa - a.totalContributionFcfa ||
        b.huntersTouristes - a.huntersTouristes ||
        a.zoneName.localeCompare(b.zoneName, "fr")
      );
    });

    return sorted.map((r, idx) => ({ ...r, rank: idx + 1 }));
  }, [baseRows, search, regionFilter, sortBy]);

  const filteredTotals = useMemo(() => {
    const amoSet = new Set(filteredAndRankedRows.map((r) => r.amodiataireId));
    return {
      zonesCount: filteredAndRankedRows.length,
      amodiatairesCount: amoSet.size,
      huntersTouristes: filteredAndRankedRows.reduce((s, r) => s + r.huntersTouristes, 0),
      huntersResidents: filteredAndRankedRows.reduce((s, r) => s + r.huntersResidents, 0),
      huntersTotal: filteredAndRankedRows.reduce((s, r) => s + r.huntersTotal, 0),
      directRevenueFcfa: filteredAndRankedRows.reduce((s, r) => s + r.directRevenueFcfa, 0),
      huntersRevenueFcfa: filteredAndRankedRows.reduce((s, r) => s + r.huntersRevenueFcfa, 0),
      habitatCount: filteredAndRankedRows.reduce((s, r) => s + (r.habitatCount || 0), 0),
      habitatFcfa: filteredAndRankedRows.reduce((s, r) => s + (r.habitatFcfa || 0), 0),
      socioCount: filteredAndRankedRows.reduce((s, r) => s + (r.socioCount || 0), 0),
      socioFcfa: filteredAndRankedRows.reduce((s, r) => s + (r.socioFcfa || 0), 0),
      investmentsTotalFcfa: filteredAndRankedRows.reduce((s, r) => s + (r.investmentsTotalFcfa || 0), 0),
      totalContributionFcfa: filteredAndRankedRows.reduce((s, r) => s + r.totalContributionFcfa, 0),
      prelevementsPieces: filteredAndRankedRows.reduce((s, r) => s + r.prelevementsPieces, 0),
    };
  }, [filteredAndRankedRows]);

  const handleExportCsv = () => {
    const headers = [
      "Rang",
      "Campagne",
      "Zone amodiée",
      "Amodiataire",
      "Structure",
      "Région",
      "Département",
      "Guides",
      "Chasseurs Touristes",
      "Licence amodiation (FCFA)",
      "Taxe amodiation (FCFA)",
      "Recettes directes (FCFA)",
      "Permis chasseurs (FCFA)",
      "Taxes abattage chasseurs (FCFA)",
      "Recettes chasseurs (FCFA)",
      "Habitat de la Faune (FCFA)",
      "Investissements Socio-Éco (FCFA)",
      "Total Investissements terrain (FCFA)",
      "Contribution totale estimée (FCFA)",
      "Prélèvements (pièces)",
    ];
    const rows = filteredAndRankedRows.map((r) => [
      String(r.rank),
      r.campaignLabel,
      r.zoneName,
      r.amodiataireName,
      r.companyName || "-",
      r.region || "-",
      r.departement || "-",
      String(r.guidesCount),
      String(r.huntersTouristes),
      String(r.licenceFcfa),
      String(r.taxeAmodiationFcfa),
      String(r.directRevenueFcfa),
      String(r.huntersPermitsFcfa),
      String(r.huntersTaxesFcfa),
      String(r.huntersRevenueFcfa),
      String(r.habitatFcfa || 0),
      String(r.socioFcfa || 0),
      String(r.investmentsTotalFcfa || 0),
      String(r.totalContributionFcfa),
      String(r.prelevementsPieces),
    ]);
    const suffix = effectiveYear ? `${effectiveYear - 1}_${effectiveYear}` : "consolide";
    exportArrayToCsv(`amodiataires_zones_${suffix}.csv`, headers, rows);
  };

  // Mode Explorateur de dossiers de campagnes (Lecture seule) dans le portail Amodiataire
  if (mode === "amodiataire-folders" && folderYear === null) {
    const campaigns = data?.campaigns || [];
    const consolidatedTotals = data?.totals;

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div>
            <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Folder className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>Dossiers de campagnes - Zones Amodiées (Lecture seule)</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Consultez vos bilans campagne par campagne : chasseurs touristes, redevances directes, réalisations Habitat de la Faune et investissements socio-économiques.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => setFolderYear("all")}
            className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs whitespace-nowrap"
          >
            Vue consolidée (Toutes campagnes)
          </Button>
        </div>

        {isLoading ? (
          <div className="rounded-xl border bg-white p-8 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
            Chargement de vos dossiers de campagnes...
          </div>
        ) : campaigns.length === 0 ? (
          <div className="rounded-xl border border-dashed bg-white p-8 text-center text-xs text-slate-500">
            Aucun dossier de campagne disponible pour le moment.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {consolidatedTotals && (
              <button
                type="button"
                onClick={() => setFolderYear("all")}
                className="text-left rounded-xl border border-emerald-300 bg-emerald-50/70 hover:bg-emerald-50 p-4 transition-all shadow-2xs space-y-2.5"
              >
                <div className="flex items-center justify-end gap-2">
                  <Badge className="bg-emerald-100 text-emerald-900 border-emerald-300 text-[10px]">
                    Synthèse Globale
                  </Badge>
                </div>
                <div className="font-bold text-sm text-emerald-950">
                  Vue consolidée ({campaigns.length} campagne{campaigns.length > 1 ? "s" : ""})
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                  <div>
                    <div className="text-[10.5px] text-emerald-800/80">Chasseurs touristes</div>
                    <div className="font-bold text-emerald-950">{consolidatedTotals.huntersTouristes}</div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-emerald-800/80">Prélèvements</div>
                    <div className="font-bold text-emerald-950">{consolidatedTotals.prelevementsPieces}</div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-emerald-800/80">Habitat Faune</div>
                    <div className="font-semibold text-emerald-950">
                      {formatShortFcfa(consolidatedTotals.habitatFcfa)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-emerald-800/80">Socio-Éco</div>
                    <div className="font-semibold text-emerald-950">
                      {formatShortFcfa(consolidatedTotals.socioFcfa)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-emerald-800/80">Redevances directes</div>
                    <div className="font-semibold text-emerald-950">
                      {formatShortFcfa(consolidatedTotals.directRevenueFcfa)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-emerald-800/80">Contribution totale</div>
                    <div className="font-bold text-emerald-950">
                      {formatShortFcfa(consolidatedTotals.totalContributionFcfa)}
                    </div>
                  </div>
                </div>
              </button>
            )}

            {campaigns.map((c) => (
              <button
                key={c.year}
                type="button"
                onClick={() => setFolderYear(c.year)}
                className={`text-left rounded-xl border p-4 transition-all shadow-2xs space-y-2.5 bg-white hover:border-emerald-400 ${
                  c.isLive ? "border-emerald-300 ring-1 ring-emerald-200/70" : "border-slate-200"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-9 w-9 rounded-lg bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                    <Folder className="h-4 w-4" />
                  </div>
                  <Badge
                    variant="outline"
                    className={
                      c.isLive
                        ? "bg-emerald-50 text-emerald-800 border-emerald-300 text-[10px]"
                        : "bg-slate-50 text-slate-600 border-slate-200 text-[10px]"
                    }
                  >
                    {c.isLive ? "En cours (Live)" : "Archivée"}
                  </Badge>
                </div>
                <div className="font-bold text-sm text-slate-900">Campagne {c.campaignLabel}</div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <div className="text-[10.5px] text-slate-500">Chasseurs touristes</div>
                    <div className="font-bold text-slate-900">{c.huntersTouristes}</div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-slate-500">Prélèvements</div>
                    <div className="font-bold text-slate-900">{c.prelevementsPieces}</div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-slate-500">Habitat Faune</div>
                    <div className="font-semibold text-teal-800">{formatShortFcfa(c.habitatFcfa)}</div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-slate-500">Socio-Éco</div>
                    <div className="font-semibold text-purple-800">{formatShortFcfa(c.socioFcfa)}</div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-slate-500">Redevances directes</div>
                    <div className="font-semibold text-slate-800">{formatShortFcfa(c.directRevenueFcfa)}</div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-slate-500">Contribution totale</div>
                    <div className="font-bold text-emerald-800">{formatShortFcfa(c.totalContributionFcfa)}</div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const activeHeading =
    mode === "amodiataire-folders"
      ? folderYear === "all"
        ? "Vue consolidée (Toutes campagnes)"
        : `Campagne ${data?.campaigns.find((c) => c.year === folderYear)?.campaignLabel || `${Number(folderYear) - 1}-${folderYear}`}`
      : campaignLabel
        ? `Zones Amodiées - ${campaignLabel}`
        : "Zones Amodiées - Classement et contribution (Toutes campagnes)";

  return (
    <div className={mode === "archive-tab" ? "flex-1 min-h-0 flex flex-col gap-2.5" : "space-y-3"}>
      {/* Barre d'outils compacte */}
      <div className="shrink-0 bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {mode === "amodiataire-folders" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setFolderYear(null)}
              className="h-8 px-2.5 text-xs whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5 mr-1 shrink-0" />
              Dossiers
            </Button>
          )}
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-slate-900 truncate flex items-center gap-1.5">
              <Award className="h-4 w-4 text-emerald-700 shrink-0" />
              <span className="truncate">{activeHeading}</span>
            </div>
            <p className="text-[11px] text-slate-500">
              Classement par chasseurs touristes, redevances directes, recettes chasseurs et investissements chiffrés (Habitat de la Faune et Socio-Éco).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative w-48">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Zone, amodiataire..."
              className="h-8 pl-8 text-xs"
            />
          </div>

          {regionOptions.length > 1 && (
            <select
              value={regionFilter}
              onChange={(e) => setRegionFilter(e.target.value)}
              className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
              aria-label="Filtrer par région"
            >
              <option value="all">Toutes régions ({regionOptions.length})</option>
              {regionOptions.map((reg) => (
                <option key={reg} value={reg}>
                  {reg}
                </option>
              ))}
            </select>
          )}

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as "contribution" | "hunters" | "direct" | "investments")}
            className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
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
            disabled={filteredAndRankedRows.length === 0}
            onClick={handleExportCsv}
            className="h-8 px-2.5 text-xs whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5 mr-1 text-emerald-700 shrink-0" />
            CSV
          </Button>
        </div>
      </div>

      {/* Tableau classé */}
      <div className={mode === "archive-tab" ? "scodi-table-card bg-white border border-slate-200 rounded-xl shadow-2xs" : "bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden"}>
        <div className={mode === "archive-tab" ? "scodi-table-scroll" : "overflow-x-auto max-h-[520px] overflow-y-auto"}>
          <table className="w-full min-w-[1080px] table-fixed text-xs border-collapse">
            <colgroup>
              <col className="w-[52px]" />
              <col className="w-[205px]" />
              <col className="w-[120px]" />
              <col className="w-[120px]" />
              <col className="w-[135px]" />
              <col className="w-[135px]" />
              <col className="w-[145px]" />
              <col className="w-[135px]" />
              <col className="w-[74px]" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
              <tr>
                <th className="text-center px-2 py-2.5 font-semibold">Rang</th>
                <th className="text-left px-3 py-2.5 font-semibold">Zone amodiée et Amodiataire</th>
                <th className="text-left px-2.5 py-2.5 font-semibold">Territoire</th>
                <th className="text-right px-2.5 py-2.5 font-semibold">Chasseurs touristes</th>
                <th className="text-right px-2.5 py-2.5 font-semibold">Redevances directes</th>
                <th className="text-right px-2.5 py-2.5 font-semibold">Recettes chasseurs</th>
                <th className="text-right px-2.5 py-2.5 font-semibold">Habitat et Socio-Éco</th>
                <th className="text-right px-2.5 py-2.5 font-semibold">Contribution totale</th>
                <th className="text-right px-3 py-2.5 font-semibold">Prélèv.</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    Chargement du bilan des zones amodiées...
                  </td>
                </tr>
              ) : isError ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-red-600">
                    Impossible de charger les données des zones amodiées.
                  </td>
                </tr>
              ) : filteredAndRankedRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    Aucune zone amodiée enregistrée sur ce périmètre ou cette campagne.
                  </td>
                </tr>
              ) : (
                filteredAndRankedRows.map((r) => (
                  <tr
                    key={`${r.zoneId}-${r.amodiataireId}-${r.year ?? "all"}`}
                    className="h-[58px] border-b border-slate-100 hover:bg-slate-50/70 transition-colors"
                  >
                    <td className="px-2 py-1.5 text-center">
                      <span
                        className={`inline-flex items-center justify-center h-6 min-w-[26px] px-1.5 rounded-full text-[11px] font-bold ${
                          r.rank === 1
                            ? "bg-amber-100 text-amber-800 border border-amber-300"
                            : r.rank === 2
                              ? "bg-slate-200 text-slate-800"
                              : r.rank === 3
                                ? "bg-orange-100 text-orange-800"
                                : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        #{r.rank}
                      </span>
                    </td>
                    <td className="px-3 py-1.5">
                      <div className="font-semibold text-slate-900 truncate">{r.zoneName}</div>
                      <div className="text-[10.5px] text-slate-500 truncate">
                        {r.amodiataireName}
                        {r.companyName ? ` · ${r.companyName}` : ""}
                      </div>
                    </td>
                    <td className="px-2.5 py-1.5">
                      <div className="font-medium text-slate-800 truncate">{r.region || "-"}</div>
                      <div className="text-[10.5px] text-slate-500 truncate">
                        {r.departement || "-"}
                        {r.guidesCount > 0 ? ` · ${r.guidesCount} guide${r.guidesCount > 1 ? "s" : ""}` : ""}
                      </div>
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">
                      <div className="font-bold text-slate-900 flex items-center justify-end gap-1">
                        <Users className="h-3 w-3 text-sky-600 shrink-0" />
                        <span>{r.huntersTouristes}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">Touristes accueillis</div>
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">
                      <div className="font-semibold text-slate-800">{formatFcfa(r.directRevenueFcfa)}</div>
                      <div className="text-[10px] text-slate-500 truncate">
                        Lic. {formatShortFcfa(r.licenceFcfa)} · Taxe {formatShortFcfa(r.taxeAmodiationFcfa)}
                      </div>
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">
                      <div className="font-semibold text-blue-800">{formatFcfa(r.huntersRevenueFcfa)}</div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {r.huntersPermitsCount} permis · {r.huntersTaxesCount} taxe{r.huntersTaxesCount > 1 ? "s" : ""}
                      </div>
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">
                      <div className="font-semibold text-purple-800">{formatFcfa(r.investmentsTotalFcfa)}</div>
                      <div className="text-[10px] text-slate-500 truncate">
                        Hab. {formatShortFcfa(r.habitatFcfa)} · Socio {formatShortFcfa(r.socioFcfa)}
                      </div>
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">
                      <div className="font-bold text-emerald-800">{formatFcfa(r.totalContributionFcfa)}</div>
                      <div className="text-[10px] text-emerald-700/80">Potentiel zone</div>
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums font-semibold text-slate-800">
                      {r.prelevementsPieces}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Barre de synthèse en pied de tableau */}
        <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              <strong>{filteredTotals.zonesCount}</strong> zone{filteredTotals.zonesCount > 1 ? "s" : ""} ({filteredTotals.amodiatairesCount} amodiataire{filteredTotals.amodiatairesCount > 1 ? "s" : ""})
            </span>
            <span>
              Chasseurs touristes : <strong>{filteredTotals.huntersTouristes}</strong>
            </span>
            <span>
              Prélèvements : <strong>{filteredTotals.prelevementsPieces}</strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span>
              Directes : <strong>{formatShortFcfa(filteredTotals.directRevenueFcfa)}</strong>
            </span>
            <span>
              Chasseurs : <strong className="text-blue-800">{formatShortFcfa(filteredTotals.huntersRevenueFcfa)}</strong>
            </span>
            <span>
              Habitat et Socio-Éco : <strong className="text-purple-800">{formatShortFcfa(filteredTotals.investmentsTotalFcfa)}</strong>
            </span>
            <span>
              Contribution totale : <strong className="text-emerald-800">{formatShortFcfa(filteredTotals.totalContributionFcfa)}</strong>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
