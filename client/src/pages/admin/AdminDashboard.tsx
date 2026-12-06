import { useAuth } from "@/contexts/AuthContext";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { apiRequest } from "@/lib/queryClient";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Download, FileSpreadsheet, Printer } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { differenceInDays } from "date-fns";

// Type partagé pour les données de répartition par catégorie
type BreakdownRow = {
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

function formatCategoryTitleCase(header: string): string {
  const clean = (header || "autre").replace(/[_-]+/g, " ").trim();
  if (!clean) return "Autre";
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

function CategoryRowItem({
  section,
  dotColor,
}: {
  section: CategorySection;
  dotColor: string;
}) {
  const [open, setOpen] = useState(false);
  const hunters = section.totals.hunters;
  const permits = section.totals.permits;
  const amount = section.totals.amount;
  const hasSubItems = section.items.length > 0;

  return (
    <div className="border-b border-slate-100 last:border-b-0">
      <button
        type="button"
        onClick={() => hasSubItems && setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 hover:bg-slate-50/80 transition-colors text-left"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: dotColor }}
            aria-hidden
          />
          <span className="text-sm font-bold text-slate-900 tracking-tight truncate">
            {formatCategoryDisplay(section.header)}
          </span>
          <span className="text-xs sm:text-sm text-slate-500 whitespace-nowrap">
            ({hunters.toLocaleString("fr-FR")} {hunters > 1 ? "chasseurs" : "chasseur"} - {permits.toLocaleString("fr-FR")} permis)
          </span>
          {hasSubItems && (
            <span className="text-slate-400 shrink-0 ml-0.5">
              {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </span>
          )}
        </div>
        <span className="text-sm sm:text-base font-bold text-slate-900 whitespace-nowrap shrink-0">
          {amount.toLocaleString("fr-FR")} XOF
        </span>
      </button>

      {open && hasSubItems && (
        <div className="bg-slate-50/70 border-t border-slate-100 px-4 sm:px-6 py-2 overflow-x-auto">
          <div className="min-w-[420px] space-y-1">
            <div className="grid grid-cols-[1fr_76px_76px_120px] gap-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Sous-catégorie</span>
              <span className="text-right">Chasseurs</span>
              <span className="text-right">Permis</span>
              <span className="text-right">Montant</span>
            </div>
            {section.items.map((it) => (
              <div
                key={it.categoryKey}
                className="grid grid-cols-[1fr_76px_76px_120px] gap-2 py-1.5 border-t border-slate-200/60 text-xs sm:text-sm"
              >
                <div className="min-w-0">
                  <span className="font-medium text-slate-800">{it.labelFr}</span>
                  {it.sousCategorie && (
                    <span className="ml-1.5 text-xs text-slate-500">({it.sousCategorie})</span>
                  )}
                </div>
                <span className="text-right text-slate-700 whitespace-nowrap">
                  {Number(it.huntersCount || 0).toLocaleString("fr-FR")}
                </span>
                <span className="text-right text-slate-700 whitespace-nowrap">
                  {Number(it.permitsCount || 0).toLocaleString("fr-FR")}
                </span>
                <span className="text-right font-semibold text-slate-900 whitespace-nowrap">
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

const AdminDashboard = () => {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { showExportCsv, canExportCsv, guardExportCsv } = useActionPolicy("statistics");
  const [selectedRegion, setSelectedRegion] = useState<string>("");
  const [showZeroCategories, setShowZeroCategories] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [exportMenuOpen]);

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

  // Admin overview (agents, guides, hunters, alerts)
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

  // Récupérer les contrevenants
  const { data: contrevenants = [], isLoading: loadingContrevenants } = useQuery({
    queryKey: ["admin-contrevenants"],
    queryFn: async () => {
      try {
        const response = (await apiRequest({ url: "/api/infractions/contrevenants", method: "GET" })) as any;
        if (response?.data) return response.data;
        if (Array.isArray(response)) return response;
        return [];
      } catch {
        return [];
      }
    },
    enabled: isAuthenticated && !authLoading,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
    refetchIntervalInBackground: false,
    staleTime: 5_000,
  });

  // Fallback statistiques d'infractions
  const { data: infractionsStats } = useQuery({
    queryKey: ["admin-infractions-stats"],
    queryFn: async () => {
      try {
        const response = (await apiRequest({ url: "/api/infractions/stats", method: "GET" })) as any;
        return response?.data || response || null;
      } catch {
        return null;
      }
    },
    enabled: isAuthenticated && !authLoading,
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

  const { data: regionalAggregates } = useQuery({
    queryKey: ["regional-aggregates", selectedRegion],
    queryFn: async () =>
      (await apiRequest({
        url: `/stats/regional?region=${encodeURIComponent(selectedRegion)}&period=all`,
        method: "GET",
      })) as any,
    enabled: isAuthenticated && !authLoading && !!selectedRegion,
    placeholderData: keepPreviousData,
    staleTime: 5_000,
  });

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

  const kpiTaxesCount = useMemo(() => {
    if (!selectedRegion) return 0;
    const byHunter = Number(regionStatsByHunter?.taxesCount ?? 0);
    if (byHunter > 0) return byHunter;
    return Number(regionalAggregates?.taxCount || 0);
  }, [selectedRegion, regionStatsByHunter, regionalAggregates]);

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

  const grouped = useMemo<CategorySection[]>(() => {
    const rows = (categoriesBreakdown as BreakdownRow[] | undefined) || [];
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
    () => grouped.filter((s) => s.totals.amount > 0 || s.totals.permits > 0 || s.totals.hunters > 0),
    [grouped]
  );
  const zeroSections = useMemo(
    () => grouped.filter((s) => s.totals.amount === 0 && s.totals.permits === 0 && s.totals.hunters === 0),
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

  const revenueSlices = useMemo(() => {
    const total = grandTotals.amount;
    if (total <= 0) return [];
    return activeSections
      .filter((s) => s.totals.amount > 0)
      .map((s, idx) => ({
        header: s.header,
        label: formatCategoryTitleCase(s.header),
        amount: s.totals.amount,
        pct: Math.round((s.totals.amount / total) * 100),
        exactPct: (s.totals.amount / total) * 100,
        color: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
      }));
  }, [activeSections, grandTotals.amount]);

  const contrevenantsCount = useMemo(() => {
    const directCount = Array.isArray(contrevenants) ? contrevenants.length : 0;
    const statsCount = Number(infractionsStats?.total_contrevenants || 0);
    return directCount > 0 ? directCount : statsCount;
  }, [contrevenants, infractionsStats]);

  const handleExportExcel = () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    const lines: string[] = [];
    const sep = ";";
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    lines.push(
      [
        esc("Rubrique"),
        esc("Catégorie"),
        esc("Sous-catégorie"),
        esc("Chasseurs"),
        esc("Permis"),
        esc("Montant cumulé (XOF)"),
      ].join(sep)
    );
    grouped.forEach((section) => {
      lines.push(
        [
          esc(section.header.toUpperCase()),
          "",
          "",
          esc(section.totals.hunters),
          esc(section.totals.permits),
          esc(section.totals.amount),
        ].join(sep)
      );
      section.items.forEach((it) => {
        lines.push(
          [
            esc(section.header),
            esc(it.labelFr),
            esc(it.sousCategorie ?? ""),
            esc(Number(it.huntersCount || 0)),
            esc(Number(it.permitsCount || 0)),
            esc(Number(it.totalAmount || 0)),
          ].join(sep)
        );
      });
    });
    lines.push(
      ['"TOTAL"', "", "", esc(grandTotals.hunters), esc(grandTotals.permits), esc(grandTotals.amount)].join(sep)
    );

    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const regionSuffix = selectedRegion ? `_${selectedRegion}` : "_NATIONAL";
    a.download = `rapport_chasse${regionSuffix}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setExportMenuOpen(false);
  };

  const handleExportPdf = () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    setExportMenuOpen(false);
    const regionLabel = selectedRegion || "National (toutes régions)";
    const rowsHtml = grouped
      .map(
        (s) => `
          <tr>
            <td style="padding:8px 10px;border:1px solid #cbd5e1;font-weight:700;">${formatCategoryDisplay(s.header)}</td>
            <td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:right;">${s.totals.hunters.toLocaleString("fr-FR")}</td>
            <td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:right;">${s.totals.permits.toLocaleString("fr-FR")}</td>
            <td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:right;font-weight:700;">${s.totals.amount.toLocaleString("fr-FR")} XOF</td>
          </tr>
        `
      )
      .join("");

    const win = window.open("", "_blank", "width=880,height=900");
    if (!win) {
      window.print();
      return;
    }
    win.document.open();
    win.document.write(`<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>Rapport Tableau de Bord Chasse - ${regionLabel}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #0f172a; padding: 24px; }
    h1 { color: #14532d; font-size: 18px; margin: 0 0 4px; }
    p { color: #475569; font-size: 12px; margin: 0 0 16px; }
    .kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; text-align: center; }
    .kpi .lbl { font-size: 11px; color: #475569; }
    .kpi .val { font-size: 20px; font-weight: 700; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th { background: #f1f5f9; border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    .tot td { background: #f0fdf4; color: #14532d; font-weight: 700; border: 1px solid #86efac; padding: 9px 10px; }
    @page { size: A4; margin: 14mm; }
  </style>
</head>
<body>
  <h1>SYSCoDi - Rapport Tableau de bord Chasse</h1>
  <p>Périmètre : ${regionLabel} · Généré le ${new Date().toLocaleString("fr-FR")}</p>
  <div class="kpis" style="grid-template-columns: repeat(8, 1fr);">
    <div class="kpi"><div class="lbl">Agents</div><div class="val">${adminOverview?.counts?.agents ?? 0}</div></div>
    <div class="kpi"><div class="lbl">Coutumiers</div><div class="val" style="color:#15803d;">${adminOverview?.counts?.coutumiers ?? 0}</div></div>
    <div class="kpi"><div class="lbl">Résidents</div><div class="val" style="color:#15803d;">${adminOverview?.counts?.residents ?? 0}</div></div>
    <div class="kpi"><div class="lbl">Touristes</div><div class="val" style="color:#15803d;">${adminOverview?.counts?.touristes ?? 0}</div></div>
    <div class="kpi"><div class="lbl">Amodiataires</div><div class="val" style="color:#15803d;">${adminOverview?.counts?.amodiataires ?? 0}</div></div>
    <div class="kpi"><div class="lbl">Guides</div><div class="val" style="color:#15803d;">${adminOverview?.counts?.guides ?? 0}</div></div>
    <div class="kpi"><div class="lbl">Contrevenants</div><div class="val" style="color:#b45309;">${contrevenantsCount}</div></div>
    <div class="kpi"><div class="lbl">Alertes</div><div class="val" style="color:#b91c1c;">${adminOverview?.counts?.alerts ?? 0}</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Catégorie</th>
        <th style="text-align:right;">Chasseurs</th>
        <th style="text-align:right;">Permis</th>
        <th style="text-align:right;">Recettes (XOF)</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
      <tr class="tot">
        <td>TOTAL GÉNÉRAL</td>
        <td style="text-align:right;">${grandTotals.hunters.toLocaleString("fr-FR")}</td>
        <td style="text-align:right;">${grandTotals.permits.toLocaleString("fr-FR")}</td>
        <td style="text-align:right;">${grandTotals.amount.toLocaleString("fr-FR")} XOF</td>
      </tr>
    </tbody>
  </table>
  <script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 180); });<\/script>
</body>
</html>`);
    win.document.close();
  };

  // Élargir le conteneur parent (page-frame-inner) pour ce tableau de bord
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rootRef.current?.closest(".page-frame-inner");
    if (el) el.classList.add("page-frame-wide");
    return () => {
      if (el) el.classList.remove("page-frame-wide");
    };
  }, []);

  const campaignBannerNode = useMemo(() => {
    if (!activeCampaign) return null;
    const text = activeCampaign.isActive
      ? activeCampaign.notes || ""
      : activeCampaign.inactiveNotes || "";
    if (!text) return null;
    const diffDays = Math.max(0, differenceInDays(new Date(activeCampaign.endDate), new Date())).toString();
    const year = activeCampaign.year || "";
    const parts = text.split(/(\[ANNEE\]|\[COMPTEUR\])/g);

    return (
      <div
        className={`border px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium leading-relaxed ${
          activeCampaign.isActive
            ? "bg-emerald-50/80 border-emerald-200 text-emerald-900"
            : "bg-red-50 border-red-200 text-red-800"
        }`}
      >
        {parts.map((part: string, index: number) => {
          if (part === "[ANNEE]") {
            return (
              <span key={index} className="text-red-600 font-bold">
                {year}
              </span>
            );
          }
          if (part === "[COMPTEUR]") {
            return (
              <span key={index} className="text-red-600 font-bold">
                {diffDays}
              </span>
            );
          }
          return <span key={index}>{part}</span>;
        })}
      </div>
    );
  }, [activeCampaign]);

  return (
    <div ref={rootRef} className="flex flex-col w-full p-3 sm:p-5 space-y-4 sm:space-y-5">
      {campaignBannerNode}

      {/* Bandeau KPI unifié : Agents | Bloc fusionné (Coutumiers, Résidents, Touristes, Amodiataires, Guides) | Contrevenants | Alertes */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_2.6fr_1fr_1fr] divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80">
          <div className="flex flex-col items-center justify-center py-4 sm:py-5 px-3 text-center">
            <span className="text-xs sm:text-sm font-semibold text-slate-700">
              Agents du domaine :
            </span>
            <span className="mt-1.5 text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums">
              {loadingOverview ? "..." : adminOverview?.counts?.agents ?? 0}
            </span>
          </div>

          <div className="bg-emerald-50/75 border-y-2 border-emerald-700 px-3 sm:px-4 py-3.5 sm:py-4 flex items-center">
            <div className="w-full grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-1 divide-y sm:divide-y-0 sm:divide-x divide-emerald-200/80">
              {[
                { label: "Coutumiers", value: adminOverview?.counts?.coutumiers ?? 0 },
                { label: "Résidents", value: adminOverview?.counts?.residents ?? 0 },
                { label: "Touristes", value: adminOverview?.counts?.touristes ?? 0 },
                { label: "Amodiataires", value: adminOverview?.counts?.amodiataires ?? 0 },
                { label: "Guides", value: adminOverview?.counts?.guides ?? 0 },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex flex-col items-center justify-center pt-1.5 sm:pt-0 px-1.5 text-center"
                >
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-800 whitespace-nowrap">
                    {item.label} :
                  </span>
                  <span className="mt-1 text-xl sm:text-2xl font-extrabold text-emerald-700 tabular-nums">
                    {loadingOverview ? "..." : item.value}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col items-center justify-center py-4 sm:py-5 px-3 text-center">
            <span className="text-xs sm:text-sm font-semibold text-slate-700">
              Contrevenants :
            </span>
            <span className="mt-1.5 text-2xl sm:text-3xl font-extrabold text-amber-700 tabular-nums">
              {loadingContrevenants ? "..." : contrevenantsCount}
            </span>
          </div>

          <div className="flex flex-col items-center justify-center py-4 sm:py-5 px-3 text-center">
            <span className="text-xs sm:text-sm font-semibold text-slate-700">
              Alertes :
            </span>
            <span className="mt-1.5 text-2xl sm:text-3xl font-extrabold text-red-700 tabular-nums">
              {loadingOverview ? "..." : adminOverview?.counts?.alerts ?? 0}
            </span>
          </div>
        </div>
      </div>

      {/* Corps principal 2 colonnes : Répartition par catégories (gauche) + Recettes totales (droite) */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_380px] gap-4 sm:gap-5 items-start">
        {/* Colonne gauche : Répartition par catégories */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              Répartition par catégories
            </h2>
            <div className="flex items-center gap-2">
              <label htmlFor="region" className="text-xs sm:text-sm text-slate-600 font-medium">
                Région :
              </label>
              <select
                id="region"
                className="border border-slate-300 rounded-md px-2.5 py-1.5 text-xs sm:text-sm bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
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
            </div>
          </div>

          {selectedRegion && (kpiTaxesAmount > 0 || kpiTaxesCount > 0) && (
            <div className="px-4 sm:px-5 py-2 bg-slate-50/70 border-b border-slate-100 text-xs text-slate-600">
              Taxes d&apos;abattage ({selectedRegion}) :{" "}
              <span className="font-semibold text-slate-900">
                {kpiTaxesAmount.toLocaleString("fr-FR")} XOF
              </span>{" "}
              ({Number(kpiTaxesCount)} taxes)
            </div>
          )}

          {loadingBreakdown ? (
            <div className="px-5 py-8 text-sm text-slate-500">Chargement de la répartition...</div>
          ) : visibleSections.length === 0 ? (
            <div className="px-5 py-8 text-sm text-slate-500 text-center">
              Aucune recette enregistrée pour ce périmètre.
            </div>
          ) : (
            <div>
              {visibleSections.map((section, idx) => (
                <CategoryRowItem
                  key={section.header}
                  section={section}
                  dotColor={
                    section.totals.amount > 0
                      ? CATEGORY_COLORS[idx % CATEGORY_COLORS.length]
                      : "#94a3b8"
                  }
                />
              ))}
            </div>
          )}

          <div className="px-4 sm:px-5 py-3.5 border-t border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            {zeroSections.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowZeroCategories((v) => !v)}
                className="text-slate-700 hover:text-emerald-700 underline underline-offset-2 font-medium transition-colors"
              >
                {showZeroCategories
                  ? `Masquer les catégories sans recette (${zeroSections.length})`
                  : `Afficher / masquer les catégories sans recette (${zeroSections.length})`}
              </button>
            ) : (
              <span className="text-slate-400">Toutes les catégories ont des recettes</span>
            )}
            <span className="font-semibold text-slate-800 whitespace-nowrap">
              Total : {grandTotals.hunters.toLocaleString("fr-FR")} chasseurs -{" "}
              {grandTotals.permits.toLocaleString("fr-FR")} permis
            </span>
          </div>
        </div>

        {/* Colonne droite : Recettes totales */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-5 space-y-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">Recettes totales</h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              {selectedRegion
                ? `Périmètre : ${selectedRegion}`
                : activeCampaign?.year
                  ? `Campagne cynégétique ${activeCampaign.year}`
                  : "Campagne cynégétique en cours"}
            </p>
          </div>

          <div className="text-center py-1">
            <div className="text-3xl sm:text-[34px] font-extrabold text-emerald-700 tracking-tight tabular-nums">
              {grandTotals.amount.toLocaleString("fr-FR")} XOF
            </div>
          </div>

          {/* Barre horizontale proportionnelle */}
          <div className="w-full h-6 rounded-full bg-slate-100 overflow-hidden flex">
            {revenueSlices.length > 0 ? (
              revenueSlices.map((slice) => (
                <div
                  key={slice.header}
                  style={{
                    width: `${Math.max(slice.exactPct, 3)}%`,
                    backgroundColor: slice.color,
                  }}
                  title={`${slice.label} : ${slice.pct}% (${slice.amount.toLocaleString("fr-FR")} XOF)`}
                  className="h-full flex items-center justify-center text-[11px] font-bold text-white px-1 overflow-hidden whitespace-nowrap"
                >
                  {slice.pct >= 4 ? `${slice.pct}%` : ""}
                </div>
              ))
            ) : (
              <div className="w-full h-full flex items-center justify-center text-[11px] text-slate-400">
                0%
              </div>
            )}
          </div>

          {/* Légende des postes de recettes */}
          {revenueSlices.length > 0 && (
            <div className="space-y-2 pt-1">
              {revenueSlices.map((slice) => (
                <div key={slice.header} className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: slice.color }}
                      aria-hidden
                    />
                    <span className="text-slate-700 font-medium truncate">
                      {slice.label} ({slice.pct}%)
                    </span>
                  </div>
                  <span className="font-bold text-slate-900 whitespace-nowrap">
                    {slice.amount.toLocaleString("fr-FR")} XOF
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Bouton Exporter le rapport (PDF / Excel) */}
          {showExportCsv && (
            <div ref={exportMenuRef} className="relative pt-1">
              <button
                type="button"
                disabled={!canExportCsv}
                onClick={() => setExportMenuOpen((v) => !v)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#166534] hover:bg-[#14532d] active:scale-[0.99] text-white font-semibold text-sm py-2.5 px-4 shadow-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                title={!canExportCsv ? "Export désactivé par l'administrateur" : "Exporter le rapport"}
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>Exporter le rapport (PDF / Excel)</span>
              </button>

              {exportMenuOpen && (
                <div className="absolute left-0 right-0 bottom-full mb-2 rounded-lg border border-slate-200 bg-white shadow-lg overflow-hidden z-20">
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-medium text-slate-800 hover:bg-emerald-50 hover:text-emerald-800 transition-colors text-left"
                  >
                    <Printer className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Exporter en PDF (Impression)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-medium text-slate-800 hover:bg-emerald-50 hover:text-emerald-800 transition-colors text-left border-t border-slate-100"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Exporter en Excel (.csv)</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AdminDashboard;
