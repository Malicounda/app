import { CampaignStatusBanner } from "@/components/campaign/CampaignStatusBanner";
import { HorizontalRankingChart } from "@/components/dashboard/HorizontalRankingChart";
import {
  TerritoryDashboardView,
  type TerritoryDashboardResponse,
} from "@/components/dashboard/TerritoryDashboardView";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest } from "@/lib/queryClient";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight, BarChart3, ChevronDown, ChevronRight, FileCheck2, LineChart } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";

export type BreakdownRow = {
  groupe: string;
  genre: string | null;
  sousCategorie: string | null;
  categoryKey: string;
  labelFr: string;
  displayOrder?: number;
  huntersCount: number;
  permitsCount: number;
  totalAmount: number;
};

type CategorySection = {
  header: string;
  items: BreakdownRow[];
  totals: { hunters: number; permits: number; amount: number };
};

const CATEGORY_COLORS = [
  "#15803d", // Vert principal (Résident)
  "#d97706", // Ambre / Or (Coutumier)
  "#2563eb", // Bleu (Touriste)
  "#0d9488", // Sarcelle (Oisellerie)
  "#7c3aed", // Violet (Capture / Scientifique)
  "#475569", // Ardoise (Autre)
];

function formatCategoryDisplay(header: string): string {
  const clean = (header || "autre").replace(/[_-]+/g, " ").trim();
  return clean.toUpperCase();
}

