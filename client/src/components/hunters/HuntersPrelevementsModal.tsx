import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import AuthenticatedImage from "@/components/hunters/AuthenticatedImage";
import { compressImageFileToWebp } from "@/lib/imageCompression";
import { apiRequest } from "@/lib/queryClient";
import { resolveApiUrl } from "@/utils/environment";
import { exportArrayToCsv } from "@/utils/export";
import { getMessagingDomaineIdForHook } from "@/utils/messagingDomain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Download,
  Edit,
  Eye,
  FileSpreadsheet,
  Hourglass,
  Loader2,
  MapPin,
  Maximize2,
  MessageCircle,
  MessageSquare,
  Minimize2,
  MoreVertical,
  Pencil,
  Search,
  Send,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useState } from "react";

export interface PrelevementAiCandidate {
  speciesFr: string;
  scientificName: string;
  confidencePct: number;
  matchedEspeceId: number | null;
  matchedEspeceNom: string | null;
  inCatalog: boolean;
}

export interface PrelevementAiAnalysis {
  id: number;
  status: "completed" | "failed";
  providerUsed: string;
  modelUsed: string;
  declaredSpeciesName: string | null;
  isUnknownDeclared: boolean;
  primarySpeciesFr: string | null;
  primaryScientificName: string | null;
  matchedEspeceId: number | null;
  matchedEspeceNom: string | null;
  inCatalog: boolean;
  confidencePct: number;
  matchStatus: "match" | "mismatch" | "unknown_identified" | "inconclusive" | "no_animal" | "error";
  top3: PrelevementAiCandidate[];
  reasoningFr: string | null;
  errorMessage: string | null;
  analyzedAt: string;
  quarantineCleared?: boolean;
  isAiQuarantined?: boolean;
  invalidCategory?: string | null;
  invalidLabelFr?: string | null;
  recaptureSuspect?: boolean;
  recaptureType?: string | null;
  recaptureScorePct?: number;
  recaptureReasonFr?: string | null;
  duplicateOfSource?: string | null;
  duplicateOfId?: number | null;
  duplicateDistance?: number | null;
  duplicateWarningFr?: string | null;
}

export interface PrelevementRecord {
  id: number;
  recordSource: "activity" | "declaration";
  activityNumber?: string | null;
  hunterSequenceNumber?: number | null;
  guideSequenceNumber?: number | null;
  hunterId?: number | null;
  hunterUserId?: number | null;
  hunterName: string;
  hunterPhone?: string | null;
  guideId?: number | null;
  guideUserId?: number | null;
  permitId?: number | null;
  permitNumber: string;
  speciesId?: number | string | null;
  speciesName: string;
  scientificName?: string | null;
  speciesCategory?: string | null;
  sex?: string | null;
  quantity: number;
  location?: string | null;
  lat?: number | null;
  lon?: number | null;
  huntingDate?: string | null;
  createdAt?: string | null;
  region?: string | null;
  departement?: string | null;
  commune?: string | null;
  arrondissement?: string | null;
  localite?: string | null;
  status: string;
  aiPendingReview?: boolean;
  reviewNotes?: string | null;
  reviewedAt?: string | null;
  declaredByRole: "guide" | "hunter";
  declaredByName: string;
  hasPhoto: boolean;
  hasCustomPhoto?: boolean;
  photoUrl?: string | null;
  isInAmodieeZone: boolean;
  amodieeZoneId?: number | null;
  amodieeZoneName?: string | null;
  aiAnalysis?: PrelevementAiAnalysis | null;
}

interface SpeciesOption {
  id: number;
  nom: string;
  nomScientifique?: string | null;
  categorie?: string | null;
}

interface PrelevementsApiResponse {
  items: PrelevementRecord[];
  speciesOptions: SpeciesOption[];
}

