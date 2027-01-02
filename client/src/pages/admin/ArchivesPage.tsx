import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest } from "@/lib/api";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import AmodiatairesCampaignPanel from "@/components/archives/AmodiatairesCampaignPanel";
import { exportMultiSheetXlsx, exportToCsv } from "@/utils/export";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Archive,
  ArrowLeft,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Folder,
  FolderKanban,
  LayoutGrid,
  List,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import type {
  ArchiveRevenueLine,
  RevenueLineGroup,
} from "@/components/dashboard/RevenueHierarchyBreakdown";

const REVENUE_GROUP_LABELS: Record<RevenueLineGroup, string> = {
  permis: "Permis de chasse",
  amodiation: "Amodiation et Redevances",
  taxes_abattage: "Taxes d'abattage",
  contentieux: "Contentieux (Infractions)",
  autre: "Autres recettes personnalisées",
};

interface ChasseArchiveRecord {
  year: number;
  campaignLabel: string;
  huntersTouristes: number | null;
  huntersResidentsCoutumiers: number | null;
  huntersTotal: number | null;
  permitsTouristes: number | null;
  permitsResidents: number | null;
  permitsCoutumiers: number | null;
  permitsTotal: number | null;
  prelevCanards: number | null;
  prelevColumbides: number | null;
  prelevFrancolins: number | null;
  prelevGangas: number | null;
  prelevPhacocheres: number | null;
  prelevPintades: number | null;
  prelevTotal: number | null;
  falemeQuota: number | null;
  falemeExecute: number | null;
  falemeTauxPct: number | null;
  recettesPermisFcfa?: number | null;
  recettesPermisPetiteChasseFcfa?: number | null;
  recettesPermisGibierEauFcfa?: number | null;
  recettesPermisGrandeChasseFcfa?: number | null;
  recettesTaxesAbattageFcfa?: number | null;
  recettesAmodiationFcfa?: number | null;
  recettesLicenceAmodiationFcfa?: number | null;
  recettesTaxeAmodiationFcfa?: number | null;
  recettesAutresRedevancesFcfa?: number | null;
  recettesContentieuxFcfa?: number | null;
  recettesLignes?: ArchiveRevenueLine[];
  recettesFcfa: number | null;
  source?: string | null;
  notes?: string | null;
  isLiveCampaign?: boolean;
  canUnfreezeLive?: boolean;
  campaignStartDate?: string | null;
  campaignEndDate?: string | null;
}

interface ShootingPlanSpeciesItem {
  speciesId?: number | null;
  speciesName: string;
  groupe?: string | null;
  quota: number;
  executed: number;
}

interface ShootingPlanRecord {
  id: number;
  year: number;
  campaignLabel: string;
  zoneId: number | null;
  zoneName: string;
  zoneType: string;
  region: string | null;
  departement: string | null;
  arrondissement: string | null;
  commune: string | null;
  quota: number;
  executed: number;
  tauxPct: number;
  speciesBreakdown: ShootingPlanSpeciesItem[];
  source: string;
  notes: string | null;
}

interface ShootingPlansApiResponse {
  hasPlans: boolean;
  count: number;
  zones: string[];
  avgRatePct: number;
  rows: ShootingPlanRecord[];
  availableZones: Array<{
    id: number;
    name: string;
    type: string;
    region: string | null;
    departement: string | null;
    arrondissement: string | null;
    commune: string | null;
  }>;
  arreteSpeciesQuotas: Array<{
    speciesId: number;
    speciesName: string;
    groupe: string | null;
    quota: number;
    executedLive: number;
  }>;
}

interface ArchivesApiResponse {
  hasData: boolean;
  count: number;
  yearRange: { min: number; max: number } | null;
  rows: ChasseArchiveRecord[];
  activeCampaign?: {
    id: number;
    year: number;
    campaignLabel: string;
    startDate: string;
    endDate: string;
    isActive: boolean;
    isEndedByDate?: boolean;
    isLiveInArchives: boolean;
    canUnfreeze?: boolean;
  } | null;
  scope?: {
    level: string;
    label: string;
    region?: string | null;
    departement?: string | null;
    arrondissement?: string | null;
    commune?: string | null;
    readOnly?: boolean;
  };
  summary: {
    recettes: { count: number; total: number; mean: number; stdDev: number; cvPct: number; min: number; max: number };
    hunters: { count: number; total: number; mean: number; stdDev: number; cvPct: number; min: number; max: number };
    permits: { count: number; total: number; mean: number; stdDev: number; cvPct: number; min: number; max: number };
    prelevements: { count: number; total: number; mean: number; stdDev: number; cvPct: number; min: number; max: number };
    falemeTauxMean: number;
  };
}

interface ParsedPreviewResponse {
  detectedFormat: "xlsx" | "csv";
  sheetNames: string[];
  rows: ChasseArchiveRecord[];
  warnings: string[];
  skippedRows: number;
}

type FormState = {
  year: string;
  campaignLabel: string;
  huntersTouristes: string;
  huntersResidentsCoutumiers: string;
  huntersTotal: string;
  permitsTouristes: string;
  permitsResidents: string;
  permitsCoutumiers: string;
  permitsTotal: string;
  prelevCanards: string;
  prelevColumbides: string;
  prelevFrancolins: string;
  prelevGangas: string;
  prelevPhacocheres: string;
  prelevPintades: string;
  prelevTotal: string;
  falemeQuota: string;
  falemeExecute: string;
  falemeTauxPct: string;
  recettesPermisFcfa: string;
  recettesPermisPetiteChasseFcfa: string;
  recettesPermisGibierEauFcfa: string;
  recettesPermisGrandeChasseFcfa: string;
  recettesTaxesAbattageFcfa: string;
  recettesAmodiationFcfa: string;
  recettesLicenceAmodiationFcfa: string;
  recettesTaxeAmodiationFcfa: string;
  recettesAutresRedevancesFcfa: string;
  recettesContentieuxFcfa: string;
  recettesLignes: ArchiveRevenueLine[];
  recettesFcfa: string;
  source: string;
  notes: string;
};

const EMPTY_FORM: FormState = {
  year: String(new Date().getFullYear() - 1),
  campaignLabel: `${new Date().getFullYear() - 2}-${new Date().getFullYear() - 1}`,
  huntersTouristes: "",
  huntersResidentsCoutumiers: "",
  huntersTotal: "",
  permitsTouristes: "",
  permitsResidents: "",
  permitsCoutumiers: "",
  permitsTotal: "",
  prelevCanards: "",
  prelevColumbides: "",
  prelevFrancolins: "",
  prelevGangas: "",
  prelevPhacocheres: "",
  prelevPintades: "",
  prelevTotal: "",
  falemeQuota: "",
  falemeExecute: "",
  falemeTauxPct: "",
  recettesPermisFcfa: "",
  recettesPermisPetiteChasseFcfa: "",
  recettesPermisGibierEauFcfa: "",
  recettesPermisGrandeChasseFcfa: "",
  recettesTaxesAbattageFcfa: "",
  recettesAmodiationFcfa: "",
  recettesLicenceAmodiationFcfa: "",
  recettesTaxeAmodiationFcfa: "",
  recettesAutresRedevancesFcfa: "",
  recettesContentieuxFcfa: "",
  recettesLignes: [],
  recettesFcfa: "",
  source: "DEFCCS",
  notes: "",
};

function fmtInt(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "-";
  return Math.round(v).toLocaleString("fr-FR");
}

function fmtXof(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "-";
  return `${Math.round(v).toLocaleString("fr-FR")} XOF`;
}

function fmtMillions(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "-";
  const m = v / 1_000_000;
  return `${m.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} M`;
}

function fmtCompactFcfa(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "-";
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) {
    const bn = v / 1_000_000_000;
    return `${bn.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Md FCFA`;
  }
  if (abs >= 1_000_000) {
    const m = v / 1_000_000;
    return `${m.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} M FCFA`;
  }
  return `${Math.round(v).toLocaleString("fr-FR")} FCFA`;
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "-";
  return `${v.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}%`;
}

function avgOf(rows: ChasseArchiveRecord[], getter: (r: ChasseArchiveRecord) => number | null | undefined): number | null {
  const vals = rows.map(getter).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (vals.length === 0) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

function sumOf(rows: ChasseArchiveRecord[], getter: (r: ChasseArchiveRecord) => number | null | undefined): number | null {
  const vals = rows.map(getter).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (vals.length === 0) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0));
}

function toNumOrNull(s: string): number | null {
  const cleaned = s.replace(/\s+/g, "").replace(",", ".").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function recordToForm(r: ChasseArchiveRecord): FormState {
  const str = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    year: String(r.year),
    campaignLabel: r.campaignLabel || `${r.year - 1}-${r.year}`,
    huntersTouristes: str(r.huntersTouristes),
    huntersResidentsCoutumiers: str(r.huntersResidentsCoutumiers),
    huntersTotal: str(r.huntersTotal),
    permitsTouristes: str(r.permitsTouristes),
    permitsResidents: str(r.permitsResidents),
    permitsCoutumiers: str(r.permitsCoutumiers),
    permitsTotal: str(r.permitsTotal),
    prelevCanards: str(r.prelevCanards),
    prelevColumbides: str(r.prelevColumbides),
    prelevFrancolins: str(r.prelevFrancolins),
    prelevGangas: str(r.prelevGangas),
    prelevPhacocheres: str(r.prelevPhacocheres),
    prelevPintades: str(r.prelevPintades),
    prelevTotal: str(r.prelevTotal),
    falemeQuota: str(r.falemeQuota),
    falemeExecute: str(r.falemeExecute),
    falemeTauxPct: str(r.falemeTauxPct),
    recettesPermisFcfa: str(r.recettesPermisFcfa),
    recettesPermisPetiteChasseFcfa: str(r.recettesPermisPetiteChasseFcfa),
    recettesPermisGibierEauFcfa: str(r.recettesPermisGibierEauFcfa),
    recettesPermisGrandeChasseFcfa: str(r.recettesPermisGrandeChasseFcfa),
    recettesTaxesAbattageFcfa: str(r.recettesTaxesAbattageFcfa),
    recettesAmodiationFcfa: str(r.recettesAmodiationFcfa),
    recettesLicenceAmodiationFcfa: str(r.recettesLicenceAmodiationFcfa),
    recettesTaxeAmodiationFcfa: str(r.recettesTaxeAmodiationFcfa),
    recettesAutresRedevancesFcfa: str(r.recettesAutresRedevancesFcfa),
    recettesContentieuxFcfa: str(r.recettesContentieuxFcfa),
    recettesLignes: Array.isArray(r.recettesLignes) ? r.recettesLignes : [],
    recettesFcfa: str(r.recettesFcfa),
    source: r.source || "DEFCCS",
    notes: r.notes || "",
  };
}

export interface ArchivesPageProps {
  embedded?: boolean;
  scopeOverride?: {
    level?: string;
    region?: string | null;
    departement?: string | null;
    arrondissement?: string | null;
    commune?: string | null;
    territoryDisplay?: string | null;
  } | null;
}

