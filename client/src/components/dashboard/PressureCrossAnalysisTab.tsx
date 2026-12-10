import { HorizontalRankingChart, type HorizontalRankingItem } from "@/components/dashboard/HorizontalRankingChart";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Grid3X3, Layers, X } from "lucide-react";
import { useMemo, useState } from "react";

export interface PressureHarvestInputRow {
  regionKey: string;
  regionLabel: string;
  departement?: string;
  speciesName: string;
  scientificName?: string;
  categoryKey: string; // 'petite_chasse' | 'gibier_eau' | 'grande_chasse' | ''
  categoryLabel: string;
  count: number;
}

type CategoryFilter = "all" | "petite_chasse" | "gibier_eau" | "grande_chasse";
type TopDepth = 3 | 5;
type ViewMode = "ranking" | "matrix";

function canonicalHuntCategory(rawKey: string, rawLabel: string): "petite_chasse" | "gibier_eau" | "grande_chasse" | "autre" {
  const s = `${rawKey || ""} ${rawLabel || ""}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ");
  if (s.includes("gibier d eau") || s.includes("gibier eau") || s.includes("eau") || s.includes("water")) {
    return "gibier_eau";
  }
  if (s.includes("grande")) {
    return "grande_chasse";
  }
  if (s.includes("petite")) {
    return "petite_chasse";
  }
  return "autre";
}

function categoryDisplayName(cat: "petite_chasse" | "gibier_eau" | "grande_chasse" | "autre"): string {
  if (cat === "petite_chasse") return "Petite chasse";
  if (cat === "gibier_eau") return "Gibier d'eau";
  if (cat === "grande_chasse") return "Grande chasse";
  return "Autre";
}

export interface CampaignOption {
  id: string;
  label: string;
}

export function PressureCrossAnalysisTab({
  rows,
  isLoading,
  embedded = false,
  campaignOptions,
  selectedCampaign,
  onCampaignChange,
}: {
  rows: PressureHarvestInputRow[];
  isLoading?: boolean;
  embedded?: boolean;
  campaignOptions?: CampaignOption[];
  selectedCampaign?: string;
  onCampaignChange?: (id: string) => void;
}) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [topDepth, setTopDepth] = useState<TopDepth>(5);
  const [viewMode, setViewMode] = useState<ViewMode>("matrix");
  const [selectedRegionKey, setSelectedRegionKey] = useState<string | null>(null);
  const [regionChartLimit, setRegionChartLimit] = useState<number | "all">(5);

  const normalizedRows = useMemo(() => {
    return (rows || [])
      .filter((r) => (Number(r.count) || 0) > 0)
      .map((r) => ({
        ...r,
        huntCat: canonicalHuntCategory(r.categoryKey, r.categoryLabel),
        count: Number(r.count) || 0,
      }));
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (categoryFilter === "all") return normalizedRows;
    return normalizedRows.filter((r) => r.huntCat === categoryFilter);
  }, [normalizedRows, categoryFilter]);

  const grandTotal = useMemo(
    () => filteredRows.reduce((sum, r) => sum + r.count, 0),
    [filteredRows]
  );

  // Agrégation par région avec Top N espèces et catégorie dominante
  const regionSummaries = useMemo(() => {
    type RegAcc = {
      regionKey: string;
      regionLabel: string;
      total: number;
      speciesMap: Map<string, { name: string; count: number }>;
      catMap: Map<"petite_chasse" | "gibier_eau" | "grande_chasse" | "autre", number>;
    };
    const map = new Map<string, RegAcc>();

    for (const r of filteredRows) {
      let acc = map.get(r.regionKey);
      if (!acc) {
        acc = {
          regionKey: r.regionKey,
          regionLabel: r.regionLabel,
          total: 0,
          speciesMap: new Map(),
          catMap: new Map(),
        };
        map.set(r.regionKey, acc);
      }
      acc.total += r.count;

      const spName = r.speciesName.trim() || "Non précisée";
      const spKey = spName.toLowerCase();
      const prevSp = acc.speciesMap.get(spKey) || { name: spName, count: 0 };
      prevSp.count += r.count;
      acc.speciesMap.set(spKey, prevSp);

      acc.catMap.set(r.huntCat, (acc.catMap.get(r.huntCat) || 0) + r.count);
    }

    return Array.from(map.values())
      .map((acc) => {
        const sortedSpecies = Array.from(acc.speciesMap.values()).sort((a, b) => b.count - a.count);
        const sortedCats = Array.from(acc.catMap.entries()).sort((a, b) => b[1] - a[1]);
        const dominantCat = sortedCats[0]?.[0] || "autre";
        return {
          regionKey: acc.regionKey,
          regionLabel: acc.regionLabel,
          total: acc.total,
          shareNationalPct: grandTotal > 0 ? Math.round((acc.total / grandTotal) * 1000) / 10 : 0,
          dominantCatLabel: categoryDisplayName(dominantCat),
          allSpecies: sortedSpecies,
          topSpecies: sortedSpecies.slice(0, topDepth).map((sp) => ({
            name: sp.name,
            count: sp.count,
            shareRegionPct: acc.total > 0 ? Math.round((sp.count / acc.total) * 100) : 0,
          })),
          speciesCount: sortedSpecies.length,
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [filteredRows, grandTotal, topDepth]);

  // Top 5 espèces nationales (pour les colonnes de la matrice croisée)
  const matrixTopSpecies = useMemo(() => {
    const spMap = new Map<string, { key: string; name: string; total: number }>();
    for (const r of filteredRows) {
      const name = r.speciesName.trim() || "Non précisée";
      const key = name.toLowerCase();
      const prev = spMap.get(key) || { key, name, total: 0 };
      prev.total += r.count;
      spMap.set(key, prev);
    }
    return Array.from(spMap.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, topDepth);
  }, [filteredRows, topDepth]);

  // Valeurs de la matrice Régions x Top N Espèces
  const matrixData = useMemo(() => {
    const topKeys = new Set(matrixTopSpecies.map((s) => s.key));
    let maxCell = 0;

    const matrixRows = regionSummaries.map((reg) => {
      const byKey = new Map<string, number>();
      let others = 0;
      for (const sp of reg.allSpecies) {
        const k = sp.name.toLowerCase();
        if (topKeys.has(k)) {
          byKey.set(k, sp.count);
          if (sp.count > maxCell) maxCell = sp.count;
        } else {
          others += sp.count;
        }
      }
      return {
        regionKey: reg.regionKey,
        regionLabel: reg.regionLabel,
        total: reg.total,
        values: matrixTopSpecies.map((s) => byKey.get(s.key) || 0),
        others,
      };
    });

    const colTotals = matrixTopSpecies.map((_, idx) =>
      matrixRows.reduce((sum, r) => sum + (r.values[idx] || 0), 0)
    );
    const othersTotal = matrixRows.reduce((sum, r) => sum + r.others, 0);

    return { rows: matrixRows, colTotals, othersTotal, maxCell };
  }, [regionSummaries, matrixTopSpecies]);

  const selectedRegionSummary = useMemo(
    () => regionSummaries.find((r) => r.regionKey === selectedRegionKey) || null,
    [regionSummaries, selectedRegionKey]
  );

  const selectedRegionChartItems = useMemo<HorizontalRankingItem[]>(() => {
    if (!selectedRegionSummary) return [];
    return selectedRegionSummary.allSpecies.map((sp) => ({
      label: sp.name,
      value: sp.count,
    }));
  }, [selectedRegionSummary]);

  const activePillCls = "bg-emerald-100 text-emerald-950 border-emerald-300";
  const inactivePillCls = "border-transparent text-slate-800 hover:text-slate-950";

  const innerControls = (
    <div className="space-y-2.5">
      {/* Ligne 1 : Sélecteur de campagne historique / live (si fourni) + bascule Classement / Matrice */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {campaignOptions && campaignOptions.length > 0 && onCampaignChange ? (
          <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-slate-50 p-0.5 gap-0.5">
            {campaignOptions.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onCampaignChange(c.id);
                  setSelectedRegionKey(null);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                  selectedCampaign === c.id ? activePillCls : inactivePillCls
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        ) : (
          <div />
        )}

        <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
          <button
            type="button"
            onClick={() => setViewMode("matrix")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
              viewMode === "matrix" ? activePillCls : inactivePillCls
            }`}
          >
            <Grid3X3 className="h-3.5 w-3.5" />
            Matrice
          </button>
          <button
            type="button"
            onClick={() => setViewMode("ranking")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
              viewMode === "ranking" ? activePillCls : inactivePillCls
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Classement Régions
          </button>
        </div>
      </div>

      {/* Ligne 2 : Catégorie de chasse + Profondeur Top 3 / Top 5 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-slate-50 p-0.5 gap-0.5">
          {(
            [
              { id: "all", label: "Toutes catégories" },
              { id: "petite_chasse", label: "Petite chasse" },
              { id: "gibier_eau", label: "Gibier d'eau" },
              { id: "grande_chasse", label: "Grande chasse" },
            ] as Array<{ id: CategoryFilter; label: string }>
          ).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setCategoryFilter(cat.id);
                setSelectedRegionKey(null);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                categoryFilter === cat.id ? activePillCls : inactivePillCls
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-slate-700">Espèces affichées :</span>
          <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
            {([3, 5] as TopDepth[]).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setTopDepth(n)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                  topDepth === n ? activePillCls : inactivePillCls
                }`}
              >
                Top {n}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-4 text-slate-950">
      <Card
        className={
          embedded
            ? "bg-white border border-slate-200 shadow-none rounded-lg overflow-hidden"
            : "bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden"
        }
      >
        <CardHeader className="pb-3 pt-3 px-4 border-b border-slate-200 space-y-2.5">
          {!embedded && (
            <div>
              <CardTitle className="text-sm sm:text-base font-bold text-slate-950">
                Croisement dynamique de la pression cynégétique (Régions × Espèces)
              </CardTitle>
              <p className="text-xs font-medium text-slate-700 mt-0.5">
                Classement des régions sous pression et identification des {topDepth} espèces les plus touchées par région
              </p>
            </div>
          )}
          {innerControls}
        </CardHeader>

        <CardContent className="p-0">
          {isLoading ? (
            <div className="py-12 text-center text-sm font-medium text-slate-700">
              Calcul de la pression cynégétique...
            </div>
          ) : regionSummaries.length === 0 ? (
            <div className="py-12 text-center text-sm font-medium text-slate-700">
              Aucun prélèvement enregistré pour cette catégorie de chasse.
            </div>
          ) : viewMode === "ranking" ? (
            <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
              <table className="w-full text-xs text-slate-950 border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300">
                  <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-800">
                    <th className="py-2.5 px-3 text-center w-14">Rang</th>
                    <th className="py-2.5 px-3 text-left">Région</th>
                    <th className="py-2.5 px-3 text-right w-36">Pièces & Part</th>
                    <th className="py-2.5 px-3 text-left w-32">Catégorie dom.</th>
                    <th className="py-2.5 px-3 text-left">
                      Top {topDepth} espèces les plus touchées dans la région
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {regionSummaries.map((reg, idx) => {
                    const isSelected = selectedRegionKey === reg.regionKey;
                    return (
                      <tr
                        key={reg.regionKey}
                        onClick={() =>
                          setSelectedRegionKey(isSelected ? null : reg.regionKey)
                        }
                        className={`cursor-pointer transition-colors ${
                          isSelected ? "bg-emerald-50" : "hover:bg-slate-50"
                        }`}
                        title="Cliquer pour afficher le graphique détaillé des espèces de cette région"
                      >
                        <td className="py-2.5 px-3 text-center font-bold tabular-nums text-slate-950">
                          #{idx + 1}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-slate-950 whitespace-nowrap">
                          {reg.regionLabel}
                          <div className="text-[11px] font-medium text-slate-700">
                            {reg.speciesCount} espèce{reg.speciesCount > 1 ? "s" : ""}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          <div className="font-bold text-slate-950">
                            {reg.total.toLocaleString("fr-FR")}{" "}
                            <span className="font-semibold text-slate-700">
                              ({reg.shareNationalPct}%)
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full bg-emerald-700 rounded-full"
                              style={{ width: `${Math.min(100, Math.max(2, reg.shareNationalPct))}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-semibold text-slate-900">
                          {reg.dominantCatLabel}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap gap-1.5">
                            {reg.topSpecies.map((sp, spIdx) => (
                              <span
                                key={sp.name}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300 bg-white text-[11px] text-slate-950"
                              >
                                <span className="font-bold">{spIdx + 1}. {sp.name}</span>
                                <span className="tabular-nums font-medium text-slate-700">
                                  {sp.count.toLocaleString("fr-FR")} ({sp.shareRegionPct}%)
                                </span>
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="sticky bottom-0 z-10 border-t-2 border-slate-300 font-bold text-slate-950">
                  <tr className="bg-emerald-50">
                    <td className="py-2.5 px-3 text-center">-</td>
                    <td className="py-2.5 px-3">TOTAL ({regionSummaries.length} régions)</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {grandTotal.toLocaleString("fr-FR")} (100%)
                    </td>
                    <td className="py-2.5 px-3" colSpan={2}>
                      Cliquez sur une région pour ouvrir le classement détaillé de ses espèces
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
              <table className="w-full text-xs text-slate-950 border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300">
                  <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-800">
                    <th className="py-2.5 px-3 text-left sticky left-0 bg-slate-100 z-20">Région</th>
                    {matrixTopSpecies.map((sp) => (
                      <th key={sp.key} className="py-2.5 px-3 text-right whitespace-nowrap">
                        {sp.name}
                      </th>
                    ))}
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Autres</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap border-l border-slate-300">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {matrixData.rows.map((row) => (
                    <tr key={row.regionKey} className="hover:bg-slate-50/60">
                      <td className="py-2 px-3 font-bold text-slate-950 whitespace-nowrap sticky left-0 bg-white">
                        {row.regionLabel}
                      </td>
                      {row.values.map((val, cIdx) => {
                        const intensity =
                          matrixData.maxCell > 0 && val > 0
                            ? 0.07 + (val / matrixData.maxCell) * 0.24
                            : 0;
                        return (
                          <td
                            key={cIdx}
                            className="py-2 px-3 text-right tabular-nums font-semibold text-slate-950"
                            style={
                              intensity > 0
                                ? { backgroundColor: `rgba(16, 185, 129, ${intensity.toFixed(2)})` }
                                : undefined
                            }
                          >
                            {val > 0 ? val.toLocaleString("fr-FR") : "-"}
                          </td>
                        );
                      })}
                      <td className="py-2 px-3 text-right tabular-nums text-slate-800">
                        {row.others > 0 ? row.others.toLocaleString("fr-FR") : "-"}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums font-bold text-slate-950 border-l border-slate-200">
                        {row.total.toLocaleString("fr-FR")}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="sticky bottom-0 z-10 border-t-2 border-slate-300 font-bold text-slate-950">
                  <tr className="bg-emerald-50">
                    <td className="py-2.5 px-3 sticky left-0 bg-emerald-50">TOTAL NATIONAL</td>
                    {matrixData.colTotals.map((tot, cIdx) => (
                      <td key={cIdx} className="py-2.5 px-3 text-right tabular-nums">
                        {tot.toLocaleString("fr-FR")}
                      </td>
                    ))}
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {matrixData.othersTotal.toLocaleString("fr-FR")}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums border-l border-slate-300">
                      {grandTotal.toLocaleString("fr-FR")}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Drill-down graphique instantané lorsqu'une région est sélectionnée dans le classement */}
      {viewMode === "ranking" && selectedRegionSummary && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setSelectedRegionKey(null)}
            className="absolute top-3.5 right-4 z-10 inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
          >
            <X className="h-3.5 w-3.5" />
            Fermer
          </button>
          <HorizontalRankingChart
            title={`Détail des espèces prélevées - ${selectedRegionSummary.regionLabel}`}
            subtitle={`${selectedRegionSummary.total.toLocaleString("fr-FR")} pièces abattues (${selectedRegionSummary.shareNationalPct}% de la pression nationale)`}
            items={selectedRegionChartItems}
            limit={regionChartLimit}
            onLimitChange={setRegionChartLimit}
            emptyMessage="Aucun abattage enregistré pour cette région."
          />
        </div>
      )}
    </div>
  );
}