function CategoryRowItem({
  section,
  dotColor,
  defaultOpen = false,
}: {
  section: CategorySection;
  dotColor: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const hunters = section.totals.hunters;
  const permits = section.totals.permits;
  const amount = section.totals.amount;
  const hasSubItems = section.items.length > 0;

  return (
    <div className="border-b border-slate-200 last:border-b-0">
      <button
        type="button"
        onClick={() => hasSubItems && setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 hover:bg-slate-100 transition-colors text-left"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: dotColor }}
            aria-hidden
          />
          <span className="text-sm font-bold text-slate-950 tracking-tight truncate">
            {formatCategoryDisplay(section.header)}
          </span>
          <span className="text-xs sm:text-sm font-medium text-slate-800 whitespace-nowrap">
            ({hunters.toLocaleString("fr-FR")} {hunters > 1 ? "chasseurs" : "chasseur"} - {permits.toLocaleString("fr-FR")} permis)
          </span>
          {hasSubItems && (
            <span className="text-slate-800 shrink-0 ml-0.5">
              {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </span>
          )}
        </div>
        <span className="text-sm sm:text-base font-bold text-slate-950 whitespace-nowrap shrink-0 tabular-nums">
          {amount.toLocaleString("fr-FR")} XOF
        </span>
      </button>

      {open && hasSubItems && (
        <div className="bg-slate-50 border-t border-slate-200 px-4 sm:px-6 py-2 overflow-x-auto">
          <div className="min-w-[420px] space-y-1">
            <div className="grid grid-cols-[1fr_76px_76px_120px] gap-2 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-900">
              <span>Sous-catégorie</span>
              <span className="text-right">Chasseurs</span>
              <span className="text-right">Permis</span>
              <span className="text-right">Montant</span>
            </div>
            {section.items.map((it) => (
              <div
                key={it.categoryKey}
                className="grid grid-cols-[1fr_76px_76px_120px] gap-2 py-1.5 border-t border-slate-200 text-xs sm:text-sm"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-slate-950">{it.labelFr}</span>
                  {it.sousCategorie && (
                    <span className="ml-1.5 text-xs font-medium text-slate-800">({it.sousCategorie})</span>
                  )}
                </div>
                <span className="text-right font-medium text-slate-900 whitespace-nowrap tabular-nums">
                  {Number(it.huntersCount || 0).toLocaleString("fr-FR")}
                </span>
                <span className="text-right font-medium text-slate-900 whitespace-nowrap tabular-nums">
                  {Number(it.permitsCount || 0).toLocaleString("fr-FR")}
                </span>
                <span className="text-right font-bold text-slate-950 whitespace-nowrap tabular-nums">
                  {Number(it.totalAmount || 0).toLocaleString("fr-FR")} XOF
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export interface ChasseSynthesisCounts {
  agentsLabel?: string;
  agents: number;
  coutumiers: number;
  residents: number;
  touristes: number;
  amodiataires: number;
  guides: number;
  prelevements: number;
  taxes: number;
  infractions: number;
  alerts?: number;
}

export interface ChasseSynthesisBoardProps {
  campaign?: any;
  loadingOverview?: boolean;
  loadingBreakdown?: boolean;
  counts: ChasseSynthesisCounts;
  showAlerts?: boolean;
  categoriesBreakdown: BreakdownRow[];
  permitsAmount?: number;
  taxesAmount: number;
  amodiationAmount?: number;
  infractionsAmount?: number;
  filterSlot?: ReactNode;
  topBarRightSlot?: ReactNode;
  pendingRequestsCount?: number;
  onPendingRequestsClick?: () => void;
  embedded?: boolean;
}

export function ChasseSynthesisBoard({
  campaign,
  loadingOverview = false,
  loadingBreakdown = false,
  counts,
  showAlerts = false,
  categoriesBreakdown,
  permitsAmount,
  taxesAmount,
  amodiationAmount = 0,
  infractionsAmount = 0,
  filterSlot,
  topBarRightSlot,
  pendingRequestsCount = 0,
  onPendingRequestsClick,
  embedded = false,
}: ChasseSynthesisBoardProps) {
  const [showZeroCategories, setShowZeroCategories] = useState(false);

  const grouped = useMemo<CategorySection[]>(() => {
    const rows = categoriesBreakdown || [];
    const byGenre = new Map<string, CategorySection>();
    for (const r of rows) {
      const genre = (r.genre || "autre").toLowerCase();
      const entry = byGenre.get(genre) || {
        header: genre,
        items: [],
        totals: { hunters: 0, permits: 0, amount: 0 },
      };
      entry.items.push(r);
      entry.totals.hunters += Number(r.huntersCount || 0);
      entry.totals.permits += Number(r.permitsCount || 0);
      entry.totals.amount += Number(r.totalAmount || 0);
      byGenre.set(genre, entry);
    }
    // Toujours garantir la présence de la catégorie RESIDENT (même à 0) sur tous les tableaux de bord
    if (!byGenre.has("resident")) {
      byGenre.set("resident", {
        header: "resident",
        items: [
          {
            groupe: "resident",
            genre: "resident",
            sousCategorie: null,
            categoryKey: "resident_gibier_eau_default",
            labelFr: "Résident - Gibier d'eau",
            displayOrder: 1,
            huntersCount: 0,
            permitsCount: 0,
            totalAmount: 0,
          },
          {
            groupe: "resident",
            genre: "resident",
            sousCategorie: null,
            categoryKey: "resident_grande_chasse_default",
            labelFr: "Résident - Grande chasse",
            displayOrder: 2,
            huntersCount: 0,
            permitsCount: 0,
            totalAmount: 0,
          },
          {
            groupe: "resident",
            genre: "resident",
            sousCategorie: null,
            categoryKey: "resident_petite_chasse_default",
            labelFr: "Résident - Petite chasse",
            displayOrder: 3,
            huntersCount: 0,
            permitsCount: 0,
            totalAmount: 0,
          },
        ],
        totals: { hunters: 0, permits: 0, amount: 0 },
      });
    }
    const order = [
      "resident",
      "coutumier",
      "touriste",
      "oisellerie",
      "capture_commercial",
      "capture-commercial",
      "scientifique",
    ];
    const sortKey = (g: string) => {
      const i = order.indexOf(g);
      return i === -1 ? 999 : i;
    };
    const sections = Array.from(byGenre.values()).sort(
      (a, b) =>
        (a.header === "resident" ? -1 : b.header === "resident" ? 1 : 0) ||
        b.totals.amount - a.totals.amount ||
        sortKey(a.header) - sortKey(b.header) ||
        a.header.localeCompare(b.header)
    );
    sections.forEach((s) =>
      s.items.sort(
        (a, b) => (a.displayOrder ?? 9999) - (b.displayOrder ?? 9999) || a.labelFr.localeCompare(b.labelFr)
      )
    );
    return sections;
  }, [categoriesBreakdown]);

  const activeSections = useMemo(
    () =>
      grouped.filter(
        (s) => s.header === "resident" || s.totals.amount > 0 || s.totals.permits > 0 || s.totals.hunters > 0
      ),
    [grouped]
  );
  const zeroSections = useMemo(
    () =>
      grouped.filter(
        (s) => s.header !== "resident" && s.totals.amount === 0 && s.totals.permits === 0 && s.totals.hunters === 0
      ),
    [grouped]
  );

  const visibleSections = showZeroCategories ? [...activeSections, ...zeroSections] : activeSections;

  const grandTotals = useMemo(
    () =>
      grouped.reduce(
        (acc, s) => {
          acc.hunters += s.totals.hunters;
          acc.permits += s.totals.permits;
          acc.amount += s.totals.amount;
          return acc;
        },
        { hunters: 0, permits: 0, amount: 0 }
      ),
    [grouped]
  );

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (embedded) return;
    const el = rootRef.current?.closest(".page-frame-inner");
    if (el) el.classList.add("page-frame-wide");
    return () => {
      if (el) el.classList.remove("page-frame-wide");
    };
  }, [embedded]);

  return (
    <div
      ref={rootRef}
      className={
        embedded
          ? "flex flex-col w-full space-y-4 sm:space-y-5 text-slate-950"
          : "flex flex-col w-full p-3 sm:p-5 space-y-4 sm:space-y-5 text-slate-950"
      }
    >
      {!embedded && (
        <div
          className={
            topBarRightSlot
              ? "flex flex-wrap items-center justify-between gap-2 w-full"
              : pendingRequestsCount > 0 && onPendingRequestsClick
                ? "flex flex-wrap items-center justify-between gap-2 w-full"
                : "flex flex-col items-center gap-2 w-full lg:hidden"
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            {/* Sur grand écran (>= lg), la bannière campagne est déjà intégrée à gauche dans Navbar pour gagner de la hauteur */}
            <div className="lg:hidden">
              <CampaignStatusBanner campaign={campaign} fallbackToDefaultText />
            </div>
            {pendingRequestsCount > 0 && onPendingRequestsClick && (
              <button
                type="button"
                onClick={onPendingRequestsClick}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 transition-colors whitespace-nowrap"
              >
                <FileCheck2 className="h-3.5 w-3.5 shrink-0" />
                {pendingRequestsCount} demande(s) en attente
              </button>
            )}
          </div>
          {topBarRightSlot && (
            <div className="flex items-center justify-end ml-auto">
              {topBarRightSlot}
            </div>
          )}
        </div>
      )}

      {/* Bandeau KPI unifié : Agents | Bloc fusionné (Coutumiers, Résidents, Touristes, Amodiataires, Guides) | Prélèvements / Taxes / Infractions [| Alertes] */}
      <div className="bg-white rounded-xl border border-slate-300 shadow-none overflow-hidden">
        <div
          className={`grid grid-cols-1 ${
            showAlerts
              ? "lg:grid-cols-[0.85fr_2.25fr_1.65fr_0.65fr]"
              : "lg:grid-cols-[0.85fr_2.35fr_1.8fr]"
          } divide-y lg:divide-y-0 lg:divide-x divide-slate-200`}
        >
          <div className="flex flex-col items-center justify-center py-4 px-3 text-center">
            <span className="text-xs font-semibold text-slate-900">
              {counts.agentsLabel || "Agents du domaine"}
            </span>
            <span className="mt-1 text-2xl font-bold text-slate-950 tracking-tight tabular-nums">
              {loadingOverview ? "..." : counts.agents.toLocaleString("fr-FR")}
            </span>
          </div>

          <div className="bg-slate-50 px-3 sm:px-4 py-3.5 flex items-center">
            <div className="w-full grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-1 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
              {[
                { label: "Coutumiers", value: counts.coutumiers },
                { label: "Résidents", value: counts.residents },
                { label: "Touristes", value: counts.touristes },
                { label: "Amodiataires", value: counts.amodiataires },
                { label: "Guides", value: counts.guides },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex flex-col items-center justify-center pt-1.5 sm:pt-0 px-1.5 text-center"
                >
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-900 whitespace-nowrap">
                    {item.label}
                  </span>
                  <span className="mt-1 text-xl font-bold text-emerald-800 tracking-tight tabular-nums">
                    {loadingOverview ? "..." : item.value.toLocaleString("fr-FR")}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 divide-x divide-slate-200">
            <div className="flex flex-col items-center justify-center py-4 px-2 text-center">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-900 whitespace-nowrap">Prélèvements</span>
              <span className="mt-1 text-xl sm:text-2xl font-bold text-amber-800 tracking-tight tabular-nums">
                {loadingOverview ? "..." : counts.prelevements.toLocaleString("fr-FR")}
              </span>
            </div>

            <div className="flex flex-col items-center justify-center py-4 px-2 text-center">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-900 whitespace-nowrap">Taxes</span>
              <span className="mt-1 text-xl sm:text-2xl font-bold text-slate-950 tracking-tight tabular-nums">
                {loadingOverview ? "..." : counts.taxes.toLocaleString("fr-FR")}
              </span>
            </div>

            <div className="flex flex-col items-center justify-center py-4 px-2 text-center">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-900 whitespace-nowrap">Infractions</span>
              <span className="mt-1 text-xl sm:text-2xl font-bold text-slate-950 tracking-tight tabular-nums">
                {loadingOverview ? "..." : counts.infractions.toLocaleString("fr-FR")}
              </span>
            </div>
          </div>

          {showAlerts && (
            <div className="flex flex-col items-center justify-center py-4 px-3 text-center">
              <span className="text-xs font-semibold text-slate-900">Alertes</span>
              <span className="mt-1 text-2xl font-bold text-rose-800 tracking-tight tabular-nums">
                {loadingOverview ? "..." : Number(counts.alerts ?? 0).toLocaleString("fr-FR")}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Corps principal 2 colonnes : Répartition par catégories (gauche) + Recettes totales (droite) */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_380px] gap-4 sm:gap-5 items-start">
        {/* Colonne gauche : Répartition par catégories */}
        <div className="bg-white rounded-xl border border-slate-300 shadow-none overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[15px] font-bold text-slate-950 tracking-tight">
              Répartition par catégories
            </h2>
            {filterSlot && <div className="flex items-center gap-2">{filterSlot}</div>}
          </div>

          {loadingBreakdown ? (
            <div className="px-5 py-8 text-sm font-medium text-slate-800">
              Chargement de la répartition...
            </div>
          ) : visibleSections.length === 0 ? (
            <div className="px-5 py-8 text-sm font-medium text-slate-800 text-center">
              Aucune recette enregistrée pour ce périmètre.
            </div>
          ) : (
            <div>
              {visibleSections.map((section, idx) => (
                <CategoryRowItem
                  key={section.header}
                  section={section}
                  defaultOpen={section.header === "resident"}
                  dotColor={
                    section.header === "resident" || section.totals.amount > 0
                      ? CATEGORY_COLORS[idx % CATEGORY_COLORS.length]
                      : "#64748b"
                  }
                />
              ))}
            </div>
          )}

          <div className="px-4 sm:px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            {zeroSections.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowZeroCategories((v) => !v)}
                className="text-slate-900 hover:text-emerald-800 underline underline-offset-2 font-semibold transition-colors"
              >
                {showZeroCategories
                  ? `Masquer les catégories sans recette (${zeroSections.length})`
                  : `Afficher / masquer les catégories sans recette (${zeroSections.length})`}
              </button>
            ) : (
              <span className="font-medium text-slate-800">
                Toutes les catégories ont des recettes
              </span>
            )}
            <span className="font-bold text-slate-950 whitespace-nowrap tabular-nums">
              Total : {grandTotals.hunters.toLocaleString("fr-FR")} chasseurs -{" "}
              {grandTotals.permits.toLocaleString("fr-FR")} permis
            </span>
          </div>
        </div>

        {/* Colonne droite : 4 cartes de synthèse financière (Permis, Taxes d'abattage, Amodiation, Infractions) */}
        <div className="space-y-3">
          <div className="bg-white rounded-xl border border-slate-300 shadow-none px-5 py-4 space-y-2">
            <h2 className="text-[15px] font-bold text-slate-950 tracking-tight">
              Recettes totales Permis
            </h2>
            <div className="text-center py-0.5">
              <div className="text-2xl sm:text-[26px] font-bold text-slate-950 tracking-tight tabular-nums">
                {Math.round(permitsAmount ?? grandTotals.amount).toLocaleString("fr-FR")} XOF
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-300 shadow-none px-5 py-4 space-y-2">
            <h2 className="text-[15px] font-bold text-slate-950 tracking-tight">
              Recettes totales Taxes d&apos;abattage
            </h2>
            <div className="text-center py-0.5">
              <div className="text-2xl sm:text-[26px] font-bold text-slate-950 tracking-tight tabular-nums">
                {Math.round(taxesAmount).toLocaleString("fr-FR")} XOF
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-300 shadow-none px-5 py-4 space-y-2">
            <h2 className="text-[15px] font-bold text-slate-950 tracking-tight">
              Recettes Amodiation
            </h2>
            <div className="text-center py-0.5">
              <div className="text-2xl sm:text-[26px] font-bold text-slate-950 tracking-tight tabular-nums">
                {Math.round(amodiationAmount).toLocaleString("fr-FR")} XOF
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-300 shadow-none px-5 py-4 space-y-2">
            <h2 className="text-[15px] font-bold text-slate-950 tracking-tight">
              Recettes Infractions
            </h2>
            <div className="text-center py-0.5">
              <div className="text-2xl sm:text-[26px] font-bold text-slate-950 tracking-tight tabular-nums">
                {Math.round(infractionsAmount).toLocaleString("fr-FR")} XOF
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface AgentSynthesisDashboardProps {
  mode: "region" | "sector";
  showAlerts?: boolean;
  enableSpeciesGraph?: boolean;
  filterSlot?: ReactNode;
  externalDashboard?: TerritoryDashboardResponse;
  externalLoading?: boolean;
  analysisBottomSlot?: ReactNode;
  analysisHeaderActions?: ReactNode;
  analysisOverrideSlot?: ReactNode;
  onAnalysisChange?: (isAnalysis: boolean) => void;
  agentsLabel?: string;
}

export function AgentSynthesisDashboard({
  mode,
  showAlerts = false,
  enableSpeciesGraph = false,
  filterSlot,
  externalDashboard,
  externalLoading,
  analysisBottomSlot,
  analysisHeaderActions,
  analysisOverrideSlot,
  onAnalysisChange,
  agentsLabel,
}: AgentSynthesisDashboardProps) {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [showSpeciesGraph, setShowSpeciesGraph] = useState(false);
  const [speciesLimit, setSpeciesLimit] = useState<number | "all">(5);

  const isRegion = mode === "region";
  const endpoint = isRegion ? "/api/stats/regional/dashboard" : "/api/stats/sector/dashboard";
  const pendingRequestsRoute = isRegion ? "/permit-requests-reception" : "/sector-requests";

  const shouldFetchOwn = externalDashboard === undefined && externalLoading === undefined;
  const { data: ownDashboard, isLoading: ownLoading } = useQuery<TerritoryDashboardResponse>({
    queryKey: [endpoint, (user as any)?.id],
    queryFn: () => apiRequest<TerritoryDashboardResponse>({ url: endpoint, method: "GET" }),
    enabled: Boolean(user) && shouldFetchOwn,
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
    staleTime: 15_000,
  });

  const { data: activeCampaign } = useQuery<any>({
    queryKey: ["/api/settings/campaign"],
    queryFn: () => apiRequest({ url: "/api/settings/campaign", method: "GET" }),
    staleTime: 30_000,
  });

  const dashboard = externalDashboard ?? ownDashboard;
  const isLoading = externalLoading ?? ownLoading;

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rootRef.current?.closest(".page-frame-inner");
    if (el) el.classList.add("page-frame-wide");
    return () => {
      if (el) el.classList.remove("page-frame-wide");
    };
  }, []);

  const counts: ChasseSynthesisCounts = {
    agentsLabel: agentsLabel || (isRegion ? "Agents de la région" : "Agents du secteur"),
    agents: dashboard?.activity?.subAgentsCount ?? 0,
    coutumiers: dashboard?.hunters?.coutumier ?? 0,
    residents: dashboard?.hunters?.resident ?? 0,
    touristes: dashboard?.hunters?.touriste ?? 0,
    amodiataires: dashboard?.activity?.amodiatairesCount ?? 0,
    guides: dashboard?.activity?.guidesCount ?? 0,
    prelevements: dashboard?.activity?.prelevementsCount ?? 0,
    taxes: dashboard?.activity?.taxesCount ?? 0,
    infractions: dashboard?.activity?.infractionsCount ?? 0,
    alerts: dashboard?.activity?.alertsCount ?? 0,
  };

  const amodiationTotal =
    (dashboard?.revenues?.licenceAmodiationAmount ?? 0) +
    (dashboard?.revenues?.taxeAmodiationAmount ?? 0);

  const pendingCount = dashboard?.activity?.pendingPermitRequestsCount ?? 0;

  const handleToggleAnalysis = () => {
    setShowAnalysis((prev) => {
      const next = !prev;
      if (!next) setShowSpeciesGraph(false);
      onAnalysisChange?.(next);
      return next;
    });
  };

  const sectorScopeTitle = (() => {
    const raw = String(
      dashboard?.scope?.departement ||
        (user as any)?.departement ||
        (user as any)?.zone ||
        ""
    )
      .replace(/^secteur\s+/i, "")
      .trim();
    return raw ? `Secteur ${raw.toUpperCase()}` : "Secteur";
  })();

  const speciesGraphButton = enableSpeciesGraph ? (
    <button
      type="button"
      onClick={() => setShowSpeciesGraph((v) => !v)}
      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold border transition-colors ${
        showSpeciesGraph
          ? "bg-emerald-800 border-emerald-800 text-white hover:bg-emerald-900"
          : "bg-white border-emerald-700 text-emerald-900 hover:bg-emerald-50"
      }`}
    >
      <LineChart className="h-4 w-4" />
      <span>Graph</span>
    </button>
  ) : null;

  const builtInSpeciesOverride =
    enableSpeciesGraph && showSpeciesGraph ? (
      <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
        <HorizontalRankingChart
          title={
            speciesLimit === "all"
              ? `Classement des espèces les plus touchées - ${sectorScopeTitle}`
              : `Classement des ${speciesLimit} espèces les plus touchées - ${sectorScopeTitle}`
          }
          subtitle="Nombre de pièces abattues"
          items={(dashboard?.bySpecies || []).map((sp) => ({
            label: sp.species || "Non précisée",
            value: Number(sp.prelevementsCount || 0),
          }))}
          limit={speciesLimit}
          onLimitChange={setSpeciesLimit}
          emptyMessage="Aucun prélèvement d'espèce enregistré sur ce secteur."
        />
      </Card>
    ) : undefined;

  const toggleButton = (
    <button
      type="button"
      onClick={handleToggleAnalysis}
      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold border transition-colors ${
        showAnalysis
          ? "bg-white border-slate-300 text-slate-950 hover:bg-slate-100"
          : "bg-emerald-800 border-emerald-800 text-white hover:bg-emerald-900"
      }`}
    >
      {showAnalysis ? (
        <>
          <span>Vue synthèse</span>
          <ArrowRight className="h-4 w-4" />
        </>
      ) : (
        <>
          <BarChart3 className="h-4 w-4" />
          <span>Analyse</span>
        </>
      )}
    </button>
  );

  return (
    <div ref={rootRef} className="flex flex-col w-full p-3 sm:p-5 space-y-4 sm:space-y-5 text-slate-950">
      {/* Barre supérieure unifiée : Bannière campagne centrée + Actions / Bouton Analyse à droite */}
      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-2.5 w-full">
        <div className="hidden md:block" />
        <div className="flex flex-col items-center gap-2">
          <CampaignStatusBanner campaign={activeCampaign} fallbackToDefaultText />
          {pendingCount > 0 && (
            <button
              type="button"
              onClick={() => setLocation(pendingRequestsRoute)}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 transition-colors"
            >
              <FileCheck2 className="h-3.5 w-3.5" />
              {pendingCount} demande(s) en attente
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center md:justify-end gap-2">
          {showAnalysis && (analysisHeaderActions ?? speciesGraphButton)}
          {toggleButton}
        </div>
      </div>

      {showAnalysis ? (
        (analysisOverrideSlot ?? builtInSpeciesOverride) ?? (
          <TerritoryDashboardView
            mode={mode}
            bottomSlot={analysisBottomSlot}
            hideCampaignBanner
            embedded
          />
        )
      ) : (
        <ChasseSynthesisBoard
          embedded
          campaign={activeCampaign}
          loadingOverview={isLoading && !dashboard}
          loadingBreakdown={isLoading && !dashboard}
          counts={counts}
          showAlerts={showAlerts}
          categoriesBreakdown={dashboard?.categoriesBreakdown || []}
          permitsAmount={dashboard?.revenues?.permitAmount ?? 0}
          taxesAmount={dashboard?.revenues?.taxAmount ?? 0}
          amodiationAmount={amodiationTotal}
          infractionsAmount={dashboard?.revenues?.infractionAmount ?? 0}
          filterSlot={filterSlot}
        />
      )}
    </div>
  );
}