export default function ArchivesPage({ embedded = false, scopeOverride = null }: ArchivesPageProps = {}) {
  const { user } = useAuth();
  const isAdminEditor = user?.role === "admin" && !embedded;
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [viewMode, setViewMode] = useState<"explorer" | "consolidated" | "folder">("explorer");
  const [selectedFolderYear, setSelectedFolderYear] = useState<number | null>(null);
  const [explorerLayout, setExplorerLayout] = useState<"grid" | "list">("grid");
  const [explorerSort, setExplorerSort] = useState<
    "year_desc" | "year_asc" | "recettes_desc" | "hunters_desc"
  >("year_desc");
  const [explorerSearch, setExplorerSearch] = useState("");
  const [activeTab, setActiveTab] = useState("hunters-permits");
  const [editOpen, setEditOpen] = useState(false);
  const [editingYear, setEditingYear] = useState<number | null>(null);
  const [unlockedFormFields, setUnlockedFormFields] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState<FormState>(EMPTY_FORM);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewData, setPreviewData] = useState<ParsedPreviewResponse | null>(null);
  const [previewFilename, setPreviewFilename] = useState("");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [isParsingFile, setIsParsingFile] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ChasseArchiveRecord | null>(null);
  const [freezeConfirmOpen, setFreezeConfirmOpen] = useState(false);
  const [freezeReason, setFreezeReason] = useState("");
  const [unfreezeConfirmOpen, setUnfreezeConfirmOpen] = useState(false);
  const [editAdminPassword, setEditAdminPassword] = useState("");
  const [showEditAdminPassword, setShowEditAdminPassword] = useState(false);
  const [deleteAdminPassword, setDeleteAdminPassword] = useState("");
  const [showDeleteAdminPassword, setShowDeleteAdminPassword] = useState(false);
  const [freezeAdminPassword, setFreezeAdminPassword] = useState("");
  const [showFreezeAdminPassword, setShowFreezeAdminPassword] = useState(false);
  const [unfreezeAdminPassword, setUnfreezeAdminPassword] = useState("");
  const [showUnfreezeAdminPassword, setShowUnfreezeAdminPassword] = useState(false);
  const [seedConfirmOpen, setSeedConfirmOpen] = useState(false);
  const [statsModalOpen, setStatsModalOpen] = useState(false);

  // Lignes dynamiques de recettes (Tableau 11 DEFCCS + nouvelles lignes ajoutées depuis Archives)
  const [revLineModalOpen, setRevLineModalOpen] = useState(false);
  const [revLineYear, setRevLineYear] = useState<string>("");
  const [revLineGroup, setRevLineGroup] = useState<RevenueLineGroup>("amodiation");
  const [revLineLabel, setRevLineLabel] = useState("");
  const [revLineAmount, setRevLineAmount] = useState("");
  const [selectedLinesYear, setSelectedLinesYear] = useState<string>("");

  // Import CSV/Excel Pression régionale (Tableau 3 Régions x Espèces)
  const pressureFileRef = useRef<HTMLInputElement | null>(null);
  const [pressureSelectedYear, setPressureSelectedYear] = useState<string>("all");
  const [pressurePreviewOpen, setPressurePreviewOpen] = useState(false);
  const [pressurePreviewRows, setPressurePreviewRows] = useState<
    Array<{ year: number; campaignLabel: string; region: string; speciesName: string; category: string; quantity: number }>
  >([]);
  const [pressurePreviewName, setPressurePreviewName] = useState("");
  const [isParsingPressure, setIsParsingPressure] = useState(false);
  const [deletePressureYear, setDeletePressureYear] = useState<number | null>(null);

  // Plans de tir dynamiques par Zone et Campagne (reliés aux quotas de l'arrêté Espèces Fauniques)
  const [selectedShootingZone, setSelectedShootingZone] = useState<string>("all");
  const [shootingModalOpen, setShootingModalOpen] = useState(false);
  const [shootingDeleteTarget, setShootingDeleteTarget] = useState<ShootingPlanRecord | null>(null);
  const [spYear, setSpYear] = useState<string>(String(new Date().getFullYear()));
  const [spZoneId, setSpZoneId] = useState<string>("");
  const [spZoneName, setSpZoneName] = useState<string>("");
  const [spRegion, setSpRegion] = useState<string>("");
  const [spDepartement, setSpDepartement] = useState<string>("");
  const [spQuota, setSpQuota] = useState<string>("");
  const [spExecuted, setSpExecuted] = useState<string>("");
  const [spNotes, setSpNotes] = useState<string>("");
  const [spBreakdown, setSpBreakdown] = useState<ShootingPlanSpeciesItem[]>([]);

  const territorialQueryString = useMemo(() => {
    if (!embedded || user?.role !== "admin" || !scopeOverride) return "";
    const params = new URLSearchParams();
    if (scopeOverride.region) params.set("region", scopeOverride.region);
    if (scopeOverride.departement) params.set("departement", scopeOverride.departement);
    if (scopeOverride.arrondissement) params.set("arrondissement", scopeOverride.arrondissement);
    if (scopeOverride.commune) params.set("commune", scopeOverride.commune);
    const qs = params.toString();
    return qs ? `?${qs}` : "";
  }, [embedded, user?.role, scopeOverride]);

  const archivesEndpoint = isAdminEditor
    ? "/api/archives/chasse"
    : `/api/archives/chasse/territorial${territorialQueryString}`;

  const { data, isLoading } = useQuery<ArchivesApiResponse | null>({
    queryKey: [isAdminEditor ? "/api/archives/chasse" : "/api/archives/chasse/territorial", territorialQueryString],
    queryFn: async () => {
      const resp = await apiRequest<ArchivesApiResponse>("GET", archivesEndpoint);
      if (!(resp as any)?.ok) return null;
      return ((resp as any).data || null) as ArchivesApiResponse | null;
    },
    refetchOnMount: "always",
  });

  const isReadOnly = !isAdminEditor || Boolean(data?.scope?.readOnly);
  const scopeBadgeLabel =
    data?.scope?.label ||
    scopeOverride?.territoryDisplay ||
    (user?.commune
      ? `Commune de ${user.commune}`
      : user?.arrondissement
        ? `Arrondissement de ${user.arrondissement}`
        : user?.departement
          ? `Secteur / Département de ${user.departement}`
          : user?.region
            ? `Région de ${user.region}`
            : "Ma circonscription");

  const pressureRegionQs = useMemo(() => {
    const reg = scopeOverride?.region || (!isAdminEditor ? user?.region : null);
    return reg ? `?region=${encodeURIComponent(String(reg))}` : "";
  }, [scopeOverride?.region, isAdminEditor, user?.region]);

  const { data: pressureArchiveData, isLoading: pressureLoading } = useQuery<{
    archivedYears: Array<{ year: number; campaignLabel: string; total: number; regionsCount: number; speciesCount: number }>;
    archivedRows: Array<{ year: number; campaignLabel: string; region: string; speciesName: string; category: string; quantity: number }>;
  } | null>({
    queryKey: ["/api/archives/chasse/pressure", pressureRegionQs],
    queryFn: async () => {
      const resp = await apiRequest<any>("GET", `/api/archives/chasse/pressure${pressureRegionQs}`);
      if (!(resp as any)?.ok) return null;
      return (resp as any).data || null;
    },
    refetchOnMount: "always",
  });

  const { data: shootingPlansData, isLoading: shootingPlansLoading } = useQuery<ShootingPlansApiResponse | null>({
    queryKey: ["/api/archives/chasse/shooting-plans", territorialQueryString],
    queryFn: async () => {
      const resp = await apiRequest<ShootingPlansApiResponse>(
        "GET",
        `/api/archives/chasse/shooting-plans${territorialQueryString}`
      );
      if (!(resp as any)?.ok) return null;
      return ((resp as any).data || null) as ShootingPlansApiResponse | null;
    },
    refetchOnMount: "always",
  });

  const rows = data?.rows || [];
  const summary = data?.summary;
  const allShootingPlans = shootingPlansData?.rows || [];

  const invalidateArchives = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/archives/chasse"] });
    queryClient.invalidateQueries({ queryKey: ["/api/archives/chasse/territorial"] });
    queryClient.invalidateQueries({ queryKey: ["/api/archives/chasse/pressure"] });
    queryClient.invalidateQueries({ queryKey: ["/api/archives/chasse/shooting-plans"] });
    queryClient.invalidateQueries({ queryKey: ["/api/stats/national/overview-trends"] });
  };

  const saveShootingPlanMutation = useMutation({
    mutationFn: async (payload: {
      year: number;
      campaignLabel: string;
      zoneId: number | null;
      zoneName: string;
      region: string | null;
      departement: string | null;
      quota: number;
      executed: number;
      speciesBreakdown: ShootingPlanSpeciesItem[];
      notes: string | null;
    }) => {
      const resp = await apiRequest("POST", "/api/archives/chasse/shooting-plans", payload);
      if (!(resp as any)?.ok) throw new Error((resp as any)?.message || "Erreur enregistrement plan de tir");
      return (resp as any).data;
    },
    onSuccess: () => {
      toast.success("Plan de tir enregistré.");
      setShootingModalOpen(false);
      invalidateArchives();
    },
    onError: (err: any) => toast.error(err?.message || "Impossible d'enregistrer ce plan de tir"),
  });

  const deleteShootingPlanMutation = useMutation({
    mutationFn: async (id: number) => {
      const resp = await apiRequest("DELETE", `/api/archives/chasse/shooting-plans/${id}`);
      if (!(resp as any)?.ok) throw new Error((resp as any)?.message || "Erreur suppression plan de tir");
      return (resp as any).data;
    },
    onSuccess: () => {
      toast.success("Plan de tir supprimé.");
      setShootingDeleteTarget(null);
      invalidateArchives();
    },
    onError: (err: any) => toast.error(err?.message || "Impossible de supprimer ce plan de tir"),
  });

  const openShootingPlanModal = (existing?: ShootingPlanRecord) => {
    if (existing) {
      setSpYear(String(existing.year));
      setSpZoneId(existing.zoneId ? String(existing.zoneId) : "");
      setSpZoneName(existing.zoneName);
      setSpRegion(existing.region || "");
      setSpDepartement(existing.departement || "");
      setSpQuota(String(existing.quota));
      setSpExecuted(String(existing.executed));
      setSpNotes(existing.notes || "");
      setSpBreakdown(existing.speciesBreakdown || []);
    } else {
      const defaultYear =
        isSingleFolderView && activeFolderRow ? activeFolderRow.year : new Date().getFullYear();
      const firstZone = shootingPlansData?.availableZones?.[0];
      setSpYear(String(defaultYear));
      setSpZoneId(firstZone ? String(firstZone.id) : "");
      setSpZoneName(firstZone ? firstZone.name : "");
      setSpRegion(firstZone?.region || "");
      setSpDepartement(firstZone?.departement || "");
      setSpQuota("");
      setSpExecuted("");
      setSpNotes("");
      setSpBreakdown([]);
    }
    setShootingModalOpen(true);
  };

  const handleLoadQuotasFromArrete = () => {
    const arreteList = shootingPlansData?.arreteSpeciesQuotas || [];
    if (arreteList.length === 0) {
      toast.error(
        "Aucun quota renseigné dans Espèces Fauniques. Renseignez d'abord la colonne Quota des espèces cibles."
      );
      return;
    }
    const items: ShootingPlanSpeciesItem[] = arreteList.map((e) => ({
      speciesId: e.speciesId,
      speciesName: e.speciesName,
      groupe: e.groupe,
      quota: e.quota,
      executed: e.executedLive,
    }));
    const totalQ = items.reduce((s, it) => s + it.quota, 0);
    const totalEx = items.reduce((s, it) => s + it.executed, 0);
    setSpBreakdown(items);
    setSpQuota(String(totalQ));
    setSpExecuted(String(totalEx));
    toast.success(`${items.length} espèce(s) chargée(s) depuis les quotas de l'arrêté (Total : ${totalQ}).`);
  };

  const handleSubmitShootingPlan = () => {
    const yearNum = parseInt(spYear, 10);
    if (!Number.isInteger(yearNum) || yearNum < 1990 || yearNum > 2100) {
      toast.error("Veuillez saisir une année valide.");
      return;
    }
    const cleanZone = spZoneName.trim();
    if (!cleanZone) {
      toast.error("Veuillez sélectionner ou saisir le nom de la zone.");
      return;
    }
    const quotaNum = Math.max(0, Math.round(Number(spQuota || 0)));
    const execNum = Math.max(0, Math.round(Number(spExecuted || 0)));
    saveShootingPlanMutation.mutate({
      year: yearNum,
      campaignLabel: `${yearNum - 1}-${yearNum}`,
      zoneId: spZoneId ? Number(spZoneId) : null,
      zoneName: cleanZone,
      region: spRegion.trim() || null,
      departement: spDepartement.trim() || null,
      quota: quotaNum,
      executed: execNum,
      speciesBreakdown: spBreakdown,
      notes: spNotes.trim() || null,
    });
  };

  const addRevenueLineMutation = useMutation({
    mutationFn: async (payload: { year: number; group: RevenueLineGroup; label: string; amount: number }) => {
      const resp = await apiRequest(
        "POST",
        `/api/archives/chasse/${payload.year}/revenue-lines`,
        { group: payload.group, label: payload.label, amount: payload.amount }
      );
      if (!(resp as any)?.ok) throw new Error((resp as any)?.message || "Erreur lors de l'ajout");
      return (resp as any).data;
    },
    onSuccess: (_res, vars) => {
      toast.success(`Ligne "${vars.label}" ajoutée à la campagne ${vars.year - 1}-${vars.year}.`);
      setRevLineModalOpen(false);
      setRevLineLabel("");
      setRevLineAmount("");
      setSelectedLinesYear(String(vars.year));
      invalidateArchives();
    },
    onError: (err: any) => toast.error(err?.message || "Impossible d'ajouter la ligne de recette"),
  });

  const deleteRevenueLineMutation = useMutation({
    mutationFn: async (payload: { year: number; lineId: string }) => {
      const resp = await apiRequest(
        "DELETE",
        `/api/archives/chasse/${payload.year}/revenue-lines/${encodeURIComponent(payload.lineId)}`
      );
      if (!(resp as any)?.ok) throw new Error((resp as any)?.message || "Erreur suppression");
      return resp;
    },
    onSuccess: () => {
      toast.success("Ligne de recette supprimée et totaux recalculés.");
      invalidateArchives();
    },
    onError: (err: any) => toast.error(err?.message || "Impossible de supprimer cette ligne"),
  });

  const openAddRevenueLineModal = (defaultYear?: number) => {
    const fallbackYear =
      defaultYear ??
      (recettesRows.length > 0 ? recettesRows[recettesRows.length - 1].year : new Date().getFullYear());
    setRevLineYear(String(fallbackYear));
    setRevLineGroup("amodiation");
    setRevLineLabel("");
    setRevLineAmount("");
    setRevLineModalOpen(true);
  };

  const handleSubmitRevenueLine = () => {
    const y = parseInt(revLineYear, 10);
    const amt = toNumOrNull(revLineAmount);
    if (!Number.isInteger(y) || y < 1990 || y > 2100) {
      toast.error("Veuillez sélectionner une année valide.");
      return;
    }
    if (!revLineLabel.trim()) {
      toast.error("Veuillez saisir le libellé de la ligne de recette.");
      return;
    }
    if (amt === null || amt < 0) {
      toast.error("Veuillez saisir un montant valide en FCFA.");
      return;
    }
    addRevenueLineMutation.mutate({
      year: y,
      group: revLineGroup,
      label: revLineLabel.trim(),
      amount: Math.round(amt),
    });
  };

  const importPressureMutation = useMutation({
    mutationFn: async (payload: { rows: any[]; replaceYear: boolean }) => {
      const resp = await apiRequest("POST", "/api/archives/chasse/pressure/import", payload);
      if (!(resp as any)?.ok) throw new Error((resp as any)?.message || "Erreur lors de l'import");
      return (resp as any).data;
    },
    onSuccess: (res: any) => {
      toast.success(`Suivi régional importé (${res?.saved ?? 0} entrées enregistrées).`);
      setPressurePreviewOpen(false);
      setPressurePreviewRows([]);
      invalidateArchives();
    },
    onError: (err: any) => toast.error(err?.message || "Échec de l'import suivi régional"),
  });

  const deletePressureYearMutation = useMutation({
    mutationFn: async (year: number) => {
      const resp = await apiRequest("DELETE", `/api/archives/chasse/pressure/${year}`);
      if (!(resp as any)?.ok) throw new Error((resp as any)?.message || "Erreur suppression");
      return resp;
    },
    onSuccess: () => {
      toast.success("Archive de suivi régional supprimée pour cette campagne.");
      setDeletePressureYear(null);
      setPressureSelectedYear("all");
      invalidateArchives();
    },
    onError: (err: any) => toast.error(err?.message || "Impossible de supprimer"),
  });

  const handlePressureFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setIsParsingPressure(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await authenticatedFetch("/api/archives/chasse/pressure/parse-file", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || "Impossible de lire ce fichier");
        return;
      }
      setPressurePreviewName(file.name);
      setPressurePreviewRows(json.rows || []);
      setPressurePreviewOpen(true);
    } catch (err: any) {
      toast.error(err?.message || "Erreur réseau");
    } finally {
      setIsParsingPressure(false);
    }
  };

  const handleDownloadPressureTemplate = () => {
    const pRows = pressureArchiveData?.archivedRows || [];
    const headers = ["Année", "Campagne", "Région", "Espèce", "Catégorie", "Quantité"];
    const body: (string | number)[][] =
      pRows.length > 0
        ? pRows.map((r) => [
            r.year,
            r.campaignLabel,
            r.region,
            r.speciesName,
            r.category === "gibier_eau"
              ? "Gibier d'eau"
              : r.category === "grande_chasse"
              ? "Grande chasse"
              : "Petite chasse",
            r.quantity,
          ])
        : [
            [2026, "2025-2026", "KOLDA", "Tourterelles spp.", "Petite chasse", 18360],
            [2026, "2025-2026", "SAINT-LOUIS", "Sarcelle d'été", "Gibier d'eau", 1790],
            [2026, "2025-2026", "KÉDOUGOU", "Guib harnaché", "Grande chasse", 1],
          ];
    exportMultiSheetXlsx("archives_suivi_regional_scodi", [
      { name: "Suivi_Regional", headers, rows: body },
    ]);
    toast.success("Fichier Excel Suivi régional généré");
  };

  const saveRowMutation = useMutation({
    mutationFn: async (payload: { year: number; body: Record<string, any> }) => {
      const resp = await apiRequest("PUT", `/api/archives/chasse/${payload.year}`, payload.body);
      if (!(resp as any)?.ok) {
        throw new Error((resp as any)?.error || (resp as any)?.message || "Erreur lors de l'enregistrement");
      }
      return resp;
    },
    onSuccess: () => {
      toast.success("Campagne archivée enregistrée");
      setEditOpen(false);
      setEditAdminPassword("");
      setShowEditAdminPassword(false);
      invalidateArchives();
    },
    onError: (err: any) => {
      toast.error(err?.message || "Impossible d'enregistrer cette campagne");
    },
  });

  const deleteRowMutation = useMutation({
    mutationFn: async (payload: { year: number; adminPassword: string }) => {
      const resp = await apiRequest("DELETE", `/api/archives/chasse/${payload.year}`, {
        adminPassword: payload.adminPassword,
      });
      if (!(resp as any)?.ok) {
        throw new Error((resp as any)?.error || (resp as any)?.message || "Erreur lors de la suppression");
      }
      return resp;
    },
    onSuccess: (_data, payload) => {
      toast.success("Archive supprimée");
      setDeleteTarget(null);
      setDeleteAdminPassword("");
      setShowDeleteAdminPassword(false);
      if (selectedFolderYear === payload.year) {
        setSelectedFolderYear(null);
        setViewMode("explorer");
      }
      invalidateArchives();
    },
    onError: (err: any) => {
      toast.error(err?.message || "Impossible de supprimer cette archive");
    },
  });

  const freezeLiveMutation = useMutation({
    mutationFn: async (payload: { reason: string; adminPassword: string }) => {
      const resp = await apiRequest("POST", "/api/archives/chasse/freeze-live", {
        reason: payload.reason.trim() || undefined,
        adminPassword: payload.adminPassword,
      });
      if (!(resp as any)?.ok) {
        throw new Error((resp as any)?.error || (resp as any)?.message || "Erreur lors de l'archivage de la campagne");
      }
      return (resp as any).data;
    },
    onSuccess: (res: any) => {
      toast.success(res?.message || "Campagne figée dans les archives historiques.");
      setFreezeConfirmOpen(false);
      setFreezeReason("");
      setFreezeAdminPassword("");
      setShowFreezeAdminPassword(false);
      invalidateArchives();
    },
    onError: (err: any) => {
      toast.error(err?.message || "Impossible de figer cette campagne");
    },
  });

  const unfreezeLiveMutation = useMutation({
    mutationFn: async (adminPassword: string) => {
      const resp = await apiRequest("POST", "/api/archives/chasse/unfreeze-live", {
        adminPassword,
      });
      if (!(resp as any)?.ok) {
        throw new Error((resp as any)?.error || (resp as any)?.message || "Erreur lors du défigeage de la campagne");
      }
      return (resp as any).data;
    },
    onSuccess: (res: any) => {
      toast.success(res?.message || "Campagne défigée : alimentation Live reprise.");
      setUnfreezeConfirmOpen(false);
      setUnfreezeAdminPassword("");
      setShowUnfreezeAdminPassword(false);
      invalidateArchives();
    },
    onError: (err: any) => {
      toast.error(err?.message || "Impossible de défiger cette campagne");
    },
  });

  const importMutation = useMutation({
    mutationFn: async (payload: { rows: ChasseArchiveRecord[]; mode: "merge" | "replace" }) => {
      const resp = await apiRequest("POST", "/api/archives/chasse/import", payload);
      if (!(resp as any)?.ok) {
        throw new Error((resp as any)?.message || "Erreur lors de l'import");
      }
      return (resp as any).data;
    },
    onSuccess: (res: any) => {
      toast.success(
        `Import terminé : ${res?.inserted ?? 0} ajoutée(s), ${res?.updated ?? 0} mise(s) à jour.`
      );
      setPreviewOpen(false);
      setPreviewData(null);
      invalidateArchives();
    },
    onError: (err: any) => {
      toast.error(err?.message || "Échec de l'import");
    },
  });

  const seedOfficialMutation = useMutation({
    mutationFn: async () => {
      const resp = await apiRequest("POST", "/api/archives/chasse/seed-official", { mode: "merge" });
      if (!(resp as any)?.ok) {
        throw new Error((resp as any)?.message || "Erreur lors du chargement officiel");
      }
      return (resp as any).data;
    },
    onSuccess: (res: any) => {
      toast.success(`Référentiel DEFCCS 2014-2026 chargé (${res?.total ?? 13} années archivées).`);
      setSeedConfirmOpen(false);
      invalidateArchives();
    },
    onError: (err: any) => {
      toast.error(err?.message || "Échec du chargement DEFCCS");
    },
  });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setIsParsingFile(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await authenticatedFetch("/api/archives/chasse/parse-file", {
        method: "POST",
        body: formData,
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || "Impossible de lire ce fichier");
        return;
      }
      setPreviewFilename(file.name);
      setPreviewData(json as ParsedPreviewResponse);
      setImportMode("merge");
      setPreviewOpen(true);
    } catch (err: any) {
      toast.error(err?.message || "Erreur réseau lors de l'analyse du fichier");
    } finally {
      setIsParsingFile(false);
    }
  };

  const handleDownloadTemplateExcel = () => {
    const headers = [
      "Année",
      "Campagne",
      "Chasseurs Touristes",
      "Chasseurs Résidents/Coutumiers",
      "Total Chasseurs",
      "Permis Touristes",
      "Permis Résidents",
      "Permis Coutumiers",
      "Total Permis",
      "Canards",
      "Columbidés",
      "Francolins",
      "Gangas",
      "Phacochères",
      "Pintades",
      "Total Prélèvements",
      "Quota Falémé",
      "Exécuté Falémé",
      "Taux Falémé (%)",
      "Recettes Permis Petite chasse (FCFA)",
      "Recettes Permis Gibier d'eau (FCFA)",
      "Recettes Permis Grande chasse (FCFA)",
      "Recettes Permis Total (FCFA)",
      "Taxes d'abattage (FCFA)",
      "Licence d'amodiation (FCFA)",
      "Taxe d'amodiation (FCFA)",
      "Autres redevances (FCFA)",
      "Amodiation et Redevances Total (FCFA)",
      "Contentieux (FCFA)",
      "Recettes (FCFA)",
      "Source",
      "Notes",
    ];
    const sampleRows: (string | number)[][] =
      rows.length > 0
        ? rows.map((r) => [
            r.year,
            r.campaignLabel,
            r.huntersTouristes ?? "",
            r.huntersResidentsCoutumiers ?? "",
            r.huntersTotal ?? "",
            r.permitsTouristes ?? "",
            r.permitsResidents ?? "",
            r.permitsCoutumiers ?? "",
            r.permitsTotal ?? "",
            r.prelevCanards ?? "",
            r.prelevColumbides ?? "",
            r.prelevFrancolins ?? "",
            r.prelevGangas ?? "",
            r.prelevPhacocheres ?? "",
            r.prelevPintades ?? "",
            r.prelevTotal ?? "",
            r.falemeQuota ?? "",
            r.falemeExecute ?? "",
            r.falemeTauxPct ?? "",
            r.recettesPermisPetiteChasseFcfa ?? "",
            r.recettesPermisGibierEauFcfa ?? "",
            r.recettesPermisGrandeChasseFcfa ?? "",
            r.recettesPermisFcfa ?? "",
            r.recettesTaxesAbattageFcfa ?? "",
            r.recettesLicenceAmodiationFcfa ?? "",
            r.recettesTaxeAmodiationFcfa ?? "",
            r.recettesAutresRedevancesFcfa ?? "",
            r.recettesAmodiationFcfa ?? "",
            r.recettesContentieuxFcfa ?? "",
            r.recettesFcfa ?? "",
            r.source ?? "DEFCCS",
            r.notes ?? "",
          ])
        : [
            [2025, "2024-2025", 2098, 305, 2403, 2165, 263, 45, 2473, 2043, 47646, 10768, 2576, 182, 2048, 65263, 18, 4, 22, "", "", "", "", "", "", "", "", "", "", 245000000, "DEFCCS", ""],
            [2026, "2025-2026", 2107, 262, 2369, 2535, 245, 88, 2868, 2928, 53530, 13076, 3495, 160, 4962, 78151, 14, 2, 14, 37480000, 4075000, 3730000, 45285000, 7695000, 23100000, 92765405, 11626445, 127491850, 4340000, 184811850, "DEFCCS", ""],
          ];

    exportMultiSheetXlsx(
      rows.length > 0 ? "archives_chasse_scodi" : "modele_archives_chasse_scodi",
      [{ name: "Archives_Chasse", headers, rows: sampleRows }]
    );
    toast.success(
      rows.length > 0
        ? "Export Excel (.xlsx) des archives généré"
        : "Modèle Excel (.xlsx) téléchargé"
    );
  };

  const handleDownloadCsv = () => {
    const columns = [
      { key: "year", label: "Année" },
      { key: "campaignLabel", label: "Campagne" },
      { key: "huntersTouristes", label: "Chasseurs Touristes" },
      { key: "huntersResidentsCoutumiers", label: "Chasseurs Résidents/Coutumiers" },
      { key: "huntersTotal", label: "Total Chasseurs" },
      { key: "permitsTouristes", label: "Permis Touristes" },
      { key: "permitsResidents", label: "Permis Résidents" },
      { key: "permitsCoutumiers", label: "Permis Coutumiers" },
      { key: "permitsTotal", label: "Total Permis" },
      { key: "prelevCanards", label: "Canards" },
      { key: "prelevColumbides", label: "Columbidés" },
      { key: "prelevFrancolins", label: "Francolins" },
      { key: "prelevGangas", label: "Gangas" },
      { key: "prelevPhacocheres", label: "Phacochères" },
      { key: "prelevPintades", label: "Pintades" },
      { key: "prelevTotal", label: "Total Prélèvements" },
      { key: "falemeQuota", label: "Quota Falémé" },
      { key: "falemeExecute", label: "Exécuté Falémé" },
      { key: "falemeTauxPct", label: "Taux Falémé (%)" },
      { key: "recettesPermisPetiteChasseFcfa", label: "Recettes Permis Petite chasse (FCFA)" },
      { key: "recettesPermisGibierEauFcfa", label: "Recettes Permis Gibier d'eau (FCFA)" },
      { key: "recettesPermisGrandeChasseFcfa", label: "Recettes Permis Grande chasse (FCFA)" },
      { key: "recettesPermisFcfa", label: "Recettes Permis Total (FCFA)" },
      { key: "recettesTaxesAbattageFcfa", label: "Taxes d'abattage (FCFA)" },
      { key: "recettesLicenceAmodiationFcfa", label: "Licence d'amodiation (FCFA)" },
      { key: "recettesTaxeAmodiationFcfa", label: "Taxe d'amodiation (FCFA)" },
      { key: "recettesAutresRedevancesFcfa", label: "Autres redevances (FCFA)" },
      { key: "recettesAmodiationFcfa", label: "Amodiation et Redevances Total (FCFA)" },
      { key: "recettesContentieuxFcfa", label: "Contentieux (FCFA)" },
      { key: "recettesFcfa", label: "Recettes (FCFA)" },
      { key: "source", label: "Source" },
      { key: "notes", label: "Notes" },
    ];
    const exportRows =
      rows.length > 0
        ? rows
        : [
            {
              year: 2025,
              campaignLabel: "2024-2025",
              huntersTouristes: 2098,
              huntersResidentsCoutumiers: 305,
              huntersTotal: 2403,
              permitsTouristes: 2165,
              permitsResidents: 263,
              permitsCoutumiers: 45,
              permitsTotal: 2473,
              prelevCanards: 2043,
              prelevColumbides: 47646,
              prelevFrancolins: 10768,
              prelevGangas: 2576,
              prelevPhacocheres: 182,
              prelevPintades: 2048,
              prelevTotal: 65263,
              falemeQuota: 18,
              falemeExecute: 4,
              falemeTauxPct: 22,
              recettesFcfa: 245000000,
              source: "DEFCCS",
              notes: "",
            },
          ];
    exportToCsv(
      rows.length > 0 ? "archives_chasse_scodi.csv" : "modele_archives_chasse_scodi.csv",
      columns,
      exportRows as any[]
    );
  };

  const openAddModal = () => {
    setEditingYear(null);
    setUnlockedFormFields({});
    const nextYear = rows.length > 0 ? rows[rows.length - 1].year + 1 : new Date().getFullYear();
    setForm({
      ...EMPTY_FORM,
      year: String(nextYear),
      campaignLabel: `${nextYear - 1}-${nextYear}`,
    });
    setEditOpen(true);
  };

  const openEditModal = (record: ChasseArchiveRecord) => {
    setEditingYear(record.year);
    setUnlockedFormFields({});
    setEditAdminPassword("");
    setShowEditAdminPassword(false);
    setForm(recordToForm(record));
    setEditOpen(true);
  };

  const renderAdminCodeField = (opts: {
    id: string;
    label: string;
    value: string;
    onChange: (v: string) => void;
    show: boolean;
    onToggleShow: () => void;
    hint?: string;
  }) => (
    <div className="rounded-lg border border-slate-200 bg-slate-50/90 p-3 space-y-1.5">
      <Label htmlFor={opts.id} className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
        <Lock className="h-3.5 w-3.5 text-emerald-800 shrink-0" />
        {opts.label}
      </Label>
      <div className="relative flex items-center">
        <Input
          id={opts.id}
          type={opts.show ? "text" : "password"}
          autoComplete="new-password"
          value={opts.value}
          onChange={(e) => opts.onChange(e.target.value)}
          placeholder="Saisissez votre mot de passe Administrateur"
          className="h-9 pr-9 text-xs bg-white"
        />
        <button
          type="button"
          onClick={opts.onToggleShow}
          aria-label={opts.show ? "Masquer le mot de passe" : "Afficher le mot de passe"}
          className="absolute right-2 inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:text-slate-800"
        >
          {opts.show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      </div>
      {opts.hint && <p className="text-[11px] text-slate-600">{opts.hint}</p>}
    </div>
  );

  const toggleFormFieldLock = (fieldKey: string) => {
    setUnlockedFormFields((prev) => ({ ...prev, [fieldKey]: !prev[fieldKey] }));
  };

  const isArchiveFieldLocked = (fieldKey: string) =>
    editingYear !== null && !unlockedFormFields[fieldKey];

  const renderEditableInput = (
    fieldKey: keyof FormState,
    opts?: { type?: string; placeholder?: string; autoLocked?: boolean; autoValue?: string }
  ) => {
    if (opts?.autoLocked) {
      return (
        <Input
          type={opts.type || "number"}
          readOnly
          disabled
          value={opts.autoValue ?? ""}
          placeholder={opts.placeholder}
          className="bg-slate-100 text-slate-700 border-slate-300 font-semibold tabular-nums cursor-not-allowed"
        />
      );
    }
    const locked = isArchiveFieldLocked(String(fieldKey));
    const isEditMode = editingYear !== null;
    const val = String(form[fieldKey] ?? "");
    const inputType = opts?.type || "number";
    const resolvedPlaceholder = opts?.placeholder ?? (inputType === "number" ? "___" : "");
    return (
      <div className="relative flex items-center">
        <Input
          type={inputType}
          readOnly={locked}
          tabIndex={locked ? -1 : undefined}
          onWheel={(e) => {
            if (inputType === "number") {
              e.currentTarget.blur();
            }
          }}
          value={val}
          onChange={(e) => setForm((f) => ({ ...f, [fieldKey]: e.target.value }))}
          placeholder={resolvedPlaceholder}
          className={`${isEditMode ? "pr-8" : ""} ${
            locked
              ? "bg-slate-50 text-slate-700 border-slate-200 cursor-default"
              : isEditMode
                ? "bg-white border-emerald-500 ring-1 ring-emerald-500/20"
                : ""
          }`}
        />
        {isEditMode && (
          <button
            type="button"
            onClick={() => toggleFormFieldLock(String(fieldKey))}
            title={locked ? "Déverrouiller ce champ pour modification" : "Verrouiller ce champ"}
            aria-label={locked ? "Modifier ce champ" : "Verrouiller ce champ"}
            className={`absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors ${
              locked
                ? "text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
                : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
            }`}
          >
            {locked ? <Pencil className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>
    );
  };

  const computedFormTotals = useMemo(() => {
    const hT = toNumOrNull(form.huntersTouristes);
    const hRC = toNumOrNull(form.huntersResidentsCoutumiers);
    const huntersTotal =
      hT !== null || hRC !== null ? Math.round((hT ?? 0) + (hRC ?? 0)) : toNumOrNull(form.huntersTotal);

    const pT = toNumOrNull(form.permitsTouristes);
    const pR = toNumOrNull(form.permitsResidents);
    const pC = toNumOrNull(form.permitsCoutumiers);
    const permitsTotal =
      pT !== null || pR !== null || pC !== null
        ? Math.round((pT ?? 0) + (pR ?? 0) + (pC ?? 0))
        : toNumOrNull(form.permitsTotal);

    const fams = [
      toNumOrNull(form.prelevCanards),
      toNumOrNull(form.prelevColumbides),
      toNumOrNull(form.prelevFrancolins),
      toNumOrNull(form.prelevGangas),
      toNumOrNull(form.prelevPhacocheres),
      toNumOrNull(form.prelevPintades),
    ];
    const prelevTotal = fams.some((v) => v !== null)
      ? Math.round(fams.reduce<number>((sum, v) => sum + (v ?? 0), 0))
      : toNumOrNull(form.prelevTotal);

    const fQ = toNumOrNull(form.falemeQuota);
    const fE = toNumOrNull(form.falemeExecute);
    const falemeTauxPct =
      fQ !== null && fQ > 0 && fE !== null
        ? Math.round((fE / fQ) * 10000) / 100
        : toNumOrNull(form.falemeTauxPct);

    const permitSubParts = [
      toNumOrNull(form.recettesPermisPetiteChasseFcfa),
      toNumOrNull(form.recettesPermisGibierEauFcfa),
      toNumOrNull(form.recettesPermisGrandeChasseFcfa),
    ];
    const hasPermitSubStreams = permitSubParts.some((v) => v !== null);
    const permisAutoTotal = hasPermitSubStreams
      ? Math.round(permitSubParts.reduce<number>((sum, v) => sum + (v ?? 0), 0))
      : toNumOrNull(form.recettesPermisFcfa);

    const amodSubParts = [
      toNumOrNull(form.recettesLicenceAmodiationFcfa),
      toNumOrNull(form.recettesTaxeAmodiationFcfa),
      toNumOrNull(form.recettesAutresRedevancesFcfa),
    ];
    const hasAmodSubStreams = amodSubParts.some((v) => v !== null);
    const amodAutoTotal = hasAmodSubStreams
      ? Math.round(amodSubParts.reduce<number>((sum, v) => sum + (v ?? 0), 0))
      : toNumOrNull(form.recettesAmodiationFcfa);

    const revParts = [
      permisAutoTotal,
      toNumOrNull(form.recettesTaxesAbattageFcfa),
      amodAutoTotal,
      toNumOrNull(form.recettesContentieuxFcfa),
    ];
    const hasRevStreams = revParts.some((v) => v !== null);
    const recettesAutoTotal = hasRevStreams
      ? Math.round(revParts.reduce<number>((sum, v) => sum + (v ?? 0), 0))
      : toNumOrNull(form.recettesFcfa);

    return {
      huntersTotal,
      permitsTotal,
      prelevTotal,
      falemeTauxPct,
      hasPermitSubStreams,
      permisAutoTotal,
      hasAmodSubStreams,
      amodAutoTotal,
      hasRevStreams,
      recettesAutoTotal,
    };
  }, [form]);

  const handleSaveForm = () => {
    const yearNum = parseInt(form.year, 10);
    if (!Number.isInteger(yearNum) || yearNum < 1990 || yearNum > 2100) {
      toast.error("Veuillez saisir une année valide (ex: 2025).");
      return;
    }
    const isModifyingExisting = editingYear !== null || rows.some((r) => r.year === yearNum && !r.isLiveCampaign);
    if (isModifyingExisting && !editAdminPassword.trim()) {
      toast.error("Veuillez saisir votre code / mot de passe Administrateur pour confirmer la modification.");
      return;
    }
    saveRowMutation.mutate({
      year: yearNum,
      body: {
        campaignLabel: form.campaignLabel.trim() || `${yearNum - 1}-${yearNum}`,
        huntersTouristes: toNumOrNull(form.huntersTouristes),
        huntersResidentsCoutumiers: toNumOrNull(form.huntersResidentsCoutumiers),
        huntersTotal: computedFormTotals.huntersTotal,
        permitsTouristes: toNumOrNull(form.permitsTouristes),
        permitsResidents: toNumOrNull(form.permitsResidents),
        permitsCoutumiers: toNumOrNull(form.permitsCoutumiers),
        permitsTotal: computedFormTotals.permitsTotal,
        prelevCanards: toNumOrNull(form.prelevCanards),
        prelevColumbides: toNumOrNull(form.prelevColumbides),
        prelevFrancolins: toNumOrNull(form.prelevFrancolins),
        prelevGangas: toNumOrNull(form.prelevGangas),
        prelevPhacocheres: toNumOrNull(form.prelevPhacocheres),
        prelevPintades: toNumOrNull(form.prelevPintades),
        prelevTotal: computedFormTotals.prelevTotal,
        falemeQuota: toNumOrNull(form.falemeQuota),
        falemeExecute: toNumOrNull(form.falemeExecute),
        falemeTauxPct: computedFormTotals.falemeTauxPct,
        recettesPermisPetiteChasseFcfa: toNumOrNull(form.recettesPermisPetiteChasseFcfa),
        recettesPermisGibierEauFcfa: toNumOrNull(form.recettesPermisGibierEauFcfa),
        recettesPermisGrandeChasseFcfa: toNumOrNull(form.recettesPermisGrandeChasseFcfa),
        recettesPermisFcfa: computedFormTotals.permisAutoTotal,
        recettesTaxesAbattageFcfa: toNumOrNull(form.recettesTaxesAbattageFcfa),
        recettesLicenceAmodiationFcfa: toNumOrNull(form.recettesLicenceAmodiationFcfa),
        recettesTaxeAmodiationFcfa: toNumOrNull(form.recettesTaxeAmodiationFcfa),
        recettesAutresRedevancesFcfa: toNumOrNull(form.recettesAutresRedevancesFcfa),
        recettesAmodiationFcfa: computedFormTotals.amodAutoTotal,
        recettesContentieuxFcfa: toNumOrNull(form.recettesContentieuxFcfa),
        recettesLignes: form.recettesLignes,
        recettesFcfa: computedFormTotals.recettesAutoTotal,
        source: form.source.trim() || "DEFCCS",
        notes: form.notes.trim() || null,
        ...(isModifyingExisting ? { adminPassword: editAdminPassword } : {}),
      },
    });
  };

  const sortedExplorerRows = useMemo(() => {
    const q = explorerSearch.trim().toLowerCase();
    const filtered = q
      ? rows.filter((r) => {
          const hay = `${r.campaignLabel} ${r.year} ${r.source || ""} ${r.notes || ""}`.toLowerCase();
          return hay.includes(q);
        })
      : [...rows];

    filtered.sort((a, b) => {
      if (explorerSort === "year_asc") return a.year - b.year;
      if (explorerSort === "recettes_desc") return (b.recettesFcfa ?? -1) - (a.recettesFcfa ?? -1);
      if (explorerSort === "hunters_desc") return (b.huntersTotal ?? -1) - (a.huntersTotal ?? -1);
      return b.year - a.year;
    });
    return filtered;
  }, [rows, explorerSearch, explorerSort]);

  const sortedByYearDesc = useMemo(
    () => [...rows].sort((a, b) => b.year - a.year),
    [rows]
  );

  const latestCampaignYear = sortedByYearDesc[0]?.year ?? null;

  const activeFolderRow = useMemo(
    () =>
      viewMode === "folder" && selectedFolderYear !== null
        ? rows.find((r) => r.year === selectedFolderYear) ?? null
        : null,
    [viewMode, selectedFolderYear, rows]
  );

  const activeFolderIndex = useMemo(
    () =>
      activeFolderRow
        ? sortedByYearDesc.findIndex((r) => r.year === activeFolderRow.year)
        : -1,
    [activeFolderRow, sortedByYearDesc]
  );

  const openCampaignFolder = (year: number) => {
    setSelectedFolderYear(year);
    setViewMode("folder");
    setPressureSelectedYear(String(year));
    setSelectedLinesYear(String(year));
  };

  const openConsolidatedView = () => {
    setSelectedFolderYear(null);
    setViewMode("consolidated");
    setPressureSelectedYear("all");
  };

  const backToExplorer = () => {
    setSelectedFolderYear(null);
    setViewMode("explorer");
  };

  const navigateAdjacentFolder = (delta: -1 | 1) => {
    if (activeFolderIndex < 0) return;
    const nextIdx = activeFolderIndex + delta;
    if (nextIdx < 0 || nextIdx >= sortedByYearDesc.length) return;
    openCampaignFolder(sortedByYearDesc[nextIdx].year);
  };

  const consolidatedTotals = useMemo(() => {
    return {
      hunters: sumOf(rows, (r) => r.huntersTotal),
      permits: sumOf(rows, (r) => r.permitsTotal),
      prelevements: sumOf(rows, (r) => r.prelevTotal),
      recettes: sumOf(rows, (r) => r.recettesFcfa),
    };
  }, [rows]);

  const scopedRows = useMemo(
    () => (viewMode === "folder" && activeFolderRow ? [activeFolderRow] : rows),
    [viewMode, activeFolderRow, rows]
  );

  const isSingleFolderView = viewMode === "folder" && Boolean(activeFolderRow);

  const huntersPermitsRows = useMemo(
    () => scopedRows.filter((r) => r.huntersTotal !== null || r.permitsTotal !== null),
    [scopedRows]
  );
  const prelevRows = useMemo(
    () => scopedRows.filter((r) => r.prelevTotal !== null || r.prelevColumbides !== null),
    [scopedRows]
  );
  const falemeRows = useMemo(
    () => scopedRows.filter((r) => r.falemeQuota !== null || r.falemeExecute !== null),
    [scopedRows]
  );

  const scopedShootingPlans = useMemo(() => {
    const byFolder =
      isSingleFolderView && activeFolderRow
        ? allShootingPlans.filter((p) => p.year === activeFolderRow.year)
        : allShootingPlans;
    if (selectedShootingZone === "all") return byFolder;
    return byFolder.filter((p) => p.zoneName === selectedShootingZone);
  }, [allShootingPlans, isSingleFolderView, activeFolderRow, selectedShootingZone]);

  const showShootingPlansTab = !isReadOnly || allShootingPlans.length > 0;

  useEffect(() => {
    if (!showShootingPlansTab && activeTab === "faleme") {
      setActiveTab("hunters-permits");
    }
  }, [showShootingPlansTab, activeTab]);
  const recettesRows = useMemo(
    () => scopedRows.filter((r) => r.recettesFcfa !== null),
    [scopedRows]
  );

  const pressureCountByYear = useMemo(() => {
    const map = new Map<number, number>();
    for (const r of pressureArchiveData?.archivedRows || []) {
      map.set(r.year, (map.get(r.year) || 0) + 1);
    }
    return map;
  }, [pressureArchiveData]);

  return (
    <div
      className={
        embedded
          ? "flex flex-col h-full min-h-0 p-3 sm:p-4 w-full text-slate-950 gap-3"
          : "scodi-table-page p-3 sm:p-4 max-w-[1440px] mx-auto w-full text-slate-950 gap-3"
      }
    >
      {!isReadOnly && (
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.csv"
          className="hidden"
          onChange={handleFileChange}
        />
      )}

      {/* Barre supérieure fixe : Fil d'Ariane + Badge Lecture seule + Recherche + Bouton Vue consolidée */}
      <div className="shrink-0 bg-white border border-slate-200/90 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <div className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-950 min-w-0">
            <Folder className="h-4 w-4 text-emerald-700 fill-emerald-100 shrink-0" />
            {viewMode === "explorer" ? (
              <span className="truncate">Archives / Toutes les campagnes (Explorateur)</span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={backToExplorer}
                  className="text-slate-600 hover:text-emerald-800 hover:underline whitespace-nowrap"
                >
                  Archives
                </button>
                <span className="text-slate-400">/</span>
                <span className="truncate text-slate-950">
                  {isSingleFolderView
                    ? `Campagne ${activeFolderRow?.campaignLabel}`
                    : data?.yearRange
                      ? `Vue consolidée (${data.yearRange.min} - ${data.yearRange.max})`
                      : "Vue consolidée"}
                </span>
              </>
            )}
          </div>

          {isReadOnly && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-900 whitespace-nowrap shrink-0">
              <Lock className="h-3 w-3 text-emerald-700 shrink-0" />
              <span>Lecture seule - {scopeBadgeLabel}</span>
            </span>
          )}

          {isSingleFolderView && sortedByYearDesc.length > 1 && (
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 shrink-0">
              <button
                type="button"
                disabled={activeFolderIndex <= 0}
                onClick={() => navigateAdjacentFolder(-1)}
                title="Campagne plus récente"
                className="p-1 rounded hover:bg-white text-slate-700 disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={activeFolderIndex < 0 || activeFolderIndex >= sortedByYearDesc.length - 1}
                onClick={() => navigateAdjacentFolder(1)}
                title="Campagne plus ancienne"
                className="p-1 rounded hover:bg-white text-slate-700 disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {viewMode === "explorer" && (
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={explorerSearch}
              onChange={(e) => setExplorerSearch(e.target.value)}
              placeholder="Rechercher une campagne..."
              className="h-8 pl-8 pr-3 text-xs bg-slate-50 border-slate-200 rounded-lg"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {data?.activeCampaign?.isActive && viewMode === "explorer" && (
            <button
              type="button"
              onClick={() => openCampaignFolder(data.activeCampaign!.year)}
              title="Ouvrir le dossier de la campagne active en cours"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 px-2.5 h-8 text-xs font-semibold text-emerald-950 whitespace-nowrap shrink-0 transition-colors"
            >
              <span className="inline-flex h-2.5 w-2.5 items-center justify-center rounded-full border border-emerald-600 shrink-0">
                <span className="h-1 w-1 rounded-full bg-slate-950" />
              </span>
              <span>En cours : {data.activeCampaign.campaignLabel}</span>
            </button>
          )}
          {viewMode !== "explorer" && (
            <Button
              type="button"
              variant="outline"
              onClick={backToExplorer}
              className="border-slate-300 bg-white text-slate-900 hover:bg-slate-50 text-xs font-semibold h-8 px-3 rounded-lg whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5 mr-1.5 shrink-0" />
              Dossiers
            </Button>
          )}

          {viewMode !== "consolidated" && (
            <Button
              type="button"
              onClick={openConsolidatedView}
              className="bg-[#15803d] hover:bg-[#166534] text-white text-xs font-semibold h-8 px-3 rounded-lg whitespace-nowrap shrink-0 shadow-2xs"
            >
              <TrendingUp className="h-3.5 w-3.5 mr-1.5 shrink-0" />
              Vue consolidée (Toutes les campagnes)
            </Button>
          )}
        </div>
      </div>

      {/* Mode 1 : Explorateur de dossiers par campagne (style Windows / Mac) */}
      {viewMode === "explorer" && (
        <>
          {/* Barre d'outils fixe de l'explorateur */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Basculeur Grille / Liste */}
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setExplorerLayout("grid")}
                  title="Vue en dossiers (grille)"
                  className={`p-1.5 rounded-md transition-colors ${
                    explorerLayout === "grid"
                      ? "bg-emerald-50 text-emerald-800"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setExplorerLayout("list")}
                  title="Vue en liste"
                  className={`p-1.5 rounded-md transition-colors ${
                    explorerLayout === "list"
                      ? "bg-emerald-50 text-emerald-800"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Tri */}
              <select
                value={explorerSort}
                onChange={(e) => setExplorerSort(e.target.value as any)}
                aria-label="Trier les dossiers de campagnes"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-600"
              >
                <option value="year_desc">Trier par : Année (Décroissant)</option>
                <option value="year_asc">Trier par : Année (Croissant)</option>
                <option value="recettes_desc">Trier par : Recettes (Décroissant)</option>
                <option value="hunters_desc">Trier par : Chasseurs (Décroissant)</option>
              </select>

              {!isReadOnly && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isParsingFile}
                  className="border-slate-200 bg-white text-slate-900 hover:bg-slate-50 text-xs font-semibold h-8 px-2.5 rounded-lg whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5 mr-1.5 text-slate-700 shrink-0" />
                  {isParsingFile ? "Analyse..." : "Importer"}
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                onClick={handleDownloadTemplateExcel}
                className="border-slate-200 bg-white text-slate-900 hover:bg-slate-50 text-xs font-semibold h-8 px-2.5 rounded-lg whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5 text-emerald-800 shrink-0" />
                {rows.length > 0 ? "Exporter" : "Modèle Excel"}
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={handleDownloadCsv}
                className="border-slate-200 bg-white text-slate-900 hover:bg-slate-50 text-xs font-semibold h-8 px-2.5 rounded-lg whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5 mr-1.5 text-slate-700 shrink-0" />
                CSV
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => setStatsModalOpen(true)}
                className="border-slate-200 bg-white hover:bg-emerald-50 text-slate-950 text-xs font-semibold h-8 px-2.5 rounded-lg whitespace-nowrap shrink-0"
              >
                <BarChart3 className="h-3.5 w-3.5 mr-1.5 text-emerald-800 shrink-0" />
                Stats
              </Button>

              {!isReadOnly && (
                <Button
                  type="button"
                  onClick={openAddModal}
                  className="bg-slate-950 hover:bg-slate-800 text-white text-xs font-semibold h-8 px-3 rounded-lg whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  Nouveau dossier
                </Button>
              )}
            </div>

            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
              {sortedExplorerRows.length} dossier{sortedExplorerRows.length > 1 ? "s" : ""}
              {data?.yearRange ? ` · Période ${data.yearRange.min} - ${data.yearRange.max}` : ""}
            </span>
          </div>

          {/* Zone scrollable interne des dossiers */}
          {isLoading ? (
            <div className="flex-1 min-h-0 flex items-center justify-center bg-white rounded-xl border border-slate-200 text-sm text-slate-600">
              Chargement des dossiers de campagnes...
            </div>
          ) : rows.length === 0 ? (
            <div className="flex-1 min-h-0 flex items-center justify-center bg-white rounded-xl border border-slate-200">
              <EmptyArchiveState
                readOnly={isReadOnly}
                scopeLabel={scopeBadgeLabel}
                onImport={!isReadOnly ? () => fileInputRef.current?.click() : undefined}
                onCreate={!isReadOnly ? openAddModal : undefined}
              />
            </div>
          ) : explorerLayout === "grid" ? (
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 pb-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                {/* Dossier spécial Synthèse Globale / Vue consolidée (vert clair) */}
                <button
                  type="button"
                  onClick={openConsolidatedView}
                  className="group text-left rounded-xl bg-emerald-50 hover:bg-emerald-100/80 text-emerald-950 p-4 shadow-2xs hover:shadow-md transition-all border border-emerald-300 hover:border-emerald-500 flex flex-col justify-between min-h-[188px]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="h-10 w-10 rounded-lg bg-emerald-100 border border-emerald-300/80 flex items-center justify-center shrink-0 group-hover:bg-emerald-200/70 transition-colors">
                      <FolderKanban className="h-5 w-5 text-emerald-700" />
                    </div>
                    <span className="inline-flex items-center rounded-full bg-emerald-200/70 border border-emerald-300/80 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-900 whitespace-nowrap">
                      Synthèse Globale
                    </span>
                  </div>

                  <div className="mt-3 space-y-2.5">
                    <h3 className="text-sm font-bold text-emerald-950 leading-tight">
                      Vue consolidée{" "}
                      {data?.yearRange ? `(${data.yearRange.min} - ${data.yearRange.max})` : ""}
                    </h3>
                    <div className="space-y-1 text-xs text-emerald-900">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-emerald-800/85">Chasseurs :</span>
                        <span className="font-bold text-emerald-950 tabular-nums">
                          {fmtInt(consolidatedTotals.hunters)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-emerald-800/85">Permis :</span>
                        <span className="font-bold text-emerald-950 tabular-nums">
                          {fmtInt(consolidatedTotals.permits)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-emerald-800/85">Prélèvements :</span>
                        <span className="font-bold text-emerald-950 tabular-nums">
                          {fmtInt(consolidatedTotals.prelevements)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-emerald-800/85">Recettes :</span>
                        <span className="font-extrabold text-emerald-800 tabular-nums">
                          {fmtCompactFcfa(consolidatedTotals.recettes)}
                        </span>
                      </div>
                    </div>
                  </div>
                </button>

                {/* Un dossier cliquable par année de campagne */}
                {sortedExplorerRows.map((r) => {
                  const isLive = Boolean(r.isLiveCampaign);
                  const isLatest = r.year === latestCampaignYear;
                  const tab3Count = pressureCountByYear.get(r.year) || 0;
                  const customLinesCount = r.recettesLignes?.length || 0;
                  return (
                    <div
                      key={r.year}
                      role="button"
                      tabIndex={0}
                      onClick={() => openCampaignFolder(r.year)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openCampaignFolder(r.year);
                        }
                      }}
                      className={`group text-left rounded-xl bg-white p-4 border transition-all cursor-pointer flex flex-col justify-between min-h-[188px] shadow-2xs hover:shadow-md ${
                        isLive
                          ? "border-emerald-500 ring-1 ring-emerald-500/25 hover:border-emerald-700"
                          : isLatest
                            ? "border-emerald-400/90 ring-1 ring-emerald-500/20 hover:border-emerald-600"
                            : "border-slate-200/90 hover:border-emerald-500"
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="h-9 w-9 rounded-lg bg-amber-50 border border-amber-200/80 flex items-center justify-center shrink-0 group-hover:bg-amber-100/80 transition-colors">
                            <Folder className="h-5 w-5 text-amber-500 fill-amber-300/75" />
                          </div>
                          {isLive ? (
                            <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-900 whitespace-nowrap">
                              <span className="inline-flex h-2.5 w-2.5 items-center justify-center rounded-full border border-emerald-600">
                                <span className="h-1 w-1 rounded-full bg-slate-950" />
                              </span>
                              En cours (Live)
                            </span>
                          ) : (
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${
                                isLatest
                                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                  : "bg-slate-50 text-slate-600 border-slate-200"
                              }`}
                            >
                              {isLatest ? "Dernière campagne" : "Archivée"}
                            </span>
                          )}
                        </div>

                        <h3 className="mt-2.5 text-sm font-bold text-slate-950 group-hover:text-emerald-900 transition-colors">
                          Campagne {r.campaignLabel}
                        </h3>

                        <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                          <div className="min-w-0">
                            <div className="text-[10.5px] text-slate-500">Chasseurs</div>
                            <div className="font-bold text-slate-950 tabular-nums truncate">
                              {fmtInt(r.huntersTotal)}
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[10.5px] text-slate-500">Permis</div>
                            <div className="font-bold text-slate-950 tabular-nums truncate">
                              {fmtInt(r.permitsTotal)}
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[10.5px] text-slate-500">Prélèvements</div>
                            <div className="font-bold text-slate-950 tabular-nums truncate">
                              {fmtInt(r.prelevTotal)}
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[10.5px] text-slate-500">Recettes</div>
                            <div className="font-bold text-slate-950 tabular-nums truncate">
                              {fmtCompactFcfa(r.recettesFcfa)}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
                        <span className="truncate">
                          {r.source || "DEFCCS"}
                          {tab3Count > 0 ? ` · ${tab3Count} lignes Tab. 3` : ""}
                          {customLinesCount > 0 ? ` · ${customLinesCount} recettes` : ""}
                        </span>
                        {!isReadOnly && (
                          <div
                            className="inline-flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isLive ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setFreezeReason("");
                                  setFreezeConfirmOpen(true);
                                }}
                                title={`Figer la campagne ${r.campaignLabel} dans les archives`}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[10px] font-semibold text-emerald-900 whitespace-nowrap"
                              >
                                <Archive className="h-3 w-3 shrink-0" />
                                Figer
                              </button>
                            ) : (
                              <>
                                {r.canUnfreezeLive && (
                                  <button
                                    type="button"
                                    onClick={() => setUnfreezeConfirmOpen(true)}
                                    title={`Défiger et reprendre le mode Live pour ${r.campaignLabel}`}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[10px] font-semibold text-amber-900 whitespace-nowrap"
                                  >
                                    <RotateCcw className="h-3 w-3 shrink-0" />
                                    Défiger
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditModal(r)}
                                  title={`Modifier la campagne ${r.campaignLabel}`}
                                  className="p-1 rounded hover:bg-slate-100 text-slate-600 hover:text-slate-950"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(r)}
                                  title={`Supprimer le dossier ${r.campaignLabel}`}
                                  className="p-1 rounded hover:bg-rose-50 text-slate-500 hover:text-rose-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Vue Explorateur en mode Liste plein cadre */
            <div className="scodi-table-card">
              <div className="scodi-table-scroll">
                <table className="w-full text-xs text-slate-950 border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200">
                    <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-700">
                      <th className="py-2.5 px-3 text-left">Dossier de campagne</th>
                      <th className="py-2.5 px-3 text-right">Chasseurs</th>
                      <th className="py-2.5 px-3 text-right">Permis</th>
                      <th className="py-2.5 px-3 text-right">Prélèvements</th>
                      <th className="py-2.5 px-3 text-right">Recettes</th>
                      <th className="py-2.5 px-3 text-left">Source</th>
                      <th className="py-2.5 px-3 text-center w-24">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    <tr
                      onClick={openConsolidatedView}
                      className="bg-emerald-50/90 hover:bg-emerald-100/80 cursor-pointer font-bold text-emerald-950"
                    >
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <FolderKanban className="h-4 w-4 text-emerald-700 shrink-0" />
                          Vue consolidée {data?.yearRange ? `(${data.yearRange.min} - ${data.yearRange.max})` : ""}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(consolidatedTotals.hunters)}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(consolidatedTotals.permits)}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(consolidatedTotals.prelevements)}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{fmtCompactFcfa(consolidatedTotals.recettes)}</td>
                      <td className="py-2.5 px-3 text-emerald-800">Synthèse Globale ({rows.length} dossiers)</td>
                      <td className="py-2.5 px-3 text-center text-[11px] text-emerald-800">Ouvrir</td>
                    </tr>
                    {sortedExplorerRows.map((r) => (
                      <tr
                        key={r.year}
                        onClick={() => openCampaignFolder(r.year)}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="py-2.5 px-3 font-bold whitespace-nowrap">
                          <span className="inline-flex items-center gap-2">
                            <Folder className="h-4 w-4 text-amber-500 fill-amber-300/70 shrink-0" />
                            Campagne {r.campaignLabel}
                            {r.isLiveCampaign && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                                <span className="inline-flex h-2 w-2 items-center justify-center rounded-full border border-emerald-600">
                                  <span className="h-1 w-1 rounded-full bg-slate-950" />
                                </span>
                                Live
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(r.huntersTotal)}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(r.permitsTotal)}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(r.prelevTotal)}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-semibold">{fmtCompactFcfa(r.recettesFcfa)}</td>
                        <td className="py-2.5 px-3 text-slate-600 truncate max-w-[200px]">{r.source || "DEFCCS"}</td>
                        <td
                          className="py-2.5 px-3 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isReadOnly ? (
                            <span className="text-[11px] font-semibold text-emerald-800">Ouvrir</span>
                          ) : r.isLiveCampaign ? (
                            <button
                              type="button"
                              onClick={() => {
                                setFreezeReason("");
                                setFreezeConfirmOpen(true);
                              }}
                              title="Figer cette campagne active dans les archives"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-[10.5px] font-semibold text-emerald-900 whitespace-nowrap"
                            >
                              <Archive className="h-3 w-3 shrink-0" />
                              Figer
                            </button>
                          ) : (
                            <div className="inline-flex items-center justify-center gap-1">
                              {r.canUnfreezeLive && (
                                <button
                                  type="button"
                                  onClick={() => setUnfreezeConfirmOpen(true)}
                                  title="Défiger et reprendre le mode Live"
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[10px] font-semibold text-amber-900 whitespace-nowrap"
                                >
                                  <RotateCcw className="h-3 w-3 shrink-0" />
                                  Défiger
                                </button>
                              )}
                              <RowActions onEdit={() => openEditModal(r)} onDelete={() => setDeleteTarget(r)} />
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Mode 2 & 3 : Vue Consolidée OU Vue Dossier spécifique (5 onglets plein cadre, défilement interne uniquement) */}
      {viewMode !== "explorer" && (
        <Tabs value={activeTab} onValueChange={setActiveTab} className="scodi-table-tabs gap-3">
          <div className="shrink-0 bg-white border border-slate-300 p-1 rounded-xl flex flex-wrap items-center justify-between gap-2">
            <TabsList className="bg-transparent p-0 h-auto flex flex-wrap gap-1 justify-start">
              <TabsTrigger
                value="hunters-permits"
                className="text-xs font-semibold text-slate-800 hover:text-slate-950 border border-transparent data-[state=active]:bg-emerald-100 data-[state=active]:text-emerald-950 data-[state=active]:border-emerald-300 data-[state=active]:shadow-none px-3 py-1.5 rounded-lg"
              >
                Chasseurs et Permis
              </TabsTrigger>
              <TabsTrigger
                value="prelevements"
                className="text-xs font-semibold text-slate-800 hover:text-slate-950 border border-transparent data-[state=active]:bg-emerald-100 data-[state=active]:text-emerald-950 data-[state=active]:border-emerald-300 data-[state=active]:shadow-none px-3 py-1.5 rounded-lg"
              >
                Prélèvements par famille
              </TabsTrigger>
              {showShootingPlansTab && (
                <TabsTrigger
                  value="faleme"
                  className="text-xs font-semibold text-slate-800 hover:text-slate-950 border border-transparent data-[state=active]:bg-emerald-100 data-[state=active]:text-emerald-950 data-[state=active]:border-emerald-300 data-[state=active]:shadow-none px-3 py-1.5 rounded-lg"
                >
                  Plans de tir
                </TabsTrigger>
              )}
              <TabsTrigger
                value="recettes"
                className="text-xs font-semibold text-slate-800 hover:text-slate-950 border border-transparent data-[state=active]:bg-emerald-100 data-[state=active]:text-emerald-950 data-[state=active]:border-emerald-300 data-[state=active]:shadow-none px-3 py-1.5 rounded-lg"
              >
                Recettes encaissées
              </TabsTrigger>
              <TabsTrigger
                value="pression-regionale"
                className="text-xs font-semibold text-slate-800 hover:text-slate-950 border border-transparent data-[state=active]:bg-emerald-100 data-[state=active]:text-emerald-950 data-[state=active]:border-emerald-300 data-[state=active]:shadow-none px-3 py-1.5 rounded-lg"
              >
                Suivi régional (Tab. 3)
              </TabsTrigger>
              <TabsTrigger
                value="amodiataires"
                className="text-xs font-semibold text-slate-800 hover:text-slate-950 border border-transparent data-[state=active]:bg-emerald-100 data-[state=active]:text-emerald-950 data-[state=active]:border-emerald-300 data-[state=active]:shadow-none px-3 py-1.5 rounded-lg"
              >
                Amodiataires et Zones Amodiées
              </TabsTrigger>
            </TabsList>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {!isReadOnly && isSingleFolderView && activeFolderRow && (
                activeFolderRow.isLiveCampaign ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setFreezeReason("");
                      setFreezeConfirmOpen(true);
                    }}
                    className="border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-950 text-xs font-semibold h-8 px-2.5 rounded-lg whitespace-nowrap"
                  >
                    <Archive className="h-3.5 w-3.5 mr-1.5 text-emerald-800 shrink-0" />
                    Figer en archive
                  </Button>
                ) : (
                  <>
                    {activeFolderRow.canUnfreezeLive && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setUnfreezeConfirmOpen(true)}
                        className="border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-semibold h-8 px-2.5 rounded-lg whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5 mr-1.5 text-amber-800 shrink-0" />
                        Défiger (Reprendre le Live)
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => openEditModal(activeFolderRow)}
                      className="border-slate-300 bg-white hover:bg-slate-50 text-slate-950 text-xs font-semibold h-8 px-2.5 rounded-lg whitespace-nowrap"
                    >
                      <Pencil className="h-3.5 w-3.5 mr-1.5 text-slate-700 shrink-0" />
                      Modifier {activeFolderRow.campaignLabel}
                    </Button>
                  </>
                )
              )}
              <Button
                type="button"
                variant="outline"
                onClick={handleDownloadTemplateExcel}
                className="border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold h-8 px-2.5 rounded-lg whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5 text-emerald-800 shrink-0" />
                Excel
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setStatsModalOpen(true)}
                className="border-slate-300 bg-white hover:bg-emerald-50 text-slate-950 text-xs font-semibold h-8 px-3 rounded-lg whitespace-nowrap"
              >
                <BarChart3 className="h-3.5 w-3.5 mr-1.5 text-emerald-800 shrink-0" />
                Stats
              </Button>

              {!isReadOnly && (
                <Button
                  type="button"
                  onClick={openAddModal}
                  className="bg-slate-950 hover:bg-slate-800 text-white text-xs font-semibold h-8 px-3 rounded-lg whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  Ajouter une année
                </Button>
              )}
            </div>
          </div>

          {/* Onglet 1 : Chasseurs et Permis (Tableaux 12 et 13) */}
          <TabsContent value="hunters-permits" className="scodi-table-tab-panel">
            <Card className="scodi-table-card bg-white border border-slate-300 shadow-none rounded-xl">
              <CardHeader className="shrink-0 py-3 px-4 border-b border-slate-200 flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-sm font-bold text-slate-950">
                  {isSingleFolderView
                    ? `Chasseurs enregistrés et permis délivrés - Campagne ${activeFolderRow?.campaignLabel}`
                    : "Historique des chasseurs enregistrés et des permis délivrés"}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0 flex-1 min-h-0 flex flex-col">
                {isLoading ? (
                  <div className="py-10 text-center text-sm text-slate-700">Chargement...</div>
                ) : huntersPermitsRows.length === 0 ? (
                  <EmptyArchiveState
                    readOnly={isReadOnly}
                    scopeLabel={scopeBadgeLabel}
                    campaignLabel={isSingleFolderView ? activeFolderRow?.campaignLabel : undefined}
                    onEditFolder={!isReadOnly && isSingleFolderView && activeFolderRow ? () => openEditModal(activeFolderRow) : undefined}
                    onImport={!isReadOnly ? () => fileInputRef.current?.click() : undefined}
                  />
                ) : (
                  <div className="scodi-table-scroll">
                    <table className="w-full text-xs text-slate-950 border-collapse">
                      <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300">
                        <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-800">
                          <th className="py-2.5 px-3 text-left">Campagne</th>
                          <th className="py-2.5 px-3 text-right">Ch. Touristes</th>
                          <th className="py-2.5 px-3 text-right">Ch. Rés./Cout.</th>
                          <th className="py-2.5 px-3 text-right">Total Chasseurs</th>
                          <th className="py-2.5 px-3 text-right border-l border-slate-300">Permis Touristes</th>
                          <th className="py-2.5 px-3 text-right">Permis Résidents</th>
                          <th className="py-2.5 px-3 text-right">Permis Coutumiers</th>
                          <th className="py-2.5 px-3 text-right">Total Permis</th>
                          {!isReadOnly && <th className="py-2.5 px-3 text-center w-20">Actions</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {huntersPermitsRows.map((r) => (
                          <tr key={r.year} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-bold text-slate-950 whitespace-nowrap">
                              {r.campaignLabel}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums">{fmtInt(r.huntersTouristes)}</td>
                            <td className="py-2 px-3 text-right tabular-nums">{fmtInt(r.huntersResidentsCoutumiers)}</td>
                            <td className="py-2 px-3 text-right tabular-nums font-bold">{fmtInt(r.huntersTotal)}</td>
                            <td className="py-2 px-3 text-right tabular-nums border-l border-slate-200">{fmtInt(r.permitsTouristes)}</td>
                            <td className="py-2 px-3 text-right tabular-nums">{fmtInt(r.permitsResidents)}</td>
                            <td className="py-2 px-3 text-right tabular-nums">{fmtInt(r.permitsCoutumiers)}</td>
                            <td className="py-2 px-3 text-right tabular-nums font-bold">{fmtInt(r.permitsTotal)}</td>
                            {!isReadOnly && (
                              <td className="py-2 px-3 text-center">
                                {r.isLiveCampaign ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                                    Live
                                  </span>
                                ) : (
                                  <RowActions onEdit={() => openEditModal(r)} onDelete={() => setDeleteTarget(r)} />
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                      {!isSingleFolderView && (
                        <tfoot className="sticky bottom-0 z-10 border-t-2 border-slate-300 font-bold text-slate-950">
                          <tr className="bg-emerald-50">
                            <td className="py-2.5 px-3">MOYENNE ANNUELLE</td>
                            <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(huntersPermitsRows, (r) => r.huntersTouristes))}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(huntersPermitsRows, (r) => r.huntersResidentsCoutumiers))}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(huntersPermitsRows, (r) => r.huntersTotal))}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums border-l border-slate-300">{fmtInt(avgOf(huntersPermitsRows, (r) => r.permitsTouristes))}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(huntersPermitsRows, (r) => r.permitsResidents))}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(huntersPermitsRows, (r) => r.permitsCoutumiers))}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(huntersPermitsRows, (r) => r.permitsTotal))}</td>
                            {!isReadOnly && <td className="py-2.5 px-3" />}
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

        {/* Onglet 2 : Prélèvements par grande famille (Tableau 14) */}
        <TabsContent value="prelevements" className="scodi-table-tab-panel">
          <Card className="scodi-table-card bg-white border border-slate-300 shadow-none rounded-xl">
            <CardHeader className="shrink-0 py-3 px-4 border-b border-slate-200">
              <CardTitle className="text-sm font-bold text-slate-950">
                {isSingleFolderView
                  ? `Prélèvements par grande famille cynégétique - Campagne ${activeFolderRow?.campaignLabel}`
                  : "Prélèvements de gibier enregistrés par grande famille cynégétique"}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 flex-1 min-h-0 flex flex-col">
              {isLoading ? (
                <div className="py-10 text-center text-sm text-slate-700">Chargement...</div>
              ) : prelevRows.length === 0 ? (
                <EmptyArchiveState
                  readOnly={isReadOnly}
                  scopeLabel={scopeBadgeLabel}
                  campaignLabel={isSingleFolderView ? activeFolderRow?.campaignLabel : undefined}
                  onEditFolder={!isReadOnly && isSingleFolderView && activeFolderRow ? () => openEditModal(activeFolderRow) : undefined}
                  onImport={!isReadOnly ? () => fileInputRef.current?.click() : undefined}
                />
              ) : (
                <div className="scodi-table-scroll">
                  <table className="w-full text-xs text-slate-950 border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300">
                      <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-800">
                        <th className="py-2.5 px-3 text-left">Année</th>
                        <th className="py-2.5 px-3 text-right">Canards</th>
                        <th className="py-2.5 px-3 text-right">Columbidés</th>
                        <th className="py-2.5 px-3 text-right">Francolins</th>
                        <th className="py-2.5 px-3 text-right">Gangas</th>
                        <th className="py-2.5 px-3 text-right">Phacochères</th>
                        <th className="py-2.5 px-3 text-right">Pintades</th>
                        <th className="py-2.5 px-3 text-right">Total</th>
                        {!isReadOnly && <th className="py-2.5 px-3 text-center w-20">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {prelevRows.map((r) => (
                        <tr key={r.year} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-bold text-slate-950">{r.year}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(r.prelevCanards)}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(r.prelevColumbides)}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(r.prelevFrancolins)}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(r.prelevGangas)}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(r.prelevPhacocheres)}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(r.prelevPintades)}</td>
                          <td className="py-2 px-3 text-right tabular-nums font-bold">{fmtInt(r.prelevTotal)}</td>
                          {!isReadOnly && (
                            <td className="py-2 px-3 text-center">
                              {r.isLiveCampaign ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                                  Live
                                </span>
                              ) : (
                                <RowActions onEdit={() => openEditModal(r)} onDelete={() => setDeleteTarget(r)} />
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                    {!isSingleFolderView && (
                      <tfoot className="sticky bottom-0 z-10 border-t-2 border-slate-300 font-bold text-slate-950">
                        <tr className="bg-emerald-50">
                          <td className="py-2.5 px-3">MOYENNE ANNUELLE</td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(prelevRows, (r) => r.prelevCanards))}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(prelevRows, (r) => r.prelevColumbides))}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(prelevRows, (r) => r.prelevFrancolins))}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(prelevRows, (r) => r.prelevGangas))}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(prelevRows, (r) => r.prelevPhacocheres))}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(prelevRows, (r) => r.prelevPintades))}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(avgOf(prelevRows, (r) => r.prelevTotal))}</td>
                          {!isReadOnly && <td className="py-2.5 px-3" />}
                        </tr>
                        <tr className="bg-emerald-100/70">
                          <td className="py-2 px-3">TOTAL CUMULÉ</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(sumOf(prelevRows, (r) => r.prelevCanards))}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(sumOf(prelevRows, (r) => r.prelevColumbides))}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(sumOf(prelevRows, (r) => r.prelevFrancolins))}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(sumOf(prelevRows, (r) => r.prelevGangas))}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(sumOf(prelevRows, (r) => r.prelevPhacocheres))}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(sumOf(prelevRows, (r) => r.prelevPintades))}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(sumOf(prelevRows, (r) => r.prelevTotal))}</td>
                          {!isReadOnly && <td className="py-2 px-3" />}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Onglet 3 : Plans de tir par zone et campagne (relié aux quotas Espèces Fauniques et circonscription) */}
        {showShootingPlansTab && (
        <TabsContent value="faleme" className="scodi-table-tab-panel">
          <Card className="scodi-table-card bg-white border border-slate-300 shadow-none rounded-xl">
            <CardHeader className="shrink-0 py-3 px-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-bold text-slate-950">
                  {isSingleFolderView
                    ? `Exécution des plans de tir - Campagne ${activeFolderRow?.campaignLabel}`
                    : "Exécution des plans de tir par zone cynégétique"}
                </CardTitle>
                <p className="text-xs text-slate-600 mt-0.5">
                  Quotas annuels fixés par arrêté (reliés à Espèces Fauniques) et filtrés par circonscription.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(shootingPlansData?.zones?.length ?? 0) > 1 && (
                  <select
                    value={selectedShootingZone}
                    onChange={(e) => setSelectedShootingZone(e.target.value)}
                    aria-label="Filtrer par zone de plan de tir"
                    className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
                  >
                    <option value="all">Toutes les zones ({shootingPlansData?.zones?.length})</option>
                    {shootingPlansData?.zones?.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                )}
                {!isReadOnly && (
                  <Button
                    type="button"
                    onClick={() => openShootingPlanModal()}
                    className="bg-slate-950 hover:bg-slate-800 text-white text-xs font-semibold h-8 px-3 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                    Nouveau plan de tir
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-0 flex-1 min-h-0 flex flex-col">
              {shootingPlansLoading ? (
                <div className="py-10 text-center text-sm text-slate-700">Chargement...</div>
              ) : scopedShootingPlans.length === 0 ? (
                <EmptyArchiveState
                  readOnly={isReadOnly}
                  scopeLabel={scopeBadgeLabel}
                  campaignLabel={isSingleFolderView ? activeFolderRow?.campaignLabel : undefined}
                />
              ) : (
                <div className="scodi-table-scroll">
                  <table className="w-full text-xs text-slate-950 border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300">
                      <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-800">
                        <th className="py-2.5 px-3 text-left">Campagne</th>
                        <th className="py-2.5 px-3 text-left">Zone et Circonscription</th>
                        <th className="py-2.5 px-3 text-right">Quota attribué</th>
                        <th className="py-2.5 px-3 text-right">Prélèvement exécuté</th>
                        <th className="py-2.5 px-3 text-right">Taux d&apos;exécution</th>
                        <th className="py-2.5 px-3 text-left">Espèces cibles (Arrêté)</th>
                        {!isReadOnly && <th className="py-2.5 px-3 text-center w-20">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {scopedShootingPlans.map((p) => (
                        <tr key={p.id} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-bold text-slate-950 whitespace-nowrap">
                            {p.campaignLabel}
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-bold text-slate-950">{p.zoneName}</div>
                            {(p.region || p.departement) && (
                              <div className="text-[11px] text-slate-500">
                                {[p.region, p.departement].filter(Boolean).join(" - ")}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums">{fmtInt(p.quota)}</td>
                          <td className="py-2 px-3 text-right tabular-nums font-bold">{fmtInt(p.executed)}</td>
                          <td className="py-2 px-3 text-right tabular-nums font-bold">{fmtPct(p.tauxPct)}</td>
                          <td className="py-2 px-3">
                            {p.speciesBreakdown.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {p.speciesBreakdown.slice(0, 5).map((sp, i) => (
                                  <span
                                    key={`${p.id}-${sp.speciesName}-${i}`}
                                    className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-950 whitespace-nowrap"
                                  >
                                    {sp.speciesName} {sp.executed}/{sp.quota}
                                  </span>
                                ))}
                                {p.speciesBreakdown.length > 5 && (
                                  <span className="text-[10.5px] text-slate-500">
                                    +{p.speciesBreakdown.length - 5}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">Global zone</span>
                            )}
                          </td>
                          {!isReadOnly && (
                            <td className="py-2 px-3 text-center">
                              <RowActions
                                onEdit={() => openShootingPlanModal(p)}
                                onDelete={() => setShootingDeleteTarget(p)}
                              />
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                    {!isSingleFolderView && scopedShootingPlans.length > 1 && (
                      <tfoot className="sticky bottom-0 z-10 border-t-2 border-slate-300 font-bold text-slate-950">
                        <tr className="bg-emerald-50">
                          <td colSpan={2} className="py-2.5 px-3">
                            MOYENNE ({scopedShootingPlans.length} plans)
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            {fmtInt(
                              Math.round(
                                scopedShootingPlans.reduce((s, r) => s + r.quota, 0) / scopedShootingPlans.length
                              )
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            {fmtInt(
                              Math.round(
                                scopedShootingPlans.reduce((s, r) => s + r.executed, 0) / scopedShootingPlans.length
                              )
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            {fmtPct(
                              Math.round(
                                (scopedShootingPlans.reduce((s, r) => s + r.tauxPct, 0) /
                                  scopedShootingPlans.length) *
                                  10
                              ) / 10
                            )}
                          </td>
                          <td className="py-2.5 px-3" />
                          {!isReadOnly && <td className="py-2.5 px-3" />}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        )}

        {/* Onglet 4 : Recettes encaissées (Tableaux 8, 11 et 16 DEFCCS + lignes dynamiques) */}
        <TabsContent value="recettes" className="scodi-table-tab-scroll space-y-4">
          <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
            <CardHeader className="py-3 px-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <CardTitle className="text-sm font-bold text-slate-950">
                {isSingleFolderView
                  ? `Recettes encaissées (FCFA) - Campagne ${activeFolderRow?.campaignLabel}`
                  : "Recettes annuelles encaissées de la chasse (FCFA)"}
              </CardTitle>
              {!isReadOnly && (
                <Button
                  type="button"
                  onClick={() => openAddRevenueLineModal(activeFolderRow?.year)}
                  className="bg-slate-950 hover:bg-slate-800 text-white text-xs font-semibold h-8 px-3 self-start sm:self-auto"
                >
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  Nouvelle ligne de recette
                </Button>
              )}
            </CardHeader>
            <CardContent className="p-0">
              {isLoading ? (
                <div className="py-10 text-center text-sm text-slate-700">Chargement...</div>
              ) : recettesRows.length === 0 ? (
                <EmptyArchiveState
                  readOnly={isReadOnly}
                  scopeLabel={scopeBadgeLabel}
                  campaignLabel={isSingleFolderView ? activeFolderRow?.campaignLabel : undefined}
                  onEditFolder={!isReadOnly && isSingleFolderView && activeFolderRow ? () => openEditModal(activeFolderRow) : undefined}
                  onImport={!isReadOnly ? () => fileInputRef.current?.click() : undefined}
                />
              ) : (
                <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                  <table className="w-full text-xs text-slate-950 border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300">
                      <tr className="text-[10px] font-bold uppercase tracking-wide text-slate-800 border-b border-slate-200">
                        <th rowSpan={2} className="py-2 px-2.5 text-left align-bottom whitespace-nowrap">Campagne</th>
                        <th colSpan={4} className="py-1.5 px-2.5 text-center border-l border-slate-300 bg-emerald-50/70 text-emerald-950">
                          Permis de chasse (FCFA)
                        </th>
                        <th colSpan={4} className="py-1.5 px-2.5 text-center border-l border-slate-300 bg-violet-50/70 text-violet-950">
                          Amodiation et Redevances (FCFA)
                        </th>
                        <th rowSpan={2} className="py-2 px-2.5 text-right align-bottom border-l border-slate-300 whitespace-nowrap">
                          Taxes abatt.
                        </th>
                        <th rowSpan={2} className="py-2 px-2.5 text-right align-bottom whitespace-nowrap">
                          Contentieux
                        </th>
                        <th rowSpan={2} className="py-2 px-2.5 text-right align-bottom border-l border-slate-300 whitespace-nowrap">
                          Total (FCFA)
                        </th>
                        {!isReadOnly && (
                          <th rowSpan={2} className="py-2 px-2 text-center align-bottom w-16">Actions</th>
                        )}
                      </tr>
                      <tr className="text-[10px] font-bold uppercase tracking-wide text-slate-700">
                        <th className="py-1.5 px-2 text-right border-l border-slate-300 whitespace-nowrap">P-Chasse</th>
                        <th className="py-1.5 px-2 text-right whitespace-nowrap">G-Eau</th>
                        <th className="py-1.5 px-2 text-right whitespace-nowrap">G-Chasse</th>
                        <th className="py-1.5 px-2 text-right font-extrabold text-slate-950 whitespace-nowrap">S/Total</th>
                        <th className="py-1.5 px-2 text-right border-l border-slate-300 whitespace-nowrap">Licence</th>
                        <th className="py-1.5 px-2 text-right whitespace-nowrap">Taxe amod.</th>
                        <th className="py-1.5 px-2 text-right whitespace-nowrap">Autres</th>
                        <th className="py-1.5 px-2 text-right font-extrabold text-slate-950 whitespace-nowrap">S/Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {recettesRows.map((r) => (
                        <tr key={r.year} className="hover:bg-slate-50">
                          <td className="py-2 px-2.5 font-bold text-slate-950 whitespace-nowrap">
                            {r.campaignLabel}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums border-l border-slate-200 whitespace-nowrap">
                            {fmtInt(r.recettesPermisPetiteChasseFcfa)}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(r.recettesPermisGibierEauFcfa)}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(r.recettesPermisGrandeChasseFcfa)}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums font-bold text-slate-950 whitespace-nowrap">
                            {fmtInt(r.recettesPermisFcfa)}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums border-l border-slate-200 whitespace-nowrap">
                            {fmtInt(r.recettesLicenceAmodiationFcfa)}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(r.recettesTaxeAmodiationFcfa)}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(r.recettesAutresRedevancesFcfa)}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums font-bold text-slate-950 whitespace-nowrap">
                            {fmtInt(r.recettesAmodiationFcfa)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums border-l border-slate-200 whitespace-nowrap">
                            {fmtInt(r.recettesTaxesAbattageFcfa)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(r.recettesContentieuxFcfa)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums font-bold border-l border-slate-300 whitespace-nowrap">
                            {fmtXof(r.recettesFcfa)}
                          </td>
                          {!isReadOnly && (
                            <td className="py-2 px-2 text-center">
                              {r.isLiveCampaign ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                                  Live
                                </span>
                              ) : (
                                <RowActions onEdit={() => openEditModal(r)} onDelete={() => setDeleteTarget(r)} />
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                    {!isSingleFolderView && summary && summary.recettes.count > 0 && (
                      <tfoot className="sticky bottom-0 z-10 border-t-2 border-slate-300 font-bold text-slate-950">
                        <tr className="bg-emerald-50">
                          <td className="py-2.5 px-2.5 whitespace-nowrap">MOYENNE</td>
                          <td className="py-2.5 px-2 text-right tabular-nums border-l border-slate-300 whitespace-nowrap">
                            {fmtInt(avgOf(recettesRows, (r) => r.recettesPermisPetiteChasseFcfa))}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(avgOf(recettesRows, (r) => r.recettesPermisGibierEauFcfa))}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(avgOf(recettesRows, (r) => r.recettesPermisGrandeChasseFcfa))}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(avgOf(recettesRows, (r) => r.recettesPermisFcfa))}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums border-l border-slate-300 whitespace-nowrap">
                            {fmtInt(avgOf(recettesRows, (r) => r.recettesLicenceAmodiationFcfa))}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(avgOf(recettesRows, (r) => r.recettesTaxeAmodiationFcfa))}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(avgOf(recettesRows, (r) => r.recettesAutresRedevancesFcfa))}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(avgOf(recettesRows, (r) => r.recettesAmodiationFcfa))}
                          </td>
                          <td className="py-2.5 px-2.5 text-right tabular-nums border-l border-slate-300 whitespace-nowrap">
                            {fmtInt(avgOf(recettesRows, (r) => r.recettesTaxesAbattageFcfa))}
                          </td>
                          <td className="py-2.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                            {fmtInt(avgOf(recettesRows, (r) => r.recettesContentieuxFcfa))}
                          </td>
                          <td className="py-2.5 px-2.5 text-right tabular-nums border-l border-slate-300 whitespace-nowrap">
                            {fmtXof(summary.recettes.mean)}
                          </td>
                          {!isReadOnly && (
                            <td className="py-2.5 px-2 text-center text-[10px] font-semibold text-slate-800 whitespace-nowrap">
                              CV {summary.recettes.cvPct}%
                            </td>
                          )}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Lignes détaillées & personnalisées (Tableau 8/11 DEFCCS + nouvelles recettes dynamiques) */}
          {recettesRows.length > 0 && (() => {
            const rowsWithLines = recettesRows.filter((r) => (r.recettesLignes?.length ?? 0) > 0);
            const availableYears = rowsWithLines.length > 0 ? rowsWithLines : recettesRows.slice(-2);
            const activeRow =
              recettesRows.find((r) => String(r.year) === selectedLinesYear) ||
              availableYears[availableYears.length - 1];
            const activeLines = activeRow?.recettesLignes || [];
            const linesSum = activeLines.reduce((s, l) => s + l.amount, 0);

            return (
              <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
                <CardHeader className="py-3 px-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm font-bold text-slate-950">
                      Lignes détaillées et recettes dynamiques ({activeRow?.campaignLabel || "-"})
                    </CardTitle>
                    <p className="text-xs text-slate-700 mt-0.5">
                      Alimente dynamiquement Statistiques Nationales -&gt; Vue d'ensemble et Onglet Recettes (Structure et Lignes).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-slate-50 p-0.5">
                      {availableYears.map((yr) => (
                        <button
                          key={yr.year}
                          type="button"
                          onClick={() => setSelectedLinesYear(String(yr.year))}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                            activeRow?.year === yr.year
                              ? "bg-emerald-100 text-emerald-950 border-emerald-300"
                              : "border-transparent text-slate-800 hover:text-slate-950"
                          }`}
                        >
                          {yr.campaignLabel} ({yr.recettesLignes?.length ?? 0})
                        </button>
                      ))}
                    </div>
                    {!isReadOnly && activeRow && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => openAddRevenueLineModal(activeRow.year)}
                        className="border-slate-300 bg-white text-slate-950 hover:bg-slate-50 text-xs font-semibold h-7 px-2.5"
                      >
                        <Plus className="h-3.5 w-3.5 mr-1" />
                        Ajouter à {activeRow.campaignLabel}
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {activeLines.length === 0 ? (
                    <div className="py-6 px-4 text-center text-xs text-slate-700">
                      Aucune ligne détaillée personnalisée pour {activeRow?.campaignLabel}. Cliquez sur "Nouvelle ligne de recette" pour en ajouter une.
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                      <table className="w-full text-xs text-slate-950 border-collapse">
                        <thead className="sticky top-0 bg-slate-100 border-b border-slate-300">
                          <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-800">
                            <th className="py-2 px-3.5 text-left">Grand titre</th>
                            <th className="py-2 px-3.5 text-left">Libellé de la ligne (Sous-titre)</th>
                            <th className="py-2 px-3.5 text-right">Montant (FCFA)</th>
                            {!isReadOnly && <th className="py-2 px-3 text-center w-16">Action</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {activeLines.map((line) => (
                            <tr key={line.id} className="hover:bg-slate-50">
                              <td className="py-2 px-3.5 font-semibold text-slate-800 whitespace-nowrap">
                                {REVENUE_GROUP_LABELS[line.group]}
                              </td>
                              <td className="py-2 px-3.5 font-medium text-slate-950">{line.label}</td>
                              <td className="py-2 px-3.5 text-right tabular-nums font-bold whitespace-nowrap">
                                {fmtXof(line.amount)}
                              </td>
                              {!isReadOnly && (
                                <td className="py-2 px-3 text-center">
                                  <button
                                    type="button"
                                    title="Supprimer cette ligne"
                                    disabled={deleteRevenueLineMutation.isPending}
                                    onClick={() =>
                                      activeRow &&
                                      deleteRevenueLineMutation.mutate({ year: activeRow.year, lineId: line.id })
                                    }
                                    className="p-1 rounded hover:bg-rose-100 text-slate-700 hover:text-rose-800"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="border-t-2 border-slate-300 font-bold text-slate-950">
                          <tr className="bg-emerald-50">
                            <td colSpan={2} className="py-2 px-3.5">
                              TOTAL DES LIGNES DÉTAILLÉES ({activeLines.length})
                            </td>
                            <td className="py-2 px-3.5 text-right tabular-nums whitespace-nowrap">
                              {fmtXof(linesSum)}
                            </td>
                            {!isReadOnly && <td />}
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })()}
        </TabsContent>

        {/* Onglet 5 : Pression régionale archivée (Tableau 3 Régions x Espèces) */}
        <TabsContent value="pression-regionale" className="scodi-table-tab-panel">
          <Card className="scodi-table-card bg-white border border-slate-300 shadow-none rounded-xl">
            <CardHeader className="shrink-0 py-3 px-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-bold text-slate-950">
                  {isSingleFolderView
                    ? `Suivi régional (Tableau 3 DEFCCS) - Campagne ${activeFolderRow?.campaignLabel}`
                    : "Archives Régions × Espèces (Tableau 3 DEFCCS)"}
                </CardTitle>
                <p className="text-xs text-slate-700 mt-0.5">
                  Alimente le croisement dynamique Suivi cynégétique dans Statistiques Nationales -&gt; Vue d'ensemble
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {!isReadOnly && (
                  <>
                    <input
                      ref={pressureFileRef}
                      type="file"
                      accept=".xlsx,.csv"
                      className="hidden"
                      onChange={handlePressureFileChange}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isParsingPressure}
                      onClick={() => pressureFileRef.current?.click()}
                      className="border-slate-300 bg-white text-slate-900 hover:bg-slate-50 text-xs font-semibold h-8 px-2.5"
                    >
                      <Upload className="h-3.5 w-3.5 mr-1.5" />
                      {isParsingPressure ? "Analyse..." : "Importer Tab. 3 (CSV/Excel)"}
                    </Button>
                  </>
                )}
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleDownloadPressureTemplate}
                  className="border-slate-300 bg-white text-slate-900 hover:bg-slate-50 text-xs font-semibold h-8 px-2.5"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5 text-emerald-800" />
                  Modèle / Export Excel
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0 flex-1 min-h-0 flex flex-col">
              {pressureLoading ? (
                <div className="py-10 text-center text-sm text-slate-700">Chargement...</div>
              ) : !(pressureArchiveData?.archivedYears?.length) ? (
                <EmptyArchiveState
                  readOnly={isReadOnly}
                  scopeLabel={scopeBadgeLabel}
                  campaignLabel={isSingleFolderView ? activeFolderRow?.campaignLabel : undefined}
                  onImport={!isReadOnly ? () => pressureFileRef.current?.click() : undefined}
                />
              ) : (() => {
                const years = [...pressureArchiveData.archivedYears].sort((a, b) => a.year - b.year);
                const effectivePressureYear =
                  isSingleFolderView && activeFolderRow
                    ? String(activeFolderRow.year)
                    : pressureSelectedYear;
                const filtered =
                  effectivePressureYear === "all"
                    ? pressureArchiveData.archivedRows
                    : pressureArchiveData.archivedRows.filter((r) => String(r.year) === effectivePressureYear);
                const totalQty = filtered.reduce((s, r) => s + r.quantity, 0);
                return (
                  <>
                    <div className="shrink-0 px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                      {!isSingleFolderView ? (
                        <div className="inline-flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPressureSelectedYear("all")}
                            className={`px-2.5 py-1 rounded-md text-xs font-semibold border ${
                              pressureSelectedYear === "all"
                                ? "bg-emerald-100 text-emerald-950 border-emerald-300"
                                : "bg-white text-slate-800 border-slate-300"
                            }`}
                          >
                            Toutes ({years.length} camp.)
                          </button>
                          {years.map((y) => (
                            <button
                              key={y.year}
                              type="button"
                              onClick={() => setPressureSelectedYear(String(y.year))}
                              className={`px-2.5 py-1 rounded-md text-xs font-semibold border ${
                                pressureSelectedYear === String(y.year)
                                  ? "bg-emerald-100 text-emerald-950 border-emerald-300"
                                  : "bg-white text-slate-800 border-slate-300"
                              }`}
                            >
                              {y.campaignLabel} ({y.total.toLocaleString("fr-FR")})
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs font-semibold text-slate-700">
                          Campagne {activeFolderRow?.campaignLabel} ({filtered.length} lignes régionales)
                        </span>
                      )}
                      {!isReadOnly && effectivePressureYear !== "all" && filtered.length > 0 && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setDeletePressureYear(Number(effectivePressureYear))}
                          className="h-7 px-2.5 text-xs text-rose-800 border-rose-300 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-1" />
                          Supprimer cette campagne
                        </Button>
                      )}
                    </div>
                    {filtered.length === 0 ? (
                      <div className="py-10 px-4 text-center text-xs text-slate-600">
                        Aucune donnée régionale (Tableau 3) enregistrée pour cette campagne. Utilisez « Importer Tab. 3 (CSV/Excel) » pour l&apos;alimenter.
                      </div>
                    ) : (
                      <div className="scodi-table-scroll">
                        <table className="w-full text-xs text-slate-950 border-collapse">
                          <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300">
                            <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-800">
                              <th className="py-2.5 px-3 text-left">Campagne</th>
                              <th className="py-2.5 px-3 text-left">Région</th>
                              <th className="py-2.5 px-3 text-left">Espèce</th>
                              <th className="py-2.5 px-3 text-left">Catégorie</th>
                              <th className="py-2.5 px-3 text-right">Pièces abattues</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {filtered.map((r, i) => (
                              <tr key={`${r.year}-${r.region}-${r.speciesName}-${i}`} className="hover:bg-slate-50">
                                <td className="py-2 px-3 font-semibold">{r.campaignLabel}</td>
                                <td className="py-2 px-3 font-bold">{r.region}</td>
                                <td className="py-2 px-3">{r.speciesName}</td>
                                <td className="py-2 px-3 text-slate-800">
                                  {r.category === "gibier_eau"
                                    ? "Gibier d'eau"
                                    : r.category === "grande_chasse"
                                    ? "Grande chasse"
                                    : "Petite chasse"}
                                </td>
                                <td className="py-2 px-3 text-right tabular-nums font-bold">
                                  {r.quantity.toLocaleString("fr-FR")}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot className="sticky bottom-0 z-10 border-t-2 border-slate-300 font-bold text-slate-950">
                            <tr className="bg-emerald-50">
                              <td colSpan={4} className="py-2.5 px-3">
                                TOTAL ({filtered.length} lignes)
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums">
                                {totalQty.toLocaleString("fr-FR")}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    )}
                  </>
                );
              })()}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Onglet 6 : Amodiataires et Zones Amodiées (Classement chasseurs reçus et contribution recettes) */}
        <TabsContent value="amodiataires" className="scodi-table-tab-panel mt-0">
          <AmodiatairesCampaignPanel
            mode="archive-tab"
            year={isSingleFolderView && activeFolderRow ? activeFolderRow.year : null}
            campaignLabel={
              isSingleFolderView && activeFolderRow
                ? `Campagne ${activeFolderRow.campaignLabel}`
                : "Toutes campagnes (Vue consolidée)"
            }
          />
        </TabsContent>
      </Tabs>
      )}

      {/* Modale aperçu import Pression régionale */}
      <Dialog open={pressurePreviewOpen} onOpenChange={setPressurePreviewOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-3xl max-h-[85vh] flex flex-col bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950">
              Aperçu import Suivi régional - {pressurePreviewName}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700">
              {pressurePreviewRows.length} ligne(s) Région × Espèce détectée(s).
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-slate-950 border-collapse">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-300">
                <tr className="text-[11px] font-bold uppercase text-slate-800">
                  <th className="py-2 px-2.5 text-left">Campagne</th>
                  <th className="py-2 px-2.5 text-left">Région</th>
                  <th className="py-2 px-2.5 text-left">Espèce</th>
                  <th className="py-2 px-2.5 text-left">Catégorie</th>
                  <th className="py-2 px-2.5 text-right">Quantité</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {pressurePreviewRows.slice(0, 150).map((r, i) => (
                  <tr key={i}>
                    <td className="py-1.5 px-2.5 font-semibold">{r.campaignLabel}</td>
                    <td className="py-1.5 px-2.5 font-bold">{r.region}</td>
                    <td className="py-1.5 px-2.5">{r.speciesName}</td>
                    <td className="py-1.5 px-2.5">{r.category}</td>
                    <td className="py-1.5 px-2.5 text-right tabular-nums font-bold">
                      {r.quantity.toLocaleString("fr-FR")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setPressurePreviewOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={importPressureMutation.isPending || pressurePreviewRows.length === 0}
              onClick={() =>
                importPressureMutation.mutate({ rows: pressurePreviewRows, replaceYear: false })
              }
              className="bg-slate-950 hover:bg-slate-800 text-white"
            >
              {importPressureMutation.isPending
                ? "Enregistrement..."
                : `Importer (${pressurePreviewRows.length} lignes)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale confirmation suppression pression régionale par année */}
      <Dialog open={deletePressureYear !== null} onOpenChange={(o) => !o && setDeletePressureYear(null)}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-sm bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950">
              Supprimer le suivi archivé {deletePressureYear} ?
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700">
              Toutes les lignes Régions × Espèces archivées pour l'année {deletePressureYear} seront supprimées.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setDeletePressureYear(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deletePressureYearMutation.isPending}
              onClick={() =>
                deletePressureYear !== null && deletePressureYearMutation.mutate(deletePressureYear)
              }
            >
              Supprimer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale synthèse statistique des archives (4 cartes KPI) */}
      <Dialog open={statsModalOpen} onOpenChange={setStatsModalOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[85vh] overflow-y-auto bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950 flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-emerald-800" />
              Synthèse pluriannuelle des archives
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700">
              {data?.yearRange
                ? `Moyennes et amplitudes calculées sur ${data.count} années archivées (${data.yearRange.min} - ${data.yearRange.max}).`
                : "Aucune archive enregistrée pour le moment."}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-1">
            <div className="rounded-xl border border-slate-300 bg-white p-4 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-700">
                Recette moyenne / an
              </div>
              <div className="text-2xl font-bold text-slate-950 tabular-nums">
                {summary && summary.recettes.count > 0 ? fmtMillions(summary.recettes.mean) : "-"}
              </div>
              <div className="text-xs font-medium text-slate-700 tabular-nums pt-1 border-t border-slate-200 flex items-center justify-between gap-2">
                <span>{summary && summary.recettes.count > 0 ? `${summary.recettes.count} campagnes` : "-"}</span>
                <strong className="text-slate-950">
                  {summary && summary.recettes.count > 0 ? `CV ${summary.recettes.cvPct}%` : "-"}
                </strong>
              </div>
            </div>

            <div className="rounded-xl border border-slate-300 bg-white p-4 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-700">
                Chasseurs moyens / an
              </div>
              <div className="text-2xl font-bold text-slate-950 tabular-nums">
                {summary && summary.hunters.count > 0 ? fmtInt(summary.hunters.mean) : "-"}
              </div>
              <div className="text-xs font-medium text-slate-700 tabular-nums pt-1 border-t border-slate-200 flex items-center justify-between gap-2">
                <span>Min : {summary && summary.hunters.count > 0 ? fmtInt(summary.hunters.min) : "-"}</span>
                <strong className="text-slate-950">
                  Max : {summary && summary.hunters.count > 0 ? fmtInt(summary.hunters.max) : "-"}
                </strong>
              </div>
            </div>

            <div className="rounded-xl border border-slate-300 bg-white p-4 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-700">
                Permis moyens / an
              </div>
              <div className="text-2xl font-bold text-slate-950 tabular-nums">
                {summary && summary.permits.count > 0 ? fmtInt(summary.permits.mean) : "-"}
              </div>
              <div className="text-xs font-medium text-slate-700 tabular-nums pt-1 border-t border-slate-200 flex items-center justify-between gap-2">
                <span>Min : {summary && summary.permits.count > 0 ? fmtInt(summary.permits.min) : "-"}</span>
                <strong className="text-slate-950">
                  Max : {summary && summary.permits.count > 0 ? fmtInt(summary.permits.max) : "-"}
                </strong>
              </div>
            </div>

            <div className="rounded-xl border border-slate-300 bg-white p-4 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-700">
                Prélèvements moyens / an
              </div>
              <div className="text-2xl font-bold text-slate-950 tabular-nums">
                {summary && summary.prelevements.count > 0 ? fmtInt(summary.prelevements.mean) : "-"}
              </div>
              <div className="text-xs font-medium text-slate-700 tabular-nums pt-1 border-t border-slate-200 flex items-center justify-between gap-2">
                <span>Falémé exéc. moy.</span>
                <strong className="text-slate-950">
                  {summary && summary.prelevements.count > 0 ? `${summary.falemeTauxMean}%` : "-"}
                </strong>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setStatsModalOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale d'aperçu & validation avant import CSV / Excel */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-4xl max-h-[88vh] flex flex-col bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950 flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-800" />
              Aperçu avant import - {previewFilename}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700">
              Format détecté : <strong className="uppercase">{previewData?.detectedFormat}</strong> -{" "}
              {previewData?.rows.length ?? 0} année(s) prête(s) à être enregistrée(s) dans la table d'archives isolée.
            </DialogDescription>
          </DialogHeader>

          {previewData && previewData.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 space-y-0.5">
              {previewData.warnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800">Mode d'enregistrement pour les années existantes :</span>
            <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setImportMode("merge")}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  importMode === "merge"
                    ? "bg-white text-slate-950 border border-slate-300"
                    : "text-slate-700"
                }`}
              >
                Fusion intelligente (recommandé)
              </button>
              <button
                type="button"
                onClick={() => setImportMode("replace")}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  importMode === "replace"
                    ? "bg-white text-slate-950 border border-slate-300"
                    : "text-slate-700"
                }`}
              >
                Remplacement complet
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-slate-950 border-collapse">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-300">
                <tr className="text-[11px] font-bold uppercase text-slate-800">
                  <th className="py-2 px-2.5 text-left">Année</th>
                  <th className="py-2 px-2.5 text-left">Campagne</th>
                  <th className="py-2 px-2.5 text-right">Chasseurs</th>
                  <th className="py-2 px-2.5 text-right">Permis</th>
                  <th className="py-2 px-2.5 text-right">Prélèvements</th>
                  <th className="py-2 px-2.5 text-right">Falémé</th>
                  <th className="py-2 px-2.5 text-right">Recettes (FCFA)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(previewData?.rows || []).map((r) => (
                  <tr key={r.year}>
                    <td className="py-1.5 px-2.5 font-bold">{r.year}</td>
                    <td className="py-1.5 px-2.5">{r.campaignLabel}</td>
                    <td className="py-1.5 px-2.5 text-right tabular-nums">{fmtInt(r.huntersTotal)}</td>
                    <td className="py-1.5 px-2.5 text-right tabular-nums">{fmtInt(r.permitsTotal)}</td>
                    <td className="py-1.5 px-2.5 text-right tabular-nums">{fmtInt(r.prelevTotal)}</td>
                    <td className="py-1.5 px-2.5 text-right tabular-nums">
                      {r.falemeExecute !== null && r.falemeQuota !== null
                        ? `${r.falemeExecute}/${r.falemeQuota}`
                        : "-"}
                    </td>
                    <td className="py-1.5 px-2.5 text-right tabular-nums font-semibold">
                      {fmtXof(r.recettesFcfa)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setPreviewOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={importMutation.isPending || !previewData?.rows.length}
              onClick={() =>
                previewData &&
                importMutation.mutate({ rows: previewData.rows, mode: importMode })
              }
              className="bg-emerald-800 hover:bg-emerald-900 text-white"
            >
              {importMutation.isPending
                ? "Enregistrement..."
                : `Confirmer l'import (${previewData?.rows.length ?? 0} années)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale d'ajout / édition manuelle d'une campagne */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-3xl max-h-[88vh] overflow-y-auto bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950">
              {editingYear ? `Modifier l'archive ${editingYear}` : "Ajouter une année archivée"}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700">
              {editingYear
                ? "Cliquez sur le crayon d'un champ pour le déverrouiller avant modification. Les totaux et taux sont calculés automatiquement."
                : "Les totaux et taux d'exécution des plans de tir sont calculés automatiquement s'ils sont laissés vides."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label className="text-xs font-semibold">Année de fin *</Label>
                <Input
                  type="number"
                  disabled={editingYear !== null}
                  value={form.year}
                  onChange={(e) => {
                    const y = e.target.value;
                    const n = parseInt(y, 10);
                    setForm((f) => ({
                      ...f,
                      year: y,
                      campaignLabel: Number.isInteger(n) ? `${n - 1}-${n}` : f.campaignLabel,
                    }));
                  }}
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Campagne</Label>
                {renderEditableInput("campaignLabel", { type: "text", placeholder: "___" })}
              </div>
              <div>
                <Label className="text-xs font-semibold">
                  {computedFormTotals.hasRevStreams ? "Total recettes (auto)" : "Recettes globales (FCFA)"}
                </Label>
                {renderEditableInput("recettesFcfa", {
                  type: "number",
                  placeholder: "___",
                  autoLocked: computedFormTotals.hasRevStreams,
                  autoValue: String(computedFormTotals.recettesAutoTotal ?? ""),
                })}
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-3">
              <div className="font-bold text-slate-900">
                Décomposition des recettes par grand titre et sous-titre (FCFA - optionnel)
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-950">
                  1. Permis de chasse
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <Label className="text-xs">Petite chasse</Label>
                    {renderEditableInput("recettesPermisPetiteChasseFcfa", { placeholder: "___" })}
                  </div>
                  <div>
                    <Label className="text-xs">Gibier d'eau</Label>
                    {renderEditableInput("recettesPermisGibierEauFcfa", { placeholder: "___" })}
                  </div>
                  <div>
                    <Label className="text-xs">Grande chasse</Label>
                    {renderEditableInput("recettesPermisGrandeChasseFcfa", { placeholder: "___" })}
                  </div>
                  <div>
                    <Label className={`text-xs ${computedFormTotals.hasPermitSubStreams ? "text-slate-600" : ""}`}>
                      {computedFormTotals.hasPermitSubStreams ? "S/Total Permis (auto)" : "S/Total Permis"}
                    </Label>
                    {renderEditableInput("recettesPermisFcfa", {
                      placeholder: "___",
                      autoLocked: computedFormTotals.hasPermitSubStreams,
                      autoValue: String(computedFormTotals.permisAutoTotal ?? ""),
                    })}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wide text-violet-950">
                  2. Amodiation et Redevances
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <Label className="text-xs">Licence d'amodiation</Label>
                    {renderEditableInput("recettesLicenceAmodiationFcfa", { placeholder: "___" })}
                  </div>
                  <div>
                    <Label className="text-xs">Taxe d'amodiation</Label>
                    {renderEditableInput("recettesTaxeAmodiationFcfa", { placeholder: "___" })}
                  </div>
                  <div>
                    <Label className="text-xs">Autres redevances</Label>
                    {renderEditableInput("recettesAutresRedevancesFcfa", { placeholder: "___" })}
                  </div>
                  <div>
                    <Label className={`text-xs ${computedFormTotals.hasAmodSubStreams ? "text-slate-600" : ""}`}>
                      {computedFormTotals.hasAmodSubStreams ? "S/Total Amod. (auto)" : "S/Total Amodiation"}
                    </Label>
                    {renderEditableInput("recettesAmodiationFcfa", {
                      placeholder: "___",
                      autoLocked: computedFormTotals.hasAmodSubStreams,
                      autoValue: String(computedFormTotals.amodAutoTotal ?? ""),
                    })}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs font-semibold">3. Taxes d'abattage (Phacochère et Grande chasse)</Label>
                  {renderEditableInput("recettesTaxesAbattageFcfa", { placeholder: "___" })}
                </div>
                <div>
                  <Label className="text-xs font-semibold">4. Contentieux (Infractions et transactions)</Label>
                  {renderEditableInput("recettesContentieuxFcfa", { placeholder: "___" })}
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3">
              <div className="font-bold text-slate-900 mb-2">Chasseurs enregistrés</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <Label className="text-xs">Touristes</Label>
                  {renderEditableInput("huntersTouristes")}
                </div>
                <div>
                  <Label className="text-xs">Résidents et Coutumiers</Label>
                  {renderEditableInput("huntersResidentsCoutumiers")}
                </div>
                <div>
                  <Label className="text-xs text-slate-600">Total chasseurs (auto)</Label>
                  <Input
                    type="text"
                    readOnly
                    disabled
                    value={computedFormTotals.huntersTotal !== null ? String(computedFormTotals.huntersTotal) : ""}
                    placeholder="Calculé auto"
                    className="bg-slate-100 text-slate-700 border-slate-300 font-semibold tabular-nums cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3">
              <div className="font-bold text-slate-900 mb-2">Permis délivrés</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <Label className="text-xs">Touristes</Label>
                  {renderEditableInput("permitsTouristes")}
                </div>
                <div>
                  <Label className="text-xs">Résidents</Label>
                  {renderEditableInput("permitsResidents")}
                </div>
                <div>
                  <Label className="text-xs">Coutumiers</Label>
                  {renderEditableInput("permitsCoutumiers")}
                </div>
                <div>
                  <Label className="text-xs text-slate-600">Total permis (auto)</Label>
                  <Input
                    type="text"
                    readOnly
                    disabled
                    value={computedFormTotals.permitsTotal !== null ? String(computedFormTotals.permitsTotal) : ""}
                    placeholder="Calculé auto"
                    className="bg-slate-100 text-slate-700 border-slate-300 font-semibold tabular-nums cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3">
              <div className="font-bold text-slate-900 mb-2">Prélèvements par grande famille</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <Label className="text-xs">Canards</Label>
                  {renderEditableInput("prelevCanards")}
                </div>
                <div>
                  <Label className="text-xs">Columbidés</Label>
                  {renderEditableInput("prelevColumbides")}
                </div>
                <div>
                  <Label className="text-xs">Francolins</Label>
                  {renderEditableInput("prelevFrancolins")}
                </div>
                <div>
                  <Label className="text-xs">Gangas</Label>
                  {renderEditableInput("prelevGangas")}
                </div>
                <div>
                  <Label className="text-xs">Phacochères</Label>
                  {renderEditableInput("prelevPhacocheres")}
                </div>
                <div>
                  <Label className="text-xs">Pintades</Label>
                  {renderEditableInput("prelevPintades")}
                </div>
                <div>
                  <Label className="text-xs text-slate-600">Total (auto)</Label>
                  <Input
                    type="text"
                    readOnly
                    disabled
                    value={computedFormTotals.prelevTotal !== null ? String(computedFormTotals.prelevTotal) : ""}
                    placeholder="Calculé auto"
                    className="bg-slate-100 text-slate-700 border-slate-300 font-semibold tabular-nums cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-slate-900">Plans de tir (Récapitulatif consolidé) et Notes</div>
                {!isReadOnly && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const yr = parseInt(form.year, 10);
                      setEditOpen(false);
                      if (Number.isInteger(yr)) {
                        setSpYear(String(yr));
                      }
                      openShootingPlanModal();
                    }}
                    className="h-7 px-2.5 text-[11px] font-semibold border-emerald-300 text-emerald-900 hover:bg-emerald-50 whitespace-nowrap"
                  >
                    <Plus className="h-3 w-3 mr-1 shrink-0" />
                    Gérer les plans de tir par zone
                  </Button>
                )}
              </div>

              {(() => {
                const yrNum = parseInt(form.year, 10);
                const yearPlans = Number.isInteger(yrNum)
                  ? allShootingPlans.filter((p) => p.year === yrNum)
                  : [];
                if (yearPlans.length === 0) return null;
                return (
                  <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/50 p-2.5 space-y-1.5">
                    <div className="text-[11px] font-semibold text-emerald-900">
                      Zones actives pour cette campagne ({yearPlans.length}) :
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {yearPlans.map((p) => (
                        <span
                          key={p.id}
                          className="inline-flex items-center gap-1 rounded-md bg-white border border-emerald-200 px-2 py-0.5 text-[11px] font-medium text-slate-800"
                        >
                          <strong className="text-slate-950">{p.zoneName}</strong>
                          {p.region ? <span className="text-slate-500">({p.region})</span> : null}
                          <span className="tabular-nums text-emerald-800 font-semibold">
                            {p.executed}/{p.quota} ({p.tauxPct}%)
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <Label className="text-xs">Quota attribué (consolidé)</Label>
                  {renderEditableInput("falemeQuota")}
                </div>
                <div>
                  <Label className="text-xs">Exécuté (consolidé)</Label>
                  {renderEditableInput("falemeExecute")}
                </div>
                <div>
                  <Label className="text-xs text-slate-600">Taux % (auto)</Label>
                  <Input
                    type="text"
                    readOnly
                    disabled
                    value={computedFormTotals.falemeTauxPct !== null ? `${computedFormTotals.falemeTauxPct}%` : ""}
                    placeholder="Calculé auto"
                    className="bg-slate-100 text-slate-700 border-slate-300 font-semibold tabular-nums cursor-not-allowed"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                <div>
                  <Label className="text-xs">Source</Label>
                  {renderEditableInput("source", { type: "text" })}
                </div>
                <div>
                  <Label className="text-xs">Observation</Label>
                  {renderEditableInput("notes", { type: "text", placeholder: "Ex: Impact pandémie Covid-19" })}
                </div>
              </div>
            </div>

            {editingYear !== null &&
              renderAdminCodeField({
                id: "archive-edit-admin-password",
                label: "Code / mot de passe Administrateur (confirmation obligatoire) *",
                value: editAdminPassword,
                onChange: setEditAdminPassword,
                show: showEditAdminPassword,
                onToggleShow: () => setShowEditAdminPassword((v) => !v),
                hint: "Requis pour confirmer la modification intentionnelle de ce dossier archivé.",
              })}
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={saveRowMutation.isPending || (editingYear !== null && !editAdminPassword.trim())}
              onClick={handleSaveForm}
              className="bg-emerald-800 hover:bg-emerald-900 text-white"
            >
              {saveRowMutation.isPending ? "Enregistrement..." : "Enregistrer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale confirmation chargement officiel DEFCCS 2014-2026 */}
      <Dialog open={seedConfirmOpen} onOpenChange={setSeedConfirmOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-md bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950">
              Charger le référentiel officiel DEFCCS (2014-2026)
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700 leading-relaxed">
              Cette action importe les 13 années officielles issues des rapports bilans DEFCCS
              (Chasseurs, Permis, Prélèvements par famille, Plan de tir Falémé et Recettes 2014-2026)
              dans la table isolée <strong>chasse_archives_historiques</strong>. Aucune donnée de la campagne
              live n'est modifiée.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setSeedConfirmOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={seedOfficialMutation.isPending}
              onClick={() => seedOfficialMutation.mutate()}
              className="bg-emerald-800 hover:bg-emerald-900 text-white"
            >
              {seedOfficialMutation.isPending ? "Chargement..." : "Charger les données DEFCCS"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale d'ajout rapide d'une ligne de recette dynamique */}
      <Dialog open={revLineModalOpen} onOpenChange={setRevLineModalOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-md bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950">
              Ajouter une ligne de recette dynamique
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700">
              Cette ligne met à jour automatiquement le grand titre correspondant, le total annuel et la vue Statistiques Nationales -&gt; Recettes.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs py-1">
            <div>
              <Label className="text-xs font-semibold">Campagne concernée *</Label>
              <select
                value={revLineYear}
                onChange={(e) => setRevLineYear(e.target.value)}
                className="mt-1 w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-950"
              >
                {rows.map((r) => (
                  <option key={r.year} value={String(r.year)}>
                    {r.campaignLabel} ({r.year})
                  </option>
                ))}
                {!rows.some((r) => String(r.year) === revLineYear) && revLineYear && (
                  <option value={revLineYear}>
                    {Number(revLineYear) - 1}-{revLineYear} ({revLineYear})
                  </option>
                )}
              </select>
            </div>

            <div>
              <Label className="text-xs font-semibold">Grand titre (Catégorie) *</Label>
              <select
                value={revLineGroup}
                onChange={(e) => setRevLineGroup(e.target.value as RevenueLineGroup)}
                className="mt-1 w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-950"
              >
                {(Object.keys(REVENUE_GROUP_LABELS) as RevenueLineGroup[]).map((grp) => (
                  <option key={grp} value={grp}>
                    {REVENUE_GROUP_LABELS[grp]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Label className="text-xs font-semibold">Libellé de la recette (Sous-titre) *</Label>
              <Input
                value={revLineLabel}
                onChange={(e) => setRevLineLabel(e.target.value)}
                placeholder="Ex: Taxe réserve privée, Attestation pisteur, Timbre fiscal..."
                className="mt-1"
              />
            </div>

            <div>
              <Label className="text-xs font-semibold">Montant encaissé (FCFA) *</Label>
              <Input
                type="number"
                min={0}
                value={revLineAmount}
                onChange={(e) => setRevLineAmount(e.target.value)}
                placeholder="___"
                className="mt-1 tabular-nums"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setRevLineModalOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={addRevenueLineMutation.isPending}
              onClick={handleSubmitRevenueLine}
              className="bg-slate-950 hover:bg-slate-800 text-white"
            >
              {addRevenueLineMutation.isPending ? "Enregistrement..." : "Ajouter la ligne"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale Création / Édition Plan de tir par zone (relié aux quotas Espèces Fauniques) */}
      <Dialog open={shootingModalOpen} onOpenChange={setShootingModalOpen}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-2xl max-h-[min(88dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl bg-white text-slate-950">
          <DialogHeader className="shrink-0 px-5 py-4 border-b border-slate-200 bg-slate-50/80 text-left">
            <DialogTitle className="text-base font-bold text-slate-950">
              Plan de tir par zone et campagne
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-600">
              Rattachez le plan de tir à une zone géographique et importez en 1 clic les quotas de l&apos;arrêté depuis Espèces Fauniques.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold text-slate-700">Année de fin de campagne</Label>
                <Input
                  type="number"
                  value={spYear}
                  onChange={(e) => setSpYear(e.target.value)}
                  className="h-9 text-xs"
                  min={1990}
                  max={2100}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold text-slate-700">Zone</Label>
                <select
                  value={spZoneId}
                  onChange={(e) => {
                    const idStr = e.target.value;
                    setSpZoneId(idStr);
                    if (!idStr) {
                      setSpZoneName("");
                      setSpRegion("");
                      setSpDepartement("");
                      return;
                    }
                    const found = shootingPlansData?.availableZones?.find((z) => String(z.id) === idStr);
                    if (found) {
                      setSpZoneName(found.name);
                      setSpRegion(found.region || "");
                      setSpDepartement(found.departement || "");
                    }
                  }}
                  className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900"
                >
                  <option value="">Sélectionner une zone (ou saisie libre)...</option>
                  {shootingPlansData?.availableZones?.map((z) => (
                    <option key={z.id} value={String(z.id)}>
                      {z.name} {[z.region, z.departement].filter(Boolean).length ? `(${[z.region, z.departement].filter(Boolean).join(" - ")})` : ""}
                    </option>
                  ))}
                </select>
              </div>
              {(() => {
                const selectedZoneObj = spZoneId
                  ? shootingPlansData?.availableZones?.find((z) => String(z.id) === spZoneId)
                  : undefined;
                const lockZoneName = Boolean(selectedZoneObj);
                const lockRegion = Boolean(selectedZoneObj && selectedZoneObj.region);
                const lockDept = Boolean(selectedZoneObj && selectedZoneObj.departement);
                return (
                  <>
                    <div className="space-y-1">
                      <Label className={`text-xs font-semibold ${lockZoneName ? "text-slate-500" : "text-slate-700"}`}>
                        {lockZoneName ? "Nom de la zone (auto)" : "Nom de la zone *"}
                      </Label>
                      <Input
                        readOnly={lockZoneName}
                        disabled={lockZoneName}
                        value={spZoneName}
                        onChange={(e) => setSpZoneName(e.target.value)}
                        placeholder="___"
                        className={`h-9 text-xs ${lockZoneName ? "bg-slate-100 text-slate-700 border-slate-300 font-semibold cursor-not-allowed" : ""}`}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className={`text-xs font-semibold ${lockRegion ? "text-slate-500" : "text-slate-700"}`}>
                          {lockRegion ? "Région (auto)" : "Région"}
                        </Label>
                        <Input
                          readOnly={lockRegion}
                          disabled={lockRegion}
                          value={spRegion}
                          onChange={(e) => setSpRegion(e.target.value)}
                          placeholder="___"
                          className={`h-9 text-xs ${lockRegion ? "bg-slate-100 text-slate-700 border-slate-300 font-semibold cursor-not-allowed" : ""}`}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className={`text-xs font-semibold ${lockDept ? "text-slate-500" : "text-slate-700"}`}>
                          {lockDept ? "Département / Secteur (auto)" : "Département / Secteur"}
                        </Label>
                        <Input
                          readOnly={lockDept}
                          disabled={lockDept}
                          value={spDepartement}
                          onChange={(e) => setSpDepartement(e.target.value)}
                          placeholder="___"
                          className={`h-9 text-xs ${lockDept ? "bg-slate-100 text-slate-700 border-slate-300 font-semibold cursor-not-allowed" : ""}`}
                        />
                      </div>
                    </div>
                  </>
                );
              })()}
              <div className="space-y-1">
                <Label className="text-xs font-semibold text-slate-700">Quota attribué total</Label>
                <Input
                  type="number"
                  min={0}
                  value={spQuota}
                  onChange={(e) => setSpQuota(e.target.value)}
                  placeholder="___"
                  onWheel={(e) => e.currentTarget.blur()}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold text-slate-700">Prélèvement exécuté total</Label>
                <Input
                  type="number"
                  min={0}
                  value={spExecuted}
                  onChange={(e) => setSpExecuted(e.target.value)}
                  placeholder="___"
                  onWheel={(e) => e.currentTarget.blur()}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            {/* Liaison Arrêté annuel (Espèces Fauniques.quota) */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-emerald-950">
                    Détail par espèce cible (Arrêté annuel)
                  </p>
                  <p className="text-[11px] text-emerald-800">
                    {shootingPlansData?.arreteSpeciesQuotas?.length ?? 0} espèce(s) avec quota actif dans Espèces Fauniques.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleLoadQuotasFromArrete}
                  className="h-8 text-xs border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  Charger depuis Espèces (Arrêté)
                </Button>
              </div>

              {spBreakdown.length > 0 && (
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {spBreakdown.map((item, idx) => (
                    <div
                      key={`${item.speciesName}-${idx}`}
                      className="grid grid-cols-12 items-center gap-2 bg-white rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                    >
                      <span className="col-span-5 font-semibold text-slate-900 truncate">
                        {item.speciesName}
                      </span>
                      <div className="col-span-3 flex items-center gap-1">
                        <span className="text-[10px] text-slate-500">Quota</span>
                        <Input
                          type="number"
                          min={0}
                          value={item.quota}
                          onChange={(e) => {
                            const nextVal = Math.max(0, Math.round(Number(e.target.value || 0)));
                            const next = spBreakdown.map((it, i) =>
                              i === idx ? { ...it, quota: nextVal } : it
                            );
                            setSpBreakdown(next);
                            setSpQuota(String(next.reduce((s, it) => s + it.quota, 0)));
                          }}
                          className="h-7 px-1.5 text-xs"
                        />
                      </div>
                      <div className="col-span-3 flex items-center gap-1">
                        <span className="text-[10px] text-slate-500">Exéc.</span>
                        <Input
                          type="number"
                          min={0}
                          value={item.executed}
                          onChange={(e) => {
                            const nextVal = Math.max(0, Math.round(Number(e.target.value || 0)));
                            const next = spBreakdown.map((it, i) =>
                              i === idx ? { ...it, executed: nextVal } : it
                            );
                            setSpBreakdown(next);
                            setSpExecuted(String(next.reduce((s, it) => s + it.executed, 0)));
                          }}
                          className="h-7 px-1.5 text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = spBreakdown.filter((_, i) => i !== idx);
                          setSpBreakdown(next);
                          if (next.length > 0) {
                            setSpQuota(String(next.reduce((s, it) => s + it.quota, 0)));
                            setSpExecuted(String(next.reduce((s, it) => s + it.executed, 0)));
                          }
                        }}
                        className="col-span-1 p-1 text-slate-400 hover:text-rose-600 justify-self-end"
                        title="Retirer cette espèce"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold text-slate-700">Notes / Référence de l&apos;arrêté</Label>
              <Input
                value={spNotes}
                onChange={(e) => setSpNotes(e.target.value)}
                placeholder="Ex. Arrêté ministériel n°... portant ouverture de la chasse"
                className="h-9 text-xs"
              />
            </div>
          </div>
          <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setShootingModalOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saveShootingPlanMutation.isPending}
              onClick={handleSubmitShootingPlan}
              className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
            >
              {saveShootingPlanMutation.isPending ? "Enregistrement..." : "Enregistrer le plan de tir"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modale confirmation suppression d'un plan de tir */}
      <Dialog
        open={Boolean(shootingDeleteTarget)}
        onOpenChange={(o) => !o && setShootingDeleteTarget(null)}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-sm bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950">
              Supprimer ce plan de tir ?
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700">
              Le plan de tir {shootingDeleteTarget?.zoneName} ({shootingDeleteTarget?.campaignLabel}) sera supprimé.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setShootingDeleteTarget(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteShootingPlanMutation.isPending}
              onClick={() =>
                shootingDeleteTarget && deleteShootingPlanMutation.mutate(shootingDeleteTarget.id)
              }
            >
              {deleteShootingPlanMutation.isPending ? "Suppression..." : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale confirmation suppression d'une année (avec code Administrateur) */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => {
          if (!o) {
            setDeleteTarget(null);
            setDeleteAdminPassword("");
            setShowDeleteAdminPassword(false);
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-md bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950">
              Supprimer l&apos;archive {deleteTarget?.campaignLabel} ?
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700">
              Seule cette ligne archivée sera retirée. Les données opérationnelles de la plateforme ne sont pas concernées.
            </DialogDescription>
          </DialogHeader>
          {renderAdminCodeField({
            id: "archive-delete-admin-password",
            label: "Code / mot de passe Administrateur *",
            value: deleteAdminPassword,
            onChange: setDeleteAdminPassword,
            show: showDeleteAdminPassword,
            onToggleShow: () => setShowDeleteAdminPassword((v) => !v),
            hint: "Confirmation de sécurité obligatoire avant suppression définitive.",
          })}
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDeleteTarget(null);
                setDeleteAdminPassword("");
                setShowDeleteAdminPassword(false);
              }}
            >
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteRowMutation.isPending || !deleteAdminPassword.trim()}
              onClick={() =>
                deleteTarget &&
                deleteRowMutation.mutate({
                  year: deleteTarget.year,
                  adminPassword: deleteAdminPassword,
                })
              }
            >
              {deleteRowMutation.isPending ? "Suppression..." : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale confirmation figeage de la campagne active en archive permanente (avec code Administrateur) */}
      <Dialog
        open={freezeConfirmOpen}
        onOpenChange={(open) => {
          setFreezeConfirmOpen(open);
          if (!open) {
            setFreezeReason("");
            setFreezeAdminPassword("");
            setShowFreezeAdminPassword(false);
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-md bg-white text-slate-950">
          {(() => {
            const ac = data?.activeCampaign;
            const todayIso = new Date().toISOString().slice(0, 10);
            const isEarly = Boolean(ac?.endDate && todayIso < ac.endDate);
            const formatIsoFr = (iso?: string | null) => {
              if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || "-";
              const [y, m, d] = iso.slice(0, 10).split("-");
              return `${d}/${m}/${y}`;
            };
            const canSubmit =
              !freezeLiveMutation.isPending &&
              freezeAdminPassword.trim().length > 0 &&
              (!isEarly || freezeReason.trim().length >= 3);
            return (
              <>
                <DialogHeader>
                  <DialogTitle className="text-base font-bold text-slate-950 flex items-center gap-2">
                    <Archive className="h-4 w-4 text-emerald-800 shrink-0" />
                    {isEarly
                      ? `Figeage anticipé - Campagne ${ac?.campaignLabel || ""}`
                      : `Figer la campagne ${ac?.campaignLabel || ""} en archive`}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-slate-700 leading-relaxed">
                    Un instantané consolidé des données opérationnelles de cette campagne (chasseurs, permis,
                    prélèvements, plans de tir et recettes) sera enregistré dans la table permanente des archives.
                    Les données opérationnelles restent intactes et la campagne pourra être défigée tant que sa date de fin n&apos;est pas dépassée.
                  </DialogDescription>
                </DialogHeader>

                {isEarly && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 leading-relaxed">
                    <strong>Attention (avant fin de campagne) :</strong> la fin paramétrée de cette campagne est prévue le{" "}
                    <strong>{formatIsoFr(ac?.endDate)}</strong>. Normalement, l&apos;archivage se fait automatiquement à cette date.
                    Veuillez renseigner le motif de ce figeage anticipé.
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-slate-800">
                    {isEarly ? "Motif / Observation du figeage anticipé *" : "Observation (facultatif)"}
                  </Label>
                  <textarea
                    rows={3}
                    value={freezeReason}
                    onChange={(e) => setFreezeReason(e.target.value)}
                    placeholder={
                      isEarly
                        ? "Ex: Fermeture anticipée par arrêté ministériel, suspension sanitaire..."
                        : "Note ou observation de clôture (optionnel)"
                    }
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
                  />
                  {isEarly && freezeReason.trim().length > 0 && freezeReason.trim().length < 3 && (
                    <p className="text-[11px] text-rose-600">Veuillez saisir au moins 3 caractères.</p>
                  )}
                </div>

                {renderAdminCodeField({
                  id: "archive-freeze-admin-password",
                  label: "Code / mot de passe Administrateur *",
                  value: freezeAdminPassword,
                  onChange: setFreezeAdminPassword,
                  show: showFreezeAdminPassword,
                  onToggleShow: () => setShowFreezeAdminPassword((v) => !v),
                })}

                <DialogFooter className="gap-2">
                  <Button type="button" variant="outline" onClick={() => setFreezeConfirmOpen(false)}>
                    Annuler
                  </Button>
                  <Button
                    type="button"
                    disabled={!canSubmit}
                    onClick={() =>
                      freezeLiveMutation.mutate({
                        reason: freezeReason,
                        adminPassword: freezeAdminPassword,
                      })
                    }
                    className="bg-emerald-800 hover:bg-emerald-900 text-white"
                  >
                    {freezeLiveMutation.isPending ? "Archivage..." : "Figer en archive"}
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Modale confirmation défigeage (reprise du mode Live, avec code Administrateur) */}
      <Dialog
        open={unfreezeConfirmOpen}
        onOpenChange={(open) => {
          setUnfreezeConfirmOpen(open);
          if (!open) {
            setUnfreezeAdminPassword("");
            setShowUnfreezeAdminPassword(false);
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-md bg-white text-slate-950">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-950 flex items-center gap-2">
              <RotateCcw className="h-4 w-4 text-amber-700 shrink-0" />
              Défiger la campagne {data?.activeCampaign?.campaignLabel || ""}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-700 leading-relaxed">
              L&apos;instantané figé sera retiré des archives statiques et le dossier repassera immédiatement en mode{" "}
              <strong>En cours (Live)</strong> afin de continuer à intégrer automatiquement toutes les données
              opérationnelles jusqu&apos;à la fin de la campagne. Aucune donnée opérationnelle n&apos;est supprimée.
            </DialogDescription>
          </DialogHeader>
          {renderAdminCodeField({
            id: "archive-unfreeze-admin-password",
            label: "Code / mot de passe Administrateur *",
            value: unfreezeAdminPassword,
            onChange: setUnfreezeAdminPassword,
            show: showUnfreezeAdminPassword,
            onToggleShow: () => setShowUnfreezeAdminPassword((v) => !v),
          })}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setUnfreezeConfirmOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={unfreezeLiveMutation.isPending || !unfreezeAdminPassword.trim()}
              onClick={() => unfreezeLiveMutation.mutate(unfreezeAdminPassword)}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              {unfreezeLiveMutation.isPending ? "Reprise du Live..." : "Défiger et reprendre le Live"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RowActions({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="inline-flex items-center justify-center gap-1">
      <button
        type="button"
        onClick={onEdit}
        title="Modifier"
        className="p-1 rounded hover:bg-slate-200 text-slate-700 hover:text-slate-950"
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onDelete}
        title="Supprimer"
        className="p-1 rounded hover:bg-rose-100 text-slate-700 hover:text-rose-800"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function EmptyArchiveState({
  readOnly = false,
  scopeLabel,
  onImport,
  onEditFolder,
  onCreate,
  campaignLabel,
}: {
  readOnly?: boolean;
  scopeLabel?: string;
  onImport?: () => void;
  onEditFolder?: () => void;
  onCreate?: () => void;
  campaignLabel?: string;
}) {
  return (
    <div className="py-12 px-4 flex flex-col items-center justify-center text-center gap-3">
      <div className="h-11 w-11 rounded-xl bg-amber-50 border border-amber-200/80 flex items-center justify-center">
        <Folder className="h-6 w-6 text-amber-500 fill-amber-200/80" />
      </div>
      <div className="space-y-1 max-w-md">
        <p className="text-sm font-bold text-slate-950">
          {campaignLabel
            ? `Aucune donnée enregistrée pour la campagne ${campaignLabel}`
            : readOnly && scopeLabel
              ? `Aucun dossier archivé pour ${scopeLabel}`
              : "Aucune archive enregistrée"}
        </p>
        <p className="text-xs text-slate-700">
          {readOnly
            ? "Les dossiers de votre circonscription apparaissent automatiquement en lecture seule au fil des campagnes enregistrées."
            : campaignLabel
              ? "Importez un fichier CSV ou Excel (.xlsx), ou complétez directement les chiffres de ce dossier."
              : "Importez un fichier CSV ou Excel (.xlsx), ou créez un nouveau dossier de campagne."}
        </p>
      </div>
      {!readOnly && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onEditFolder && (
            <Button
              type="button"
              onClick={onEditFolder}
              className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold h-9 whitespace-nowrap"
            >
              <Pencil className="h-3.5 w-3.5 mr-1.5 shrink-0" />
              Compléter cette campagne
            </Button>
          )}
          {!onEditFolder && onCreate && (
            <Button
              type="button"
              onClick={onCreate}
              className="bg-slate-950 hover:bg-slate-800 text-white text-xs font-semibold h-9 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5 mr-1.5 shrink-0" />
              Nouveau dossier
            </Button>
          )}
          {onImport && (
            <Button
              type="button"
              variant="outline"
              onClick={onImport}
              className="border-slate-300 text-slate-900 text-xs font-semibold h-9 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5 mr-1.5 shrink-0" />
              Importer CSV / Excel
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