interface HuntersPrelevementsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatDateFr(value?: string | null): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toDatetimeLocalValue(value?: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function HuntersPrelevementsModal({
  open,
  onOpenChange,
}: HuntersPrelevementsModalProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canDeleteCorrectionLog =
    Boolean((user as any)?.isSuperAdmin) ||
    ["admin", "super-admin", "superadmin"].includes(String(user?.role || "").toLowerCase());

  const [searchTerm, setSearchTerm] = useState("");
  const [declaredByFilter, setDeclaredByFilter] = useState<"all" | "hunter" | "guide">("all");
  const [zoneFilter, setZoneFilter] = useState<"all" | "amodiee" | "hors_amodiee">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "rejected">("all");
  const [aiAlertOnly, setAiAlertOnly] = useState(false);
  const [outOfPeriodOnly, setOutOfPeriodOnly] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [photoPreview, setPhotoPreview] = useState<{
    url: string;
    title: string;
    filename: string;
    item?: PrelevementRecord | null;
  } | null>(null);
  const [photoNaturalSize, setPhotoNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [failedThumbKeys, setFailedThumbKeys] = useState<Record<string, boolean>>({});
  const [editingItem, setEditingItem] = useState<PrelevementRecord | null>(null);
  const [editForm, setEditForm] = useState({
    speciesId: "",
    speciesName: "",
    scientificName: "",
    quantity: "1",
    sex: "",
    lat: "",
    lon: "",
    location: "",
    huntingDate: "",
    photoDataUrl: "",
    photoMime: "",
    photoName: "",
    validateAfterSave: false,
    appliedAiSuggestion: false,
    correctionNote: "",
  });
  const [journalOpen, setJournalOpen] = useState(false);
  const [journalSearch, setJournalSearch] = useState("");
  const [previewCorrectionLog, setPreviewCorrectionLog] = useState<any | null>(null);
  const [deletingCorrectionLog, setDeletingCorrectionLog] = useState<any | null>(null);
  const [locationDetailItem, setLocationDetailItem] = useState<PrelevementRecord | null>(null);
  const [verifyingKey, setVerifyingKey] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [draftPhotoAiAnalysis, setDraftPhotoAiAnalysis] = useState<PrelevementAiAnalysis | null>(null);
  const [unlockedFields, setUnlockedFields] = useState<Record<string, boolean>>({});
  const toggleFieldUnlock = (field: string) =>
    setUnlockedFields((prev) => ({ ...prev, [field]: !prev[field] }));
  const [deletingItem, setDeletingItem] = useState<PrelevementRecord | null>(null);
  const [validatingItem, setValidatingItem] = useState<PrelevementRecord | null>(null);
  const [validationNote, setValidationNote] = useState("");
  const [messagingItem, setMessagingItem] = useState<PrelevementRecord | null>(null);
  const [messageTarget, setMessageTarget] = useState<"hunter" | "guide" | "both">("hunter");
  const [messageSubject, setMessageSubject] = useState("");
  const [messageBody, setMessageBody] = useState("");
  const [messageManuallyEdited, setMessageManuallyEdited] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(true);
  const [viewingMotifItem, setViewingMotifItem] = useState<PrelevementRecord | null>(null);
  const [workspaceBounds, setWorkspaceBounds] = useState<{
    left: number;
    top: number;
    right: number;
    bottom: number;
    vw: number;
    vh: number;
  } | null>(null);

  useEffect(() => {
    setPhotoNaturalSize(null);
  }, [photoPreview?.url]);

  const photoPreviewDialogStyle = useMemo<CSSProperties | undefined>(() => {
    if (!photoNaturalSize || photoNaturalSize.w <= 0 || photoNaturalSize.h <= 0) return undefined;
    const vw = workspaceBounds?.vw ?? (typeof window !== "undefined" ? window.innerWidth : 1280);
    const vh = workspaceBounds?.vh ?? (typeof window !== "undefined" ? window.innerHeight : 800);
    const maxImgW = Math.max(220, vw - 56);
    const maxImgH = Math.max(200, Math.round(vh * 0.74));
    const scale = Math.min(maxImgW / photoNaturalSize.w, maxImgH / photoNaturalSize.h, 1);
    const fittedImgW = Math.round(photoNaturalSize.w * scale);
    const modalW = Math.min(vw - 32, Math.max(268, fittedImgW + 24));
    return { width: `${modalW}px` };
  }, [photoNaturalSize, workspaceBounds]);

  useEffect(() => {
    if (open) {
      setIsFullscreen(true);
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!open || typeof window === "undefined") return;
    const measure = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const mainEl = document.querySelector("main.main-content") as HTMLElement | null;
      if (mainEl) {
        const rect = mainEl.getBoundingClientRect();
        const safeLeft = Math.max(0, Math.min(Math.round(rect.left), Math.max(0, vw - 280)));
        const safeTop = Math.max(0, Math.min(Math.round(rect.top), Math.max(0, vh - 220)));
        const safeRight = Math.max(0, Math.round(vw - Math.min(rect.right, vw)));
        const safeBottom = Math.max(0, Math.round(vh - Math.min(rect.bottom, vh)));
        setWorkspaceBounds({
          left: safeLeft,
          top: safeTop,
          right: safeRight,
          bottom: safeBottom,
          vw,
          vh,
        });
      } else {
        setWorkspaceBounds({ left: 0, top: 0, right: 0, bottom: 0, vw, vh });
      }
    };

    measure();
    const rafId = requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    const mainEl = document.querySelector("main.main-content");
    let ro: ResizeObserver | null = null;
    if (mainEl && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure);
      ro.observe(mainEl);
    }
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", measure);
      ro?.disconnect();
    };
  }, [open]);

  const modalBoundsStyle = useMemo<CSSProperties>(() => {
    const vw = workspaceBounds?.vw ?? (typeof window !== "undefined" ? window.innerWidth : 1280);
    const vh = workspaceBounds?.vh ?? (typeof window !== "undefined" ? window.innerHeight : 800);
    const isMobile = vw < 768;
    const baseLeft = workspaceBounds?.left ?? 0;
    const baseTop = workspaceBounds?.top ?? 0;
    const baseRight = workspaceBounds?.right ?? 0;
    const baseBottom = workspaceBounds?.bottom ?? 0;

    const padX = isMobile ? 8 : 16;
    const padTop = isMobile ? 8 : 12;
    const padBottom = isMobile ? 8 : 16;

    const left = baseLeft + padX;
    const right = baseRight + padX;
    const top = baseTop + padTop;
    const bottom = baseBottom + padBottom;
    const availableHeight = Math.max(260, vh - top - bottom);

    if (isFullscreen) {
      return {
        left: `${left}px`,
        right: `${right}px`,
        top: `${top}px`,
        bottom: `${bottom}px`,
        maxHeight: `${availableHeight}px`,
      };
    }

    const reducedMaxHeight = Math.max(260, Math.min(Math.round(vh * 0.72), availableHeight - 16));
    return {
      left: `${left}px`,
      right: `${right}px`,
      top: `${top}px`,
      bottom: "auto",
      maxHeight: `${reducedMaxHeight}px`,
    };
  }, [workspaceBounds, isFullscreen]);

  const downloadPhotoFromUrl = async (url: string, baseName: string) => {
    try {
      let blob: Blob;
      if (url.startsWith("data:")) {
        const res = await fetch(url);
        blob = await res.blob();
      } else {
        const res = await authenticatedFetch(url);
        if (!res.ok) throw new Error("Téléchargement impossible");
        blob = await res.blob();
      }
      const ext = blob.type.includes("png") ? "png" : blob.type.includes("webp") ? "webp" : "jpg";
      const safeBase = baseName.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 60) || "prelevement";
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `${safeBase}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch {
      toast({
        title: "Erreur",
        description: "Impossible de télécharger cette photo.",
        variant: "destructive",
      });
    }
  };

  const { data, isLoading, isFetching, error, refetch } = useQuery<PrelevementsApiResponse>({
    queryKey: ["/api/hunting-activities/admin/prelevements"],
    queryFn: async () => {
      const res = await apiRequest<PrelevementsApiResponse>({
        url: "/api/hunting-activities/admin/prelevements",
        method: "GET",
      });
      return {
        items: Array.isArray(res?.items) ? res.items : [],
        speciesOptions: Array.isArray(res?.speciesOptions) ? res.speciesOptions : [],
      };
    },
    enabled: open,
    staleTime: 0,
    refetchOnMount: "always",
  });

  const items = data?.items || [];

  // Charger les périodes spécifiques de la campagne active (avec repli cache local hors-ligne)
  const { data: campaignPeriodConfig } = useQuery<{
    startDate?: string;
    endDate?: string;
    categoryPeriods?: Array<{
      categoryKey: string;
      startDate: string;
      endDate: string;
      enabled?: boolean;
      derogationEnabled?: boolean;
    }>;
  } | null>({
    queryKey: ["/api/settings/campaign"],
    queryFn: async () => {
      try {
        const res = await apiRequest<any>({ url: "/api/settings/campaign", method: "GET" });
        if (res && typeof res === "object") {
          try {
            localStorage.setItem(
              "scodi_campaign_periods_cache_v1",
              JSON.stringify({
                startDate: res.startDate || null,
                endDate: res.endDate || null,
                categoryPeriods: Array.isArray(res.categoryPeriods) ? res.categoryPeriods : [],
                cachedAt: Date.now(),
              })
            );
          } catch {
            // ignore
          }
          return res;
        }
      } catch {
        // repli hors-ligne
      }
      try {
        const cached = localStorage.getItem("scodi_campaign_periods_cache_v1");
        return cached ? JSON.parse(cached) : null;
      } catch {
        return null;
      }
    },
    enabled: open,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  const speciesCategoryByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const sp of data?.speciesOptions || []) {
      if (sp.nom && sp.categorie) {
        map.set(sp.nom.trim().toLowerCase(), String(sp.categorie).trim().toLowerCase());
      }
    }
    return map;
  }, [data?.speciesOptions]);

  const evaluateOutOfPeriod = useMemo(() => {
    const rawPeriods = Array.isArray(campaignPeriodConfig?.categoryPeriods)
      ? campaignPeriodConfig!.categoryPeriods!.filter(
          (p) => p && p.categoryKey && p.startDate && p.endDate && p.enabled !== false
        )
      : [];
    const fmtShort = (iso: string) => {
      const [y, m, d] = iso.slice(0, 10).split("-");
      return `${d}/${m}/${y}`;
    };
    const normalizeGroup = (raw?: string | null): "gibier-eau" | "grande-chasse" | "petite-chasse" | null => {
      const v = String(raw || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[_ ]+/g, "-");
      if (!v) return null;
      if (v.includes("gibier-eau") || v.includes("water")) return "gibier-eau";
      if (v.includes("grande")) return "grande-chasse";
      if (v.includes("petite") || v.includes("coutum")) return "petite-chasse";
      return null;
    };

    return (row: PrelevementRecord): { outOfPeriod: boolean; reason: string; periodRange: string } | null => {
      // Toujours évaluer sur la DATE RÉELLE du prélèvement (huntingDate), jamais la date de synchro
      if (!row.huntingDate) return null;
      const d = new Date(row.huntingDate);
      if (Number.isNaN(d.getTime())) return null;
      const pad = (n: number) => String(n).padStart(2, "0");
      const harvestIso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

      const grp =
        normalizeGroup(row.speciesCategory) ||
        normalizeGroup(speciesCategoryByName.get(String(row.speciesName || "").trim().toLowerCase()));

      if (grp && rawPeriods.length > 0) {
        const matchingPeriods = rawPeriods.filter((p) => normalizeGroup(p.categoryKey) === grp);
        if (matchingPeriods.length > 0) {
          const isInsideAny = matchingPeriods.some((p) => {
            const s = String(p.startDate).slice(0, 10);
            const e = String(p.endDate).slice(0, 10);
            return harvestIso >= s && harvestIso <= e;
          });
          if (!isInsideAny) {
            const minStart = matchingPeriods
              .map((p) => String(p.startDate).slice(0, 10))
              .sort()[0];
            const maxEnd = matchingPeriods
              .map((p) => String(p.endDate).slice(0, 10))
              .sort()
              .slice(-1)[0];
            const rangeStr = `${fmtShort(minStart)} - ${fmtShort(maxEnd)}`;
            return {
              outOfPeriod: true,
              periodRange: rangeStr,
              reason: `Prélèvement du ${fmtShort(harvestIso)} hors période spécifique autorisée (${rangeStr}). À vérifier par l'agent (correction ou constat d'infraction).`,
            };
          }
          return null;
        }
      }

      // Repli : vérifier la fenêtre globale de campagne si définie
      const campStart = campaignPeriodConfig?.startDate ? String(campaignPeriodConfig.startDate).slice(0, 10) : null;
      const campEnd = campaignPeriodConfig?.endDate ? String(campaignPeriodConfig.endDate).slice(0, 10) : null;
      if (campStart && campEnd && (harvestIso < campStart || harvestIso > campEnd)) {
        const rangeStr = `${fmtShort(campStart)} - ${fmtShort(campEnd)}`;
        return {
          outOfPeriod: true,
          periodRange: rangeStr,
          reason: `Prélèvement du ${fmtShort(harvestIso)} hors période de campagne (${rangeStr}). À vérifier par l'agent (correction ou constat d'infraction).`,
        };
      }
      return null;
    };
  }, [campaignPeriodConfig, speciesCategoryByName]);

  const totalOutOfPeriodCount = useMemo(
    () => items.filter((item) => Boolean(evaluateOutOfPeriod(item)?.outOfPeriod)).length,
    [items, evaluateOutOfPeriod]
  );

  const totalRejectedCount = useMemo(
    () => items.filter((item) => item.status === "rejected").length,
    [items]
  );

  const isAiFlaggedItem = (item: PrelevementRecord) =>
    Boolean(
      item.aiAnalysis &&
        item.aiAnalysis.status === "completed" &&
        (item.aiAnalysis.matchStatus === "no_animal" ||
          item.aiAnalysis.matchStatus === "mismatch" ||
          item.aiAnalysis.matchStatus === "unknown_identified" ||
          Boolean(item.aiAnalysis.recaptureSuspect) ||
          Boolean(item.aiAnalysis.duplicateWarningFr))
    );

  const totalAiAlertCount = useMemo(
    () => items.filter(isAiFlaggedItem).length,
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return items.filter((item) => {
      if (declaredByFilter !== "all" && item.declaredByRole !== declaredByFilter) return false;
      if (zoneFilter === "amodiee" && !item.isInAmodieeZone) return false;
      if (zoneFilter === "hors_amodiee" && item.isInAmodieeZone) return false;
      if (statusFilter === "rejected" && item.status !== "rejected") return false;
      if (statusFilter === "active" && item.status === "rejected") return false;
      if (aiAlertOnly && !isAiFlaggedItem(item)) return false;
      if (outOfPeriodOnly && !evaluateOutOfPeriod(item)?.outOfPeriod) return false;
      if (!q) return true;
      return (
        item.hunterName.toLowerCase().includes(q) ||
        item.permitNumber.toLowerCase().includes(q) ||
        item.speciesName.toLowerCase().includes(q) ||
        (item.declaredByName || "").toLowerCase().includes(q) ||
        (item.location || "").toLowerCase().includes(q) ||
        (item.amodieeZoneName || "").toLowerCase().includes(q) ||
        (item.region || "").toLowerCase().includes(q) ||
        (item.departement || "").toLowerCase().includes(q) ||
        (item.reviewNotes || "").toLowerCase().includes(q)
      );
    });
  }, [items, searchTerm, declaredByFilter, zoneFilter, statusFilter, aiAlertOnly, outOfPeriodOnly, evaluateOutOfPeriod]);

  const permitGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        permitNumber: string;
        hunterName: string;
        hunterPhone?: string | null;
        rows: PrelevementRecord[];
        totalPieces: number;
        rejectedCount: number;
        amodieeZones: string[];
      }
    >();

    for (const row of filteredItems) {
      const key = `${row.hunterId ?? "x"}::${row.permitNumber}`;
      let grp = map.get(key);
      if (!grp) {
        grp = {
          key,
          permitNumber: row.permitNumber,
          hunterName: row.hunterName,
          hunterPhone: row.hunterPhone,
          rows: [],
          totalPieces: 0,
          rejectedCount: 0,
          amodieeZones: [],
        };
        map.set(key, grp);
      }
      grp.rows.push(row);
      if (row.status === "rejected") {
        grp.rejectedCount += 1;
      } else {
        grp.totalPieces += Number(row.quantity) || 1;
      }
      if (row.isInAmodieeZone && row.amodieeZoneName && !grp.amodieeZones.includes(row.amodieeZoneName)) {
        grp.amodieeZones.push(row.amodieeZoneName);
      }
    }

    return Array.from(map.values());
  }, [filteredItems]);

  // Déplier par défaut les premiers groupes lors du chargement
  useEffect(() => {
    if (permitGroups.length > 0 && Object.keys(expandedGroups).length === 0) {
      const initial: Record<string, boolean> = {};
      permitGroups.slice(0, 5).forEach((g) => {
        initial[g.key] = true;
      });
      setExpandedGroups(initial);
    }
  }, [permitGroups]);

  const openEditDialog = (item: PrelevementRecord) => {
    setEditingItem(item);
    setDraftPhotoAiAnalysis(null);
    setUnlockedFields({});
    setEditForm({
      speciesId: item.speciesId != null ? String(item.speciesId) : "",
      speciesName: item.speciesName || "",
      scientificName: item.scientificName || "",
      quantity: String(item.quantity || 1),
      sex: item.sex || "",
      lat: item.lat != null ? String(item.lat) : "",
      lon: item.lon != null ? String(item.lon) : "",
      location: item.location || "",
      huntingDate: toDatetimeLocalValue(item.huntingDate),
      photoDataUrl: "",
      photoMime: "",
      photoName: "",
      validateAfterSave: false,
      appliedAiSuggestion: false,
      correctionNote: "",
    });
  };

  const { data: correctionLogsData, isLoading: correctionLogsLoading } = useQuery<{ items: any[] }>({
    queryKey: ["/api/hunting-activities/admin/prelevements/correction-logs", journalSearch],
    queryFn: async () => {
      const qs = journalSearch.trim()
        ? `?limit=250&search=${encodeURIComponent(journalSearch.trim())}`
        : "?limit=250";
      return apiRequest({
        url: `/api/hunting-activities/admin/prelevements/correction-logs${qs}`,
        method: "GET",
      });
    },
    enabled: open && journalOpen,
    staleTime: 0,
    refetchOnMount: "always",
  });

  const deleteCorrectionLogMutation = useMutation({
    mutationFn: async (logId: number) =>
      apiRequest({
        url: `/api/hunting-activities/admin/prelevements/correction-logs/${logId}`,
        method: "DELETE",
      }),
    onSuccess: (_data, deletedId) => {
      if (previewCorrectionLog?.id === deletedId) {
        setPreviewCorrectionLog(null);
      }
      setDeletingCorrectionLog(null);
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities/admin/prelevements/correction-logs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/ai-species/correction-logs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/ai-species/stats"] });
      toast({
        title: "Entrée supprimée",
        description: "La correction a été supprimée définitivement du journal partout dans le système.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Suppression impossible",
        description: err?.message || "Impossible de supprimer cette entrée du journal.",
        variant: "destructive",
      });
    },
  });

  const handleRunAiVerify = async (
    item: PrelevementRecord,
    draftPhoto?: { photoDataUrl: string; photoMime?: string; declaredSpeciesName?: string } | null
  ) => {
    const key = `${item.recordSource}-${item.id}`;
    const isDraftPreview = Boolean(draftPhoto?.photoDataUrl);
    setVerifyingKey(key);
    try {
      const res: any = await apiRequest({
        url: `/api/hunting-activities/admin/prelevements/${item.recordSource}/${item.id}/ai-verify`,
        method: "POST",
        ...(isDraftPreview
          ? {
              data: {
                photoDataUrl: draftPhoto!.photoDataUrl,
                photoMime: draftPhoto!.photoMime || "image/webp",
                declaredSpeciesName: draftPhoto!.declaredSpeciesName || item.speciesName || undefined,
              },
            }
          : {}),
      });
      const analysis: PrelevementAiAnalysis | null = res?.analysis || null;
      if (isDraftPreview) {
        setDraftPhotoAiAnalysis(analysis);
        if (analysis?.matchStatus === "no_animal") {
          setEditForm((prev) => ({ ...prev, validateAfterSave: false }));
        }
      } else {
        if (analysis) {
          setEditingItem((prev) =>
            prev && prev.recordSource === item.recordSource && prev.id === item.id
              ? { ...prev, aiAnalysis: analysis }
              : prev
          );
        }
        await queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities/admin/prelevements"] });
      }
      toast({
        title: analysis?.matchStatus === "no_animal" ? "Photo non conforme" : "Analyse Assistant terminée",
        description:
          analysis?.matchStatus === "no_animal"
            ? "Cette photo a été classée non conforme."
            : analysis?.primarySpeciesFr
              ? `${analysis.primarySpeciesFr} (${analysis.confidencePct} %)`
              : "Vérification Assistant terminée.",
        variant: analysis?.matchStatus === "no_animal" ? "destructive" : "default",
      });
    } catch (err: any) {
      toast({
        title: "Analyse Assistant impossible",
        description: err?.message || "Vérifiez la configuration Assistant dans le SuperAdmin.",
        variant: "destructive",
      });
    } finally {
      setVerifyingKey(null);
    }
  };

  const applyAiCandidateToEditForm = (cand: {
    speciesFr?: string | null;
    scientificName?: string | null;
    matchedEspeceId?: number | null;
    matchedEspeceNom?: string | null;
  }) => {
    const nextName = String(cand.matchedEspeceNom || cand.speciesFr || "").trim();
    const nextSci = String(cand.scientificName || "").trim();
    if (!nextName) return;
    setEditForm((prev) => ({
      ...prev,
      speciesId: cand.matchedEspeceId != null ? String(cand.matchedEspeceId) : prev.speciesId,
      speciesName: nextName,
      scientificName: nextSci || prev.scientificName,
      appliedAiSuggestion: true,
    }));
    setUnlockedFields((prev) => ({
      ...prev,
      speciesName: true,
      ...(nextSci ? { scientificName: true } : {}),
    }));
  };

  const buildPrelevementMessageDraft = (
    item: PrelevementRecord,
    target: "hunter" | "guide" | "both"
  ): { subject: string; body: string } => {
    const prefix = item.status === "rejected" ? "[Rejet prélèvement]" : "[Prélèvement]";
    const hunterNum = item.hunterSequenceNumber;
    const guideNum = item.guideSequenceNumber;
    const numLabelForTarget =
      target === "guide"
        ? guideNum != null
          ? `N° ${guideNum}`
          : hunterNum != null
          ? `N° ${hunterNum}`
          : ""
        : target === "both"
        ? hunterNum != null && guideNum != null && hunterNum !== guideNum
          ? `N° ${hunterNum} (liste chasseur) / N° ${guideNum} (liste guide)`
          : hunterNum != null
          ? `N° ${hunterNum}`
          : guideNum != null
          ? `N° ${guideNum}`
          : ""
        : hunterNum != null
        ? `N° ${hunterNum}`
        : guideNum != null
        ? `N° ${guideNum}`
        : "";
    const numSuffix = numLabelForTarget ? ` ${numLabelForTarget} -` : "";
    const greeting =
      target === "guide"
        ? `Bonjour ${item.declaredByName},`
        : target === "both"
        ? `Bonjour ${item.hunterName} et ${item.declaredByName},`
        : `Bonjour ${item.hunterName},`;
    const listHint = numLabelForTarget ? `${numLabelForTarget} dans votre liste des prélèvements, ` : "";
    const motifLine = item.reviewNotes ? `\nMotif indiqué : "${item.reviewNotes}".` : "";
    const subject = `${prefix}${numSuffix} ${item.speciesName} - Permis ${item.permitNumber}`;
    const body =
      item.status === "rejected"
        ? `${greeting}\nSuite au rejet de la déclaration (${listHint}${item.quantity} × ${item.speciesName}, permis ${item.permitNumber}), merci de nous préciser la situation et de nous transmettre si nécessaire la photo ou les informations exactes afin de régulariser le carnet.${motifLine}`
        : `${greeting}\nConcernant le prélèvement déclaré (${listHint}${item.quantity} × ${item.speciesName}, permis ${item.permitNumber}), merci de nous confirmer les informations correspondantes.`;
    return { subject, body };
  };

  const openMessageDialog = (item: PrelevementRecord) => {
    setMessagingItem(item);
    const hasHunter = Boolean(item.hunterUserId);
    const hasGuide = Boolean(item.guideUserId);
    const initialTarget: "hunter" | "guide" | "both" = hasHunter ? "hunter" : hasGuide ? "guide" : "hunter";
    setMessageTarget(initialTarget);
    setMessageManuallyEdited(false);
    const draft = buildPrelevementMessageDraft(item, initialTarget);
    setMessageSubject(draft.subject);
    setMessageBody(draft.body);
  };

  const handleEditPhotoSelect = async (file?: File | null) => {
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const compressed = await compressImageFileToWebp(file, { maxDimension: 1400, quality: 0.85 });
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Lecture image impossible"));
        reader.readAsDataURL(compressed);
      });
      const mime = compressed.type || "image/webp";
      setDraftPhotoAiAnalysis(null);
      setEditForm((prev) => ({
        ...prev,
        photoDataUrl: dataUrl,
        photoMime: mime,
        photoName: compressed.name || file.name,
        appliedAiSuggestion: false,
      }));
      if (editingItem) {
        void handleRunAiVerify(editingItem, {
          photoDataUrl: dataUrl,
          photoMime: mime,
          declaredSpeciesName: editForm.speciesName || editingItem.speciesName || undefined,
        });
      }
    } catch {
      toast({
        title: "Erreur",
        description: "Impossible de préparer cette photo.",
        variant: "destructive",
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!editingItem) return;
      return apiRequest({
        url: `/api/hunting-activities/admin/prelevements/${editingItem.recordSource}/${editingItem.id}`,
        method: "PATCH",
        data: {
          ...(editForm.speciesId ? { speciesId: Number(editForm.speciesId) || undefined } : {}),
          speciesName: editForm.speciesName.trim(),
          scientificName: editForm.scientificName.trim() || null,
          quantity: Number(editForm.quantity) || 1,
          sex: editForm.sex === "__none__" ? null : editForm.sex || null,
          lat: editForm.lat.trim() === "" ? null : Number(editForm.lat.replace(",", ".")),
          lon: editForm.lon.trim() === "" ? null : Number(editForm.lon.replace(",", ".")),
          location: editForm.location.trim() || null,
          huntingDate: editForm.huntingDate ? new Date(editForm.huntingDate).toISOString() : undefined,
          appliedAiSuggestion: Boolean(editForm.appliedAiSuggestion),
          ...(editForm.correctionNote.trim() ? { correctionNote: editForm.correctionNote.trim() } : {}),
          ...(editForm.photoDataUrl
            ? {
                photoDataUrl: editForm.photoDataUrl,
                photoMime: editForm.photoMime || "image/webp",
                photoName: editForm.photoName || `prelevement-${editingItem.id}.webp`,
              }
            : {}),
          ...(editingItem.recordSource === "declaration" && editForm.validateAfterSave
            ? { validateAfterSave: true }
            : {}),
        },
      });
    },
    onSuccess: () => {
      const wasValidated = editingItem?.recordSource === "declaration" && editForm.validateAfterSave;
      toast({
        title: wasValidated ? "Prélèvement corrigé et validé" : "Prélèvement corrigé",
        description: wasValidated
          ? "Le prélèvement a été validé officiellement, ajouté au carnet et comptabilisé dans les KPI."
          : "Les modifications ont été enregistrées et synchronisées sur le carnet du chasseur.",
      });
      const hId = editingItem?.hunterId;
      setEditingItem(null);
      setDraftPhotoAiAnalysis(null);
      setFailedThumbKeys({});
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities/admin/prelevements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities/admin/prelevements/correction-logs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/ai-species/correction-logs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/ai-species/stats"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities"] });
      queryClient.invalidateQueries({ queryKey: ["/api/stats"] });
      if (hId) {
        queryClient.invalidateQueries({ queryKey: [`/api/hunting-activities/hunter/${hId}`] });
      }
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de modifier ce prélèvement.",
        variant: "destructive",
      });
    },
  });

  const validateMutation = useMutation({
    mutationFn: async ({ item, notes }: { item: PrelevementRecord; notes: string }) => {
      const isAiOnlyApproval =
        item.recordSource === "activity" ||
        (item.status === "ai_pending" && item.recordSource !== "declaration");
      if (isAiOnlyApproval) {
        return apiRequest({
          url: `/api/hunting-activities/admin/prelevements/${item.recordSource}/${item.id}/approve-ai`,
          method: "POST",
          data: { notes: notes.trim() || undefined },
        });
      }
      const res = await apiRequest({
        url: `/api/hunting-activities/admin/prelevements/declaration/${item.id}/validate`,
        method: "POST",
        data: { notes: notes.trim() || undefined },
      });
      if (item.aiPendingReview || item.status === "ai_pending") {
        await apiRequest({
          url: `/api/hunting-activities/admin/prelevements/declaration/${item.id}/approve-ai`,
          method: "POST",
        }).catch(() => {});
      }
      return res;
    },
    onSuccess: (_data, variables) => {
      toast({
        title: "Prélèvement validé officiellement",
        description: "Le prélèvement est désormais validé sur le carnet du déclarant et accessible aux flux autorisés.",
      });
      const hId = variables.item.hunterId;
      setValidatingItem(null);
      setValidationNote("");
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities/admin/prelevements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/stats"] });
      if (hId) {
        queryClient.invalidateQueries({ queryKey: [`/api/hunting-activities/hunter/${hId}`] });
      }
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de valider ce prélèvement.",
        variant: "destructive",
      });
    },
  });

  const sendMessageMutation = useMutation({
    mutationFn: async () => {
      if (!messagingItem) return;
      const recipientIds: number[] = [];
      if ((messageTarget === "hunter" || messageTarget === "both") && messagingItem.hunterUserId) {
        recipientIds.push(messagingItem.hunterUserId);
      }
      if ((messageTarget === "guide" || messageTarget === "both") && messagingItem.guideUserId) {
        recipientIds.push(messagingItem.guideUserId);
      }
      const uniqueIds = Array.from(new Set(recipientIds));
      if (uniqueIds.length === 0) {
        throw new Error("Aucun compte utilisateur trouvé pour ce destinataire.");
      }
      const rawDomaineId = getMessagingDomaineIdForHook();
      const resolvedDomaineId = rawDomaineId === "null" ? 1 : rawDomaineId;
      return apiRequest({
        url: "/api/messages",
        method: "POST",
        data: {
          recipientIds: uniqueIds,
          subject: messageSubject.trim() || `Prélèvement ${messagingItem.speciesName}`,
          content: messageBody.trim(),
          domaineId: resolvedDomaineId,
          domaine: "CHASSE",
        },
      });
    },
    onSuccess: () => {
      toast({
        title: "Message envoyé",
        description: "Votre message a bien été transmis via la messagerie SCODI.",
      });
      setMessagingItem(null);
      setMessageSubject("");
      setMessageBody("");
      setMessageManuallyEdited(false);
      queryClient.invalidateQueries({ queryKey: ["messages-unread-count"] });
    },
    onError: (err: any) => {
      toast({
        title: "Envoi impossible",
        description: err?.message || "Impossible d'envoyer le message.",
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (item: PrelevementRecord) =>
      apiRequest({
        url: `/api/hunting-activities/admin/prelevements/${item.recordSource}/${item.id}`,
        method: "DELETE",
      }),
    onSuccess: () => {
      toast({
        title: "Prélèvement supprimé",
        description: "Le prélèvement a été supprimé et déduit du carnet mobile du chasseur.",
      });
      setDeletingItem(null);
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities/admin/prelevements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities/admin/prelevements/correction-logs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/ai-species/correction-logs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/ai-species/stats"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities"] });
      queryClient.invalidateQueries({ queryKey: ["/api/taxes"] });
      queryClient.invalidateQueries({ queryKey: ["/api/taxes/by-permit"] });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de supprimer ce prélèvement.",
        variant: "destructive",
      });
      setDeletingItem(null);
    },
  });

  const handleExportExcel = () => {
    const header = [
      "N° Permis",
      "N° Chasseur",
      "N° Guide",
      "Chasseur",
      "Déclaré par",
      "Espèce",
      "Nom scientifique",
      "Quantité",
      "Sexe",
      "Date",
      "Lieu",
      "Région",
      "Département",
      "Zone amodiée",
      "Latitude",
      "Longitude",
      "Statut",
      "Motif rejet / Notes",
    ];
    const rows = filteredItems.map((r) => [
      r.permitNumber,
      r.hunterSequenceNumber != null ? String(r.hunterSequenceNumber) : "",
      r.guideSequenceNumber != null ? String(r.guideSequenceNumber) : "",
      r.hunterName,
      `${r.declaredByRole === "guide" ? "Guide" : "Chasseur"} (${r.declaredByName})`,
      r.speciesName,
      r.scientificName || "",
      String(r.quantity),
      r.sex || "",
      formatDateFr(r.huntingDate),
      r.location || "",
      r.region || "",
      r.departement || "",
      r.isInAmodieeZone ? `Oui (${r.amodieeZoneName || "Zone amodiée"})` : "Non",
      r.lat != null ? String(r.lat) : "",
      r.lon != null ? String(r.lon) : "",
      r.status === "approved" ? "Validé" : r.status === "rejected" ? "Rejeté" : "En attente",
      r.reviewNotes || "",
    ]);
    exportArrayToCsv(`prelevements_chasseurs_${new Date().toISOString().slice(0, 10)}.csv`, header, rows);
  };

  const countedFilteredItems = filteredItems.filter((r) => r.status !== "rejected");
  const totalPieces = countedFilteredItems.reduce((sum, r) => sum + (Number(r.quantity) || 1), 0);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          style={modalBoundsStyle}
          className="fixed left-0 top-0 translate-x-0 translate-y-0 w-auto max-w-none flex flex-col p-0 gap-0 overflow-hidden rounded-2xl border-slate-200/90 shadow-xl data-[state=open]:slide-in-from-left-0 data-[state=open]:slide-in-from-top-0 data-[state=closed]:slide-out-to-left-0 data-[state=closed]:slide-out-to-top-0"
        >
          <DialogHeader className="px-4 sm:px-5 pt-4 pb-3 border-b border-slate-200 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
              <div className="min-w-0">
                <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
                  <Table2 className="h-5 w-5 text-emerald-700 shrink-0" />
                  <span>Prélèvements des Chasseurs</span>
                </DialogTitle>
                <DialogDescription className="text-xs mt-0.5">
                  Vue tabulaire regroupée par numéro de permis avec photos, déclarant, zone amodiée, correction et suppression synchronisée sur le téléphone du chasseur.
                </DialogDescription>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="bg-slate-50 text-slate-700 border-slate-200 text-xs">
                  {permitGroups.length} permis
                </Badge>
                <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-200 text-xs">
                  {countedFilteredItems.length} prélèvement(s)
                </Badge>
                <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200 text-xs">
                  {totalPieces} pièce(s)
                </Badge>
                <button
                  type="button"
                  onClick={() =>
                    setStatusFilter((prev) => (prev === "rejected" ? "all" : "rejected"))
                  }
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                    statusFilter === "rejected"
                      ? "bg-red-600 text-white border-red-700 ring-2 ring-red-200"
                      : totalRejectedCount > 0
                      ? "bg-red-50 text-red-700 border-red-200 hover:bg-red-100"
                      : "bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100"
                  }`}
                  title={
                    statusFilter === "rejected"
                      ? "Afficher tous les prélèvements"
                      : "Filtrer les prélèvements rejetés à arbitrer"
                  }
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>{totalRejectedCount} rejet(s)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAiAlertOnly((prev) => !prev)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                    aiAlertOnly
                      ? "bg-amber-600 text-white border-amber-700 ring-2 ring-amber-200"
                      : totalAiAlertCount > 0
                        ? "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100"
                        : "bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100"
                  }`}
                  title="Filtrer les signalements Assistant (photos non conformes, écarts ou espèces inconnues identifiées)"
                >
                  <Sparkles className="h-3 w-3 shrink-0" />
                  <span>{totalAiAlertCount} alerte(s) Assistant</span>
                </button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setJournalOpen(true)}
                  className="h-7 px-2.5 text-xs gap-1 whitespace-nowrap shrink-0 border-emerald-300 text-emerald-800 hover:bg-emerald-50"
                  title="Ouvrir le journal explicite des corrections (déclaré, proposition Assistant, corrigé)"
                >
                  <ClipboardList className="h-3.5 w-3.5 shrink-0" />
                  <span>Journal corrections</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsFullscreen((prev) => !prev)}
                  className="h-7 px-2.5 text-xs gap-1 whitespace-nowrap shrink-0 border-slate-300 text-slate-700 hover:bg-slate-100"
                  title={isFullscreen ? "Réduire la fenêtre" : "Agrandir en plein écran"}
                >
                  {isFullscreen ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Réduire</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Agrandir</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Barre d'outils / filtres */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Rechercher chasseur, N° permis, espèce, guide, lieu, zone amodiée..."
                  className="pl-8 pr-8 h-9 text-xs bg-white"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <Select
                value={declaredByFilter}
                onValueChange={(v) => setDeclaredByFilter(v as "all" | "hunter" | "guide")}
              >
                <SelectTrigger className="h-9 w-[155px] text-xs bg-white">
                  <SelectValue placeholder="Déclarant" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous déclarants</SelectItem>
                  <SelectItem value="hunter">Par Chasseur</SelectItem>
                  <SelectItem value="guide">Par Guide</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={statusFilter}
                onValueChange={(v) => setStatusFilter(v as "all" | "active" | "rejected")}
              >
                <SelectTrigger className="h-9 w-[155px] text-xs bg-white">
                  <SelectValue placeholder="Statut" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous statuts</SelectItem>
                  <SelectItem value="active">Validés / En attente</SelectItem>
                  <SelectItem value="rejected">Rejetés ({totalRejectedCount})</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={zoneFilter}
                onValueChange={(v) => setZoneFilter(v as "all" | "amodiee" | "hors_amodiee")}
              >
                <SelectTrigger className="h-9 w-[165px] text-xs bg-white">
                  <SelectValue placeholder="Zone amodiée" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Toutes zones</SelectItem>
                  <SelectItem value="amodiee">En zone amodiée</SelectItem>
                  <SelectItem value="hors_amodiee">Hors zone amodiée</SelectItem>
                </SelectContent>
              </Select>

              {totalOutOfPeriodCount > 0 && (
                <Button
                  type="button"
                  variant={outOfPeriodOnly ? "default" : "outline"}
                  size="sm"
                  onClick={() => setOutOfPeriodOnly((prev) => !prev)}
                  className={`h-9 px-2.5 text-xs font-semibold gap-1.5 whitespace-nowrap shrink-0 ${
                    outOfPeriodOnly
                      ? "bg-rose-600 hover:bg-rose-700 text-white border-rose-600"
                      : "bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100"
                  }`}
                  title="Filtrer uniquement les prélèvements déclarés hors période spécifique autorisée"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>Hors période ({totalOutOfPeriodCount})</span>
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => void refetch()}
                disabled={isFetching}
                className="h-9 w-9 shrink-0 bg-white border-slate-200 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
                title="Rafraîchir les prélèvements"
                aria-label="Rafraîchir les prélèvements"
              >
                <Hourglass className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExportExcel}
                disabled={filteredItems.length === 0}
                className="h-9 px-3 text-xs gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                <span>Excel</span>
              </Button>
            </div>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 bg-slate-50/60">
            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-16 gap-2 text-slate-500">
                <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
                <span className="text-xs">Chargement des prélèvements...</span>
              </div>
            ) : error ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-700">
                Impossible de charger les prélèvements. Veuillez réessayer.
              </div>
            ) : permitGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                Aucun prélèvement trouvé pour les critères sélectionnés.
              </div>
            ) : (
              permitGroups.map((group) => {
                const isOpen = Boolean(expandedGroups[group.key]);
                return (
                  <div
                    key={group.key}
                    className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs"
                  >
                    {/* En-tête d'accordéon par permis */}
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                      }
                      className="w-full px-4 py-2.5 bg-slate-50 hover:bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-left transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {isOpen ? (
                          <ChevronDown className="h-4 w-4 text-slate-600 shrink-0" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-slate-600 shrink-0" />
                        )}
                        <span className="font-semibold text-sm text-slate-900 truncate">
                          {group.hunterName}
                        </span>
                        <Badge
                          variant="outline"
                          className="bg-amber-50 text-amber-800 border-amber-200 text-xs font-mono whitespace-nowrap"
                        >
                          Permis : {group.permitNumber}
                        </Badge>
                        {group.amodieeZones.length > 0 && (
                          <Badge
                            variant="outline"
                            className="bg-purple-50 text-purple-800 border-purple-200 text-[11px] whitespace-nowrap"
                          >
                            Zone amodiée : {group.amodieeZones.join(", ")}
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-xs text-slate-600">
                        <span className="font-medium tabular-nums">
                          {group.rows.length} ligne(s)
                        </span>
                        <span className="text-slate-300">|</span>
                        <span className="font-bold text-emerald-800 tabular-nums">
                          {group.totalPieces} pièce(s)
                        </span>
                        {group.rejectedCount > 0 && (
                          <>
                            <span className="text-slate-300">|</span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] font-bold text-red-700 tabular-nums whitespace-nowrap">
                              {group.rejectedCount} rejet(s)
                            </span>
                          </>
                        )}
                      </div>
                    </button>

                    {/* Tableau style Excel */}
                    {isOpen && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-100/90 text-[11px] font-semibold uppercase tracking-wide text-slate-700 border-b border-slate-200">
                              <th className="py-2 px-2 text-left border-r border-slate-200/80">Photo</th>
                              <th className="py-2 px-2 text-left border-r border-slate-200/80">Déclaré par</th>
                              <th className="py-2 px-2 text-left border-r border-slate-200/80">Espèce</th>
                              <th className="py-2 px-2 text-center border-r border-slate-200/80">Qté</th>
                              <th className="py-2 px-2 text-left border-r border-slate-200/80">Sexe</th>
                              <th className="py-2 px-2 text-left border-r border-slate-200/80">Date</th>
                              <th className="py-2 px-2 text-left border-r border-slate-200/80">Lieu et Zone</th>
                              <th className="py-2 px-2 text-left border-r border-slate-200/80">GPS</th>
                              <th className="py-2 px-2 text-left border-r border-slate-200/80 whitespace-nowrap">Statut</th>
                              <th className="py-2 px-2 text-center border-r border-slate-200/80 whitespace-nowrap">N°</th>
                              <th className="py-2 px-2 text-right whitespace-nowrap">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {group.rows.map((row) => {
                              const rowKey = `${row.recordSource}-${row.id}`;
                              const resolvedPhoto = row.photoUrl ? resolveApiUrl(row.photoUrl) : null;
                              const showThumb = Boolean(resolvedPhoto && !failedThumbKeys[rowKey]);
                              const isRejected = row.status === "rejected";
                              const isAiPending =
                                row.status === "ai_pending" ||
                                Boolean(row.aiPendingReview) ||
                                Boolean(row.aiAnalysis?.isAiQuarantined);
                              const isPending = row.status === "pending" || isAiPending;
                              const isNonCompliantPhoto = row.aiAnalysis?.matchStatus === "no_animal";
                              const canAgentValidate =
                                !isNonCompliantPhoto &&
                                (isAiPending || (row.recordSource === "declaration" && (isRejected || isPending)));
                              const canMessage = Boolean(row.hunterUserId || row.guideUserId);
                              const optionalLocalite = (() => {
                                if (row.localite && row.localite.trim()) return row.localite.trim();
                                const rawLoc = String(row.location || "").trim();
                                if (!rawLoc || /^gps\b/i.test(rawLoc) || /^-?\d+\.\d+\s*,\s*-?\d+\.\d+/.test(rawLoc)) {
                                  return null;
                                }
                                return rawLoc;
                              })();
                              const primaryLocationLabel =
                                row.region ||
                                row.departement ||
                                row.arrondissement ||
                                row.commune ||
                                optionalLocalite ||
                                (row.isInAmodieeZone ? row.amodieeZoneName || "Zone amodiée" : "-");
                              const hasExtraLocationInfo = Boolean(
                                row.region ||
                                  row.departement ||
                                  row.arrondissement ||
                                  row.commune ||
                                  optionalLocalite ||
                                  row.isInAmodieeZone
                              );
                              return (
                                <tr
                                  key={rowKey}
                                  className={isRejected ? "bg-red-50/45 hover:bg-red-50/75" : "hover:bg-emerald-50/25"}
                                >
                                  <td className="py-2 px-2 border-r border-slate-100 align-middle">
                                    {showThumb && resolvedPhoto ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPhotoPreview({
                                            url: resolvedPhoto,
                                            title: `${row.speciesName} - ${row.hunterName} (${row.permitNumber})`,
                                            filename: `${row.speciesName}_${row.permitNumber}`,
                                            item: row,
                                          })
                                        }
                                        className="block h-10 w-10 rounded-md overflow-hidden border border-slate-200 hover:ring-2 hover:ring-emerald-500 transition-all bg-slate-100"
                                        title={row.hasCustomPhoto === false ? "Photo par défaut de l'espèce - Cliquer pour agrandir" : "Agrandir ou télécharger la photo"}
                                      >
                                        <AuthenticatedImage
                                          src={resolvedPhoto}
                                          alt={row.speciesName}
                                          className="h-full w-full object-cover"
                                          loading="lazy"
                                          fallback={
                                            <div className="h-full w-full flex items-center justify-center bg-slate-100 text-slate-400">
                                              <Camera className="h-4 w-4" />
                                            </div>
                                          }
                                          onError={() =>
                                            setFailedThumbKeys((prev) => ({ ...prev, [rowKey]: true }))
                                          }
                                        />
                                      </button>
                                    ) : (
                                      <div className="h-10 w-10 rounded-md bg-slate-100 border border-dashed border-slate-200 flex items-center justify-center text-slate-400">
                                        <Camera className="h-4 w-4" />
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2 px-2 border-r border-slate-100 align-middle">
                                    <div className="flex flex-col gap-0.5">
                                      <Badge
                                        variant="outline"
                                        className={`w-fit text-[10px] ${
                                          row.declaredByRole === "guide"
                                            ? "bg-blue-50 text-blue-700 border-blue-200"
                                            : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                        }`}
                                      >
                                        {row.declaredByRole === "guide" ? "Guide" : "Chasseur"}
                                      </Badge>
                                      <span className="text-[11px] font-medium text-slate-800 truncate max-w-[140px]">
                                        {row.declaredByName}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="py-2 px-2 border-r border-slate-100 align-middle">
                                    <div className="font-semibold text-slate-900">{row.speciesName}</div>
                                    {row.scientificName && (
                                      <div className="text-[10px] italic text-slate-500">{row.scientificName}</div>
                                    )}
                                    {row.aiAnalysis && row.aiAnalysis.status === "completed" && (
                                      <div className="mt-1 flex flex-wrap items-center gap-1">
                                        <div
                                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium border max-w-[200px] ${
                                            row.aiAnalysis.matchStatus === "match"
                                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                              : row.aiAnalysis.matchStatus === "unknown_identified"
                                                ? "bg-sky-50 text-sky-800 border-sky-200"
                                                : row.aiAnalysis.matchStatus === "mismatch"
                                                  ? "bg-amber-50 text-amber-900 border-amber-300"
                                                  : row.aiAnalysis.matchStatus === "no_animal"
                                                    ? "bg-red-50 text-red-800 border-red-200"
                                                    : "bg-slate-50 text-slate-700 border-slate-200"
                                          }`}
                                          title={
                                            row.aiAnalysis.matchStatus === "no_animal"
                                              ? "Photo non conforme"
                                              : row.aiAnalysis.reasoningFr ||
                                                `Assistant : ${row.aiAnalysis.primarySpeciesFr || "-"} (${row.aiAnalysis.confidencePct} %)`
                                          }
                                        >
                                          <Sparkles className="h-2.5 w-2.5 shrink-0" />
                                          <span className="truncate">
                                            {row.aiAnalysis.matchStatus === "no_animal"
                                              ? "Photo non conforme"
                                              : `${row.aiAnalysis.primarySpeciesFr || "Incertain"} (${row.aiAnalysis.confidencePct} %)`}
                                          </span>
                                        </div>
                                        {row.aiAnalysis.matchStatus !== "no_animal" && row.aiAnalysis.recaptureSuspect && (
                                          <span
                                            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9.5px] font-semibold border bg-amber-50 text-amber-900 border-amber-300 whitespace-nowrap"
                                            title={
                                              row.aiAnalysis.recaptureReasonFr ||
                                              "Suspicion de photo prise sur écran ou papier"
                                            }
                                          >
                                            {row.aiAnalysis.recaptureType === "recapture_print"
                                              ? "Suspicion papier"
                                              : "Suspicion écran"}
                                          </span>
                                        )}
                                        {row.aiAnalysis.duplicateWarningFr && (
                                          <span
                                            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9.5px] font-semibold border bg-rose-50 text-rose-800 border-rose-300 whitespace-nowrap"
                                            title={row.aiAnalysis.duplicateWarningFr}
                                          >
                                            Doublon photo
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2 px-2 border-r border-slate-100 text-center align-middle">
                                    <span className="font-bold text-slate-900 tabular-nums">{row.quantity}</span>
                                  </td>
                                  <td className="py-2 px-2 border-r border-slate-100 align-middle whitespace-nowrap">
                                    {row.sex || "-"}
                                  </td>
                                  <td className="py-2 px-2 border-r border-slate-100 align-middle whitespace-nowrap text-slate-700 tabular-nums">
                                    <div>{formatDateFr(row.huntingDate)}</div>
                                    {(() => {
                                      const periodAlert = evaluateOutOfPeriod(row);
                                      const lateSyncInfo = (() => {
                                        if (!row.huntingDate || !row.createdAt) return null;
                                        const hMs = Date.parse(row.huntingDate);
                                        const cMs = Date.parse(row.createdAt);
                                        if (!Number.isFinite(hMs) || !Number.isFinite(cMs)) return null;
                                        const delayHours = Math.round((cMs - hMs) / (60 * 60 * 1000));
                                        if (delayHours < 72) return null;
                                        const delayDays = Math.max(3, Math.round(delayHours / 24));
                                        return {
                                          delayDays,
                                          reason: `Prélèvement daté du ${formatDateFr(row.huntingDate)}, synchronisé sur le serveur le ${formatDateFr(row.createdAt)} (+${delayDays} j). Vérifiez la cohérence de l'horodatage.`,
                                        };
                                      })();
                                      if (!periodAlert?.outOfPeriod && !lateSyncInfo) return null;
                                      return (
                                        <div className="mt-1 flex flex-wrap items-center gap-1">
                                          {periodAlert?.outOfPeriod && (
                                            <span
                                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9.5px] font-bold border bg-rose-50 text-rose-800 border-rose-300 whitespace-nowrap"
                                              title={periodAlert.reason}
                                            >
                                              <AlertTriangle className="h-2.5 w-2.5 shrink-0 text-rose-600" />
                                              <span>Hors période</span>
                                            </span>
                                          )}
                                          {lateSyncInfo && (
                                            <span
                                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9.5px] font-semibold border bg-amber-50 text-amber-900 border-amber-300 whitespace-nowrap"
                                              title={lateSyncInfo.reason}
                                            >
                                              <Hourglass className="h-2.5 w-2.5 shrink-0 text-amber-700" />
                                              <span>Synchro tardive (+{lateSyncInfo.delayDays}j)</span>
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })()}
                                  </td>
                                  <td className="py-2 px-2 border-r border-slate-100 align-middle">
                                    <div className="flex items-center gap-1.5 max-w-[185px] min-w-0">
                                      <span
                                        className="text-slate-800 font-medium truncate flex-1 min-w-0"
                                        title={[
                                          row.region && `Région : ${row.region}`,
                                          row.departement && `Département : ${row.departement}`,
                                          row.arrondissement && `Arrondissement : ${row.arrondissement}`,
                                          row.commune && `Commune : ${row.commune}`,
                                          optionalLocalite && `Localité : ${optionalLocalite}`,
                                          row.isInAmodieeZone && `Zone amodiée : ${row.amodieeZoneName || "Oui"}`,
                                        ]
                                          .filter(Boolean)
                                          .join(" | ")}
                                      >
                                        {primaryLocationLabel}
                                      </span>
                                      {hasExtraLocationInfo && (
                                        <button
                                          type="button"
                                          onClick={() => setLocationDetailItem(row)}
                                          className={`inline-flex items-center gap-0.5 h-6 px-1.5 rounded-md border text-[10px] font-semibold shrink-0 transition-colors whitespace-nowrap ${
                                            row.isInAmodieeZone
                                              ? "border-purple-200 bg-purple-50 text-purple-800 hover:bg-purple-100"
                                              : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800"
                                          }`}
                                          title="Voir Région, Département, Arrondissement, Commune et Localité"
                                          aria-label="Voir la localisation détaillée"
                                        >
                                          <MapPin className="h-3 w-3 shrink-0" />
                                          <span>Détails</span>
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2 px-2 border-r border-slate-100 align-middle font-mono text-[11px] text-slate-700 whitespace-nowrap">
                                    {row.lat != null && row.lon != null
                                      ? `${row.lat.toFixed(5)}, ${row.lon.toFixed(5)}`
                                      : "-"}
                                  </td>
                                  <td className="py-2 px-2 border-r border-slate-100 align-middle whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1.5">
                                      <Badge
                                        variant="outline"
                                        className={`w-fit text-[10px] whitespace-nowrap inline-flex items-center gap-1 ${
                                          isRejected
                                            ? "bg-red-100 text-red-800 border-red-300 font-semibold"
                                            : isPending
                                            ? "bg-amber-100 text-amber-900 border-amber-300 font-semibold"
                                            : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                        }`}
                                        title={
                                          isAiPending
                                            ? "En attente temporaire suite au signalement Assistant (non exposé aux partenaires tant que non validé)"
                                            : undefined
                                        }
                                      >
                                        {isPending && <Hourglass className="h-3 w-3 text-amber-600 shrink-0" />}
                                        <span>{isRejected ? "Rejeté" : isPending ? "En attente" : "Validé"}</span>
                                      </Badge>
                                      {(isRejected || Boolean(row.reviewNotes)) && (
                                        <button
                                          type="button"
                                          onClick={() => setViewingMotifItem(row)}
                                          className={`inline-flex h-6 w-6 items-center justify-center rounded-md border transition-colors shrink-0 ${
                                            isRejected
                                              ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                                              : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                                          }`}
                                          title={
                                            isRejected
                                              ? "Voir le motif du rejet"
                                              : "Voir le commentaire d'arbitrage"
                                          }
                                        >
                                          <MessageCircle className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2 px-2 border-r border-slate-100 text-center align-middle whitespace-nowrap">
                                    {(() => {
                                      const primaryNum =
                                        row.declaredByRole === "guide"
                                          ? row.guideSequenceNumber ?? row.hunterSequenceNumber ?? null
                                          : row.hunterSequenceNumber ?? row.guideSequenceNumber ?? null;
                                      const hasDistinctNums =
                                        row.declaredByRole === "guide" &&
                                        row.hunterSequenceNumber != null &&
                                        row.guideSequenceNumber != null &&
                                        row.hunterSequenceNumber !== row.guideSequenceNumber;
                                      if (primaryNum == null) {
                                        return <span className="text-slate-400">-</span>;
                                      }
                                      const titleText =
                                        row.declaredByRole === "guide"
                                          ? hasDistinctNums
                                            ? `N° ${row.guideSequenceNumber} chez le guide / N° ${row.hunterSequenceNumber} chez le chasseur`
                                            : `N° ${primaryNum} dans la liste du déclarant (guide et chasseur)`
                                          : `N° ${primaryNum} dans la liste des prélèvements du chasseur`;
                                      return (
                                        <div className="inline-flex flex-col items-center leading-tight" title={titleText}>
                                          <Badge
                                            variant="outline"
                                            className={`text-[11px] font-bold tabular-nums px-1.5 py-0 ${
                                              row.declaredByRole === "guide"
                                                ? "bg-blue-50 text-blue-800 border-blue-200"
                                                : "bg-emerald-50 text-emerald-800 border-emerald-200"
                                            }`}
                                          >
                                            {primaryNum}
                                          </Badge>
                                          {hasDistinctNums && (
                                            <span className="text-[9px] text-slate-500 tabular-nums mt-0.5">
                                              C:{row.hunterSequenceNumber}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })()}
                                  </td>
                                  <td className="py-2 px-2 align-middle">
                                    <div className="flex items-center justify-end gap-1 flex-nowrap">
                                      {canAgentValidate && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          className="h-7 px-2 text-xs gap-1 bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0"
                                          title="Valider officiellement ce prélèvement et le comptabiliser dans les KPI"
                                          onClick={() => {
                                            setValidatingItem(row);
                                            setValidationNote("");
                                          }}
                                        >
                                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                          <span>Valider</span>
                                        </Button>
                                      )}
                                      {canMessage && (
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          className="h-7 w-7 p-0 text-xs border-blue-200 text-blue-700 hover:bg-blue-50 hover:text-blue-800 shrink-0"
                                          title="Envoyer un message au chasseur / guide"
                                          onClick={() => openMessageDialog(row)}
                                        >
                                          <MessageSquare className="h-3.5 w-3.5" />
                                        </Button>
                                      )}
                                      <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                          <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            className="h-7 w-7 p-0 border-slate-200 text-slate-700 hover:bg-slate-100 shrink-0"
                                            title="Plus d'actions"
                                            aria-label="Plus d'actions"
                                          >
                                            <MoreVertical className="h-3.5 w-3.5" />
                                          </Button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end" className="z-[10050] min-w-[148px]">
                                          <DropdownMenuItem
                                            onClick={() => openEditDialog(row)}
                                            className="gap-2 text-xs cursor-pointer"
                                          >
                                            <Edit className="h-3.5 w-3.5 text-slate-600" />
                                            <span>Modifier</span>
                                          </DropdownMenuItem>
                                          {row.hasPhoto && (
                                            <DropdownMenuItem
                                              disabled={verifyingKey === rowKey}
                                              onClick={() => void handleRunAiVerify(row)}
                                              className="gap-2 text-xs text-emerald-700 focus:text-emerald-800 focus:bg-emerald-50 cursor-pointer"
                                            >
                                              {verifyingKey === rowKey ? (
                                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                              ) : (
                                                <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                                              )}
                                              <span>Vérifier par Assistant</span>
                                            </DropdownMenuItem>
                                          )}
                                          <DropdownMenuSeparator />
                                          <DropdownMenuItem
                                            onClick={() => setDeletingItem(row)}
                                            className="gap-2 text-xs text-red-600 focus:text-red-700 focus:bg-red-50 cursor-pointer"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                            <span>Supprimer</span>
                                          </DropdownMenuItem>
                                        </DropdownMenuContent>
                                      </DropdownMenu>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Aperçu photo (cadre strictement adapté aux proportions exactes de la photo + icône téléchargement à gauche + Modifier / Fermer à droite) */}
      <Dialog open={Boolean(photoPreview)} onOpenChange={(o) => !o && setPhotoPreview(null)}>
        <DialogContent
          style={photoPreviewDialogStyle}
          className="flex flex-col w-fit min-w-[268px] max-w-[calc(100vw-2rem)] max-h-[90vh] rounded-2xl p-3 gap-2.5 overflow-hidden"
        >
          <DialogHeader className="w-0 min-w-full space-y-0">
            <DialogTitle
              className="text-xs sm:text-sm font-semibold truncate text-left"
              title={photoPreview?.title}
            >
              {photoPreview?.title}
            </DialogTitle>
          </DialogHeader>
          {photoPreview && (
            <div className="flex flex-col items-center gap-2.5 w-full">
              <AuthenticatedImage
                src={photoPreview.url}
                alt={photoPreview.title}
                loading="eager"
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setPhotoNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
                  }
                }}
                className="block w-auto h-auto max-w-full max-h-[74vh] object-contain rounded-xl border border-slate-200"
                fallback={
                  <div className="w-60 h-44 flex items-center justify-center bg-slate-50 rounded-xl border border-slate-200 text-slate-400">
                    <Camera className="h-8 w-8" />
                  </div>
                }
              />
              <div className="flex items-center justify-between gap-2 w-full">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  title="Télécharger la photo"
                  aria-label="Télécharger la photo"
                  onClick={() => downloadPhotoFromUrl(photoPreview.url, photoPreview.filename)}
                >
                  <Download className="h-4 w-4 shrink-0" />
                </Button>
                <div className="flex items-center gap-2 shrink-0">
                  {photoPreview.item && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 px-3 text-xs gap-1.5 border-emerald-300 text-emerald-800 hover:bg-emerald-50 whitespace-nowrap shrink-0"
                      onClick={() => {
                        const target = photoPreview.item!;
                        setPhotoPreview(null);
                        openEditDialog(target);
                      }}
                    >
                      <Edit className="h-3.5 w-3.5 shrink-0" />
                      <span>Modifier</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-8 px-3 text-xs whitespace-nowrap shrink-0"
                    onClick={() => setPhotoPreview(null)}
                  >
                    Fermer
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modale de correction d'un prélèvement */}
      <Dialog
        open={Boolean(editingItem)}
        onOpenChange={(o) => {
          if (!o) {
            setEditingItem(null);
            setDraftPhotoAiAnalysis(null);
          }
        }}
      >
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-2xl p-4 sm:p-5">
          <DialogHeader>
            <DialogTitle className="text-base">Corriger le prélèvement</DialogTitle>
            <DialogDescription className="text-xs">
              {editingItem?.hunterName} - Permis {editingItem?.permitNumber}. Les modifications ne sont appliquées qu&apos;au clic sur « Enregistrer ».
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            {/* Aperçu photo (en brouillon local tant que non enregistré) + boutons Retirer / Changer la photo */}
            {(() => {
              const currentEditPhoto =
                editForm.photoDataUrl ||
                (editingItem?.photoUrl ? resolveApiUrl(editingItem.photoUrl) : null);
              const hasPendingNewPhoto = Boolean(editForm.photoDataUrl);
              return (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs font-semibold text-slate-700">
                      Photo du prélèvement
                    </Label>
                    <Badge
                      variant="outline"
                      className={`text-[10px] ${
                        hasPendingNewPhoto
                          ? "bg-amber-50 border-amber-300 text-amber-800"
                          : "bg-white border-slate-200 text-slate-600"
                      }`}
                    >
                      {hasPendingNewPhoto
                        ? "Aperçu non enregistré"
                        : editingItem?.hasCustomPhoto
                        ? "Photo personnalisée"
                        : editingItem?.hasPhoto
                        ? "Photo par défaut"
                        : "Aucune photo"}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {currentEditPhoto ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPhotoPreview({
                              url: currentEditPhoto,
                              title: `${editForm.speciesName || editingItem?.speciesName || "Espèce"} - ${editingItem?.hunterName || ""}`,
                              filename: `${editForm.speciesName || "prelevement"}_${editingItem?.permitNumber || ""}`,
                            })
                          }
                          className="rounded-lg overflow-hidden border border-slate-200 bg-white hover:ring-2 hover:ring-emerald-500 transition-all shrink-0"
                          title="Cliquer pour agrandir"
                        >
                          <AuthenticatedImage
                            src={currentEditPhoto}
                            alt={editForm.speciesName || "Aperçu prélèvement"}
                            loading="eager"
                            className="block w-auto h-20 max-w-[140px] object-contain"
                            fallback={
                              <div className="h-20 w-24 flex items-center justify-center bg-white text-slate-400">
                                <Camera className="h-6 w-6" />
                              </div>
                            }
                          />
                        </button>
                      ) : (
                        <div className="h-20 w-24 rounded-lg bg-white border border-dashed border-slate-300 flex items-center justify-center text-slate-400 shrink-0">
                          <Camera className="h-6 w-6" />
                        </div>
                      )}
                    </div>

                    <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0">
                      {uploadingPhoto ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                      ) : (
                        <Upload className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>{currentEditPhoto ? "Changer la photo" : "Téléverser une photo"}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        disabled={uploadingPhoto}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          void handleEditPhotoSelect(f);
                        }}
                      />
                    </label>
                  </div>
                </div>
              );
            })()}

            {/* Assistant de vérification de l'espèce (analyse en mémoire sur la photo brouillon sans modifier la base) */}
            {editingItem && (() => {
              const hasDraftPhoto = Boolean(editForm.photoDataUrl);
              const activeAiAnalysis = hasDraftPhoto ? draftPhotoAiAnalysis : editingItem.aiAnalysis;
              const isVerifyingNow = verifyingKey === `${editingItem.recordSource}-${editingItem.id}`;
              return (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-950">
                    <Sparkles className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                    <span>Vérification Assistant de la photo</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {activeAiAnalysis?.primarySpeciesFr && activeAiAnalysis.status === "completed" && (
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 px-2.5 text-[11px] bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0"
                        onClick={() =>
                          applyAiCandidateToEditForm({
                            speciesFr: activeAiAnalysis?.primarySpeciesFr,
                            scientificName: activeAiAnalysis?.primaryScientificName,
                            matchedEspeceId: activeAiAnalysis?.matchedEspeceId,
                            matchedEspeceNom: activeAiAnalysis?.matchedEspeceNom,
                          })
                        }
                      >
                        Appliquer Assistant
                      </Button>
                    )}
                    {(editingItem.hasPhoto || hasDraftPhoto) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isVerifyingNow || uploadingPhoto}
                        onClick={() =>
                          void handleRunAiVerify(
                            editingItem,
                            hasDraftPhoto
                              ? {
                                  photoDataUrl: editForm.photoDataUrl,
                                  photoMime: editForm.photoMime || "image/webp",
                                  declaredSpeciesName: editForm.speciesName || editingItem.speciesName || undefined,
                                }
                              : null
                          )
                        }
                        className="h-7 px-2.5 text-[11px] bg-white whitespace-nowrap shrink-0"
                      >
                        {isVerifyingNow ? (
                          <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3 mr-1" />
                        )}
                        {isVerifyingNow
                          ? "Analyse..."
                          : activeAiAnalysis
                            ? "Relancer Assistant"
                            : "Analyser"}
                      </Button>
                    )}
                  </div>
                </div>

                {isVerifyingNow ? (
                  <div className="flex items-center gap-2 text-[11px] text-emerald-800 py-1">
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    <span>Analyse Assistant de la photo en cours...</span>
                  </div>
                ) : activeAiAnalysis && activeAiAnalysis.status === "completed" ? (
                  activeAiAnalysis.matchStatus === "no_animal" ? (
                    <div className="space-y-2">
                      <div className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-2 flex items-center">
                        <Badge className="bg-red-600 text-white text-[11px]">
                          Photo non conforme
                        </Badge>
                      </div>
                      {activeAiAnalysis.duplicateWarningFr && (
                        <div className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-900">
                          {activeAiAnalysis.duplicateWarningFr}
                        </div>
                      )}
                    </div>
                  ) : (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <Badge className="bg-emerald-700 text-white text-[11px]">
                        {activeAiAnalysis.primarySpeciesFr || "Non concluant"} -{" "}
                        {activeAiAnalysis.confidencePct} %
                      </Badge>
                      {activeAiAnalysis.primaryScientificName && (
                        <span className="italic text-slate-600 text-[11px]">
                          {activeAiAnalysis.primaryScientificName}
                        </span>
                      )}
                      <Badge variant="outline" className="text-[10px] bg-white">
                        {activeAiAnalysis.inCatalog ? "Catalogue SCODI" : "Hors catalogue"}
                      </Badge>
                    </div>
                    {activeAiAnalysis.recaptureSuspect && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                        {activeAiAnalysis.recaptureReasonFr ||
                          "Suspicion de photo prise par interposition (écran ou tirage papier) - vérification visuelle recommandée."}
                      </div>
                    )}
                    {activeAiAnalysis.duplicateWarningFr && (
                      <div className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-900">
                        {activeAiAnalysis.duplicateWarningFr}
                      </div>
                    )}
                    {activeAiAnalysis.reasoningFr && (
                      <p className="text-[11px] text-slate-700">{activeAiAnalysis.reasoningFr}</p>
                    )}
                    {activeAiAnalysis.top3.length > 1 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {activeAiAnalysis.top3.map((cand, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => applyAiCandidateToEditForm(cand)}
                            className="rounded border border-emerald-200 bg-white hover:bg-emerald-100/70 px-2 py-0.5 text-[10.5px] text-slate-800 transition-colors"
                            title="Cliquer pour pré-remplir avec cette proposition"
                          >
                            {cand.speciesFr} ({cand.confidencePct} %)
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  )
                ) : (
                  <p className="text-[11px] text-slate-600">
                    Aucune analyse Assistant encore enregistrée pour cette photo. Cliquez sur « Analyser » pour obtenir une identification avec pourcentage de certitude.
                  </p>
                )}
              </div>
              );
            })()}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Nom de l&apos;espèce *</Label>
                <div className="relative">
                  <Input
                    value={editForm.speciesName}
                    readOnly={!unlockedFields.speciesName}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, speciesName: e.target.value }))}
                    className={`h-9 text-xs pr-9 transition-colors ${
                      unlockedFields.speciesName
                        ? "bg-white border-emerald-400 ring-1 ring-emerald-200 text-slate-900"
                        : "bg-slate-50/80 border-slate-200 text-slate-700 cursor-default"
                    }`}
                    placeholder="Ex: Phacochère"
                  />
                  <button
                    type="button"
                    onClick={() => toggleFieldUnlock("speciesName")}
                    className={`absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                      unlockedFields.speciesName
                        ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                        : "text-slate-400 hover:text-emerald-700 hover:bg-slate-200/70"
                    }`}
                    title={unlockedFields.speciesName ? "Verrouiller ce champ" : "Modifier le nom de l'espèce"}
                    aria-label="Modifier le nom de l'espèce"
                  >
                    {unlockedFields.speciesName ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Nom scientifique</Label>
                <div className="relative">
                  <Input
                    value={editForm.scientificName}
                    readOnly={!unlockedFields.scientificName}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, scientificName: e.target.value }))}
                    className={`h-9 text-xs pr-9 transition-colors ${
                      unlockedFields.scientificName
                        ? "bg-white border-emerald-400 ring-1 ring-emerald-200 text-slate-900"
                        : "bg-slate-50/80 border-slate-200 text-slate-700 cursor-default"
                    }`}
                    placeholder="Optionnel"
                  />
                  <button
                    type="button"
                    onClick={() => toggleFieldUnlock("scientificName")}
                    className={`absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                      unlockedFields.scientificName
                        ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                        : "text-slate-400 hover:text-emerald-700 hover:bg-slate-200/70"
                    }`}
                    title={unlockedFields.scientificName ? "Verrouiller ce champ" : "Modifier le nom scientifique"}
                    aria-label="Modifier le nom scientifique"
                  >
                    {unlockedFields.scientificName ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Quantité *</Label>
                <div className="relative">
                  <Input
                    type="number"
                    min={1}
                    value={editForm.quantity}
                    readOnly={!unlockedFields.quantity}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, quantity: e.target.value }))}
                    className={`h-9 text-xs pr-9 transition-colors ${
                      unlockedFields.quantity
                        ? "bg-white border-emerald-400 ring-1 ring-emerald-200 text-slate-900"
                        : "bg-slate-50/80 border-slate-200 text-slate-700 cursor-default"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => toggleFieldUnlock("quantity")}
                    className={`absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                      unlockedFields.quantity
                        ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                        : "text-slate-400 hover:text-emerald-700 hover:bg-slate-200/70"
                    }`}
                    title={unlockedFields.quantity ? "Verrouiller ce champ" : "Modifier la quantité"}
                    aria-label="Modifier la quantité"
                  >
                    {unlockedFields.quantity ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Sexe</Label>
                {unlockedFields.sex ? (
                  <div className="flex items-center gap-1.5">
                    <Select
                      value={editForm.sex || "__none__"}
                      onValueChange={(v) => setEditForm((prev) => ({ ...prev, sex: v }))}
                    >
                      <SelectTrigger className="h-9 text-xs bg-white border-emerald-400 ring-1 ring-emerald-200 flex-1">
                        <SelectValue placeholder="Sélectionner..." />
                      </SelectTrigger>
                      <SelectContent className="z-[10050]">
                        <SelectItem value="__none__">Non renseigné</SelectItem>
                        <SelectItem value="Mâle">Mâle</SelectItem>
                        <SelectItem value="Femelle">Femelle</SelectItem>
                        <SelectItem value="Indéterminé">Indéterminé</SelectItem>
                      </SelectContent>
                    </Select>
                    <button
                      type="button"
                      onClick={() => toggleFieldUnlock("sex")}
                      className="inline-flex h-9 w-8 shrink-0 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors"
                      title="Verrouiller le sexe"
                      aria-label="Verrouiller le sexe"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <Input
                      readOnly
                      value={
                        !editForm.sex || editForm.sex === "__none__"
                          ? "Non renseigné"
                          : editForm.sex
                      }
                      className="h-9 text-xs pr-9 bg-slate-50/80 border-slate-200 text-slate-700 cursor-default"
                    />
                    <button
                      type="button"
                      onClick={() => toggleFieldUnlock("sex")}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:text-emerald-700 hover:bg-slate-200/70 transition-colors"
                      title="Modifier le sexe"
                      aria-label="Modifier le sexe"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Latitude (DD)</Label>
                <div className="relative">
                  <Input
                    value={editForm.lat}
                    readOnly={!unlockedFields.lat}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, lat: e.target.value }))}
                    className={`h-9 text-xs font-mono pr-9 transition-colors ${
                      unlockedFields.lat
                        ? "bg-white border-emerald-400 ring-1 ring-emerald-200 text-slate-900"
                        : "bg-slate-50/80 border-slate-200 text-slate-700 cursor-default"
                    }`}
                    placeholder="Ex: 16.45578"
                  />
                  <button
                    type="button"
                    onClick={() => toggleFieldUnlock("lat")}
                    className={`absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                      unlockedFields.lat
                        ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                        : "text-slate-400 hover:text-emerald-700 hover:bg-slate-200/70"
                    }`}
                    title={unlockedFields.lat ? "Verrouiller la latitude" : "Modifier la latitude"}
                    aria-label="Modifier la latitude"
                  >
                    {unlockedFields.lat ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Longitude (DD)</Label>
                <div className="relative">
                  <Input
                    value={editForm.lon}
                    readOnly={!unlockedFields.lon}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, lon: e.target.value }))}
                    className={`h-9 text-xs font-mono pr-9 transition-colors ${
                      unlockedFields.lon
                        ? "bg-white border-emerald-400 ring-1 ring-emerald-200 text-slate-900"
                        : "bg-slate-50/80 border-slate-200 text-slate-700 cursor-default"
                    }`}
                    placeholder="Ex: -16.02321"
                  />
                  <button
                    type="button"
                    onClick={() => toggleFieldUnlock("lon")}
                    className={`absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                      unlockedFields.lon
                        ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                        : "text-slate-400 hover:text-emerald-700 hover:bg-slate-200/70"
                    }`}
                    title={unlockedFields.lon ? "Verrouiller la longitude" : "Modifier la longitude"}
                    aria-label="Modifier la longitude"
                  >
                    {unlockedFields.lon ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Lieu</Label>
                <div className="relative">
                  <Input
                    value={editForm.location}
                    readOnly={!unlockedFields.location}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, location: e.target.value }))}
                    className={`h-9 text-xs pr-9 transition-colors ${
                      unlockedFields.location
                        ? "bg-white border-emerald-400 ring-1 ring-emerald-200 text-slate-900"
                        : "bg-slate-50/80 border-slate-200 text-slate-700 cursor-default"
                    }`}
                    placeholder="Localité / secteur"
                  />
                  <button
                    type="button"
                    onClick={() => toggleFieldUnlock("location")}
                    className={`absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                      unlockedFields.location
                        ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                        : "text-slate-400 hover:text-emerald-700 hover:bg-slate-200/70"
                    }`}
                    title={unlockedFields.location ? "Verrouiller le lieu" : "Modifier le lieu"}
                    aria-label="Modifier le lieu"
                  >
                    {unlockedFields.location ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Date et heure</Label>
                {unlockedFields.huntingDate ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="datetime-local"
                      value={editForm.huntingDate}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, huntingDate: e.target.value }))}
                      className="h-9 text-xs bg-white border-emerald-400 ring-1 ring-emerald-200 flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => toggleFieldUnlock("huntingDate")}
                      className="inline-flex h-9 w-8 shrink-0 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors"
                      title="Verrouiller la date et l'heure"
                      aria-label="Verrouiller la date et l'heure"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <Input
                      readOnly
                      value={
                        editForm.huntingDate
                          ? formatDateFr(editForm.huntingDate)
                          : formatDateFr(editingItem?.huntingDate)
                      }
                      className="h-9 text-xs pr-14 bg-slate-50/80 border-slate-200 text-slate-700 tabular-nums cursor-default"
                    />
                    <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                      <Calendar className="h-3.5 w-3.5 text-slate-400 mr-0.5 pointer-events-none" />
                      <button
                        type="button"
                        onClick={() => toggleFieldUnlock("huntingDate")}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:text-emerald-700 hover:bg-slate-200/70 transition-colors"
                        title="Modifier la date et l'heure"
                        aria-label="Modifier la date et l'heure"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Motif de correction (journal d&apos;audit, optionnel)</Label>
              <Input
                value={editForm.correctionNote}
                onChange={(e) => setEditForm((prev) => ({ ...prev, correctionNote: e.target.value }))}
                className="h-9 text-xs"
                placeholder="Ex: Espèce déclarée inconnue identifiée après vérification photo"
              />
            </div>

            {editingItem?.recordSource === "declaration" &&
              (editingItem.status === "rejected" || editingItem.status === "pending") &&
              ((editForm.photoDataUrl ? draftPhotoAiAnalysis?.matchStatus : editingItem.aiAnalysis?.matchStatus) !== "no_animal") && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 flex items-start gap-2.5">
                <Checkbox
                  id="validate-after-save"
                  checked={editForm.validateAfterSave}
                  onCheckedChange={(checked) =>
                    setEditForm((prev) => ({ ...prev, validateAfterSave: Boolean(checked) }))
                  }
                  className="mt-0.5"
                />
                <label htmlFor="validate-after-save" className="text-xs text-emerald-950 cursor-pointer leading-snug">
                  <span className="font-semibold block">Valider officiellement ce prélèvement après enregistrement</span>
                  <span className="text-emerald-800/90">
                    Le prélèvement sortira des rejets, apparaîtra dans le carnet du chasseur et sera comptabilisé dans les KPI.
                  </span>
                </label>
              </div>
            )}
          </div>

          <DialogFooter className="flex flex-row items-center justify-between gap-2 sm:justify-between">
            {(() => {
              const currentFooterPhoto =
                editForm.photoDataUrl ||
                (editingItem?.photoUrl ? resolveApiUrl(editingItem.photoUrl) : null);
              return currentFooterPhoto ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  title="Télécharger la photo"
                  aria-label="Télécharger la photo"
                  onClick={() =>
                    downloadPhotoFromUrl(
                      currentFooterPhoto,
                      `${editForm.speciesName || editingItem?.speciesName || "prelevement"}_${editingItem?.permitNumber || ""}`
                    )
                  }
                >
                  <Download className="h-4 w-4 shrink-0" />
                </Button>
              ) : (
                <div />
              );
            })()}
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditingItem(null);
                  setDraftPhotoAiAnalysis(null);
                }}
                className="whitespace-nowrap"
              >
                Annuler
              </Button>
              <Button
                type="button"
                disabled={updateMutation.isPending || !editForm.speciesName.trim()}
                onClick={() => updateMutation.mutate()}
                className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
              >
                {updateMutation.isPending ? "Enregistrement..." : "Enregistrer"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale d'envoi de message direct au chasseur / guide */}
      <Dialog open={Boolean(messagingItem)} onOpenChange={(o) => !o && !sendMessageMutation.isPending && setMessagingItem(null)}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-2xl p-4 sm:p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <MessageSquare className="h-4 w-4 text-blue-700 shrink-0" />
              <span>Envoyer un message</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Échangez directement via la messagerie SCODI au sujet du prélèvement ({messagingItem?.speciesName} - {messagingItem?.permitNumber}).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            {messagingItem?.status === "rejected" && messagingItem.reviewNotes && (
              <div className="rounded-lg border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-red-800">
                <span className="font-semibold">Motif du rejet : </span>
                {messagingItem.reviewNotes}
              </div>
            )}

            <div className="space-y-1">
              <Label className="text-xs">Destinataire</Label>
              <Select
                value={messageTarget}
                onValueChange={(v) => {
                  const next = v as "hunter" | "guide" | "both";
                  setMessageTarget(next);
                  if (messagingItem && !messageManuallyEdited) {
                    const draft = buildPrelevementMessageDraft(messagingItem, next);
                    setMessageSubject(draft.subject);
                    setMessageBody(draft.body);
                  }
                }}
              >
                <SelectTrigger className="h-9 text-xs bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="z-[10050]">
                  {messagingItem?.hunterUserId && (
                    <SelectItem value="hunter">
                      Chasseur ({messagingItem.hunterName}
                      {messagingItem.hunterSequenceNumber != null ? ` - N° ${messagingItem.hunterSequenceNumber}` : ""})
                    </SelectItem>
                  )}
                  {messagingItem?.guideUserId && (
                    <SelectItem value="guide">
                      Guide ({messagingItem.declaredByName}
                      {messagingItem.guideSequenceNumber != null ? ` - N° ${messagingItem.guideSequenceNumber}` : ""})
                    </SelectItem>
                  )}
                  {messagingItem?.hunterUserId && messagingItem?.guideUserId && (
                    <SelectItem value="both">Chasseur et Guide</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Objet</Label>
              <Input
                value={messageSubject}
                onChange={(e) => {
                  setMessageSubject(e.target.value);
                  setMessageManuallyEdited(true);
                }}
                className="h-9 text-xs"
                placeholder="Objet du message"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Message *</Label>
              <Textarea
                value={messageBody}
                onChange={(e) => {
                  setMessageBody(e.target.value);
                  setMessageManuallyEdited(true);
                }}
                rows={4}
                className="text-xs resize-none"
                placeholder="Demandez une précision, une photo ou une confirmation..."
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={sendMessageMutation.isPending}
              onClick={() => setMessagingItem(null)}
              className="whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              disabled={sendMessageMutation.isPending || !messageBody.trim()}
              onClick={() => sendMessageMutation.mutate()}
              className="bg-blue-700 hover:bg-blue-800 text-white gap-1.5 whitespace-nowrap"
            >
              {sendMessageMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              ) : (
                <Send className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{sendMessageMutation.isPending ? "Envoi..." : "Envoyer"}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation SCODI d'arbitrage / validation Agent */}
      <AlertDialog
        open={Boolean(validatingItem)}
        onOpenChange={(o) => !o && !validateMutation.isPending && setValidatingItem(null)}
      >
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Valider officiellement ce prélèvement ?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2.5 text-sm text-slate-600">
                <p>
                  Vous prenez la responsabilité de valider{" "}
                  <span className="font-semibold text-slate-900">
                    {validatingItem?.quantity} × {validatingItem?.speciesName}
                  </span>{" "}
                  pour le permis{" "}
                  <span className="font-semibold text-slate-900">{validatingItem?.permitNumber}</span> (
                  {validatingItem?.hunterName}). Il sera ajouté au carnet officiel et{" "}
                  <span className="font-semibold text-emerald-800">comptabilisé dans les KPI</span>.
                </p>
                {validatingItem?.status === "rejected" && validatingItem.reviewNotes && (
                  <div className="rounded-lg border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-red-800">
                    <span className="font-semibold">Motif initial du rejet : </span>
                    {validatingItem.reviewNotes}
                  </div>
                )}
                <div className="space-y-1 pt-1">
                  <Label className="text-xs text-slate-700">Note d&apos;enquête / d&apos;arbitrage (optionnelle)</Label>
                  <Input
                    value={validationNote}
                    onChange={(e) => setValidationNote(e.target.value)}
                    placeholder="Ex: Confirmé après vérification photo avec le chasseur"
                    className="h-9 text-xs"
                  />
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={validateMutation.isPending} className="whitespace-nowrap">
              Annuler
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (validatingItem) {
                  validateMutation.mutate({ item: validatingItem, notes: validationNote });
                }
              }}
              disabled={validateMutation.isPending}
              className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
            >
              {validateMutation.isPending ? "Validation..." : "Confirmer la validation"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Popup consultation Motif du rejet / Commentaire d'arbitrage */}
      <Dialog
        open={Boolean(viewingMotifItem)}
        onOpenChange={(o) => !o && setViewingMotifItem(null)}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md rounded-2xl p-5 overflow-hidden">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <MessageCircle
                className={`h-5 w-5 shrink-0 ${
                  viewingMotifItem?.status === "rejected" ? "text-red-600" : "text-slate-600"
                }`}
              />
              <span>
                {viewingMotifItem?.status === "rejected"
                  ? "Motif du rejet"
                  : "Commentaire d'arbitrage"}
              </span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {viewingMotifItem?.speciesName} - Permis {viewingMotifItem?.permitNumber}
            </DialogDescription>
          </DialogHeader>

          {viewingMotifItem && (
            <div className="space-y-3 py-1">
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Chasseur
                  </div>
                  <div className="font-medium text-slate-900 truncate">
                    {viewingMotifItem.hunterName}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Déclaré par
                  </div>
                  <div className="font-medium text-slate-900 truncate">
                    {viewingMotifItem.declaredByRole === "guide" ? "Guide : " : ""}
                    {viewingMotifItem.declaredByName}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Date
                  </div>
                  <div className="text-slate-700 tabular-nums">
                    {formatDateFr(viewingMotifItem.huntingDate)}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Statut
                  </div>
                  <Badge
                    variant="outline"
                    className={`mt-0.5 text-[10px] whitespace-nowrap ${
                      viewingMotifItem.status === "rejected"
                        ? "bg-red-100 text-red-800 border-red-300 font-semibold"
                        : viewingMotifItem.status === "pending"
                        ? "bg-amber-50 text-amber-800 border-amber-200"
                        : "bg-emerald-50 text-emerald-700 border-emerald-200"
                    }`}
                  >
                    {viewingMotifItem.status === "rejected"
                      ? "Rejeté"
                      : viewingMotifItem.status === "pending"
                      ? "En attente"
                      : "Validé"}
                  </Badge>
                </div>
              </div>

              <div
                className={`rounded-xl border p-3 text-sm leading-relaxed whitespace-pre-wrap break-words max-h-56 overflow-y-auto ${
                  viewingMotifItem.status === "rejected"
                    ? "border-red-200 bg-red-50/70 text-red-900"
                    : "border-slate-200 bg-white text-slate-800"
                }`}
              >
                {viewingMotifItem.reviewNotes?.trim() ||
                  "Aucun motif précisé par le chasseur."}
              </div>
            </div>
          )}

          <DialogFooter className="flex flex-wrap items-center justify-end gap-2 pt-2">
            {viewingMotifItem &&
              Boolean(viewingMotifItem.hunterUserId || viewingMotifItem.guideUserId) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-xs gap-1.5 border-blue-200 text-blue-700 hover:bg-blue-50 whitespace-nowrap shrink-0"
                  onClick={() => {
                    const target = viewingMotifItem;
                    setViewingMotifItem(null);
                    openMessageDialog(target);
                  }}
                >
                  <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                  <span>Message</span>
                </Button>
              )}
            {viewingMotifItem &&
              viewingMotifItem.recordSource === "declaration" &&
              viewingMotifItem.aiAnalysis?.matchStatus !== "no_animal" &&
              (viewingMotifItem.status === "rejected" ||
                viewingMotifItem.status === "pending") && (
                <Button
                  type="button"
                  size="sm"
                  className="text-xs gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0"
                  onClick={() => {
                    const target = viewingMotifItem;
                    setViewingMotifItem(null);
                    setValidatingItem(target);
                    setValidationNote("");
                  }}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Valider</span>
                </Button>
              )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-xs whitespace-nowrap shrink-0"
              onClick={() => setViewingMotifItem(null)}
            >
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Journal explicite des corrections (avant / proposition IA / après) */}
      <Dialog open={journalOpen} onOpenChange={setJournalOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-4xl max-h-[85vh] flex flex-col overflow-hidden rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <ClipboardList className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>Journal explicite des corrections de prélèvements</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {canDeleteCorrectionLog
                ? "Historique complet : espèce déclarée initialement par le chasseur/guide, proposition Assistant avec certitude et correction retenue."
                : "Historique de vos propres modifications : seules les corrections que vous avez effectuées sont affichées ici."}
            </DialogDescription>
          </DialogHeader>

          <div className="relative my-2">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={journalSearch}
              onChange={(e) => setJournalSearch(e.target.value)}
              placeholder="Filtrer par chasseur, permis, espèce initiale, espèce corrigée ou agent..."
              className="h-8 pl-8 text-xs"
            />
          </div>

          <div className="flex-1 min-h-0 overflow-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[11px] text-slate-700">
                <tr>
                  <th className="text-left px-2.5 py-2 font-semibold">Date</th>
                  <th className="text-left px-2.5 py-2 font-semibold">Chasseur / Permis</th>
                  <th className="text-left px-2.5 py-2 font-semibold">Déclaré (photo)</th>
                  <th className="text-left px-2.5 py-2 font-semibold">Proposition Assistant</th>
                  <th className="text-left px-2.5 py-2 font-semibold">Correction retenue</th>
                  <th className="text-left px-2.5 py-2 font-semibold">Agent</th>
                  <th className="text-right px-2.5 py-2 font-semibold">Détails</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {correctionLogsLoading ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                      Chargement du journal...
                    </td>
                  </tr>
                ) : (correctionLogsData?.items || []).length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                      Aucune correction enregistrée pour le moment.
                    </td>
                  </tr>
                ) : (
                  (correctionLogsData?.items || []).map((log: any) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="px-2.5 py-2 whitespace-nowrap text-[11px] text-slate-600">
                        {new Date(log.createdAt).toLocaleString("fr-FR", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="px-2.5 py-2">
                        <div className="font-medium text-slate-900">{log.hunterName || "-"}</div>
                        <div className="text-[10.5px] text-slate-500">{log.permitNumber || "-"}</div>
                      </td>
                      <td className="px-2.5 py-2">
                        <div className="font-medium text-slate-800">{log.originalSpeciesName || "Inconnue"}</div>
                        <div className="text-[10.5px] text-slate-500">
                          Qté {log.originalQuantity ?? 1}
                          {log.photoName ? ` - ${log.photoName}` : ""}
                        </div>
                      </td>
                      <td className="px-2.5 py-2">
                        {log.aiMatchStatus === "no_animal" ? (
                          <Badge className="bg-red-100 text-red-800 border border-red-200 text-[10px]">
                            Photo non conforme
                          </Badge>
                        ) : log.aiSuggestedSpeciesFr ? (
                          <>
                            <div className="font-medium text-emerald-800">
                              {log.aiSuggestedSpeciesFr} ({log.aiConfidencePct ?? 0} %)
                            </div>
                            <div className="text-[10.5px] italic text-slate-500">
                              {log.aiSuggestedScientificName || "-"}
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2">
                        <div className="font-semibold text-slate-900 flex items-center gap-1">
                          <span>{log.correctedSpeciesName || "-"}</span>
                          {log.appliedAiSuggestion && (
                            <Badge variant="secondary" className="text-[9px] px-1 py-0">
                              Assistant
                            </Badge>
                          )}
                        </div>
                        <div className="text-[10.5px] text-slate-500">
                          {log.correctedScientificName || log.correctionNote || "-"}
                        </div>
                      </td>
                      <td className="px-2.5 py-2">
                        <div className="font-medium text-slate-800">{log.correctedByName || "-"}</div>
                        <div className="text-[10.5px] text-slate-500">{log.correctedByRole || "-"}</div>
                      </td>
                      <td className="px-2.5 py-2 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-slate-600 hover:text-slate-900"
                              title="Détails et actions"
                              aria-label="Détails et actions"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="z-[10050] w-40">
                            <DropdownMenuItem
                              onSelect={() => {
                                requestAnimationFrame(() => setPreviewCorrectionLog(log));
                              }}
                              className="text-xs cursor-pointer gap-2"
                            >
                              <Eye className="h-3.5 w-3.5 text-emerald-700" />
                              <span>Voir</span>
                            </DropdownMenuItem>
                            {canDeleteCorrectionLog && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onSelect={() => {
                                    requestAnimationFrame(() => setDeletingCorrectionLog(log));
                                  }}
                                  className="text-xs cursor-pointer gap-2 text-red-600 focus:text-red-700 focus:bg-red-50"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>Supprimer</span>
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modale Aperçu Avant / Après depuis le Journal explicite (Admin / Agent) */}
      <Dialog open={Boolean(previewCorrectionLog)} onOpenChange={(o) => !o && setPreviewCorrectionLog(null)}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-3xl max-h-[88vh] overflow-y-auto rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="text-base">Aperçu Avant / Après de la correction</DialogTitle>
            <DialogDescription className="text-xs">
              {previewCorrectionLog?.hunterName || "-"} - Permis {previewCorrectionLog?.permitNumber || "-"} - Région :{" "}
              {previewCorrectionLog?.region || "Non renseignée"}
            </DialogDescription>
          </DialogHeader>

          {previewCorrectionLog && (
            <div className="space-y-4 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Badge variant="outline" className="bg-white text-slate-800 border-slate-300">
                        Avant (Déclaré initialement)
                      </Badge>
                      {previewCorrectionLog.originalAiFlagStatus === "no_animal" && (
                        <Badge className="bg-red-100 text-red-800 border border-red-200 text-[10px] px-1.5 py-0">
                          Photo signalée
                        </Badge>
                      )}
                      {previewCorrectionLog.originalAiFlagStatus === "mismatch" && (
                        <Badge className="bg-amber-100 text-amber-800 border border-amber-200 text-[10px] px-1.5 py-0">
                          Signalée (écart)
                        </Badge>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500">
                      Qté {previewCorrectionLog.originalQuantity ?? 1}
                    </span>
                  </div>
                  <div className="h-48 rounded-lg border border-slate-200 bg-white flex items-center justify-center overflow-hidden p-1.5">
                    {previewCorrectionLog.beforePhotoUrl ? (
                      <AuthenticatedImage
                        src={resolveApiUrl(previewCorrectionLog.beforePhotoUrl)}
                        alt={previewCorrectionLog.originalSpeciesName || "Photo avant"}
                        loading="eager"
                        className="max-h-full max-w-full w-auto h-auto object-contain rounded"
                        fallback={<span className="text-xs text-slate-400">Aucune photo initiale</span>}
                      />
                    ) : (
                      <span className="text-xs text-slate-400">Aucune photo initiale</span>
                    )}
                  </div>
                  <div className="text-xs space-y-2">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {previewCorrectionLog.originalSpeciesName || "Inconnue"}
                      </div>
                      <div className="italic text-slate-500">
                        {previewCorrectionLog.originalScientificName || "-"}
                      </div>
                    </div>

                    {(previewCorrectionLog.originalAiFlagStatus === "no_animal" ||
                      (!previewCorrectionLog.originalAiFlagStatus && previewCorrectionLog.photoWasReplaced)) && (
                      <div className="rounded-lg border border-red-200 bg-red-50/80 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-red-900">Statut photo initiale</span>
                          <Badge className="bg-red-100 text-red-800 border border-red-300 text-[10px] font-bold px-2 py-0">
                            Non conforme
                          </Badge>
                        </div>
                        <div className="h-2 w-full rounded-full bg-red-200/80 overflow-hidden">
                          <div className="h-full w-full rounded-full bg-red-600" />
                        </div>
                        <div className="text-[10px] font-medium text-red-700">
                          Image classée non conforme par le contrôle Assistant avant remplacement
                        </div>
                      </div>
                    )}

                    {previewCorrectionLog.originalAiFlagStatus === "mismatch" && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-amber-900">Statut photo initiale</span>
                          <Badge className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold px-2 py-0">
                            Espèce discordante
                          </Badge>
                        </div>
                        <div className="text-[10px] font-medium text-amber-800">
                          Espèce déclarée différente de la photo initiale
                        </div>
                      </div>
                    )}

                    {previewCorrectionLog.originalAiFlagStatus === "unknown_identified" && (
                      <div className="rounded-lg border border-sky-200 bg-sky-50/80 p-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-sky-900">Statut photo initiale</span>
                          <Badge className="bg-sky-100 text-sky-900 border border-sky-300 text-[10px] font-bold px-2 py-0">
                            Espèce inconnue
                          </Badge>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300">
                      Après (Correction retenue)
                    </Badge>
                    <span className="text-[11px] text-slate-500">
                      {previewCorrectionLog.photoWasReplaced ? "Photo remplacée" : "Photo conservée"}
                    </span>
                  </div>
                  <div className="h-48 rounded-lg border border-emerald-200 bg-white flex items-center justify-center overflow-hidden p-1.5">
                    {previewCorrectionLog.afterPhotoUrl ? (
                      <AuthenticatedImage
                        src={resolveApiUrl(previewCorrectionLog.afterPhotoUrl)}
                        alt={previewCorrectionLog.correctedSpeciesName || "Photo après"}
                        loading="eager"
                        className="max-h-full max-w-full w-auto h-auto object-contain rounded"
                        fallback={<span className="text-xs text-slate-400">Aucune photo finale</span>}
                      />
                    ) : (
                      <span className="text-xs text-slate-400">Aucune photo finale</span>
                    )}
                  </div>
                  <div className="text-xs space-y-2">
                    <div>
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <span>{previewCorrectionLog.correctedSpeciesName || "-"}</span>
                        {previewCorrectionLog.appliedAiSuggestion && (
                          <Badge variant="secondary" className="text-[10px]">
                            Assistée
                          </Badge>
                        )}
                      </div>
                      <div className="italic text-slate-500">
                        {previewCorrectionLog.correctedScientificName || "-"}
                      </div>
                    </div>

                    <div className="rounded-lg border border-emerald-200/80 bg-white/90 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-slate-600">Correspondance Assistant</span>
                        {previewCorrectionLog.aiMatchStatus === "no_animal" ? (
                          <Badge className="bg-red-100 text-red-800 border border-red-200 text-[10px] px-1.5 py-0">
                            Photo non conforme (0 %)
                          </Badge>
                        ) : previewCorrectionLog.aiSuggestedSpeciesFr ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 tabular-nums">
                            <span className="truncate max-w-[130px] text-slate-600 font-normal">
                              {previewCorrectionLog.aiSuggestedSpeciesFr}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                (previewCorrectionLog.aiConfidencePct ?? 0) >= 80
                                  ? "bg-emerald-100 text-emerald-800"
                                  : (previewCorrectionLog.aiConfidencePct ?? 0) >= 60
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {previewCorrectionLog.aiConfidencePct ?? 0} %
                            </span>
                          </span>
                        ) : (
                          <span className="text-slate-500 font-medium">Aucune analyse</span>
                        )}
                      </div>
                      {previewCorrectionLog.aiSuggestedSpeciesFr &&
                        previewCorrectionLog.aiMatchStatus !== "no_animal" && (
                          <div className="space-y-1">
                            <div className="relative h-2.5 w-full rounded-full bg-slate-200/90 overflow-hidden shadow-inner">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${
                                  (previewCorrectionLog.aiConfidencePct ?? 0) >= 80
                                    ? "bg-gradient-to-r from-emerald-500 to-emerald-600"
                                    : (previewCorrectionLog.aiConfidencePct ?? 0) >= 60
                                      ? "bg-gradient-to-r from-amber-400 to-amber-500"
                                      : "bg-gradient-to-r from-slate-400 to-slate-500"
                                }`}
                                style={{
                                  width: `${Math.max(4, Math.min(100, previewCorrectionLog.aiConfidencePct ?? 0))}%`,
                                }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px] text-slate-400 tabular-nums">
                              <span>0 %</span>
                              <span className="font-medium text-slate-500">
                                {(previewCorrectionLog.aiConfidencePct ?? 0) >= 80
                                  ? "Confiance élevée"
                                  : (previewCorrectionLog.aiConfidencePct ?? 0) >= 60
                                    ? "Confiance modérée"
                                    : "Confiance faible"}
                              </span>
                              <span>100 %</span>
                            </div>
                          </div>
                        )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setPreviewCorrectionLog(null)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale Localisation administrative complète (Région, Département, Arrondissement, Commune, Localité, Zone amodiée) */}
      <Dialog open={Boolean(locationDetailItem)} onOpenChange={(o) => !o && setLocationDetailItem(null)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <MapPin className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>Localisation et Zone</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {locationDetailItem?.speciesName} - {locationDetailItem?.hunterName} ({locationDetailItem?.permitNumber})
            </DialogDescription>
          </DialogHeader>

          {locationDetailItem && (() => {
            const rawLoc = String(locationDetailItem.location || "").trim();
            const cleanOptionalLocalite =
              locationDetailItem.localite?.trim() ||
              (rawLoc && !/^gps\b/i.test(rawLoc) && !/^-?\d+\.\d+\s*,\s*-?\d+\.\d+/.test(rawLoc)
                ? rawLoc
                : null);
            return (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 divide-y divide-slate-200 text-xs">
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">Région</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {locationDetailItem.region || "-"}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">Département</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {locationDetailItem.departement || "-"}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">Arrondissement</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {locationDetailItem.arrondissement || "-"}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">Commune</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {locationDetailItem.commune || "-"}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">Localité (optionnelle)</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {cleanOptionalLocalite || "-"}
                  </span>
                </div>
                {locationDetailItem.isInAmodieeZone && (
                  <div className="px-3 py-2 flex items-center justify-between gap-2 bg-purple-50/70">
                    <span className="text-purple-800 font-medium">Zone amodiée</span>
                    <span className="font-semibold text-purple-900 text-right">
                      {locationDetailItem.amodieeZoneName || "Oui"}
                    </span>
                  </div>
                )}
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">Coordonnées GPS</span>
                  <span className="font-mono text-slate-800 text-right">
                    {locationDetailItem.lat != null && locationDetailItem.lon != null
                      ? `${locationDetailItem.lat.toFixed(5)}, ${locationDetailItem.lon.toFixed(5)}`
                      : "-"}
                  </span>
                </div>
              </div>
            );
          })()}

          <DialogFooter>
            <Button type="button" variant="secondary" size="sm" onClick={() => setLocationDetailItem(null)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation SCODI de suppression d'une entrée du journal des corrections (Admin / SuperAdmin uniquement) */}
      <AlertDialog
        open={Boolean(deletingCorrectionLog)}
        onOpenChange={(o) => !o && setDeletingCorrectionLog(null)}
      >
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer cette entrée du journal ?</AlertDialogTitle>
            <AlertDialogDescription>
              La correction de{" "}
              <span className="font-semibold text-slate-900">
                {deletingCorrectionLog?.originalSpeciesName || "Inconnue"}
              </span>{" "}
              vers{" "}
              <span className="font-semibold text-slate-900">
                {deletingCorrectionLog?.correctedSpeciesName || "-"}
              </span>{" "}
              ({deletingCorrectionLog?.hunterName || "-"}) sera supprimée définitivement partout dans le système.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="whitespace-nowrap">Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                deletingCorrectionLog?.id &&
                deleteCorrectionLogMutation.mutate(Number(deletingCorrectionLog.id))
              }
              disabled={deleteCorrectionLogMutation.isPending}
              className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
            >
              {deleteCorrectionLogMutation.isPending ? "Suppression..." : "Supprimer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation SCODI de suppression définitive */}
      <AlertDialog open={Boolean(deletingItem)} onOpenChange={(o) => !o && setDeletingItem(null)}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce prélèvement ?</AlertDialogTitle>
            <AlertDialogDescription>
              Vous allez supprimer{" "}
              <span className="font-semibold text-slate-900">
                {deletingItem?.quantity} × {deletingItem?.speciesName}
              </span>{" "}
              du permis{" "}
              <span className="font-semibold text-slate-900">{deletingItem?.permitNumber}</span> (
              {deletingItem?.hunterName}). Ce prélèvement sera immédiatement déduit et retiré du téléphone du chasseur.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="whitespace-nowrap">Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deletingItem && deleteMutation.mutate(deletingItem)}
              disabled={deleteMutation.isPending}
              className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
            >
              {deleteMutation.isPending ? "Suppression..." : "Supprimer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
