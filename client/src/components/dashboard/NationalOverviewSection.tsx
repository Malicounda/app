import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  PressureCrossAnalysisTab,
  type CampaignOption,
  type PressureHarvestInputRow,
} from "@/components/dashboard/PressureCrossAnalysisTab";
import {
  RevenueHierarchyBreakdown,
  type ArchiveRevenueLine,
  type RevenueBreakdownCampaign,
} from "@/components/dashboard/RevenueHierarchyBreakdown";
import AmodiatairesAnalyticsTab from "@/components/dashboard/AmodiatairesAnalyticsTab";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest } from "@/lib/api";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  CalendarRange,
  Compass,
  Crosshair,
  Folder,
  MapPin,
  TrendingDown,
  TrendingUp,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Link } from "wouter";

interface TrendPoint {
  key: string;
  label: string;
  campaignLabel?: string;
  year: number;
  source?: "live" | "archive";
  huntersTouristes?: number | null;
  huntersResidentsCoutumiers?: number | null;
  huntersCount: number | null;
  permitsCount: number | null;
  permitsResident: number | null;
  permitsCoutumier: number | null;
  permitsTouriste: number | null;
  permitRevenue: number | null;
  permitPetiteChasseRevenue?: number | null;
  permitGibierEauRevenue?: number | null;
  permitGrandeChasseRevenue?: number | null;
  taxRevenue: number | null;
  amodiationRevenue: number | null;
  licenceAmodiationRevenue?: number | null;
  taxeAmodiationRevenue?: number | null;
  autresRedevancesRevenue?: number | null;
  infractionRevenue: number | null;
  otherRevenue?: number | null;
  revenueLines?: ArchiveRevenueLine[];
  totalRevenue: number | null;
  prelevementsCount: number | null;
  prelevCanards?: number | null;
  prelevColumbides?: number | null;
  prelevFrancolins?: number | null;
  prelevGangas?: number | null;
  prelevPhacocheres?: number | null;
  prelevPintades?: number | null;
  falemeQuota?: number | null;
  falemeExecute?: number | null;
  falemeTauxPct?: number | null;
  taxesCount: number;
  infractionsCount: number;
  alertsCount: number;
  // Champ dérivé localement pour le filtre Petite chasse
  prelevPetiteChasseTotal?: number | null;
}

interface OverviewTrendsResponse {
  currentYear: number;
  archivesCount?: number;
  yearly: TrendPoint[];
  monthly: TrendPoint[];
  tactical: {
    huntersTotal: number;
    huntersWithPermit: number;
    permitCoveragePct: number;
    permitsTotal: number;
    avgRevenuePerPermit: number;
    touristePermitsCount: number;
    touristePermitsPct: number;
    touristeRevenue: number;
    touristeRevenuePct: number;
    totalRevenue: number;
    totalPrelevements: number;
    topRevenueRegion: { name: string; amount: number; sharePct: number } | null;
    topPressureRegion: { name: string; count: number; sharePct: number } | null;
    topSpecies: { name: string; count: number; sharePct: number } | null;
  };
}

type TrendAxis = "revenues" | "hunters" | "permits" | "prelevements" | "faleme" | "pression" | "amodiataires";
type Granularity = "yearly" | "monthly";
type YearSpan = "5" | "10" | "20" | "30" | "all" | "custom";
type PrelevMode = "total" | "families";
type RevenueMode = "total" | "streams" | "permits_detail" | "amodiation_detail";
type PrelevCategory = "all" | "petite_chasse" | "gibier_eau" | "grande_chasse";

function formatXof(val: number): string {
  return `${Math.round(val || 0).toLocaleString("fr-FR")} XOF`;
}

function formatMillionsShort(val: number): string {
  if (Math.abs(val) >= 1_000_000) {
    const m = val / 1_000_000;
    return `${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)} M`;
  }
  if (Math.abs(val) >= 1_000) return `${Math.round(val / 1_000)} k`;
  return String(Math.round(val));
}

function formatCompact(val: number): string {
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (Math.abs(val) >= 1_000) return `${Math.round(val / 1_000)}k`;
  return String(Math.round(val));
}

function computeSeriesSummary(points: Array<{ label: string; value: number | null | undefined }>) {
  const valid = points.filter(
    (p): p is { label: string; value: number } =>
      typeof p.value === "number" && Number.isFinite(p.value)
  );
  if (valid.length === 0) return null;
  const n = valid.length;
  const sum = valid.reduce((acc, p) => acc + p.value, 0);
  const mean = sum / n;
  const variance =
    n > 1 ? valid.reduce((acc, p) => acc + Math.pow(p.value - mean, 2), 0) / (n - 1) : 0;
  const stdDev = Math.sqrt(variance);
  const cvPct = mean > 0 ? Math.round((stdDev / mean) * 1000) / 10 : 0;
  let maxPt = valid[0];
  let minPt = valid[0];
  for (const p of valid) {
    if (p.value > maxPt.value) maxPt = p;
    if (p.value < minPt.value) minPt = p;
  }
  return { count: n, sum, mean, stdDev, cvPct, maxPt, minPt };
}

export function NationalOverviewSection({ regionScope }: { regionScope?: string | null }) {
  const { user } = useAuth();
  const isAdminUser = user?.role === "admin";

  const [axis, setAxis] = useState<TrendAxis>("revenues");
  const [granularity, setGranularity] = useState<Granularity>("yearly");
  const [yearSpan, setYearSpan] = useState<YearSpan>("all");
  const [customFromYear, setCustomFromYear] = useState<number | null>(null);
  const [customToYear, setCustomToYear] = useState<number | null>(null);
  const [rangeMenuOpen, setRangeMenuOpen] = useState(false);
  const rangeMenuRef = useRef<HTMLDivElement | null>(null);
  const [revenueMode, setRevenueMode] = useState<RevenueMode>("total");
  const [prelevMode, setPrelevMode] = useState<PrelevMode>("total");
  const [prelevCategory, setPrelevCategory] = useState<PrelevCategory>("all");
  const [hiddenSeries, setHiddenSeries] = useState<string[]>([]);
  const [selectedPressureCampaign, setSelectedPressureCampaign] = useState<string>("all_archived");
  const [selectedRevCampaignKey, setSelectedRevCampaignKey] = useState<string>("");
  const [liveModalOpen, setLiveModalOpen] = useState(false);
  const hasAutoInitRef = useRef(false);

  const { data: pressureData, isLoading: pressureLoading } = useQuery<{
    archivedYears: Array<{ year: number; campaignLabel: string; total: number }>;
    archivedRows: Array<{
      year: number;
      campaignLabel: string;
      region: string;
      speciesName: string;
      category: "petite_chasse" | "gibier_eau" | "grande_chasse";
      quantity: number;
      source: "archive";
    }>;
    liveRows: Array<{
      year: number;
      campaignLabel: string;
      region: string;
      speciesName: string;
      category: "petite_chasse" | "gibier_eau" | "grande_chasse";
      quantity: number;
      source: "live";
    }>;
    hasArchivedPressure: boolean;
  } | null>({
    queryKey: ["/api/archives/chasse/pressure", regionScope || "all"],
    queryFn: async () => {
      const qs = regionScope ? `?region=${encodeURIComponent(regionScope)}` : "";
      const resp = await apiRequest<any>("GET", `/api/archives/chasse/pressure${qs}`);
      if (!(resp as any)?.ok) return null;
      return (resp as any).data || null;
    },
    enabled: axis === "pression",
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });

  // Options de campagnes pour le tableau croisé dynamique Pression cynégétique (Historique + Live)
  const pressureCampaignOptions = useMemo<CampaignOption[]>(() => {
    const opts: CampaignOption[] = [];
    const years = [...(pressureData?.archivedYears || [])].sort((a, b) => a.year - b.year);
    if (years.length > 1) {
      opts.push({ id: "all_archived", label: `Cumul archives (${years.length} camp.)` });
    }
    for (const y of years) {
      opts.push({ id: `year_${y.year}`, label: y.campaignLabel });
    }
    if ((pressureData?.liveRows?.length ?? 0) > 0) {
      opts.push({ id: "live", label: "Campagne live" });
    }
    return opts;
  }, [pressureData]);

  // Sélection par défaut intelligente dès le chargement
  useEffect(() => {
    if (!pressureData || pressureCampaignOptions.length === 0) return;
    if (!pressureCampaignOptions.some((o) => o.id === selectedPressureCampaign)) {
      setSelectedPressureCampaign(pressureCampaignOptions[0].id);
    }
  }, [pressureData, pressureCampaignOptions, selectedPressureCampaign]);

  const pressureTabRows = useMemo<PressureHarvestInputRow[]>(() => {
    if (!pressureData) return [];
    let src: Array<{
      region: string;
      speciesName: string;
      category: "petite_chasse" | "gibier_eau" | "grande_chasse";
      quantity: number;
    }> = [];
    if (selectedPressureCampaign === "live") {
      src = pressureData.liveRows || [];
    } else if (selectedPressureCampaign.startsWith("year_")) {
      const targetYear = Number(selectedPressureCampaign.slice(5));
      src = (pressureData.archivedRows || []).filter((r) => r.year === targetYear);
    } else {
      src =
        (pressureData.archivedRows?.length ?? 0) > 0
          ? pressureData.archivedRows
          : pressureData.liveRows || [];
    }
    return src.map((r) => ({
      regionKey: r.region.toLowerCase(),
      regionLabel: r.region,
      speciesName: r.speciesName,
      categoryKey: r.category,
      categoryLabel:
        r.category === "gibier_eau"
          ? "Gibier d'eau"
          : r.category === "grande_chasse"
          ? "Grande chasse"
          : "Petite chasse",
      count: r.quantity,
    }));
  }, [pressureData, selectedPressureCampaign]);

  const { data, isLoading } = useQuery<OverviewTrendsResponse | null>({
    queryKey: ["/api/stats/national/overview-trends", regionScope || "all"],
    queryFn: async () => {
      const qs = regionScope ? `?region=${encodeURIComponent(regionScope)}` : "";
      const resp = await apiRequest<OverviewTrendsResponse>(
        "GET",
        `/api/stats/national/overview-trends${qs}`
      );
      if (!(resp as any)?.ok) return null;
      return ((resp as any).data || null) as OverviewTrendsResponse | null;
    },
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
    staleTime: 15_000,
  });

  useEffect(() => {
    if (!data || hasAutoInitRef.current) return;
    hasAutoInitRef.current = true;
    if ((data.archivesCount ?? 0) > 0 || (data.yearly?.length ?? 0) >= 2) {
      setGranularity("yearly");
    } else {
      setGranularity("monthly");
    }
  }, [data]);

  // Réinitialiser les séries masquées quand l'axe ou la catégorie change
  useEffect(() => {
    setHiddenSeries([]);
  }, [axis, revenueMode, prelevCategory, prelevMode, granularity]);

  const toggleSeriesKey = (dataKey: string) => {
    setHiddenSeries((prev) =>
      prev.includes(dataKey) ? prev.filter((k) => k !== dataKey) : [...prev, dataKey]
    );
  };

  const handleLegendClick = (entry: any) => {
    const key = entry?.dataKey;
    if (typeof key === "string" && key) {
      toggleSeriesKey(key);
    }
  };

  const legendFormatter = (value: any, entry: any) => {
    const isHidden = entry?.dataKey && hiddenSeries.includes(String(entry.dataKey));
    return (
      <span
        className={`cursor-pointer select-none ${
          isHidden ? "line-through text-slate-400 font-normal" : "text-slate-950 font-semibold"
        }`}
        title="Cliquer pour masquer ou isoler cette courbe"
      >
        {value}
      </span>
    );
  };

  const availableYears = useMemo<number[]>(() => {
    const yrs = (data?.yearly || [])
      .map((p) => Number(p.year))
      .filter((y) => Number.isFinite(y));
    return Array.from(new Set(yrs)).sort((a, b) => a - b);
  }, [data?.yearly]);

  const dynamicYearSpanButtons = useMemo<Array<{ id: YearSpan; label: string }>>(() => {
    const total = availableYears.length;
    const btns: Array<{ id: YearSpan; label: string }> = [
      { id: "5", label: "5 ans" },
      { id: "10", label: "10 ans" },
    ];
    if (total >= 15) btns.push({ id: "20", label: "20 ans" });
    if (total >= 25) btns.push({ id: "30", label: "30 ans" });
    btns.push({ id: "all", label: "Tout" });
    return btns;
  }, [availableYears.length]);

  useEffect(() => {
    if (!rangeMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (rangeMenuRef.current && !rangeMenuRef.current.contains(e.target as Node)) {
        setRangeMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRangeMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [rangeMenuOpen]);

  const openCustomRangeMenu = () => {
    if (availableYears.length > 0) {
      if (customFromYear === null || !availableYears.includes(customFromYear)) {
        setCustomFromYear(availableYears[0]);
      }
      if (customToYear === null || !availableYears.includes(customToYear)) {
        setCustomToYear(availableYears[availableYears.length - 1]);
      }
    }
    setRangeMenuOpen((prev) => !prev);
  };

  const rawSeries = useMemo<TrendPoint[]>(() => {
    if (!data) return [];
    const base = granularity === "monthly" ? data.monthly || [] : data.yearly || [];
    let sliced = base;
    if (granularity === "yearly") {
      if (yearSpan === "custom" && customFromYear !== null && customToYear !== null) {
        const minY = Math.min(customFromYear, customToYear);
        const maxY = Math.max(customFromYear, customToYear);
        sliced = base.filter((p) => p.year >= minY && p.year <= maxY);
      } else if (yearSpan !== "all" && yearSpan !== "custom") {
        sliced = base.slice(-Number(yearSpan));
      }
    }
    return sliced.map((p) => {
      const petiteVals = [
        p.prelevColumbides,
        p.prelevFrancolins,
        p.prelevGangas,
        p.prelevPintades,
        p.prelevPhacocheres,
      ];
      const hasPetite = petiteVals.some((v) => typeof v === "number" && Number.isFinite(v));
      const prelevPetiteChasseTotal = hasPetite
        ? petiteVals.reduce<number>((sum, v) => sum + (v ?? 0), 0)
        : null;
      return { ...p, prelevPetiteChasseTotal };
    });
  }, [data, granularity, yearSpan, customFromYear, customToYear]);

  const chartSeries = useMemo<TrendPoint[]>(() => {
    if (granularity === "monthly") return rawSeries;
    return rawSeries.filter((p) => {
      if (axis === "revenues") {
        if (revenueMode === "streams") {
          return (
            p.permitRevenue !== null ||
            p.taxRevenue !== null ||
            p.amodiationRevenue !== null ||
            p.infractionRevenue !== null
          );
        }
        if (revenueMode === "permits_detail") {
          return (
            (p.permitPetiteChasseRevenue !== null && p.permitPetiteChasseRevenue !== undefined) ||
            (p.permitGibierEauRevenue !== null && p.permitGibierEauRevenue !== undefined) ||
            (p.permitGrandeChasseRevenue !== null && p.permitGrandeChasseRevenue !== undefined)
          );
        }
        if (revenueMode === "amodiation_detail") {
          return (
            (p.licenceAmodiationRevenue !== null && p.licenceAmodiationRevenue !== undefined) ||
            (p.taxeAmodiationRevenue !== null && p.taxeAmodiationRevenue !== undefined) ||
            (p.autresRedevancesRevenue !== null && p.autresRedevancesRevenue !== undefined)
          );
        }
        return p.totalRevenue !== null && p.totalRevenue !== undefined;
      }
      if (axis === "hunters") return p.huntersCount !== null && p.huntersCount !== undefined;
      if (axis === "permits") return p.permitsCount !== null && p.permitsCount !== undefined;
      if (axis === "prelevements") {
        if (prelevCategory === "grande_chasse") {
          return p.falemeQuota !== null && p.falemeQuota !== undefined;
        }
        if (prelevCategory === "gibier_eau") {
          return p.prelevCanards !== null && p.prelevCanards !== undefined;
        }
        if (prelevCategory === "petite_chasse") {
          return p.prelevPetiteChasseTotal !== null && p.prelevPetiteChasseTotal !== undefined;
        }
        return p.prelevementsCount !== null && p.prelevementsCount !== undefined;
      }
      if (axis === "faleme") return p.falemeQuota !== null && p.falemeQuota !== undefined;
      return true;
    });
  }, [rawSeries, granularity, axis, revenueMode, prelevCategory]);

  const primaryExtractor = (p: TrendPoint): number | null | undefined => {
    if (axis === "revenues") return p.totalRevenue;
    if (axis === "hunters") return p.huntersCount;
    if (axis === "permits") return p.permitsCount;
    if (axis === "prelevements") {
      if (granularity === "yearly") {
        if (prelevCategory === "petite_chasse") return p.prelevPetiteChasseTotal;
        if (prelevCategory === "gibier_eau") return p.prelevCanards;
        if (prelevCategory === "grande_chasse") return p.falemeExecute;
      }
      return p.prelevementsCount;
    }
    return p.falemeExecute;
  };

  const statsSummary = useMemo(() => {
    return computeSeriesSummary(
      chartSeries.map((p) => ({ label: p.label, value: primaryExtractor(p) }))
    );
  }, [chartSeries, axis, prelevCategory, granularity]);

  // Corrélation Prélèvements / Permis (pression réelle par permis délivré)
  const pressurePerPermit = useMemo(() => {
    if (axis !== "prelevements") return null;
    const ratios = chartSeries
      .map((p) => {
        const prelev = primaryExtractor(p);
        const permits = p.permitsCount;
        if (
          typeof prelev === "number" &&
          typeof permits === "number" &&
          Number.isFinite(prelev) &&
          Number.isFinite(permits) &&
          permits > 0
        ) {
          return { label: p.label, ratio: prelev / permits };
        }
        return null;
      })
      .filter((x): x is { label: string; ratio: number } => x !== null);
    if (ratios.length === 0) return null;
    const avg = ratios.reduce((sum, x) => sum + x.ratio, 0) / ratios.length;
    const latest = ratios[ratios.length - 1];
    return {
      avg: Math.round(avg * 10) / 10,
      latest: Math.round(latest.ratio * 10) / 10,
      latestLabel: latest.label,
    };
  }, [chartSeries, axis, prelevCategory, granularity]);

  const falemeRateAvg = useMemo(() => {
    if (axis !== "faleme" && !(axis === "prelevements" && prelevCategory === "grande_chasse")) {
      return null;
    }
    const rates = chartSeries
      .map((p) => p.falemeTauxPct)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    if (rates.length === 0) return null;
    return Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10;
  }, [chartSeries, axis, prelevCategory]);

  const variationInfo = useMemo(() => {
    const valid = chartSeries.filter((p) => {
      const v = primaryExtractor(p);
      return typeof v === "number" && Number.isFinite(v) && v > 0;
    });
    if (valid.length < 2) return null;
    const prev = primaryExtractor(valid[valid.length - 2]) as number;
    const curr = primaryExtractor(valid[valid.length - 1]) as number;
    if (prev <= 0) return null;
    const pct = Math.round(((curr - prev) / prev) * 1000) / 10;
    return {
      pct,
      fromLabel: valid[valid.length - 2].label,
      toLabel: valid[valid.length - 1].label,
    };
  }, [chartSeries, axis, prelevCategory, granularity]);

  const formatMetricVal = (val: number) => {
    if (axis === "revenues") return formatXof(val);
    if (axis === "faleme" || (axis === "prelevements" && prelevCategory === "grande_chasse")) {
      return `${Math.round(val).toLocaleString("fr-FR")} pièces`;
    }
    return Math.round(val).toLocaleString("fr-FR");
  };

  const axisSubtitle = (() => {
    if (axis === "revenues") {
      if (revenueMode === "streams") {
        return "Grands titres des recettes : Amodiation et Redevances, Permis de chasse, Taxes d'abattage et Contentieux (cliquer sur la légende pour isoler)";
      }
      if (revenueMode === "permits_detail") {
        return "Sous-titres Permis de chasse : Petite chasse, Gibier d'eau et Grande chasse (FCFA)";
      }
      if (revenueMode === "amodiation_detail") {
        return "Sous-titres Amodiation et Redevances : Taxe d'amodiation, Licence d'amodiation et Autres redevances (FCFA)";
      }
      return "Recettes annuelles encaissées (FCFA / XOF) avec ligne de moyenne historique";
    }
    if (axis === "hunters") return "Évolution des chasseurs enregistrés (cliquer sur la légende pour isoler une courbe)";
    if (axis === "permits") return "Évolution des permis délivrés par catégorie (cliquer sur la légende pour isoler)";
    if (axis === "prelevements") {
      if (granularity === "yearly" && prelevCategory === "gibier_eau") {
        return "Gibier d'eau (Canards / Anatidés) - axe recalibré automatiquement avec moyenne historique";
      }
      if (granularity === "yearly" && prelevCategory === "grande_chasse") {
        return "Grande chasse (ZIC de la Falémé) - Quota attribué vs Prélèvements exécutés";
      }
      if (granularity === "yearly" && prelevCategory === "petite_chasse") {
        return prelevMode === "families"
          ? "Petite chasse par famille (cliquer sur une famille dans la légende pour recalibrer l'axe)"
          : "Volume global Petite chasse (Columbidés, Francolins, Gangas, Pintades, Phacochères)";
      }
      return prelevMode === "families"
        ? "Prélèvements par grande famille (cliquer sur la légende pour masquer/isoler une courbe)"
        : "Volume global des prélèvements de gibier avec moyenne historique et ratio par permis";
    }
    if (axis === "faleme") {
      return "Suivi des plans de tir par zone : Quota annuel attribué vs Prélèvements exécutés";
    }
    if (axis === "amodiataires") {
      return "Évolution pluriannuelle et classement des zones amodiées (chasseurs accueillis, redevances directes et contribution totale)";
    }
    return "Tableau croisé dynamique Régions × Espèces basé sur l'historique archivé DEFCCS et la campagne live";
  })();

  const hasArchiveData = (data?.archivesCount ?? 0) > 0;
  const hasRevenueStreamsData = rawSeries.some(
    (p) =>
      p.permitRevenue !== null ||
      p.taxRevenue !== null ||
      p.amodiationRevenue !== null ||
      p.infractionRevenue !== null
  );
  const hasPermitSubStreamsData = rawSeries.some(
    (p) =>
      (p.permitPetiteChasseRevenue !== null && p.permitPetiteChasseRevenue !== undefined) ||
      (p.permitGibierEauRevenue !== null && p.permitGibierEauRevenue !== undefined) ||
      (p.permitGrandeChasseRevenue !== null && p.permitGrandeChasseRevenue !== undefined)
  );
  const hasAmodSubStreamsData = rawSeries.some(
    (p) =>
      (p.licenceAmodiationRevenue !== null && p.licenceAmodiationRevenue !== undefined) ||
      (p.taxeAmodiationRevenue !== null && p.taxeAmodiationRevenue !== undefined) ||
      (p.autresRedevancesRevenue !== null && p.autresRedevancesRevenue !== undefined)
  );

  const hasOtherRevenueData = rawSeries.some(
    (p) => typeof p.otherRevenue === "number" && p.otherRevenue > 0
  );

  // Campagnes détaillées disponibles pour le tableau hiérarchique Grands titres / Sous-titres
  const detailedRevenuePoints = useMemo<RevenueBreakdownCampaign[]>(() => {
    if (granularity === "monthly") {
      const sumField = (getter: (p: TrendPoint) => number | null | undefined) =>
        rawSeries.reduce((acc, p) => acc + (Number(getter(p) ?? 0) || 0), 0);
      return [
        {
          key: `live_${data?.currentYear || new Date().getFullYear()}`,
          label: `Campagne live (${data?.currentYear || new Date().getFullYear()})`,
          permitRevenue: sumField((p) => p.permitRevenue),
          permitPetiteChasseRevenue: sumField((p) => p.permitPetiteChasseRevenue),
          permitGibierEauRevenue: sumField((p) => p.permitGibierEauRevenue),
          permitGrandeChasseRevenue: sumField((p) => p.permitGrandeChasseRevenue),
          taxRevenue: sumField((p) => p.taxRevenue),
          amodiationRevenue: sumField((p) => p.amodiationRevenue),
          licenceAmodiationRevenue: sumField((p) => p.licenceAmodiationRevenue),
          taxeAmodiationRevenue: sumField((p) => p.taxeAmodiationRevenue),
          autresRedevancesRevenue: sumField((p) => p.autresRedevancesRevenue),
          infractionRevenue: sumField((p) => p.infractionRevenue),
          otherRevenue: sumField((p) => p.otherRevenue),
          revenueLines: [],
        },
      ];
    }
    return rawSeries
      .filter(
        (p) =>
          p.permitRevenue !== null ||
          p.taxRevenue !== null ||
          p.amodiationRevenue !== null ||
          p.infractionRevenue !== null ||
          (p.revenueLines && p.revenueLines.length > 0)
      )
      .sort((a, b) => a.year - b.year)
      .map((p) => ({
        key: p.key,
        label: p.campaignLabel || p.label,
        permitRevenue: p.permitRevenue ?? 0,
        permitPetiteChasseRevenue: p.permitPetiteChasseRevenue ?? null,
        permitGibierEauRevenue: p.permitGibierEauRevenue ?? null,
        permitGrandeChasseRevenue: p.permitGrandeChasseRevenue ?? null,
        taxRevenue: p.taxRevenue ?? 0,
        amodiationRevenue: p.amodiationRevenue ?? 0,
        licenceAmodiationRevenue: p.licenceAmodiationRevenue ?? null,
        taxeAmodiationRevenue: p.taxeAmodiationRevenue ?? null,
        autresRedevancesRevenue: p.autresRedevancesRevenue ?? null,
        infractionRevenue: p.infractionRevenue ?? 0,
        otherRevenue: p.otherRevenue ?? 0,
        revenueLines: p.revenueLines || [],
      }));
  }, [rawSeries, granularity, data?.currentYear]);
  const hasFamiliesData = rawSeries.some(
    (p) => p.prelevColumbides !== null && p.prelevColumbides !== undefined
  );
  const tactical = data?.tactical;

  const hasShootingPlanSeriesData = rawSeries.some(
    (p) => p.falemeQuota !== null && p.falemeQuota !== undefined
  );

  const availableAxes: Array<{ id: TrendAxis; label: string }> = [
    { id: "revenues", label: "Recettes (FCFA)" },
    { id: "hunters", label: "Chasseurs" },
    { id: "permits", label: "Permis délivrés" },
    { id: "prelevements", label: "Prélèvements" },
    ...(granularity === "yearly" && (!regionScope || hasShootingPlanSeriesData)
      ? [{ id: "faleme" as TrendAxis, label: "Plans de tir" }]
      : []),
    { id: "pression", label: "Suivi cynégétique" },
    { id: "amodiataires", label: "Zones Amodiées" },
  ];

  useEffect(() => {
    if (granularity === "monthly" && axis === "faleme") {
      setAxis("revenues");
    }
  }, [granularity, axis]);

  const activePillCls = "bg-emerald-100 text-emerald-950 border-emerald-300";
  const inactivePillCls = "bg-white text-slate-900 border-slate-300 hover:bg-slate-50";

  return (
    <div className="space-y-4 text-slate-950">
      {/* Courbes analytiques pluriannuelles & Suivi cynégétique (Archives DEFCCS + Campagne live) */}
      <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
        <CardHeader className="pb-3 pt-4 px-4 sm:px-5 border-b border-slate-200 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-sm sm:text-base font-bold text-slate-950">
                  {granularity === "yearly"
                    ? "Évolution pluriannuelle de l'activité cynégétique"
                    : `Évolution mensuelle - Année ${data?.currentYear || new Date().getFullYear()}`}
                </CardTitle>
                {axis !== "pression" && axis !== "amodiataires" && variationInfo && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border tabular-nums ${
                      variationInfo.pct >= 0
                        ? "bg-emerald-50 text-emerald-950 border-emerald-300"
                        : "bg-rose-50 text-rose-950 border-rose-300"
                    }`}
                  >
                    {variationInfo.pct >= 0 ? (
                      <TrendingUp className="h-3 w-3" />
                    ) : (
                      <TrendingDown className="h-3 w-3" />
                    )}
                    {variationInfo.pct >= 0 ? "+" : ""}
                    {variationInfo.pct}% ({variationInfo.fromLabel} -&gt; {variationInfo.toLabel})
                  </span>
                )}
              </div>
              <p className="text-xs font-medium text-slate-700">{axisSubtitle}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setGranularity("yearly")}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border ${
                    granularity === "yearly"
                      ? activePillCls
                      : "border-transparent text-slate-800 hover:text-slate-950"
                  }`}
                >
                  Pluriannuel
                </button>
                <button
                  type="button"
                  onClick={() => setGranularity("monthly")}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border ${
                    granularity === "monthly"
                      ? activePillCls
                      : "border-transparent text-slate-800 hover:text-slate-950"
                  }`}
                >
                  Mensuel ({data?.currentYear || new Date().getFullYear()})
                </button>
              </div>

              {granularity === "yearly" && (
                <div ref={rangeMenuRef} className="relative inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
                  {dynamicYearSpanButtons.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => {
                        setYearSpan(sp.id);
                        setRangeMenuOpen(false);
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border whitespace-nowrap ${
                        yearSpan === sp.id
                          ? activePillCls
                          : "border-transparent text-slate-800 hover:text-slate-950"
                      }`}
                    >
                      {sp.label}
                    </button>
                  ))}

                  {availableYears.length >= 2 && (
                    <button
                      type="button"
                      onClick={openCustomRangeMenu}
                      title="Choisir une période personnalisée (De - À)"
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border whitespace-nowrap ${
                        yearSpan === "custom"
                          ? activePillCls
                          : "border-transparent text-slate-800 hover:text-slate-950"
                      }`}
                    >
                      <CalendarRange className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {yearSpan === "custom" && customFromYear !== null && customToYear !== null
                          ? `${Math.min(customFromYear, customToYear)} - ${Math.max(customFromYear, customToYear)}`
                          : "Période"}
                      </span>
                    </button>
                  )}

                  {rangeMenuOpen && availableYears.length >= 2 && (
                    <div className="absolute right-0 top-full mt-1.5 z-50 w-[260px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white p-3 shadow-lg space-y-2.5">
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                        Plage personnalisée ({availableYears[0]} - {availableYears[availableYears.length - 1]})
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 text-[11px] font-semibold text-slate-700">
                          <span>De</span>
                          <select
                            value={customFromYear ?? availableYears[0]}
                            onChange={(e) => {
                              const nextFrom = Number(e.target.value);
                              setCustomFromYear(nextFrom);
                              if (customToYear !== null && nextFrom > customToYear) {
                                setCustomToYear(nextFrom);
                              }
                              setYearSpan("custom");
                            }}
                            className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                          >
                            {availableYears.map((yr) => (
                              <option key={`from-${yr}`} value={yr}>
                                {yr}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1 text-[11px] font-semibold text-slate-700">
                          <span>À</span>
                          <select
                            value={customToYear ?? availableYears[availableYears.length - 1]}
                            onChange={(e) => {
                              const nextTo = Number(e.target.value);
                              setCustomToYear(nextTo);
                              if (customFromYear !== null && nextTo < customFromYear) {
                                setCustomFromYear(nextTo);
                              }
                              setYearSpan("custom");
                            }}
                            className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                          >
                            {availableYears.map((yr) => (
                              <option key={`to-${yr}`} value={yr}>
                                {yr}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => {
                            setYearSpan("all");
                            setRangeMenuOpen(false);
                          }}
                          className="text-[11px] font-semibold text-slate-600 hover:text-slate-950"
                        >
                          Tout afficher
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (customFromYear === null) setCustomFromYear(availableYears[0]);
                            if (customToYear === null) {
                              setCustomToYear(availableYears[availableYears.length - 1]);
                            }
                            setYearSpan("custom");
                            setRangeMenuOpen(false);
                          }}
                          className="rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap"
                        >
                          Appliquer
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => setLiveModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-emerald-50 text-xs font-semibold text-slate-950 whitespace-nowrap"
              >
                <span
                  aria-hidden="true"
                  className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-emerald-600 bg-emerald-50/70 shrink-0"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-950" />
                </span>
                Campagne en live
              </button>

              {isAdminUser && !regionScope && (
                <Link
                  href="/archives"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-900 whitespace-nowrap"
                >
                  <Folder className="h-3.5 w-3.5 text-emerald-700 fill-emerald-100 shrink-0" />
                  Archives
                </Link>
              )}
            </div>
          </div>

          {/* Barre d'axes + filtres spécifiques Prélèvements (Catégorie de chasse + Total/Par famille) */}
          <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
            <div className="flex flex-wrap items-center gap-1.5">
              {availableAxes.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAxis(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    axis === tab.id ? activePillCls : inactivePillCls
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {axis === "revenues" && (hasRevenueStreamsData || granularity === "monthly") && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-slate-50 p-0.5">
                  <button
                    type="button"
                    onClick={() => setRevenueMode("total")}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border ${
                      revenueMode === "total"
                        ? activePillCls
                        : "border-transparent text-slate-800 hover:text-slate-950"
                    }`}
                  >
                    Total global
                  </button>
                  <button
                    type="button"
                    onClick={() => setRevenueMode("streams")}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border ${
                      revenueMode === "streams"
                        ? activePillCls
                        : "border-transparent text-slate-800 hover:text-slate-950"
                    }`}
                  >
                    Par flux
                  </button>
                  {(hasPermitSubStreamsData || granularity === "monthly") && (
                    <button
                      type="button"
                      onClick={() => setRevenueMode("permits_detail")}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border ${
                        revenueMode === "permits_detail"
                          ? activePillCls
                          : "border-transparent text-slate-800 hover:text-slate-950"
                      }`}
                    >
                      Détail Permis
                    </button>
                  )}
                  {(hasAmodSubStreamsData || granularity === "monthly") && (
                    <button
                      type="button"
                      onClick={() => setRevenueMode("amodiation_detail")}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border ${
                        revenueMode === "amodiation_detail"
                          ? activePillCls
                          : "border-transparent text-slate-800 hover:text-slate-950"
                      }`}
                    >
                      Détail Amodiation
                    </button>
                  )}
                </div>
                {revenueMode !== "total" && hiddenSeries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setHiddenSeries([])}
                    className="text-xs font-semibold text-emerald-900 hover:underline px-1.5"
                  >
                    Tout afficher
                  </button>
                )}
              </div>
            )}

            {axis === "prelevements" && granularity === "yearly" && hasFamiliesData && (
              <div className="flex flex-wrap items-center gap-2">
                {/* Filtre officiel par catégorie de chasse */}
                <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
                  {(
                    [
                      { id: "all", label: "Toutes" },
                      { id: "petite_chasse", label: "Petite chasse" },
                      { id: "gibier_eau", label: "Gibier d'eau" },
                      { id: "grande_chasse", label: "Grande chasse" },
                    ] as Array<{ id: PrelevCategory; label: string }>
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setPrelevCategory(cat.id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border ${
                        prelevCategory === cat.id
                          ? activePillCls
                          : "border-transparent text-slate-800 hover:text-slate-950"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>

                {(prelevCategory === "all" || prelevCategory === "petite_chasse") && (
                  <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
                    <button
                      type="button"
                      onClick={() => setPrelevMode("total")}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border ${
                        prelevMode === "total"
                          ? activePillCls
                          : "border-transparent text-slate-800 hover:text-slate-950"
                      }`}
                    >
                      Total global
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrelevMode("families")}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors border ${
                        prelevMode === "families"
                          ? activePillCls
                          : "border-transparent text-slate-800 hover:text-slate-950"
                      }`}
                    >
                      Par famille
                    </button>
                  </div>
                )}

                {hiddenSeries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setHiddenSeries([])}
                    className="text-xs font-semibold text-emerald-900 hover:underline px-1.5"
                  >
                    Tout afficher
                  </button>
                )}
              </div>
            )}

            {axis !== "prelevements" && axis !== "revenues" && hiddenSeries.length > 0 && (
              <button
                type="button"
                onClick={() => setHiddenSeries([])}
                className="text-xs font-semibold text-emerald-900 hover:underline px-1.5"
              >
                Tout afficher
              </button>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-5">
          {axis === "amodiataires" ? (
            <AmodiatairesAnalyticsTab regionScope={regionScope} />
          ) : axis === "pression" ? (
            <PressureCrossAnalysisTab
              embedded
              rows={pressureTabRows}
              isLoading={pressureLoading}
              campaignOptions={pressureCampaignOptions}
              selectedCampaign={selectedPressureCampaign}
              onCampaignChange={setSelectedPressureCampaign}
            />
          ) : isLoading && chartSeries.length === 0 ? (
            <div className="h-[340px] flex items-center justify-center text-sm font-medium text-slate-700">
              Chargement des séries analytiques...
            </div>
          ) : chartSeries.length === 0 ? (
            <div className="h-[300px] flex flex-col items-center justify-center gap-2 text-center px-4">
              <p className="text-sm font-semibold text-slate-900">
                Aucune série disponible pour cet axe.
              </p>
              {isAdminUser && !hasArchiveData && !regionScope && (
                <Link
                  href="/archives"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-100 text-emerald-950 border border-emerald-300 text-xs font-semibold hover:bg-emerald-200"
                >
                  <Folder className="h-3.5 w-3.5 text-emerald-700 fill-emerald-100 shrink-0" />
                  Importer l'historique pluriannuel (Archives)
                </Link>
              )}
            </div>
          ) : (
            <div className="h-[340px] sm:h-[370px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                {axis === "revenues" ? (
                  <LineChart data={chartSeries} margin={{ top: 14, right: 24, left: 6, bottom: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 600 }}
                      axisLine={{ stroke: "#94a3b8" }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={formatMillionsShort}
                      width={56}
                    />
                    <Tooltip
                      formatter={(val: any, name: any): [string, string] => [
                        formatXof(Number(val || 0)),
                        String(name ?? ""),
                      ]}
                      labelFormatter={(lbl: any, payload: any) => {
                        const pt = payload?.[0]?.payload as TrendPoint | undefined;
                        if (granularity === "yearly" && pt?.campaignLabel) {
                          return `Campagne ${pt.campaignLabel} (${lbl})`;
                        }
                        return String(lbl);
                      }}
                      contentStyle={{
                        borderRadius: 8,
                        borderColor: "#cbd5e1",
                        fontSize: 12,
                        color: "#0f172a",
                        backgroundColor: "#ffffff",
                      }}
                    />
                    <Legend
                      onClick={revenueMode !== "total" ? handleLegendClick : undefined}
                      formatter={revenueMode !== "total" ? legendFormatter : undefined}
                      wrapperStyle={{ fontSize: 12, color: "#0f172a", fontWeight: 600 }}
                    />
                    {revenueMode === "total" ? (
                      <>
                        {statsSummary && statsSummary.mean > 0 && (
                          <ReferenceLine
                            y={Math.round(statsSummary.mean)}
                            stroke="#64748b"
                            strokeDasharray="5 4"
                            strokeWidth={1.5}
                            label={{
                              value: `Moy. ${formatMillionsShort(statsSummary.mean)}`,
                              position: "insideTopRight",
                              fill: "#334155",
                              fontSize: 11,
                              fontWeight: 600,
                            }}
                          />
                        )}
                        <Line
                          type="monotone"
                          dataKey="totalRevenue"
                          name="Recettes encaissées (FCFA)"
                          stroke="#047857"
                          strokeWidth={2.75}
                          dot={{ r: 4, fill: "#ffffff", stroke: "#047857", strokeWidth: 2.25 }}
                          activeDot={{ r: 6, fill: "#047857", stroke: "#ffffff", strokeWidth: 2 }}
                          connectNulls={false}
                        />
                      </>
                    ) : revenueMode === "permits_detail" ? (
                      <>
                        <Line
                          type="monotone"
                          dataKey="permitPetiteChasseRevenue"
                          name="Petite chasse"
                          stroke="#15803d"
                          strokeWidth={2.5}
                          dot={{ r: 4, fill: "#ffffff", stroke: "#15803d", strokeWidth: 2 }}
                          activeDot={{ r: 6 }}
                          hide={hiddenSeries.includes("permitPetiteChasseRevenue")}
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="permitGibierEauRevenue"
                          name="Gibier d'eau"
                          stroke="#0284c7"
                          strokeWidth={2.3}
                          dot={{ r: 4, fill: "#ffffff", stroke: "#0284c7", strokeWidth: 2 }}
                          activeDot={{ r: 6 }}
                          hide={hiddenSeries.includes("permitGibierEauRevenue")}
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="permitGrandeChasseRevenue"
                          name="Grande chasse"
                          stroke="#b45309"
                          strokeWidth={2.3}
                          dot={{ r: 4, fill: "#ffffff", stroke: "#b45309", strokeWidth: 2 }}
                          activeDot={{ r: 6 }}
                          hide={hiddenSeries.includes("permitGrandeChasseRevenue")}
                          connectNulls
                        />
                      </>
                    ) : revenueMode === "amodiation_detail" ? (
                      <>
                        <Line
                          type="monotone"
                          dataKey="taxeAmodiationRevenue"
                          name="Taxe d'amodiation"
                          stroke="#7c3aed"
                          strokeWidth={2.5}
                          dot={{ r: 4, fill: "#ffffff", stroke: "#7c3aed", strokeWidth: 2 }}
                          activeDot={{ r: 6 }}
                          hide={hiddenSeries.includes("taxeAmodiationRevenue")}
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="licenceAmodiationRevenue"
                          name="Licence d'amodiation"
                          stroke="#0f766e"
                          strokeWidth={2.3}
                          dot={{ r: 4, fill: "#ffffff", stroke: "#0f766e", strokeWidth: 2 }}
                          activeDot={{ r: 6 }}
                          hide={hiddenSeries.includes("licenceAmodiationRevenue")}
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="autresRedevancesRevenue"
                          name="Autres redevances"
                          stroke="#64748b"
                          strokeWidth={2.1}
                          dot={{ r: 3.5, fill: "#ffffff", stroke: "#64748b", strokeWidth: 2 }}
                          hide={hiddenSeries.includes("autresRedevancesRevenue")}
                          connectNulls
                        />
                      </>
                    ) : (
                      <>
                        <Line
                          type="monotone"
                          dataKey="amodiationRevenue"
                          name="Amodiation et Redevances"
                          stroke="#7c3aed"
                          strokeWidth={2.5}
                          dot={{ r: 4, fill: "#ffffff", stroke: "#7c3aed", strokeWidth: 2 }}
                          activeDot={{ r: 6 }}
                          hide={hiddenSeries.includes("amodiationRevenue")}
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="permitRevenue"
                          name="Permis de chasse"
                          stroke="#15803d"
                          strokeWidth={2.4}
                          dot={{ r: 4, fill: "#ffffff", stroke: "#15803d", strokeWidth: 2 }}
                          activeDot={{ r: 6 }}
                          hide={hiddenSeries.includes("permitRevenue")}
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="taxRevenue"
                          name="Taxes d'abattage"
                          stroke="#0284c7"
                          strokeWidth={2.2}
                          dot={{ r: 3.5, fill: "#ffffff", stroke: "#0284c7", strokeWidth: 2 }}
                          hide={hiddenSeries.includes("taxRevenue")}
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="infractionRevenue"
                          name="Contentieux (Infractions)"
                          stroke="#dc2626"
                          strokeWidth={2.2}
                          dot={{ r: 3.5, fill: "#ffffff", stroke: "#dc2626", strokeWidth: 2 }}
                          hide={hiddenSeries.includes("infractionRevenue")}
                          connectNulls
                        />
                        {hasOtherRevenueData && (
                          <Line
                            type="monotone"
                            dataKey="otherRevenue"
                            name="Autres recettes personnalisées"
                            stroke="#d97706"
                            strokeWidth={2.2}
                            dot={{ r: 3.5, fill: "#ffffff", stroke: "#d97706", strokeWidth: 2 }}
                            hide={hiddenSeries.includes("otherRevenue")}
                            connectNulls
                          />
                        )}
                      </>
                    )}
                  </LineChart>
                ) : axis === "hunters" ? (
                  <LineChart data={chartSeries} margin={{ top: 14, right: 24, left: 6, bottom: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 600 }}
                      axisLine={{ stroke: "#94a3b8" }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={formatCompact}
                      width={48}
                    />
                    <Tooltip
                      formatter={(val: any, name: any) => [
                        Number(val || 0).toLocaleString("fr-FR"),
                        String(name ?? ""),
                      ]}
                      labelFormatter={(lbl: any, payload: any) => {
                        const pt = payload?.[0]?.payload as TrendPoint | undefined;
                        if (granularity === "yearly" && pt?.campaignLabel) {
                          return `Campagne ${pt.campaignLabel}`;
                        }
                        return String(lbl);
                      }}
                      contentStyle={{
                        borderRadius: 8,
                        borderColor: "#cbd5e1",
                        fontSize: 12,
                        color: "#0f172a",
                        backgroundColor: "#ffffff",
                      }}
                    />
                    <Legend
                      onClick={handleLegendClick}
                      formatter={legendFormatter}
                      wrapperStyle={{ fontSize: 12 }}
                    />
                    {statsSummary && statsSummary.mean > 0 && !hiddenSeries.includes("huntersCount") && (
                      <ReferenceLine
                        y={Math.round(statsSummary.mean)}
                        stroke="#64748b"
                        strokeDasharray="5 4"
                        strokeWidth={1.5}
                        label={{
                          value: `Moy. ${Math.round(statsSummary.mean).toLocaleString("fr-FR")}`,
                          position: "insideTopRight",
                          fill: "#334155",
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      />
                    )}
                    <Line
                      type="monotone"
                      dataKey="huntersCount"
                      name="Total chasseurs"
                      stroke="#0f172a"
                      strokeWidth={2.75}
                      dot={{ r: 4, fill: "#ffffff", stroke: "#0f172a", strokeWidth: 2 }}
                      activeDot={{ r: 6 }}
                      hide={hiddenSeries.includes("huntersCount")}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="huntersTouristes"
                      name="Touristes"
                      stroke="#2563eb"
                      strokeWidth={2.25}
                      dot={{ r: 3.5, fill: "#ffffff", stroke: "#2563eb", strokeWidth: 2 }}
                      hide={hiddenSeries.includes("huntersTouristes")}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="huntersResidentsCoutumiers"
                      name="Résidents et Coutumiers"
                      stroke="#d97706"
                      strokeWidth={2.25}
                      dot={{ r: 3.5, fill: "#ffffff", stroke: "#d97706", strokeWidth: 2 }}
                      hide={hiddenSeries.includes("huntersResidentsCoutumiers")}
                      connectNulls={false}
                    />
                  </LineChart>
                ) : axis === "permits" ? (
                  <LineChart data={chartSeries} margin={{ top: 14, right: 24, left: 6, bottom: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 600 }}
                      axisLine={{ stroke: "#94a3b8" }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={formatCompact}
                      width={48}
                    />
                    <Tooltip
                      formatter={(val: any, name: any) => [
                        Number(val || 0).toLocaleString("fr-FR"),
                        String(name ?? ""),
                      ]}
                      labelFormatter={(lbl: any, payload: any) => {
                        const pt = payload?.[0]?.payload as TrendPoint | undefined;
                        if (granularity === "yearly" && pt?.campaignLabel) {
                          return `Campagne ${pt.campaignLabel}`;
                        }
                        return String(lbl);
                      }}
                      contentStyle={{
                        borderRadius: 8,
                        borderColor: "#cbd5e1",
                        fontSize: 12,
                        color: "#0f172a",
                        backgroundColor: "#ffffff",
                      }}
                    />
                    <Legend
                      onClick={handleLegendClick}
                      formatter={legendFormatter}
                      wrapperStyle={{ fontSize: 12 }}
                    />
                    {statsSummary && statsSummary.mean > 0 && !hiddenSeries.includes("permitsCount") && (
                      <ReferenceLine
                        y={Math.round(statsSummary.mean)}
                        stroke="#64748b"
                        strokeDasharray="5 4"
                        strokeWidth={1.5}
                        label={{
                          value: `Moy. ${Math.round(statsSummary.mean).toLocaleString("fr-FR")}`,
                          position: "insideTopRight",
                          fill: "#334155",
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      />
                    )}
                    <Line
                      type="monotone"
                      dataKey="permitsCount"
                      name="Total permis"
                      stroke="#0f172a"
                      strokeWidth={2.75}
                      dot={{ r: 4, fill: "#ffffff", stroke: "#0f172a", strokeWidth: 2 }}
                      activeDot={{ r: 6 }}
                      hide={hiddenSeries.includes("permitsCount")}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="permitsTouriste"
                      name="Touristes"
                      stroke="#2563eb"
                      strokeWidth={2.25}
                      dot={{ r: 3.5, fill: "#ffffff", stroke: "#2563eb", strokeWidth: 2 }}
                      hide={hiddenSeries.includes("permitsTouriste")}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="permitsResident"
                      name="Résidents"
                      stroke="#15803d"
                      strokeWidth={2.25}
                      dot={{ r: 3.5, fill: "#ffffff", stroke: "#15803d", strokeWidth: 2 }}
                      hide={hiddenSeries.includes("permitsResident")}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="permitsCoutumier"
                      name="Coutumiers"
                      stroke="#d97706"
                      strokeWidth={2}
                      dot={{ r: 3, fill: "#ffffff", stroke: "#d97706", strokeWidth: 2 }}
                      hide={hiddenSeries.includes("permitsCoutumier")}
                      connectNulls={false}
                    />
                  </LineChart>
                ) : axis === "prelevements" && prelevCategory === "grande_chasse" && granularity === "yearly" ? (
                  <LineChart data={chartSeries} margin={{ top: 14, right: 24, left: 6, bottom: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 600 }}
                      axisLine={{ stroke: "#94a3b8" }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }}
                      axisLine={false}
                      tickLine={false}
                      width={40}
                    />
                    <Tooltip
                      formatter={(val: any, name: any, props: any) => {
                        const pt = props?.payload as TrendPoint | undefined;
                        if (String(name) === "Exécuté (Grande chasse)" && pt?.falemeTauxPct !== null && pt?.falemeTauxPct !== undefined) {
                          return [`${val} pièces (${pt.falemeTauxPct}%)`, String(name ?? "")];
                        }
                        return [`${val} pièces`, String(name ?? "")];
                      }}
                      labelFormatter={(lbl: any, payload: any) => {
                        const pt = payload?.[0]?.payload as TrendPoint | undefined;
                        return pt?.campaignLabel ? `Campagne ${pt.campaignLabel}` : String(lbl);
                      }}
                      contentStyle={{
                        borderRadius: 8,
                        borderColor: "#cbd5e1",
                        fontSize: 12,
                        color: "#0f172a",
                        backgroundColor: "#ffffff",
                      }}
                    />
                    <Legend
                      onClick={handleLegendClick}
                      formatter={legendFormatter}
                      wrapperStyle={{ fontSize: 12 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="falemeQuota"
                      name="Quota attribué (Falémé)"
                      stroke="#475569"
                      strokeWidth={2.25}
                      strokeDasharray="6 4"
                      dot={{ r: 3.5, fill: "#ffffff", stroke: "#475569", strokeWidth: 2 }}
                      hide={hiddenSeries.includes("falemeQuota")}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="falemeExecute"
                      name="Exécuté (Grande chasse)"
                      stroke="#b91c1c"
                      strokeWidth={2.75}
                      dot={{ r: 4, fill: "#ffffff", stroke: "#b91c1c", strokeWidth: 2.25 }}
                      activeDot={{ r: 6 }}
                      hide={hiddenSeries.includes("falemeExecute")}
                      connectNulls={false}
                    />
                  </LineChart>
                ) : axis === "prelevements" ? (
                  <LineChart data={chartSeries} margin={{ top: 14, right: 24, left: 6, bottom: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 600 }}
                      axisLine={{ stroke: "#94a3b8" }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={formatCompact}
                      width={50}
                    />
                    <Tooltip
                      formatter={(val: any, name: any) => [
                        `${Number(val || 0).toLocaleString("fr-FR")} pièces`,
                        String(name ?? ""),
                      ]}
                      labelFormatter={(lbl: any, payload: any) => {
                        const pt = payload?.[0]?.payload as TrendPoint | undefined;
                        if (granularity === "yearly" && pt?.campaignLabel) {
                          return `Année ${lbl} (${pt.campaignLabel})`;
                        }
                        return String(lbl);
                      }}
                      contentStyle={{
                        borderRadius: 8,
                        borderColor: "#cbd5e1",
                        fontSize: 12,
                        color: "#0f172a",
                        backgroundColor: "#ffffff",
                      }}
                    />
                    <Legend
                      onClick={handleLegendClick}
                      formatter={legendFormatter}
                      wrapperStyle={{ fontSize: 12 }}
                    />
                    {granularity === "yearly" && prelevCategory === "gibier_eau" ? (
                      <>
                        {statsSummary && statsSummary.mean > 0 && (
                          <ReferenceLine
                            y={Math.round(statsSummary.mean)}
                            stroke="#64748b"
                            strokeDasharray="5 4"
                            strokeWidth={1.5}
                            label={{
                              value: `Moy. ${Math.round(statsSummary.mean).toLocaleString("fr-FR")}`,
                              position: "insideTopRight",
                              fill: "#334155",
                              fontSize: 11,
                              fontWeight: 600,
                            }}
                          />
                        )}
                        <Line
                          type="monotone"
                          dataKey="prelevCanards"
                          name="Gibier d'eau (Canards)"
                          stroke="#0891b2"
                          strokeWidth={2.75}
                          dot={{ r: 4, fill: "#ffffff", stroke: "#0891b2", strokeWidth: 2.25 }}
                          activeDot={{ r: 6 }}
                          connectNulls={false}
                        />
                      </>
                    ) : prelevMode === "total" || !hasFamiliesData || granularity === "monthly" ? (
                      <>
                        {statsSummary && statsSummary.mean > 0 && (
                          <ReferenceLine
                            y={Math.round(statsSummary.mean)}
                            stroke="#64748b"
                            strokeDasharray="5 4"
                            strokeWidth={1.5}
                            label={{
                              value: `Moy. ${Math.round(statsSummary.mean).toLocaleString("fr-FR")}`,
                              position: "insideTopRight",
                              fill: "#334155",
                              fontSize: 11,
                              fontWeight: 600,
                            }}
                          />
                        )}
                        <Line
                          type="monotone"
                          dataKey={
                            granularity === "yearly" && prelevCategory === "petite_chasse"
                              ? "prelevPetiteChasseTotal"
                              : "prelevementsCount"
                          }
                          name={
                            granularity === "yearly" && prelevCategory === "petite_chasse"
                              ? "Total Petite chasse"
                              : "Total prélèvements"
                          }
                          stroke="#0369a1"
                          strokeWidth={2.75}
                          dot={{ r: 4, fill: "#ffffff", stroke: "#0369a1", strokeWidth: 2.25 }}
                          activeDot={{ r: 6 }}
                          connectNulls={false}
                        />
                      </>
                    ) : (
                      <>
                        <Line
                          type="monotone"
                          dataKey="prelevColumbides"
                          name="Columbidés"
                          stroke="#2563eb"
                          strokeWidth={2.4}
                          dot={{ r: 3.5 }}
                          hide={hiddenSeries.includes("prelevColumbides")}
                          connectNulls={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="prelevFrancolins"
                          name="Francolins"
                          stroke="#15803d"
                          strokeWidth={2.2}
                          dot={{ r: 3.5 }}
                          hide={hiddenSeries.includes("prelevFrancolins")}
                          connectNulls={false}
                        />
                        {prelevCategory === "all" && (
                          <Line
                            type="monotone"
                            dataKey="prelevCanards"
                            name="Canards (Gibier d'eau)"
                            stroke="#0891b2"
                            strokeWidth={2}
                            dot={{ r: 3 }}
                            hide={hiddenSeries.includes("prelevCanards")}
                            connectNulls={false}
                          />
                        )}
                        <Line
                          type="monotone"
                          dataKey="prelevGangas"
                          name="Gangas"
                          stroke="#d97706"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          hide={hiddenSeries.includes("prelevGangas")}
                          connectNulls={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="prelevPintades"
                          name="Pintades"
                          stroke="#7c3aed"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          hide={hiddenSeries.includes("prelevPintades")}
                          connectNulls={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="prelevPhacocheres"
                          name="Phacochères"
                          stroke="#dc2626"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          hide={hiddenSeries.includes("prelevPhacocheres")}
                          connectNulls={false}
                        />
                      </>
                    )}
                  </LineChart>
                ) : (
                  <LineChart data={chartSeries} margin={{ top: 14, right: 24, left: 6, bottom: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 600 }}
                      axisLine={{ stroke: "#94a3b8" }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 12, fill: "#0f172a", fontWeight: 500 }}
                      axisLine={false}
                      tickLine={false}
                      width={40}
                    />
                    <Tooltip
                      formatter={(val: any, name: any, props: any) => {
                        const pt = props?.payload as TrendPoint | undefined;
                        if (String(name) === "Exécuté" && pt?.falemeTauxPct !== null && pt?.falemeTauxPct !== undefined) {
                          return [`${val} pièces (${pt.falemeTauxPct}%)`, String(name ?? "")];
                        }
                        return [`${val} pièces`, String(name ?? "")];
                      }}
                      labelFormatter={(lbl: any, payload: any) => {
                        const pt = payload?.[0]?.payload as TrendPoint | undefined;
                        return pt?.campaignLabel ? `Campagne ${pt.campaignLabel}` : String(lbl);
                      }}
                      contentStyle={{
                        borderRadius: 8,
                        borderColor: "#cbd5e1",
                        fontSize: 12,
                        color: "#0f172a",
                        backgroundColor: "#ffffff",
                      }}
                    />
                    <Legend
                      onClick={handleLegendClick}
                      formatter={legendFormatter}
                      wrapperStyle={{ fontSize: 12 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="falemeQuota"
                      name="Quota attribué"
                      stroke="#475569"
                      strokeWidth={2.25}
                      strokeDasharray="6 4"
                      dot={{ r: 3.5, fill: "#ffffff", stroke: "#475569", strokeWidth: 2 }}
                      hide={hiddenSeries.includes("falemeQuota")}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="falemeExecute"
                      name="Exécuté"
                      stroke="#b91c1c"
                      strokeWidth={2.75}
                      dot={{ r: 4, fill: "#ffffff", stroke: "#b91c1c", strokeWidth: 2.25 }}
                      activeDot={{ r: 6 }}
                      hide={hiddenSeries.includes("falemeExecute")}
                      connectNulls={false}
                    />
                  </LineChart>
                )}
              </ResponsiveContainer>
            </div>
          )}

          {/* Ventilation hiérarchique Grands titres & Sous-titres + Lignes dynamiques (Tableau 11 / Archives) */}
          {axis === "revenues" && revenueMode !== "total" && detailedRevenuePoints.length > 0 && (
            <div className="mt-4">
              <RevenueHierarchyBreakdown
                campaigns={detailedRevenuePoints}
                selectedKey={selectedRevCampaignKey}
                onSelectKey={setSelectedRevCampaignKey}
              />
            </div>
          )}

          {/* Bandeau analytique synthétique (uniquement indicateurs essentiels + corrélation Prélèvements/Permis) */}
          {axis !== "pression" && axis !== "amodiataires" && !(axis === "revenues" && revenueMode !== "total") && statsSummary && (
            <div className="mt-4 pt-3 px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-slate-300 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                  Moyenne ({statsSummary.count} {granularity === "yearly" ? "camp." : "mois"})
                </div>
                <div className="font-bold text-slate-950 tabular-nums mt-0.5">
                  {formatMetricVal(statsSummary.mean)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                  Pic observé ({statsSummary.maxPt.label})
                </div>
                <div className="font-bold text-slate-950 tabular-nums mt-0.5">
                  {formatMetricVal(statsSummary.maxPt.value)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                  Creux observé ({statsSummary.minPt.label})
                </div>
                <div className="font-bold text-slate-950 tabular-nums mt-0.5">
                  {formatMetricVal(statsSummary.minPt.value)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                  {axis === "faleme" || (axis === "prelevements" && prelevCategory === "grande_chasse")
                    ? "Taux moyen d'exécution"
                    : axis === "prelevements" && pressurePerPermit
                    ? "Suivi moy. / permis"
                    : "Écart-type / Coeff. var."}
                </div>
                <div className="font-bold text-slate-950 tabular-nums mt-0.5">
                  {axis === "faleme" || (axis === "prelevements" && prelevCategory === "grande_chasse")
                    ? `${falemeRateAvg ?? 0}%`
                    : axis === "prelevements" && pressurePerPermit
                    ? `${pressurePerPermit.avg.toLocaleString("fr-FR")} pièces (${pressurePerPermit.latestLabel} : ${pressurePerPermit.latest.toLocaleString("fr-FR")})`
                    : `${formatMetricVal(statsSummary.stdDev)} (${statsSummary.cvPct}%)`}
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Modale Campagne en live (4 indicateurs tactiques de la campagne active) */}
      <Dialog open={liveModalOpen} onOpenChange={setLiveModalOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[85vh] overflow-y-auto bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950 flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-emerald-600 bg-emerald-50/70 shrink-0"
              >
                <span className="h-2 w-2 rounded-full bg-slate-950" />
              </span>
              Campagne en live ({data?.currentYear || new Date().getFullYear()})
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700">
              Synthèse en temps réel des ratios tactiques, recettes consolidées et suivi cynégétique actif.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-1">
            {/* Carte 1 : Couverture Permis */}
            <div className="rounded-xl border border-slate-300 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-900 flex items-center gap-1.5">
                  <Users className="h-4 w-4 text-emerald-800 shrink-0" />
                  Couverture Permis
                </span>
                <span className="text-[11px] font-semibold text-slate-700 tabular-nums">
                  {tactical ? `${tactical.permitsTotal} permis` : "..."}
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-950 tabular-nums tracking-tight">
                {isLoading && !tactical ? "..." : `${tactical?.permitCoveragePct ?? 0}%`}
              </div>
              <div className="text-xs font-medium text-slate-700 border-t border-slate-200 pt-2 space-y-1">
                <div className="flex justify-between gap-2">
                  <span>Recette moy. / permis</span>
                  <strong className="text-slate-950 tabular-nums">
                    {formatXof(tactical?.avgRevenuePerPermit ?? 0)}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Titulaires / Inscrits</span>
                  <strong className="text-slate-950 tabular-nums">
                    {(tactical?.huntersWithPermit ?? 0).toLocaleString("fr-FR")} /{" "}
                    {(tactical?.huntersTotal ?? 0).toLocaleString("fr-FR")}
                  </strong>
                </div>
              </div>
            </div>

            {/* Carte 2 : Tourisme Cynégétique */}
            <div className="rounded-xl border border-slate-300 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-900 flex items-center gap-1.5">
                  <Compass className="h-4 w-4 text-sky-800 shrink-0" />
                  Tourisme Cynégétique
                </span>
                <span className="text-[11px] font-semibold text-slate-700 tabular-nums">
                  {tactical ? `${tactical.touristePermitsCount} permis` : "..."}
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-950 tabular-nums tracking-tight">
                {isLoading && !tactical ? "..." : `${tactical?.touristePermitsPct ?? 0}%`}
              </div>
              <div className="text-xs font-medium text-slate-700 border-t border-slate-200 pt-2 space-y-1">
                <div className="flex justify-between gap-2">
                  <span>Part recettes permis</span>
                  <strong className="text-slate-950 tabular-nums">
                    {tactical?.touristeRevenuePct ?? 0}%
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Montant touristes</span>
                  <strong className="text-slate-950 tabular-nums">
                    {formatXof(tactical?.touristeRevenue ?? 0)}
                  </strong>
                </div>
              </div>
            </div>

            {/* Carte 3 : Recette totale consolidée & N° 1 Suivi */}
            <div className="rounded-xl border border-slate-300 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-900 flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-amber-800 shrink-0" />
                  Recette Totale et Suivi
                </span>
              </div>
              <div className="space-y-0.5">
                <div className="text-[11px] font-medium text-slate-700">Recette totale consolidée</div>
                <div className="text-xl font-bold text-slate-950 tabular-nums tracking-tight">
                  {isLoading && !tactical ? "..." : formatXof(tactical?.totalRevenue ?? 0)}
                </div>
              </div>
              <div className="border-t border-slate-200 pt-2 space-y-0.5 text-xs">
                <div className="text-[11px] font-medium text-slate-700">N° 1 Suivi cynégétique</div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-bold text-slate-950 truncate">
                    {tactical?.topPressureRegion?.name || "-"}
                  </span>
                  <span className="font-bold text-slate-950 tabular-nums whitespace-nowrap">
                    {tactical?.topPressureRegion
                      ? `${tactical.topPressureRegion.count.toLocaleString("fr-FR")} pièces (${tactical.topPressureRegion.sharePct}%)`
                      : "0 pièce"}
                  </span>
                </div>
              </div>
            </div>

            {/* Carte 4 : Espèce N° 1 */}
            <div className="rounded-xl border border-slate-300 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-900 flex items-center gap-1.5">
                  <Crosshair className="h-4 w-4 text-rose-800 shrink-0" />
                  Espèce N° 1
                </span>
                <span className="text-[11px] font-semibold text-slate-700 tabular-nums">
                  {tactical ? `${tactical.totalPrelevements.toLocaleString("fr-FR")} tot.` : "..."}
                </span>
              </div>
              <div className="text-xl font-bold text-slate-950 truncate">
                {isLoading && !tactical ? "..." : tactical?.topSpecies?.name || "Aucun abattage"}
              </div>
              <div className="text-xs font-medium text-slate-700 border-t border-slate-200 pt-2 space-y-1">
                <div className="flex justify-between gap-2">
                  <span>Pièces abattues</span>
                  <strong className="text-slate-950 tabular-nums">
                    {(tactical?.topSpecies?.count ?? 0).toLocaleString("fr-FR")}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Part nationale</span>
                  <strong className="text-slate-950 tabular-nums">
                    {tactical?.topSpecies?.sharePct ?? 0}%
                  </strong>
                </div>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setLiveModalOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
