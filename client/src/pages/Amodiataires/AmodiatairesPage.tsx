import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { exportMultiSheetXlsx, type ExcelSheetData } from "@/utils/export";
import { getMessagingDomaineIdForHook } from "@/utils/messagingDomain";
import { formatSenegalPhone, isValidSenegalPhone } from "@/utils/phone";
import { compressImageFileToWebp, compressImageFilesToWebp } from "@/lib/imageCompression";
import AmodiataireGeoResourceFields from "@/components/amodiataires/AmodiataireGeoResourceFields";
import AmodiatairesCampaignPanel from "@/components/archives/AmodiatairesCampaignPanel";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Bell,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Crosshair,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck2,
  FileSpreadsheet,
  Folder,
  HeartHandshake,
  Landmark,
  Layers,
  List,
  Loader2,
  Map as MapIcon,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Phone,
  Unlink,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Trees,
  User as UserIcon,
  UserPlus,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { FaDrawPolygon } from "react-icons/fa";
import { useLocation } from "wouter";

interface AttachmentItem {
  name: string;
  filename?: string;
  url: string;
  mime?: string;
  size?: number;
  uploadedAt?: string;
}

interface AmodiataireZone {
  id: number;
  name: string;
  type?: string;
  status?: string;
  region?: string | null;
  departement?: string | null;
  commune?: string | null;
  arrondissement?: string | null;
  superficieHa: number;
  guidesCount?: number;
  trackersCount?: number;
}

interface AmodiataireSummary {
  id: number;
  userId?: number | null;
  username?: string | null;
  name: string;
  companyName?: string | null;
  phone?: string | null;
  email?: string | null;
  idNumber?: string | null;
  photo?: string | null;
  region?: string | null;
  departement?: string | null;
  commune?: string | null;
  address?: string | null;
  notes?: string | null;
  zones: AmodiataireZone[];
  totalSuperficieHa: number;
  guidesCount: number;
  pisteursCount: number;
  latestLicence?: {
    id: number;
    licenceNumber: string;
    licenceDate?: string | null;
    receiptNumber?: string | null;
    amount: number;
    status: string;
    attachments: AttachmentItem[];
  } | null;
  totalAmodiationPaid: number;
  amodiationPaymentsCount: number;
  pendingValidationsCount: number;
}

const HABITAT_CATEGORIES: Array<{
  code: "AC" | "RB" | "FB" | "ExF";
  label: string;
  subtotalLabel: string;
  types: string[];
}> = [
  {
    code: "AC",
    label: "Aménagements cynégétiques",
    subtotalLabel: "Sous Total AC",
    types: [
      "Point d'eau",
      "Salage",
      "Aire de repos biologique",
      "Introduction espèces",
      "Décompte / inventaire",
      "Autres",
    ],
  },
  {
    code: "RB",
    label: "Activités de reboisement",
    subtotalLabel: "Sous Total RB",
    types: [
      "Création pépinière",
      "Appui production plants",
      "Appui reboisement",
      "Autres",
    ],
  },
  {
    code: "FB",
    label: "Activités de lutte contre les feux de brousse",
    subtotalLabel: "Sous Total FB",
    types: [
      "Sensibilisation",
      "Pare feux",
      "Equipement CLCFB",
      "Achat Tricycle de LCFB",
      "Autres",
    ],
  },
  {
    code: "ExF",
    label: "Appui institutionnel - Eaux et Forêts",
    subtotalLabel: "Sous Total ExF",
    types: ["Appui carburant", "Autres appuis"],
  },
];

const SOCIO_DOMAINS = [
  "Santé",
  "Education",
  "Hydraulique",
  "Jeunesse / sports",
  "Femme",
  "Religion",
  "Autres",
  "Appuis aux Communes",
];

function fmtFcfa(val: number | string | null | undefined): string {
  const n = Number(val) || 0;
  return `${n.toLocaleString("fr-FR")} FCFA`;
}

function StatusBadge({ status }: { status?: string | null }) {
  const s = String(status || "pending").toLowerCase();
  if (s === "validated" || s === "confirmed" || s === "approved") {
    return (
      <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 gap-1">
        <CheckCircle2 className="h-3 w-3" />
        Validé
      </Badge>
    );
  }
  if (s === "rejected") {
    return (
      <Badge className="bg-red-100 text-red-800 border-red-200 gap-1">
        <XCircle className="h-3 w-3" />
        Rejeté
      </Badge>
    );
  }
  return (
    <Badge className="bg-amber-100 text-amber-800 border-amber-200 gap-1">
      <Clock className="h-3 w-3" />
      En attente
    </Badge>
  );
}

function cleanAttachmentName(raw?: string | null): string {
  const s = String(raw || "").trim() || "Pièce jointe";
  if (/Ã.|â€™|â€œ|â€|ï¿½/.test(s)) {
    try {
      const bytes = new Uint8Array(Array.from(s, (ch) => ch.charCodeAt(0) & 0xff));
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (decoded) return decoded.normalize("NFC");
    } catch {
      // ignore invalid UTF-8 sequences
    }
  }
  return s.normalize("NFC");
}

function getAttachmentPreviewKind(att: AttachmentItem): "image" | "pdf" | "other" {
  const mime = String(att.mime || "").toLowerCase();
  const url = String(att.url || "").toLowerCase().split("?")[0];
  const name = String(att.name || "").toLowerCase();
  if (
    mime.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/.test(url) ||
    /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/.test(name)
  ) {
    return "image";
  }
  if (mime === "application/pdf" || url.endsWith(".pdf") || name.endsWith(".pdf")) {
    return "pdf";
  }
  return "other";
}

function AttachmentLinks({ items }: { items?: AttachmentItem[] }) {
  const [previewItem, setPreviewItem] = useState<AttachmentItem | null>(null);

  if (!items || items.length === 0) {
    return <span className="text-xs text-slate-400">Aucune pièce</span>;
  }

  const previewKind = previewItem ? getAttachmentPreviewKind(previewItem) : null;
  const previewName = previewItem ? cleanAttachmentName(previewItem.name) : "";

  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {items.map((att, idx) => {
          const displayName = cleanAttachmentName(att.name);
          return (
            <button
              key={`${att.url}-${idx}`}
              type="button"
              onClick={() => setPreviewItem(att)}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 hover:border-emerald-300 transition-colors cursor-pointer"
              title={displayName}
            >
              <Paperclip className="h-3 w-3 shrink-0" />
              <span className="max-w-[160px] truncate">{displayName}</span>
              <Eye className="h-3 w-3 shrink-0 opacity-75" />
            </button>
          );
        })}
      </div>

      <Dialog open={Boolean(previewItem)} onOpenChange={(open) => { if (!open) setPreviewItem(null); }}>
        <DialogContent
          className={
            previewKind === "image"
              ? "w-fit max-w-[94vw] sm:max-w-[90vw] p-3 sm:p-4 gap-3 rounded-2xl overflow-hidden"
              : previewKind === "pdf"
                ? "w-[94vw] max-w-4xl h-[86vh] p-3 sm:p-4 flex flex-col gap-3 rounded-2xl overflow-hidden"
                : "w-[92vw] max-w-md p-5 gap-4 rounded-2xl"
          }
        >
          <DialogHeader className="pr-8 text-left space-y-0.5">
            <DialogTitle className="text-sm sm:text-base font-semibold text-slate-900 flex items-center gap-2 truncate">
              <Paperclip className="h-4 w-4 text-emerald-700 shrink-0" />
              <span className="truncate" title={previewName}>{previewName}</span>
            </DialogTitle>
          </DialogHeader>

          {previewItem && previewKind === "image" && (
            <div className="flex items-center justify-center bg-slate-50 rounded-xl border border-slate-100 p-1.5 overflow-hidden">
              <img
                src={previewItem.url}
                alt={previewName}
                className="max-w-[86vw] sm:max-w-[80vw] max-h-[72vh] w-auto h-auto object-contain rounded-lg"
              />
            </div>
          )}

          {previewItem && previewKind === "pdf" && (
            <div className="flex-1 min-h-0 w-full rounded-xl border border-slate-200 overflow-hidden bg-slate-100">
              <iframe
                src={previewItem.url}
                title={previewName}
                className="w-full h-full border-0"
              />
            </div>
          )}

          {previewItem && previewKind === "other" && (
            <div className="flex flex-col items-center justify-center text-center py-6 px-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <FileCheck2 className="h-10 w-10 text-emerald-700" />
              <p className="text-sm font-medium text-slate-800 break-all">{previewName}</p>
              <p className="text-xs text-slate-500">
                Ce format de fichier ne s&apos;affiche pas en aperçu direct. Vous pouvez le télécharger ci-dessous.
              </p>
            </div>
          )}

          {previewItem && (
            <div className="flex items-center justify-end gap-2 pt-1">
              <a
                href={previewItem.url}
                download={previewName}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-3 py-1.5 text-xs font-semibold transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                Télécharger
              </a>
              <a
                href={previewItem.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-3 py-1.5 text-xs font-medium transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Ouvrir
              </a>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function AmodiatairesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const { showExportCsv, canExportCsv, guardExportCsv } = useActionPolicy("amodiataires");

  const isAmodiataireUser = String(user?.role || "").toLowerCase() === "amodiataire";
  const isSuperAdminUser = Boolean((user as any)?.isSuperAdmin);
  const roleLower = String(user?.role || "").toLowerCase().replace(/[_\s]/g, "-");

  const isSectorScopedAgent =
    !isSuperAdminUser &&
    !isAmodiataireUser &&
    (["sub-agent", "sector-agent", "agent-secteur", "chef-secteur", "sous-secteur", "brigade", "triage", "poste-control"].includes(roleLower) ||
      (roleLower === "agent" && String((user as any)?.type || "").toLowerCase() === "secteur"));
  const isRegionalScopedAgent =
    !isSuperAdminUser &&
    !isAmodiataireUser &&
    !isSectorScopedAgent &&
    ["agent", "regional", "adjoint", "supervisor"].includes(roleLower) &&
    Boolean((user as any)?.region);

  const canDissociateZones =
    !isAmodiataireUser &&
    !isSectorScopedAgent &&
    (isSuperAdminUser || roleLower === "admin" || isRegionalScopedAgent);

  const lockedUserRegion = String((user as any)?.region || "").trim();
  const lockedUserDepartement = String((user as any)?.departement || (user as any)?.zone || "")
    .replace(/^Secteur\s+/i, "")
    .trim();

  const isAgentOrAdmin =
    !isAmodiataireUser &&
    (isSuperAdminUser ||
      [
        "admin",
        "agent",
        "sub-agent",
        "brigade",
        "triage",
        "poste-control",
        "sous-secteur",
        "regional",
        "adjoint",
        "chef-secteur",
        "supervisor",
      ].includes(roleLower));

  const [search, setSearch] = useState("");
  const [regionFilter, setRegionFilter] = useState("toutes");
  const [departementFilter, setDepartementFilter] = useState("tous");
  const [viewMode, setViewMode] = useState<"geo" | "table">("geo");
  const [collapsedRegions, setCollapsedRegions] = useState<Record<string, boolean>>({});
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [activeTab, setActiveTab] = useState("profil");
  const deferredSearch = useDeferredValue(search);

  // Modales
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAmoPassword, setShowAmoPassword] = useState(false);
  const [showEditProfileModal, setShowEditProfileModal] = useState(false);
  const [editProfileTarget, setEditProfileTarget] = useState<AmodiataireSummary | null>(null);
  const [confirmDissociateTarget, setConfirmDissociateTarget] = useState<{
    amoId: number;
    amoName: string;
    zoneId: number;
    zoneName: string;
  } | null>(null);
  const [confirmDeleteAmoTarget, setConfirmDeleteAmoTarget] = useState<{
    id: number;
    name: string;
    zonesCount: number;
    hasAccount: boolean;
  } | null>(null);
  const [editProfileForm, setEditProfileForm] = useState({
    name: "",
    companyName: "",
    phone: "",
    email: "",
    idNumber: "",
    region: "",
    departement: "",
    commune: "",
    address: "",
    notes: "",
  });
  const [showSmsModal, setShowSmsModal] = useState(false);
  const [smsTargetAmo, setSmsTargetAmo] = useState<AmodiataireSummary | null>(null);
  const [smsSubject, setSmsSubject] = useState("Notification SCODI");
  const [smsContent, setSmsContent] = useState("");
  const [showLicenceModal, setShowLicenceModal] = useState(false);
  const [showAmodiationModal, setShowAmodiationModal] = useState(false);
  const [showPisteurModal, setShowPisteurModal] = useState(false);
  const [showHabitatModal, setShowHabitatModal] = useState(false);
  const [showSocioModal, setShowSocioModal] = useState(false);

  // Formulaires
  const [amoForm, setAmoForm] = useState({
    name: "",
    companyName: "",
    phone: "",
    email: "",
    idNumber: "",
    region: "",
    departement: "",
    commune: "",
    address: "",
    notes: "",
    zoneIds: [] as number[],
    createAccount: false,
    username: "",
    password: "",
  });
  const [amoPhotoFile, setAmoPhotoFile] = useState<File | null>(null);

  const [licenceForm, setLicenceForm] = useState({
    licenceNumber: "",
    licenceDate: new Date().toISOString().slice(0, 10),
    receiptNumber: "",
    amount: "",
    campagneLabel: "Campagne 2025-2026",
    notes: "",
  });
  const [licenceFiles, setLicenceFiles] = useState<File[] | null>(null);

  const [amoPayForm, setAmoPayForm] = useState({
    zoneId: "",
    superficieHa: "",
    amount: "",
    receiptNumber: "",
    paidAt: new Date().toISOString().slice(0, 10),
    campagneLabel: "Campagne 2025-2026",
    notes: "",
  });
  const [amoPayFiles, setAmoPayFiles] = useState<File[] | null>(null);

  const [pisteurForm, setPisteurForm] = useState({
    zoneId: "",
    firstName: "",
    lastName: "",
    phone: "",
    attestationNumber: "",
    receiptNumber: "",
  });

  const [habitatForm, setHabitatForm] = useState({
    zoneId: "",
    category: "AC" as "AC" | "RB" | "FB" | "ExF",
    activityType: "Point d'eau",
    description: "",
    amountFcfa: "",
    activityDate: new Date().toISOString().slice(0, 10),
    observations: "",
    coordFormat: "dd" as "dd" | "utm",
    latitude: "",
    longitude: "",
    utmX: "",
    utmY: "",
    resourcePersonName: "",
    resourcePersonPhone: "",
    resourcePersonRole: "",
  });
  const [habitatFiles, setHabitatFiles] = useState<File[] | null>(null);

  const [socioForm, setSocioForm] = useState({
    zoneId: "",
    commune: "",
    village: "",
    domain: "Santé",
    realisation: "",
    amountFcfa: "",
    investmentDate: new Date().toISOString().slice(0, 10),
    observations: "",
    coordFormat: "dd" as "dd" | "utm",
    latitude: "",
    longitude: "",
    utmX: "",
    utmY: "",
    resourcePersonName: "",
    resourcePersonPhone: "",
    resourcePersonRole: "",
  });
  const [socioFiles, setSocioFiles] = useState<File[] | null>(null);

  useEffect(() => {
    document.title = isAmodiataireUser
      ? "Mon Espace Amodiataire | SCoDiPP"
      : "Amodiataires et Zones Amodiées | SCoDiPP";
  }, [isAmodiataireUser]);

  // Si amodiataire connecté, charger son profil
  const { data: myAmodiataire } = useQuery<AmodiataireSummary>({
    queryKey: ["/api/amodiataires/me"],
    queryFn: async () => {
      const res = await authenticatedFetch("/api/amodiataires/me");
      if (!res.ok) throw new Error("Impossible de charger votre profil amodiataire");
      return res.json();
    },
    enabled: isAmodiataireUser,
  });

  // Liste des amodiataires (agents/admin)
  const { data: amodiataires = [], isLoading: loadingList } = useQuery<AmodiataireSummary[]>({
    queryKey: ["/api/amodiataires"],
    queryFn: async () => {
      const res = await authenticatedFetch("/api/amodiataires");
      if (!res.ok) throw new Error("Erreur chargement amodiataires");
      return res.json();
    },
    enabled: !isAmodiataireUser,
  });

  // Zones amodiées disponibles (pour liaison lors création/édition)
  const { data: zoneOptions = [] } = useQuery<AmodiataireZone[]>({
    queryKey: ["/api/amodiataires/zones-options"],
    queryFn: async () => {
      const res = await authenticatedFetch("/api/amodiataires/zones-options");
      if (!res.ok) return [];
      return res.json();
    },
    enabled: isAgentOrAdmin,
  });

  // Régions et départements depuis la base de données
  const { data: locationsData } = useQuery<{
    regions: Array<{ id?: number; nom: string; code?: string }>;
    departements: Array<{ id?: number; nom: string; code?: string; regionId?: number; regionNom?: string }>;
  }>({
    queryKey: ["/api/amodiataires/locations"],
    queryFn: async () => {
      const res = await authenticatedFetch("/api/amodiataires/locations");
      if (!res.ok) return { regions: [], departements: [] };
      return res.json();
    },
    enabled: isAgentOrAdmin,
  });

  const dbRegions = locationsData?.regions || [];
  const normalizeGeoKey = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[-_/'’]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const filteredDbDepartements = useMemo(() => {
    const deps = locationsData?.departements || [];
    if (!amoForm.region) return deps;
    const targetReg = normalizeGeoKey(amoForm.region);
    const matched = deps.filter((d) => normalizeGeoKey(d.regionNom || "") === targetReg);
    return matched.length > 0 ? matched : deps;
  }, [locationsData, amoForm.region]);

  const filteredZoneOptions = useMemo(() => {
    return zoneOptions.filter((z: any) => {
      // Exclure toute zone déjà attribuée à un responsable en base
      if (z.amodiataireId || (z.responsibleName && String(z.responsibleName).trim() !== "")) {
        return false;
      }
      // Exclure toute zone déjà choisie dans le formulaire (retirée de la liste déroulante)
      if (amoForm.zoneIds.includes(Number(z.id))) {
        return false;
      }
      if (amoForm.region && z.region && normalizeGeoKey(z.region) !== normalizeGeoKey(amoForm.region)) {
        return false;
      }
      if (amoForm.departement && z.departement && normalizeGeoKey(z.departement) !== normalizeGeoKey(amoForm.departement)) {
        return false;
      }
      return true;
    });
  }, [zoneOptions, amoForm.region, amoForm.departement, amoForm.zoneIds]);

  const selectedZoneObjects = useMemo(() => {
    return amoForm.zoneIds
      .map((id) => zoneOptions.find((z) => Number(z.id) === Number(id)))
      .filter(Boolean) as AmodiataireZone[];
  }, [amoForm.zoneIds, zoneOptions]);

  useEffect(() => {
    if (isAmodiataireUser && myAmodiataire?.id) {
      setSelectedId(myAmodiataire.id);
    } else if (!selectedId && amodiataires.length > 0) {
      setSelectedId(amodiataires[0].id);
    }
  }, [isAmodiataireUser, myAmodiataire, amodiataires, selectedId]);

  const effectiveSelectedId = isAmodiataireUser ? myAmodiataire?.id ?? null : selectedId;

  // Fiche détaillée (6 onglets)
  const { data: dashboard, isLoading: loadingDashboard } = useQuery<any>({
    queryKey: ["/api/amodiataires", effectiveSelectedId, "dashboard"],
    queryFn: async () => {
      const res = await authenticatedFetch(`/api/amodiataires/${effectiveSelectedId}/dashboard`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Erreur chargement fiche amodiataire");
      return res.json();
    },
    enabled: !!effectiveSelectedId,
  });

  const regionsList = useMemo(() => {
    const s = new Set<string>();
    amodiataires.forEach((a) => {
      const reg = a.region || a.zones?.[0]?.region;
      if (reg) s.add(reg);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b, "fr"));
  }, [amodiataires]);

  const departementsFilterList = useMemo(() => {
    const s = new Set<string>();
    amodiataires.forEach((a) => {
      const reg = a.region || a.zones?.[0]?.region || "";
      if (regionFilter !== "toutes" && reg.toLowerCase() !== regionFilter.toLowerCase()) return;
      const dep = a.departement || a.zones?.[0]?.departement;
      if (dep) s.add(dep);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b, "fr"));
  }, [amodiataires, regionFilter]);

  useEffect(() => {
    if (departementFilter !== "tous" && !departementsFilterList.some((d) => d.toLowerCase() === departementFilter.toLowerCase())) {
      setDepartementFilter("tous");
    }
  }, [regionFilter, departementsFilterList, departementFilter]);

  const filteredAmodiataires = useMemo(() => {
    const q = search.trim().toLowerCase();
    return amodiataires.filter((a) => {
      const amoReg = (a.region || a.zones?.[0]?.region || "").toLowerCase();
      const amoDep = (a.departement || a.zones?.[0]?.departement || "").toLowerCase();
      if (regionFilter !== "toutes" && amoReg !== regionFilter.toLowerCase()) {
        return false;
      }
      if (departementFilter !== "tous" && amoDep !== departementFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      const zonesNames = (a.zones || []).map((z) => z.name.toLowerCase()).join(" ");
      return (
        a.name.toLowerCase().includes(q) ||
        (a.companyName || "").toLowerCase().includes(q) ||
        amoReg.includes(q) ||
        amoDep.includes(q) ||
        (a.phone || "").toLowerCase().includes(q) ||
        (a.username || "").toLowerCase().includes(q) ||
        (a.latestLicence?.licenceNumber || "").toLowerCase().includes(q) ||
        zonesNames.includes(q)
      );
    });
  }, [amodiataires, search, regionFilter, departementFilter]);

  // Regroupement hiérarchique Région -> Département (même méthode de répartition que Guides de Chasse)
  const groupedByRegionDept = useMemo(() => {
    const regMap = new Map<string, Map<string, AmodiataireSummary[]>>();
    for (const amo of filteredAmodiataires) {
      const regLabel = (amo.region || amo.zones?.[0]?.region || "Région non définie").trim();
      const depLabel = (amo.departement || amo.zones?.[0]?.departement || "Département non défini").trim();
      if (!regMap.has(regLabel)) regMap.set(regLabel, new Map());
      const depMap = regMap.get(regLabel)!;
      if (!depMap.has(depLabel)) depMap.set(depLabel, []);
      depMap.get(depLabel)!.push(amo);
    }
    return Array.from(regMap.entries())
      .sort(([a], [b]) => a.localeCompare(b, "fr"))
      .map(([regionName, depMap]) => {
        const departments = Array.from(depMap.entries())
          .sort(([a], [b]) => a.localeCompare(b, "fr"))
          .map(([departementName, items]) => ({
            departementName,
            items,
            totalSuperficieHa: items.reduce((acc, i) => acc + (Number(i.totalSuperficieHa) || 0), 0),
          }));
        const totalCount = departments.reduce((acc, d) => acc + d.items.length, 0);
        const totalSuperficieHa = departments.reduce((acc, d) => acc + d.totalSuperficieHa, 0);
        return { regionName, departments, totalCount, totalSuperficieHa };
      });
  }, [filteredAmodiataires]);

  const openEditProfileForAmo = (amo: AmodiataireSummary) => {
    const liveZones: AmodiataireZone[] =
      dashboard?.amodiataire?.id === amo.id && Array.isArray(dashboard?.zones) && dashboard.zones.length > 0
        ? dashboard.zones
        : Array.isArray(amo.zones) && amo.zones.length > 0
          ? amo.zones
          : (amodiataires.find((a) => a.id === amo.id)?.zones || []);

    const fallbackRegion =
      (amo.region && String(amo.region).trim()) ||
      liveZones.find((z) => z.region && String(z.region).trim())?.region ||
      "";
    const fallbackDepartement =
      (amo.departement && String(amo.departement).trim()) ||
      liveZones.find((z) => z.departement && String(z.departement).trim())?.departement ||
      "";

    const matchedReg = (locationsData?.regions || []).find(
      (r) => normalizeGeoKey(r.nom) === normalizeGeoKey(fallbackRegion)
    );
    const resolvedRegion = matchedReg ? matchedReg.nom : fallbackRegion;
    const matchedDep = (locationsData?.departements || []).find(
      (d) =>
        normalizeGeoKey(d.nom) === normalizeGeoKey(fallbackDepartement) &&
        (!resolvedRegion || !d.regionNom || normalizeGeoKey(d.regionNom) === normalizeGeoKey(resolvedRegion))
    );
    const resolvedDep = matchedDep ? matchedDep.nom : fallbackDepartement;

    setEditProfileTarget({ ...amo, zones: liveZones });
    setEditProfileForm({
      name: amo.name || "",
      companyName: amo.companyName || "",
      phone: amo.phone ? formatSenegalPhone(amo.phone) : "",
      email: amo.email || "",
      idNumber: amo.idNumber || "",
      region: resolvedRegion,
      departement: resolvedDep,
      commune: amo.commune || "",
      address: amo.address || "",
      notes: amo.notes || "",
    });
    setShowEditProfileModal(true);
  };

  const editProfileZones: AmodiataireZone[] = useMemo(() => {
    if (!editProfileTarget) return [];
    if (
      dashboard?.amodiataire?.id === editProfileTarget.id &&
      Array.isArray(dashboard?.zones)
    ) {
      return dashboard.zones;
    }
    const fromList = amodiataires.find((a) => a.id === editProfileTarget.id);
    if (fromList && Array.isArray(fromList.zones)) {
      return fromList.zones;
    }
    return editProfileTarget.zones || [];
  }, [editProfileTarget, dashboard, amodiataires]);

  const dissociateZoneMutation = useMutation({
    mutationFn: async ({ amoId, zoneId }: { amoId: number; zoneId: number }) => {
      const res = await authenticatedFetch(`/api/amodiataires/${amoId}/zones/${zoneId}`, {
        method: "DELETE",
        credentials: "include",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || "Erreur lors de la dissociation de la zone.");
      return { ...body, amoId, zoneId };
    },
    onSuccess: (data) => {
      try {
        window.localStorage.removeItem("regionsZones.zonesLiteCache.v2");
        window.localStorage.removeItem("regionsZones.zonesLiteCache");
      } catch {}
      setEditProfileTarget((prev) =>
        prev && prev.id === data.amoId
          ? { ...prev, zones: (prev.zones || []).filter((z) => Number(z.id) !== Number(data.zoneId)) }
          : prev
      );
      setConfirmDissociateTarget(null);
      toast({
        title: "Zone dissociée",
        description: data?.message || "La zone a été dissociée de l'amodiataire avec succès.",
      });
      invalidateAll();
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de dissocier la zone.",
        variant: "destructive",
      });
    },
  });

  const deleteAmodiataireMutation = useMutation({
    mutationFn: async (amoId: number) => {
      const res = await authenticatedFetch(`/api/amodiataires/${amoId}`, {
        method: "DELETE",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || "Erreur lors de la suppression de l'amodiataire.");
      return { ...body, amoId };
    },
    onSuccess: (data) => {
      try {
        window.localStorage.removeItem("regionsZones.zonesLiteCache.v2");
        window.localStorage.removeItem("regionsZones.zonesLiteCache");
      } catch {}
      if (selectedId === data.amoId) {
        setSelectedId(null);
      }
      if (editProfileTarget?.id === data.amoId) {
        setEditProfileTarget(null);
        setShowEditProfileModal(false);
      }
      setConfirmDeleteAmoTarget(null);
      toast({
        title: "Amodiataire supprimé",
        description: data?.message || "L'amodiataire a été supprimé avec succès.",
      });
      invalidateAll();
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de supprimer cet amodiataire.",
        variant: "destructive",
      });
    },
  });

  const openSmsForAmo = (amo: AmodiataireSummary) => {
    setSmsTargetAmo(amo);
    setSmsSubject("Notification / Information SCODI");
    setSmsContent("");
    setShowSmsModal(true);
  };

  const updateAmoProfileMutation = useMutation({
    mutationFn: async () => {
      if (!editProfileTarget?.id) throw new Error("Amodiataire non sélectionné");
      if (!editProfileForm.name.trim()) throw new Error("Le nom / raison sociale est requis.");
      if (editProfileForm.phone.trim() && !isValidSenegalPhone(editProfileForm.phone)) {
        throw new Error("Le numéro de téléphone doit contenir 9 chiffres (format XX XXX XX XX).");
      }
      const res = await authenticatedFetch(`/api/amodiataires/${editProfileTarget.id}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editProfileForm.name.trim(),
          companyName: editProfileForm.companyName.trim() || null,
          phone: editProfileForm.phone.trim() || null,
          email: editProfileForm.email.trim() || null,
          idNumber: editProfileForm.idNumber.trim() || null,
          region: editProfileForm.region.trim() || null,
          departement: editProfileForm.departement.trim() || null,
          commune: editProfileForm.commune.trim() || null,
          address: editProfileForm.address.trim() || null,
          notes: editProfileForm.notes.trim() || null,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || "Erreur lors de la mise à jour du profil");
      return body;
    },
    onSuccess: () => {
      toast({ title: "Profil mis à jour", description: "Les informations de l'amodiataire ont été enregistrées." });
      setShowEditProfileModal(false);
      invalidateAll();
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Mise à jour impossible", variant: "destructive" });
    },
  });

  const sendAmoSmsMutation = useMutation({
    mutationFn: async () => {
      if (!smsTargetAmo) throw new Error("Aucun destinataire");
      if (!smsContent.trim()) throw new Error("Veuillez saisir le contenu du message / notification.");
      const recipientIdentifier = smsTargetAmo.userId
        ? String(smsTargetAmo.userId)
        : smsTargetAmo.username || smsTargetAmo.phone || smsTargetAmo.email || "";
      if (!recipientIdentifier) {
        throw new Error("Cet amodiataire ne dispose pas encore d'un compte utilisateur ou identifiant joignable.");
      }
      const fd = new FormData();
      fd.append("recipientIdentifier", recipientIdentifier);
      fd.append("subject", smsSubject.trim() || "Notification SCODI");
      fd.append("content", smsContent.trim());
      fd.append("domaineId", String(getMessagingDomaineIdForHook() || 2));

      const res = await authenticatedFetch("/api/messages/send", {
        method: "POST",
        body: fd,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || "Échec de l'envoi du message SMS");
      return body;
    },
    onSuccess: () => {
      toast({
        title: "Message SMS envoyé",
        description: `Notification transmise à ${smsTargetAmo?.name || "l'amodiataire"}.`,
      });
      setShowSmsModal(false);
      setSmsContent("");
    },
    onError: (err: any) => {
      toast({
        title: "Erreur d'envoi",
        description: err?.message || "Impossible d'envoyer le message SMS",
        variant: "destructive",
      });
    },
  });

  const amodiatairesWindow = useVirtualTableWindow(filteredAmodiataires, {
    rowHeight: 68,
    viewportHeight: 520,
    overscan: 12,
    threshold: 40,
    resetKey: `${deferredSearch}|${regionFilter}|${departementFilter}|${viewMode}`,
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/amodiataires"] });
    if (effectiveSelectedId) {
      queryClient.invalidateQueries({
        queryKey: ["/api/amodiataires", effectiveSelectedId, "dashboard"],
      });
    }
  };

  // Mutations
  const createAmoMutation = useMutation({
    mutationFn: async () => {
      if (!amoForm.name.trim()) {
        throw new Error("Le nom ou la raison sociale de l'amodiataire est requis.");
      }
      if (amoForm.phone.trim() && !isValidSenegalPhone(amoForm.phone)) {
        throw new Error("Le numéro de téléphone doit contenir 9 chiffres (format XX XXX XX XX).");
      }
      const wantsAccount =
        amoForm.createAccount ||
        Boolean(amoForm.username.trim() || amoForm.password.trim());
      if (wantsAccount) {
        if (amoForm.username.trim().length < 3) {
          throw new Error("Le nom d'utilisateur doit contenir au moins 3 caractères.");
        }
        if (amoForm.password.length < 6) {
          throw new Error("Le mot de passe doit contenir au moins 6 caractères.");
        }
      }
      const fd = new FormData();
      Object.entries(amoForm).forEach(([k, v]) => {
        if (k === "zoneIds") fd.append("zoneIds", JSON.stringify(v));
        else if (k === "createAccount") fd.append("createAccount", String(wantsAccount));
        else fd.append(k, String(v));
      });
      if (amoPhotoFile) fd.append("photo", amoPhotoFile);
      const res = await authenticatedFetch("/api/amodiataires", {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Erreur création amodiataire");
      }
      return res.json();
    },
    onSuccess: (created) => {
      toast({
        title: "Amodiataire créé",
        description: created?.userId
          ? `${created.name} enregistré et compte Chasse activé automatiquement.`
          : `${created.name} a été enregistré.`,
      });
      setShowCreateModal(false);
      setShowAmoPassword(false);
      setAmoPhotoFile(null);
      setAmoForm({
        name: "",
        companyName: "",
        phone: "",
        email: "",
        idNumber: "",
        region: "",
        departement: "",
        commune: "",
        address: "",
        notes: "",
        zoneIds: [],
        createAccount: false,
        username: "",
        password: "",
      });
      setSelectedId(created.id);
      invalidateAll();
    },
    onError: (err: Error) => {
      toast({ title: "Erreur", description: err.message, variant: "destructive" });
    },
  });

  const addLicenceMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveSelectedId) throw new Error("Aucun amodiataire sélectionné");
      const fd = new FormData();
      Object.entries(licenceForm).forEach(([k, v]) => fd.append(k, String(v)));
      if (licenceFiles) {
        Array.from(licenceFiles).forEach((f) => fd.append("files", f));
      }
      const res = await authenticatedFetch(`/api/amodiataires/${effectiveSelectedId}/licences`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Erreur enregistrement licence");
      }
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Licence confirmée",
        description: "La licence et ses pièces jointes sont visibles sur le tableau de bord de l'amodiataire.",
      });
      setShowLicenceModal(false);
      setLicenceFiles(null);
      invalidateAll();
    },
    onError: (err: Error) => {
      toast({ title: "Erreur", description: err.message, variant: "destructive" });
    },
  });

  const addAmodiationMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveSelectedId) throw new Error("Aucun amodiataire sélectionné");
      const fd = new FormData();
      Object.entries(amoPayForm).forEach(([k, v]) => fd.append(k, String(v)));
      if (amoPayFiles) {
        Array.from(amoPayFiles).forEach((f) => fd.append("files", f));
      }
      const res = await authenticatedFetch(`/api/amodiataires/${effectiveSelectedId}/amodiation-payments`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Erreur enregistrement taxe d'amodiation");
      }
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Taxe d'amodiation confirmée",
        description: "Le paiement et sa quittance ont été enregistrés.",
      });
      setShowAmodiationModal(false);
      setAmoPayFiles(null);
      invalidateAll();
    },
    onError: (err: Error) => {
      toast({ title: "Erreur", description: err.message, variant: "destructive" });
    },
  });

  const addPisteurMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveSelectedId) throw new Error("Aucun amodiataire sélectionné");
      if (!pisteurForm.zoneId) throw new Error("Veuillez sélectionner une zone amodiée.");
      if (!pisteurForm.firstName.trim() || !pisteurForm.lastName.trim()) {
        throw new Error("Le prénom et le nom du pisteur sont requis.");
      }
      if (pisteurForm.phone.trim() && !isValidSenegalPhone(pisteurForm.phone)) {
        throw new Error("Le numéro de téléphone doit contenir 9 chiffres (format XX XXX XX XX).");
      }
      const res = await authenticatedFetch(`/api/amodiataires/${effectiveSelectedId}/pisteurs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(pisteurForm),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Erreur ajout pisteur");
      }
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Pisteur ajouté" });
      setShowPisteurModal(false);
      setPisteurForm({ zoneId: "", firstName: "", lastName: "", phone: "", attestationNumber: "", receiptNumber: "" });
      invalidateAll();
    },
    onError: (err: Error) => {
      toast({ title: "Erreur", description: err.message, variant: "destructive" });
    },
  });

  const addHabitatMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveSelectedId) throw new Error("Aucun amodiataire sélectionné");
      const fd = new FormData();
      Object.entries(habitatForm).forEach(([k, v]) => fd.append(k, String(v)));
      if (habitatFiles) {
        Array.from(habitatFiles).forEach((f) => fd.append("files", f));
      }
      const res = await authenticatedFetch(`/api/amodiataires/${effectiveSelectedId}/habitat`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Erreur enregistrement réalisation");
      }
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Activité enregistrée",
        description: isAgentOrAdmin
          ? "La réalisation a été enregistrée et validée."
          : "Soumise pour validation par l'agent responsable de la faune.",
      });
      setShowHabitatModal(false);
      setHabitatFiles(null);
      setHabitatForm((prev) => ({
        ...prev,
        description: "",
        amountFcfa: "",
        observations: "",
        latitude: "",
        longitude: "",
        utmX: "",
        utmY: "",
        resourcePersonName: "",
        resourcePersonPhone: "",
        resourcePersonRole: "",
      }));
      invalidateAll();
    },
    onError: (err: Error) => {
      toast({ title: "Erreur", description: err.message, variant: "destructive" });
    },
  });

  const addSocioMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveSelectedId) throw new Error("Aucun amodiataire sélectionné");
      const hasValidCoords =
        socioForm.coordFormat === "utm"
          ? Boolean(socioForm.utmX.trim() && socioForm.utmY.trim())
          : Boolean(socioForm.latitude.trim() && socioForm.longitude.trim());
      if (!hasValidCoords) {
        throw new Error(
          "Veuillez renseigner les coordonnées géographiques (DD ou UTM) pour déduire automatiquement la commune."
        );
      }
      const fd = new FormData();
      Object.entries(socioForm).forEach(([k, v]) => fd.append(k, String(v)));
      if (socioFiles) {
        Array.from(socioFiles).forEach((f) => fd.append("files", f));
      }
      const res = await authenticatedFetch(`/api/amodiataires/${effectiveSelectedId}/socio`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Erreur enregistrement investissement");
      }
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Investissement enregistré",
        description: isAgentOrAdmin
          ? "L'investissement a été enregistré et validé."
          : "Soumis pour validation par l'agent responsable de la faune.",
      });
      setShowSocioModal(false);
      setSocioFiles(null);
      setSocioForm((prev) => ({
        ...prev,
        commune: "",
        village: "",
        realisation: "",
        amountFcfa: "",
        observations: "",
        latitude: "",
        longitude: "",
        utmX: "",
        utmY: "",
        resourcePersonName: "",
        resourcePersonPhone: "",
        resourcePersonRole: "",
      }));
      invalidateAll();
    },
    onError: (err: Error) => {
      toast({ title: "Erreur", description: err.message, variant: "destructive" });
    },
  });

  const reviewActionMutation = useMutation({
    mutationFn: async ({
      kind,
      id,
      status,
    }: {
      kind: "habitat" | "socio";
      id: number;
      status: "validated" | "rejected";
    }) => {
      const res = await authenticatedFetch(`/api/amodiataires/${kind}/${id}/review`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("Erreur validation");
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Statut mis à jour" });
      invalidateAll();
    },
    onError: (err: Error) => {
      toast({ title: "Erreur", description: err.message, variant: "destructive" });
    },
  });

  // Exports Excel officiels
  const handleExportDroitsExploitation = () => {
    const list = isAmodiataireUser && dashboard ? [dashboard] : null;
    const rows: (string | number)[][] = [];
    let idx = 1;
    if (list && dashboard) {
      const lic = dashboard.licences?.[0];
      for (const z of dashboard.zones || []) {
        const pay = (dashboard.amodiationPayments || []).find((p: any) => Number(p.zoneId) === Number(z.id));
        rows.push([
          idx++,
          z.region || "",
          z.departement || "",
          z.name || "",
          Math.round(Number(z.superficieHa) || 0),
          dashboard.amodiataire?.name || "",
          lic ? `${lic.licenceNumber}${lic.licenceDate ? ` du ${lic.licenceDate}` : ""}` : "",
          lic?.receiptNumber || "",
          pay ? Number(pay.amount) : "",
          pay?.receiptNumber || "",
        ]);
      }
    } else {
      for (const amo of filteredAmodiataires) {
        const lic = amo.latestLicence;
        for (const z of amo.zones || []) {
          rows.push([
            idx++,
            z.region || amo.region || "",
            z.departement || amo.departement || "",
            z.name || "",
            Math.round(Number(z.superficieHa) || 0),
            amo.name,
            lic ? `${lic.licenceNumber}${lic.licenceDate ? ` du ${lic.licenceDate}` : ""}` : "",
            lic?.receiptNumber || "",
            amo.totalAmodiationPaid > 0 ? amo.totalAmodiationPaid : "",
            "",
          ]);
        }
      }
    }
    const sheet: ExcelSheetData = {
      name: "Droits d'exploitation",
      headers: [
        "N°",
        "Région",
        "Département",
        "Zone amodiée",
        "Superficie ZA (Ha)",
        "Amodiataire",
        "N° Licence et date",
        "N° quittance licence",
        "Montant taxe d'amodiation (F CFA)",
        "N° Quittance taxe amodiation",
      ],
      rows,
    };
    exportMultiSheetXlsx("Droits-Exploitation-Amodiataires.xlsx", [sheet]);
  };

  const handleExportHabitatExcel = () => {
    if (!dashboard) return;
    const amoName = dashboard.amodiataire?.name || "";
    const acts: any[] = dashboard.habitatActivities || [];
    const rows: (string | number)[][] = [];
    let grandTotal = 0;

    for (const cat of HABITAT_CATEGORIES) {
      rows.push([cat.label, "", "", "", ""]);
      let subTotal = 0;
      const catActs = acts.filter((a) => a.category === cat.code);
      for (const t of cat.types) {
        const matched = catActs.filter((a) => a.activityType === t);
        if (matched.length === 0) {
          rows.push([t, "", "", amoName, "RAS"]);
        } else {
          for (const m of matched) {
            const amt = Number(m.amountFcfa) || 0;
            subTotal += amt;
            rows.push([
              t,
              `${m.zoneName || ""}${m.description ? ` - ${m.description}` : ""}`,
              amt > 0 ? amt : "",
              amoName,
              m.observations || (m.status === "validated" ? "Validé" : "En attente"),
            ]);
          }
        }
      }
      grandTotal += subTotal;
      rows.push([cat.subtotalLabel, "", subTotal > 0 ? subTotal : 0, amoName, subTotal === 0 ? "RAS" : ""]);
    }
    rows.push(["TOTAL", "", grandTotal, amoName, grandTotal === 0 ? "RAS" : ""]);

    exportMultiSheetXlsx(`Habitat-Faune-${amoName.replace(/\s+/g, "_")}.xlsx`, [
      {
        name: "Activités Habitat Faune",
        headers: ["Réalisations", "Zone / Détails", "Valeur en FCFA", "Amodiataire", "Observations"],
        rows,
      },
    ]);
  };

  const handleExportSocioExcel = () => {
    if (!dashboard) return;
    const amoName = dashboard.amodiataire?.name || "";
    const items: any[] = dashboard.socioInvestments || [];
    const rows: (string | number)[][] = [];
    let total = 0;

    for (const dom of SOCIO_DOMAINS) {
      const domItems = items.filter((i) => i.domain === dom);
      if (domItems.length === 0) {
        rows.push([dom, "RAS", amoName, "", "", "", "RAS"]);
      } else {
        for (const it of domItems) {
          const amt = Number(it.amountFcfa) || 0;
          total += amt;
          rows.push([
            dom,
            it.realisation,
            amoName,
            it.zoneName || "",
            amt > 0 ? amt : "",
            `${it.commune || ""}${it.village ? ` / ${it.village}` : ""}`,
            it.observations || (it.status === "validated" ? "Validé" : "En attente"),
          ]);
        }
      }
    }
    rows.push(["Total", "", amoName, "", total, "", total === 0 ? "RAS" : ""]);

    exportMultiSheetXlsx(`Investissements-Socio-${amoName.replace(/\s+/g, "_")}.xlsx`, [
      {
        name: "Investissements Socio-Éco",
        headers: ["Domaine", "Réalisations", "Amodiataire", "Zone amodiée", "Valeur en CFA", "Commune / Village", "Observations"],
        rows,
      },
    ]);
  };

  const selectedAmo = dashboard?.amodiataire;
  const kpis = dashboard?.kpis;
  const latestConfirmedLicence = dashboard?.licences?.[0] || null;

  const openDetailsForAmodiataire = (amoId: number, initialTab: string = "profil") => {
    setSelectedId(amoId);
    setActiveTab(initialTab);
    setShowDetailsModal(true);
  };

  const renderExcelWorkbook = () => {
    if (loadingDashboard && effectiveSelectedId) {
      return (
        <div className="py-12 flex items-center justify-center gap-2 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-emerald-700" />
          Chargement du classeur détaillé de l&apos;amodiataire...
        </div>
      );
    }
    if (!dashboard || !selectedAmo) return null;

    const sheetTabs = [
      { id: "profil", label: "Profil et Zones", icon: FaDrawPolygon },
      { id: "droits", label: "Droits et Quittances", icon: FileCheck2 },
      { id: "equipe", label: "Guides, Pisteurs et Chasseurs", icon: Users },
      { id: "kpi", label: "KPI Zone et Prélèvements", icon: BarChart3 },
      { id: "habitat", label: "Habitat de la Faune", icon: Trees },
      { id: "socio", label: "Investissements Socio-Éco", icon: HeartHandshake },
      { id: "campagnes", label: "Dossiers de campagnes", icon: Folder },
    ];

    return (
      <div className={isAmodiataireUser ? "flex-1 min-h-0 flex flex-col gap-3 overflow-hidden" : "space-y-4"}>
        {/* Bandeau identité + Licence officielle */}
        <Card className="shrink-0 border-emerald-200 bg-gradient-to-r from-emerald-50/80 via-white to-white shadow-sm">
          <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <Avatar className="h-14 w-14 border-2 border-emerald-600 shadow-sm shrink-0">
                <AvatarImage src={selectedAmo.photo || undefined} alt={selectedAmo.name} />
                <AvatarFallback className="bg-emerald-700 text-white text-base font-bold">
                  {selectedAmo.name.slice(0, 2).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900">{selectedAmo.name}</h2>
                  {selectedAmo.companyName && (
                    <Badge variant="outline" className="bg-white">{selectedAmo.companyName}</Badge>
                  )}
                  {selectedAmo.username && (
                    <Badge className="bg-blue-100 text-blue-800 border-blue-200">
                      Compte : {selectedAmo.username}
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 mt-1">
                  {selectedAmo.region && (
                    <span className="flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-emerald-700" />
                      {selectedAmo.region}
                      {selectedAmo.departement ? ` • ${selectedAmo.departement}` : ""}
                    </span>
                  )}
                  {selectedAmo.phone && (
                    <span className="flex items-center gap-1">
                      <Phone className="h-3.5 w-3.5 text-emerald-700" />
                      {selectedAmo.phone}
                    </span>
                  )}
                  <span>
                    {(dashboard.zones || []).length} zone(s) •{" "}
                    <strong>{(kpis?.totalSuperficieHa || 0).toLocaleString("fr-FR")} Ha</strong>
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-300 bg-white p-3 shadow-sm min-w-[250px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  Licence d&apos;exploitation
                </span>
                {latestConfirmedLicence ? (
                  <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200">Confirmée</Badge>
                ) : (
                  <Badge variant="outline" className="text-amber-700 border-amber-300">Non délivrée</Badge>
                )}
              </div>
              {latestConfirmedLicence ? (
                <div className="mt-1 space-y-0.5">
                  <div className="text-sm font-bold text-slate-900">
                    N° {latestConfirmedLicence.licenceNumber} • {fmtFcfa(latestConfirmedLicence.amount)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {latestConfirmedLicence.licenceDate ? `Du ${latestConfirmedLicence.licenceDate}` : ""}
                    {latestConfirmedLicence.receiptNumber ? ` • Quittance : ${latestConfirmedLicence.receiptNumber}` : ""}
                  </div>
                  <AttachmentLinks items={latestConfirmedLicence.attachments} />
                </div>
              ) : (
                <p className="text-xs text-slate-500 mt-1">
                  En attente d&apos;enregistrement par un agent des Eaux et Forêts.
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Classeur multi-feuilles inspiré d'Excel */}
        <Tabs
          value={activeTab}
          onValueChange={setActiveTab}
          className={isAmodiataireUser ? "w-full flex-1 min-h-0 flex flex-col overflow-hidden" : "w-full"}
        >
          <div className="shrink-0 rounded-t-lg border border-b-0 border-slate-300 bg-slate-100 px-2 pt-2 flex items-end gap-1 overflow-x-auto no-scrollbar">
            {sheetTabs.map((sheet) => {
              const Icon = sheet.icon;
              const isActive = activeTab === sheet.id;
              return (
                <button
                  key={sheet.id}
                  type="button"
                  onClick={() => setActiveTab(sheet.id)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap px-3.5 py-2 text-xs rounded-t-md border transition-colors ${
                    isActive
                      ? "bg-white text-emerald-800 font-semibold border-slate-300 border-b-white border-t-2 border-t-emerald-700 -mb-px z-10 shadow-sm"
                      : "bg-slate-200/70 text-slate-600 font-medium border-transparent border-b-slate-300 hover:bg-white/70 hover:text-slate-900"
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${isActive ? "text-emerald-700" : "text-slate-500"}`} />
                  {sheet.label}
                </button>
              );
            })}
          </div>

          <div
            className={
              isAmodiataireUser
                ? "flex-1 min-h-0 overflow-y-auto subtle-scrollbar rounded-b-lg border border-slate-300 bg-white p-4 shadow-sm space-y-4"
                : "rounded-b-lg border border-slate-300 bg-white p-4 shadow-sm space-y-4"
            }
          >

            {/* 1. PROFIL & ZONES */}
            <TabsContent value="profil" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Zones amodiées gérées ({dashboard.zones?.length || 0})</CardTitle>
                  <CardDescription>
                    Zones liées à cet amodiataire dans la table des zones (avec superficie calculée).
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Zone amodiée</TableHead>
                        <TableHead>Région</TableHead>
                        <TableHead>Département</TableHead>
                        <TableHead className="text-right">Superficie (Ha)</TableHead>
                        <TableHead>Statut</TableHead>
                        {canDissociateZones && <TableHead className="text-right">Action</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(dashboard.zones || []).length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={canDissociateZones ? 6 : 5} className="text-center text-slate-500 py-6">
                            Aucune zone amodiée rattachée pour le moment.
                          </TableCell>
                        </TableRow>
                      ) : (
                        dashboard.zones.map((z: AmodiataireZone) => (
                          <TableRow key={z.id}>
                            <TableCell className="font-semibold">{z.name}</TableCell>
                            <TableCell>{z.region || "-"}</TableCell>
                            <TableCell>{z.departement || "-"}</TableCell>
                            <TableCell className="text-right font-mono">
                              {Math.round(Number(z.superficieHa) || 0).toLocaleString("fr-FR")} Ha
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{z.status || "active"}</Badge>
                            </TableCell>
                            {canDissociateZones && (
                              <TableCell className="text-right">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={dissociateZoneMutation.isPending}
                                  onClick={() => {
                                    if (!effectiveSelectedId) return;
                                    setConfirmDissociateTarget({
                                      amoId: effectiveSelectedId,
                                      amoName: dashboard.amodiataire?.name || "cet amodiataire",
                                      zoneId: Number(z.id),
                                      zoneName: z.name,
                                    });
                                  }}
                                  className="h-7 px-2 text-xs border-red-200 text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                                >
                                  <Unlink className="h-3 w-3 mr-1 shrink-0" />
                                  Dissocier
                                </Button>
                              </TableCell>
                            )}
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            {/* 2. DROITS D'EXPLOITATION (LICENCE & TAXE D'AMODIATION + PIÈCES JOINTES) */}
            <TabsContent value="droits" className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Licences */}
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">Licences délivrées</CardTitle>
                      <CardDescription>Enregistrées et confirmées par les agents</CardDescription>
                    </div>
                    {isAgentOrAdmin && (
                      <Button size="sm" onClick={() => setShowLicenceModal(true)} className="gap-1.5 bg-emerald-700 hover:bg-emerald-800">
                        <Plus className="h-4 w-4" />
                        Enregistrer Licence
                      </Button>
                    )}
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>N° Licence et Date</TableHead>
                          <TableHead>N° Quittance</TableHead>
                          <TableHead>Montant</TableHead>
                          <TableHead>Pièces jointes</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(dashboard.licences || []).length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={4} className="text-center text-slate-500 py-6">
                              Aucune licence enregistrée.
                            </TableCell>
                          </TableRow>
                        ) : (
                          dashboard.licences.map((lic: any) => (
                            <TableRow key={lic.id}>
                              <TableCell>
                                <div className="font-semibold text-slate-900">{lic.licenceNumber}</div>
                                <div className="text-xs text-slate-500">
                                  {lic.licenceDate || "-"} • par {lic.confirmedByName || "Agent"}
                                </div>
                              </TableCell>
                              <TableCell className="text-xs">{lic.receiptNumber || "-"}</TableCell>
                              <TableCell className="font-mono text-xs">{fmtFcfa(lic.amount)}</TableCell>
                              <TableCell>
                                <AttachmentLinks items={lic.attachments} />
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>

                {/* Taxes d'amodiation */}
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">Taxes d&apos;amodiation par Zone</CardTitle>
                      <CardDescription>Quittances et montants confirmés par zone</CardDescription>
                    </div>
                    {isAgentOrAdmin && (
                      <Button size="sm" onClick={() => setShowAmodiationModal(true)} className="gap-1.5 bg-emerald-700 hover:bg-emerald-800">
                        <Plus className="h-4 w-4" />
                        Enregistrer Taxe
                      </Button>
                    )}
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Zone amodiée</TableHead>
                          <TableHead>Montant</TableHead>
                          <TableHead>N° Quittance</TableHead>
                          <TableHead>Pièces jointes</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(dashboard.amodiationPayments || []).length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={4} className="text-center text-slate-500 py-6">
                              Aucune taxe d&apos;amodiation enregistrée.
                            </TableCell>
                          </TableRow>
                        ) : (
                          dashboard.amodiationPayments.map((p: any) => (
                            <TableRow key={p.id}>
                              <TableCell>
                                <div className="font-semibold">{p.zoneName || `Zone #${p.zoneId}`}</div>
                                <div className="text-xs text-slate-500">
                                  {p.superficieHa ? `${Number(p.superficieHa).toLocaleString("fr-FR")} Ha • ` : ""}
                                  {p.paidAt || "-"}
                                </div>
                              </TableCell>
                              <TableCell className="font-mono text-xs font-semibold">{fmtFcfa(p.amount)}</TableCell>
                              <TableCell className="text-xs">{p.receiptNumber}</TableCell>
                              <TableCell>
                                <AttachmentLinks items={p.attachments} />
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            {/* 3. GUIDES, PISTEURS & CHASSEURS */}
            <TabsContent value="equipe" className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Guides de chasse ({dashboard.guides?.length || 0})</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Guide</TableHead>
                          <TableHead>Zone</TableHead>
                          <TableHead>Téléphone</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(dashboard.guides || []).length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={3} className="text-center text-slate-500 py-4">
                              Aucun guide rattaché aux zones de cet amodiataire.
                            </TableCell>
                          </TableRow>
                        ) : (
                          dashboard.guides.map((g: any) => (
                            <TableRow key={g.id}>
                              <TableCell className="font-medium">{g.firstName} {g.lastName}</TableCell>
                              <TableCell className="text-xs">{g.zoneName || g.departement || "-"}</TableCell>
                              <TableCell className="text-xs">{g.phone || "-"}</TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex flex-row items-center justify-between gap-2">
                    <CardTitle className="text-base">Pisteurs ({dashboard.pisteurs?.length || 0})</CardTitle>
                    {isAgentOrAdmin && (
                      <Button size="sm" variant="outline" onClick={() => setShowPisteurModal(true)} className="gap-1">
                        <UserPlus className="h-4 w-4" />
                        Ajouter Pisteur
                      </Button>
                    )}
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Pisteur</TableHead>
                          <TableHead>Zone</TableHead>
                          <TableHead>N° Attestation / Quittance</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(dashboard.pisteurs || []).length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={3} className="text-center text-slate-500 py-4">
                              Aucun pisteur nominatif enregistré.
                            </TableCell>
                          </TableRow>
                        ) : (
                          dashboard.pisteurs.map((p: any) => (
                            <TableRow key={p.id}>
                              <TableCell className="font-medium">
                                {p.firstName} {p.lastName}
                                {p.phone && <div className="text-xs text-slate-500">{p.phone}</div>}
                              </TableCell>
                              <TableCell className="text-xs">{p.zoneName || "-"}</TableCell>
                              <TableCell className="text-xs">
                                {p.attestationNumber || "-"}
                                {p.receiptNumber && <div className="text-slate-500">Quit. {p.receiptNumber}</div>}
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </div>

              {/* Chasseurs accueillis */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    Chasseurs accueillis dans la zone ({dashboard.hunters?.length || 0})
                  </CardTitle>
                  <CardDescription>
                    Chasseurs associés aux guides de la zone, avec leurs permis, armes et taxes payées.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Chasseur</TableHead>
                        <TableHead>Catégorie / Pays</TableHead>
                        <TableHead>Guide référent</TableHead>
                        <TableHead>Permis</TableHead>
                        <TableHead>Arme déclarée</TableHead>
                        <TableHead>Taxes abattage</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(dashboard.hunters || []).length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={6} className="text-center text-slate-500 py-6">
                            Aucun chasseur associé aux guides de cette zone.
                          </TableCell>
                        </TableRow>
                      ) : (
                        dashboard.hunters.map((h: any) => {
                          const totalTax = (h.taxes || []).reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0);
                          return (
                            <TableRow key={h.hunterId}>
                              <TableCell className="font-medium">
                                {h.firstName} {h.lastName}
                                {h.phone && <div className="text-xs text-slate-500">{h.phone}</div>}
                              </TableCell>
                              <TableCell className="text-xs">
                                <Badge variant="outline">{h.category}</Badge>
                                <div className="text-slate-500 mt-0.5">{h.nationality || h.pays || "-"}</div>
                              </TableCell>
                              <TableCell className="text-xs">{h.guideName || "-"}</TableCell>
                              <TableCell className="text-xs">
                                {(h.permits || []).length === 0
                                  ? "Aucun"
                                  : h.permits.map((p: any) => (
                                      <div key={p.id} className="font-mono">
                                        {p.permitNumber} ({p.categoryLabel || p.type || "Permis"})
                                      </div>
                                    ))}
                              </TableCell>
                              <TableCell className="text-xs">
                                {h.weaponType || h.weaponBrand
                                  ? `${h.weaponType || ""} ${h.weaponBrand || ""} ${h.weaponCaliber || ""}`.trim()
                                  : "-"}
                              </TableCell>
                              <TableCell className="font-mono text-xs">{fmtFcfa(totalTax)}</TableCell>
                            </TableRow>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            {/* 4. KPI ZONE & PRÉLÈVEMENTS */}
            <TabsContent value="kpi" className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Card>
                  <CardContent className="p-4 text-center flex flex-col items-center justify-center">
                    <div className="text-xs font-medium text-slate-500">Chasseurs accueillis</div>
                    <div className="text-2xl sm:text-3xl font-bold text-slate-900 mt-1">{kpis?.totalHuntersHosted || 0}</div>
                    <div className="text-xs text-slate-500 mt-1">{kpis?.totalGuides || 0} guides • {kpis?.totalPisteurs || 0} pisteurs</div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4 text-center flex flex-col items-center justify-center">
                    <div className="text-xs font-medium text-slate-500">Permis touristes / zone</div>
                    <div className="text-2xl sm:text-3xl font-bold text-emerald-700 mt-1">{kpis?.touristMatrix?.totalGeneral || 0}</div>
                    <div className="text-xs text-slate-500 mt-1">{kpis?.totalPermits || 0} permis au total</div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4 text-center flex flex-col items-center justify-center">
                    <div className="text-xs font-medium text-slate-500">Espèces prélevées</div>
                    <div className="text-2xl sm:text-3xl font-bold text-amber-700 mt-1">{kpis?.totalPiecesHarvested || 0}</div>
                    <div className="text-xs text-slate-500 mt-1">{kpis?.speciesHarvested?.length || 0} espèce(s)</div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4 text-center flex flex-col items-center justify-center">
                    <div className="text-xs font-medium text-slate-500">Recettes totales générées</div>
                    <div className="text-xl sm:text-2xl font-bold text-purple-800 mt-1">{fmtFcfa(kpis?.revenues?.totalRevenue)}</div>
                    <div className="text-xs text-slate-500 mt-1">
                      Licence + Amodiation + Permis + Taxes
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Tableau Permis Touristes */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Suivi des Permis Touristes dans la zone</CardTitle>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Catégorie</TableHead>
                        <TableHead className="text-center">1 semaine</TableHead>
                        <TableHead className="text-center">2 semaines</TableHead>
                        <TableHead className="text-center">1 mois</TableHead>
                        <TableHead className="text-right">Sous-total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow>
                        <TableCell className="font-medium">Petite chasse</TableCell>
                        <TableCell className="text-center">{kpis?.touristMatrix?.petiteChasse?.s1 || 0}</TableCell>
                        <TableCell className="text-center">{kpis?.touristMatrix?.petiteChasse?.s2 || 0}</TableCell>
                        <TableCell className="text-center">{kpis?.touristMatrix?.petiteChasse?.m1 || 0}</TableCell>
                        <TableCell className="text-right font-bold">{kpis?.touristMatrix?.petiteChasse?.total || 0}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-medium">Chasse au gibier d&apos;eau</TableCell>
                        <TableCell className="text-center">{kpis?.touristMatrix?.gibierEau?.s1 || 0}</TableCell>
                        <TableCell className="text-center">{kpis?.touristMatrix?.gibierEau?.s2 || 0}</TableCell>
                        <TableCell className="text-center">{kpis?.touristMatrix?.gibierEau?.m1 || 0}</TableCell>
                        <TableCell className="text-right font-bold">{kpis?.touristMatrix?.gibierEau?.total || 0}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-medium">Grande chasse</TableCell>
                        <TableCell className="text-center">{kpis?.touristMatrix?.grandeChasse?.s1 || 0}</TableCell>
                        <TableCell className="text-center">{kpis?.touristMatrix?.grandeChasse?.s2 || 0}</TableCell>
                        <TableCell className="text-center">{kpis?.touristMatrix?.grandeChasse?.m1 || 0}</TableCell>
                        <TableCell className="text-right font-bold">{kpis?.touristMatrix?.grandeChasse?.total || 0}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Espèces prélevées dans la zone</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Espèce</TableHead>
                          <TableHead className="text-center">Mâles</TableHead>
                          <TableHead className="text-center">Femelles</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(kpis?.speciesHarvested || []).length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={4} className="text-center text-slate-500 py-4">
                              Aucun prélèvement enregistré.
                            </TableCell>
                          </TableRow>
                        ) : (
                          kpis.speciesHarvested.map((sp: any) => (
                            <TableRow key={sp.speciesName}>
                              <TableCell>
                                <div className="font-medium">{sp.speciesName}</div>
                                {sp.scientificName && <div className="text-xs italic text-slate-500">{sp.scientificName}</div>}
                              </TableCell>
                              <TableCell className="text-center">{sp.male}</TableCell>
                              <TableCell className="text-center">{sp.female}</TableCell>
                              <TableCell className="text-right font-bold">{sp.quantity}</TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Crosshair className="h-4 w-4 text-slate-600" />
                      Armes utilisées
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Type</TableHead>
                          <TableHead>Marque</TableHead>
                          <TableHead>Calibre</TableHead>
                          <TableHead className="text-right">Chasseurs</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(kpis?.weaponsBreakdown || []).length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={4} className="text-center text-slate-500 py-4">
                              Aucune arme déclarée.
                            </TableCell>
                          </TableRow>
                        ) : (
                          kpis.weaponsBreakdown.map((w: any, i: number) => (
                            <TableRow key={i}>
                              <TableCell className="font-medium">{w.weaponType}</TableCell>
                              <TableCell>{w.brand}</TableCell>
                              <TableCell>{w.caliber}</TableCell>
                              <TableCell className="text-right font-bold">{w.count}</TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            {/* 5. HABITAT DE LA FAUNE */}
            <TabsContent value="habitat" className="space-y-4">
              <Card>
                <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">
                      Activités réalisées sur l&apos;habitat de la faune
                    </CardTitle>
                    <CardDescription>
                      Total validé : <strong>{fmtFcfa(kpis?.habitatValidatedFcfa)}</strong>
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {showExportCsv && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!canExportCsv}
                        title={!canExportCsv ? "Export Excel désactivé par le Super Administrateur" : undefined}
                        onClick={() => guardExportCsv(handleExportHabitatExcel)}
                        className="gap-1.5"
                      >
                        <Download className="h-4 w-4" />
                        Export Fiche Habitat
                      </Button>
                    )}
                    <Button
                      size="sm"
                      className="bg-neutral-900 hover:bg-neutral-800 text-white gap-1.5 whitespace-nowrap shrink-0"
                      onClick={() => {
                        setHabitatForm((prev) => ({
                          ...prev,
                          zoneId: String(dashboard.zones?.[0]?.id || ""),
                        }));
                        setShowHabitatModal(true);
                      }}
                    >
                      <Plus className="h-4 w-4" />
                      Déclarer une réalisation
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Catégorie / Réalisation</TableHead>
                        <TableHead>Zone</TableHead>
                        <TableHead>Valeur FCFA</TableHead>
                        <TableHead>Preuves (pièces jointes)</TableHead>
                        <TableHead>Statut</TableHead>
                        {isAgentOrAdmin && <TableHead className="text-right">Validation</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(dashboard.habitatActivities || []).length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={isAgentOrAdmin ? 6 : 5} className="text-center text-slate-500 py-6">
                            RAS - Aucune activité déclarée pour le moment.
                          </TableCell>
                        </TableRow>
                      ) : (
                        dashboard.habitatActivities.map((act: any) => (
                          <TableRow key={act.id}>
                            <TableCell>
                              <Badge variant="outline" className="mr-1.5">{act.category}</Badge>
                              <span className="font-medium">{act.activityType}</span>
                              {act.description && <div className="text-xs text-slate-500 mt-0.5">{act.description}</div>}
                            </TableCell>
                            <TableCell className="text-xs space-y-0.5">
                              <div>{act.zoneName || "-"}</div>
                              {act.commune && (
                                <div className="text-[11px] text-slate-500">Commune : {act.commune}</div>
                              )}
                              {act.latitude != null && act.longitude != null && (
                                <div className="text-[10.5px] font-mono text-emerald-700">
                                  {act.coordFormat === "utm" && act.utmX != null && act.utmY != null
                                    ? `UTM ${Math.round(act.utmX)} / ${Math.round(act.utmY)}`
                                    : `${Number(act.latitude).toFixed(5)}, ${Number(act.longitude).toFixed(5)}`}
                                </div>
                              )}
                              {(act.resourcePersonName || act.resourcePersonPhone) && (
                                <div className="text-[10.5px] text-indigo-700">
                                  Témoin : {[act.resourcePersonName, act.resourcePersonRole, act.resourcePersonPhone].filter(Boolean).join(" - ")}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="font-mono text-xs">{fmtFcfa(act.amountFcfa)}</TableCell>
                            <TableCell>
                              <AttachmentLinks items={act.attachments} />
                            </TableCell>
                            <TableCell>
                              <StatusBadge status={act.status} />
                            </TableCell>
                            {isAgentOrAdmin && (
                              <TableCell className="text-right space-x-1">
                                {act.status !== "validated" && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs text-emerald-700 border-emerald-300"
                                    onClick={() =>
                                      reviewActionMutation.mutate({ kind: "habitat", id: act.id, status: "validated" })
                                    }
                                  >
                                    Valider
                                  </Button>
                                )}
                                {act.status !== "rejected" && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs text-red-700 border-red-300"
                                    onClick={() =>
                                      reviewActionMutation.mutate({ kind: "habitat", id: act.id, status: "rejected" })
                                    }
                                  >
                                    Rejeter
                                  </Button>
                                )}
                              </TableCell>
                            )}
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            {/* 6. INVESTISSEMENTS SOCIO-ÉCONOMIQUES */}
            <TabsContent value="socio" className="space-y-4">
              <Card>
                <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">
                      Investissements socio-économiques par commune
                    </CardTitle>
                    <CardDescription>
                      Total validé : <strong>{fmtFcfa(kpis?.socioValidatedFcfa)}</strong>
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {showExportCsv && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!canExportCsv}
                        title={!canExportCsv ? "Export Excel désactivé par le Super Administrateur" : undefined}
                        onClick={() => guardExportCsv(handleExportSocioExcel)}
                        className="gap-1.5"
                      >
                        <Download className="h-4 w-4" />
                        Export Fiche Socio-Éco
                      </Button>
                    )}
                    <Button
                      size="sm"
                      className="bg-neutral-900 hover:bg-neutral-800 text-white gap-1.5 whitespace-nowrap shrink-0"
                      onClick={() => {
                        setSocioForm((prev) => ({
                          ...prev,
                          zoneId: String(dashboard.zones?.[0]?.id || ""),
                          commune: "",
                        }));
                        setShowSocioModal(true);
                      }}
                    >
                      <Plus className="h-4 w-4" />
                      Déclarer un investissement
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Domaine et Réalisation</TableHead>
                        <TableHead>Commune / Village</TableHead>
                        <TableHead>Valeur CFA</TableHead>
                        <TableHead>Preuves (pièces jointes)</TableHead>
                        <TableHead>Statut</TableHead>
                        {isAgentOrAdmin && <TableHead className="text-right">Validation</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(dashboard.socioInvestments || []).length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={isAgentOrAdmin ? 6 : 5} className="text-center text-slate-500 py-6">
                            RAS - Aucun investissement socio-économique déclaré.
                          </TableCell>
                        </TableRow>
                      ) : (
                        dashboard.socioInvestments.map((inv: any) => (
                          <TableRow key={inv.id}>
                            <TableCell>
                              <Badge variant="outline" className="mr-1.5">{inv.domain}</Badge>
                              <span className="font-medium">{inv.realisation}</span>
                            </TableCell>
                            <TableCell className="text-xs space-y-0.5">
                              <div>
                                {inv.commune || "-"}
                                {inv.village ? ` / ${inv.village}` : ""}
                              </div>
                              {inv.latitude != null && inv.longitude != null && (
                                <div className="text-[10.5px] font-mono text-emerald-700">
                                  {inv.coordFormat === "utm" && inv.utmX != null && inv.utmY != null
                                    ? `UTM ${Math.round(inv.utmX)} / ${Math.round(inv.utmY)}`
                                    : `${Number(inv.latitude).toFixed(5)}, ${Number(inv.longitude).toFixed(5)}`}
                                </div>
                              )}
                              {(inv.resourcePersonName || inv.resourcePersonPhone) && (
                                <div className="text-[10.5px] text-indigo-700">
                                  Témoin : {[inv.resourcePersonName, inv.resourcePersonRole, inv.resourcePersonPhone].filter(Boolean).join(" - ")}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="font-mono text-xs">{fmtFcfa(inv.amountFcfa)}</TableCell>
                            <TableCell>
                              <AttachmentLinks items={inv.attachments} />
                            </TableCell>
                            <TableCell>
                              <StatusBadge status={inv.status} />
                            </TableCell>
                            {isAgentOrAdmin && (
                              <TableCell className="text-right space-x-1">
                                {inv.status !== "validated" && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs text-emerald-700 border-emerald-300"
                                    onClick={() =>
                                      reviewActionMutation.mutate({ kind: "socio", id: inv.id, status: "validated" })
                                    }
                                  >
                                    Valider
                                  </Button>
                                )}
                                {inv.status !== "rejected" && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs text-red-700 border-red-300"
                                    onClick={() =>
                                      reviewActionMutation.mutate({ kind: "socio", id: inv.id, status: "rejected" })
                                    }
                                  >
                                    Rejeter
                                  </Button>
                                )}
                              </TableCell>
                            )}
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            {/* 7. DOSSIERS DE CAMPAGNES (LECTURE SEULE) */}
            <TabsContent value="campagnes" className="space-y-4">
              <AmodiatairesCampaignPanel
                mode="amodiataire-folders"
                filterAmodiataireId={selectedAmo?.id ?? null}
              />
            </TabsContent>
          </div>
        </Tabs>
      </div>
    );
  };

  const renderAmodiataireTableRow = (amo: AmodiataireSummary) => {
    const lic = amo.latestLicence;
    const amoRegion = amo.region || amo.zones?.[0]?.region || "Région non définie";
    const amoDept = amo.departement || amo.zones?.[0]?.departement || "";
    return (
      <tr key={amo.id} className="hover:bg-gray-50/80 transition-colors">
        <td className="p-3 text-sm text-gray-800">
          <div className="flex items-center gap-2.5">
            <Avatar className="h-8 w-8 shrink-0 border border-emerald-200">
              <AvatarImage src={amo.photo || undefined} alt={amo.name} />
              <AvatarFallback className="bg-emerald-100 text-emerald-800 text-xs font-bold">
                {amo.name.slice(0, 2).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <div className="font-semibold text-slate-900 truncate">{amo.name}</div>
              <div className="text-xs text-slate-500 truncate">
                {amo.companyName ? `${amo.companyName} • ` : ""}
                {amoRegion}
                {amoDept ? ` / ${amoDept}` : ""}
                {amo.phone ? ` • ${amo.phone}` : ""}
              </div>
            </div>
          </div>
        </td>

        <td className="p-3 text-sm">
          {lic ? (
            <div>
              <Badge className="bg-emerald-50 text-emerald-800 border-emerald-200 font-mono text-xs">
                {lic.licenceNumber}
              </Badge>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {lic.licenceDate || "Confirmée"}
              </div>
            </div>
          ) : (
            <Badge variant="outline" className="text-amber-700 border-amber-300 text-xs">
              Non délivrée
            </Badge>
          )}
        </td>

        <td className="p-3 text-sm">
          {lic ? (
            <div>
              <div className="font-mono font-semibold text-slate-900 text-xs">
                {fmtFcfa(lic.amount)}
              </div>
              {lic.receiptNumber && (
                <div className="text-[11px] text-slate-500">Quit. {lic.receiptNumber}</div>
              )}
            </div>
          ) : (
            <span className="text-xs text-slate-400">-</span>
          )}
        </td>

        <td className="p-3 text-sm">
          <div className="font-mono font-semibold text-slate-900 text-xs">
            {fmtFcfa(amo.totalAmodiationPaid)}
          </div>
          <div className="text-[11px] text-slate-500">
            {amo.amodiationPaymentsCount} paiement{amo.amodiationPaymentsCount > 1 ? "s" : ""}
          </div>
        </td>

        <td className="hidden md:table-cell p-3 text-xs text-slate-600">
          <div className="font-medium text-slate-800 truncate max-w-[220px]">
            {(amo.zones || []).map((z) => z.name).join(", ") || "Aucune zone liée"}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {amo.totalSuperficieHa.toLocaleString("fr-FR")} Ha • {amo.guidesCount} guide(s) • {amo.pisteursCount} pisteur(s)
          </div>
        </td>

        <td className="hidden sm:table-cell p-3 text-xs">
          <div className="flex flex-col items-start gap-1">
            <Badge className="bg-green-100 text-green-800 border-green-200 text-[11px]">
              Actif
            </Badge>
            {amo.username && (
              <span className="text-[11px] text-blue-700 font-medium">
                @{amo.username}
              </span>
            )}
            {amo.pendingValidationsCount > 0 && (
              <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-[10px]">
                {amo.pendingValidationsCount} à valider
              </Badge>
            )}
          </div>
        </td>

        <td className="p-3 text-right">
          <div className="inline-flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs gap-1.5 border-emerald-300 text-emerald-800 hover:bg-emerald-50"
              onClick={() => openDetailsForAmodiataire(amo.id, "profil")}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Détails
            </Button>
            {isAgentOrAdmin && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => openEditProfileForAmo(amo)}>
                    <UserIcon className="h-3.5 w-3.5 mr-2 text-emerald-700" />
                    Profil (Consulter / Modifier)
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => openSmsForAmo(amo)}>
                    <MessageSquare className="h-3.5 w-3.5 mr-2 text-blue-600" />
                    Envoyer un SMS / Notification
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => openDetailsForAmodiataire(amo.id, "droits")}>
                    Voir droits et quittances
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setSelectedId(amo.id);
                      setShowLicenceModal(true);
                    }}
                  >
                    Enregistrer une licence
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setSelectedId(amo.id);
                      setShowAmodiationModal(true);
                    }}
                  >
                    Enregistrer une taxe d&apos;amodiation
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => {
                      setSelectedId(amo.id);
                      setShowPisteurModal(true);
                    }}
                  >
                    Ajouter un pisteur
                  </DropdownMenuItem>
                  {canDissociateZones && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-red-600 focus:text-red-700 focus:bg-red-50"
                        onClick={() =>
                          setConfirmDeleteAmoTarget({
                            id: amo.id,
                            name: amo.name,
                            zonesCount: Array.isArray(amo.zones) ? amo.zones.length : 0,
                            hasAccount: Boolean(amo.userId || amo.username),
                          })
                        }
                      >
                        <Trash2 className="h-4 w-4 mr-2 text-red-600" />
                        Supprimer l&apos;amodiataire
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </td>
      </tr>
    );
  };

  const scopeBadgeLabel = isSectorScopedAgent
    ? `Portée : Secteur - ${lockedUserDepartement || "Non défini"}`
    : isRegionalScopedAgent
      ? `Portée : Régionale - ${lockedUserRegion}`
      : regionFilter === "toutes"
        ? "Portée : Nationale"
        : departementFilter === "tous"
          ? `Région : ${regionFilter}`
          : `${regionFilter} • ${departementFilter}`;

  return (
    <main className={isAmodiataireUser ? "w-full h-full flex-1 min-h-0 flex flex-col overflow-hidden" : "scodi-table-page"}>
      <div className={isAmodiataireUser ? "w-full h-full flex-1 min-h-0 flex flex-col overflow-hidden" : "scodi-table-page"}>
      <div className={isAmodiataireUser ? "w-full h-full flex-1 min-h-0 flex flex-col overflow-hidden" : "scodi-table-page"}>
        {/* En-tête affiché uniquement pour les agents / administrateurs (masqué pour l'amodiataire afin de caler son espace directement sous la barre d'entête) */}
        {!isAmodiataireUser && (
        <div className="shrink-0 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
          <div>
            <h1 className="text-xl sm:text-3xl font-bold text-slate-900">
              Gestion des Amodiataires
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Organisation par région et département, licences d&apos;exploitation, taxes d&apos;amodiation et cahier détaillé des zones amodiées.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {showExportCsv && (
              <Button
                variant="outline"
                size="sm"
                disabled={!canExportCsv}
                title={!canExportCsv ? "Export Excel désactivé par le Super Administrateur" : undefined}
                onClick={() => guardExportCsv(handleExportDroitsExploitation)}
                className="gap-1.5"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                Export Droits d&apos;Exploitation
              </Button>
            )}
            {isAgentOrAdmin && (
              <Button
                size="sm"
                className="bg-emerald-700 hover:bg-emerald-800 gap-1.5"
                onClick={() => {
                  setAmoForm({
                    name: "",
                    companyName: "",
                    phone: "",
                    email: "",
                    idNumber: "",
                    region: isRegionalScopedAgent || isSectorScopedAgent ? lockedUserRegion : "",
                    departement: isSectorScopedAgent ? lockedUserDepartement : "",
                    commune: "",
                    address: "",
                    notes: "",
                    zoneIds: [],
                    createAccount: false,
                    username: "",
                    password: "",
                  });
                  setAmoPhotoFile(null);
                  setShowCreateModal(true);
                }}
              >
                <Plus className="h-4 w-4" />
                Nouvel Amodiataire
              </Button>
            )}
          </div>
        </div>
        )}

        {/* Vue Agent / Admin : Répartition géographique Région -> Département + Tableau complet */}
        {!isAmodiataireUser ? (
          <>
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                  <MapPin className="h-3.5 w-3.5 mr-1" />
                  {scopeBadgeLabel}
                </span>
                <span className="text-xs text-gray-600">
                  • {filteredAmodiataires.length} amodiataire{filteredAmodiataires.length > 1 ? "s" : ""} •{" "}
                  {groupedByRegionDept.length} région{groupedByRegionDept.length > 1 ? "s" : ""}
                </span>
              </div>

              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode("geo")}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    viewMode === "geo"
                      ? "bg-white text-emerald-800 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  Par Région / Département
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("table")}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    viewMode === "table"
                      ? "bg-white text-emerald-800 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  Tableau complet
                </button>
              </div>
            </div>

            {/* Barre de recherche et filtres en cascade Région -> Département */}
            <div className="shrink-0 flex flex-col lg:flex-row lg:justify-between lg:items-center gap-3 bg-white p-3 rounded-lg shadow-2xs border border-slate-200/80">
              <div className="relative w-full lg:max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 h-4 w-4" />
                <Input
                  type="search"
                  name="amodiataires-search-filter"
                  autoComplete="off"
                  data-lpignore="true"
                  data-form-type="other"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Rechercher (nom, société, région, département, zone, N° licence)..."
                  className="pl-9 pr-9 bg-white h-9 text-sm border-gray-300"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto">
                {!isRegionalScopedAgent && !isSectorScopedAgent && (
                  <Select value={regionFilter} onValueChange={setRegionFilter}>
                    <SelectTrigger className="w-full sm:w-48 bg-white h-9 text-sm">
                      <SelectValue placeholder="Toutes les régions" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="toutes">Toutes les régions</SelectItem>
                      {regionsList.map((r) => (
                        <SelectItem key={r} value={r}>
                          {r}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {!isSectorScopedAgent && (
                  <Select value={departementFilter} onValueChange={setDepartementFilter}>
                    <SelectTrigger className="w-full sm:w-52 bg-white h-9 text-sm">
                      <SelectValue placeholder="Tous les départements" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="tous">Tous les départements</SelectItem>
                      {departementsFilterList.map((d) => (
                        <SelectItem key={d} value={d}>
                          {d}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>

            {loadingList ? (
              <div className="bg-white rounded-lg border border-gray-200 p-8 flex items-center justify-center gap-2 text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
                Chargement des amodiataires...
              </div>
            ) : filteredAmodiataires.length === 0 ? (
              <div className="bg-white rounded-lg border border-gray-200 p-8 text-center text-sm text-gray-500">
                Aucun amodiataire trouvé dans votre périmètre géographique.
              </div>
            ) : viewMode === "geo" ? (
              /* Vue hiérarchique Région -> Département */
              <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pr-0.5">
                {groupedByRegionDept.map((regGroup) => {
                  const isCollapsed = Boolean(collapsedRegions[regGroup.regionName]);
                  return (
                    <div
                      key={regGroup.regionName}
                      className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedRegions((prev) => ({
                            ...prev,
                            [regGroup.regionName]: !prev[regGroup.regionName],
                          }))
                        }
                        className="w-full flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-gradient-to-r from-emerald-50/90 via-slate-50 to-white border-b border-slate-200 hover:bg-emerald-50/70 transition-colors text-left"
                      >
                        <div className="flex items-center gap-2.5">
                          {isCollapsed ? (
                            <ChevronRight className="h-4 w-4 text-emerald-700" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-emerald-700" />
                          )}
                          <MapPin className="h-4 w-4 text-emerald-700" />
                          <span className="font-bold text-slate-900 text-sm sm:text-base">
                            Région : {regGroup.regionName}
                          </span>
                          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-xs">
                            {regGroup.totalCount} amodiataire{regGroup.totalCount > 1 ? "s" : ""}
                          </Badge>
                        </div>
                        <div className="text-xs text-slate-500 flex items-center gap-3">
                          <span>
                            {regGroup.departments.length} département{regGroup.departments.length > 1 ? "s" : ""}
                          </span>
                          <span className="font-mono font-semibold text-emerald-800">
                            {regGroup.totalSuperficieHa.toLocaleString("fr-FR")} Ha
                          </span>
                        </div>
                      </button>

                      {!isCollapsed && (
                        <div className="divide-y divide-slate-200">
                          {regGroup.departments.map((depGroup) => (
                            <div key={`${regGroup.regionName}-${depGroup.departementName}`}>
                              <div className="px-4 py-2 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100">
                                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                                  <span className="h-2 w-2 rounded-full bg-emerald-600" />
                                  Département / Secteur : <span className="text-slate-900">{depGroup.departementName}</span>
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {depGroup.items.length} amodiataire{depGroup.items.length > 1 ? "s" : ""} •{" "}
                                  {depGroup.totalSuperficieHa.toLocaleString("fr-FR")} Ha
                                </div>
                              </div>
                              <div className="overflow-x-auto">
                                <table className="w-full">
                                  <thead>
                                    <tr className="border-b border-gray-100 bg-white">
                                      <th className="p-3 text-left text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Amodiataire</th>
                                      <th className="p-3 text-left text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Numéro de licence</th>
                                      <th className="p-3 text-left text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Prix de la licence</th>
                                      <th className="p-3 text-left text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Taxes d&apos;amodiation</th>
                                      <th className="hidden md:table-cell p-3 text-left text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Zones et Ressources</th>
                                      <th className="hidden sm:table-cell p-3 text-left text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Statut / Compte</th>
                                      <th className="p-3 text-right text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Actions</th>
                                    </tr>
                                  </thead>
                                  <tbody className="bg-white divide-y divide-gray-100">
                                    {depGroup.items.map(renderAmodiataireTableRow)}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Tableau complet virtualisé (liste continue avec barre dédiée) */
              <div className="scodi-table-card bg-white rounded-lg border border-gray-200 shadow-sm">
                <div
                  ref={amodiatairesWindow.scrollRef}
                  onScroll={amodiatairesWindow.onScroll}
                  className="scodi-table-scroll"
                >
                  <table className="w-full min-w-[920px] table-fixed">
                    <colgroup>
                      <col className="w-[21%]" />
                      <col className="w-[14%]" />
                      <col className="w-[12%]" />
                      <col className="w-[13%]" />
                      <col className="w-[18%] hidden md:table-column" />
                      <col className="w-[13%] hidden sm:table-column" />
                      <col className="w-[9%]" />
                    </colgroup>
                    <thead className="sticky top-0 z-10 bg-gray-50 border-b border-gray-200">
                      <tr>
                        <th className="p-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider truncate">Amodiataire</th>
                        <th className="p-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider truncate">Numéro de licence</th>
                        <th className="p-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider truncate">Prix de la licence</th>
                        <th className="p-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider truncate">Taxes d&apos;amodiation</th>
                        <th className="hidden md:table-cell p-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider truncate">Zones et Ressources</th>
                        <th className="hidden sm:table-cell p-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider truncate">Statut / Compte</th>
                        <th className="p-3 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider truncate">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                      {amodiatairesWindow.topSpacerHeight > 0 && (
                        <tr aria-hidden="true" className="border-0">
                          <td colSpan={7} className="p-0 border-0" style={{ height: amodiatairesWindow.topSpacerHeight }} />
                        </tr>
                      )}
                      {amodiatairesWindow.visibleItems.map(renderAmodiataireTableRow)}
                      {amodiatairesWindow.bottomSpacerHeight > 0 && (
                        <tr aria-hidden="true" className="border-0">
                          <td colSpan={7} className="p-0 border-0" style={{ height: amodiatairesWindow.bottomSpacerHeight }} />
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="px-4 py-2.5 flex justify-between items-center text-xs bg-gray-50 border-t border-gray-200 text-muted-foreground">
                  <span>
                    Total : <strong className="text-slate-900">{filteredAmodiataires.length}</strong> amodiataire{filteredAmodiataires.length > 1 ? "s" : ""}
                  </span>
                  <span className="text-[11px] text-slate-400">Liste continue</span>
                </div>
              </div>
            )}
          </>
        ) : (
          renderExcelWorkbook()
        )}

        {/* MODALE DÉTAILS LICENCE & ZONE STYLE EXCEL */}
        <Dialog open={showDetailsModal} onOpenChange={setShowDetailsModal}>
          <DialogContent className="w-[96vw] max-w-6xl max-h-[90vh] overflow-hidden flex flex-col p-0 rounded-xl">
            <div className="h-1.5 w-full bg-gradient-to-r from-[#0b3d2e] via-emerald-600 to-emerald-500 shrink-0" />
            <DialogHeader className="px-5 pt-4 pb-3 border-b border-slate-200 shrink-0">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pr-8">
                <div>
                  <DialogTitle className="text-lg font-bold flex items-center gap-2 text-slate-900">
                    <FileSpreadsheet className="h-5 w-5 text-emerald-700" />
                    Détails complets - {selectedAmo?.name || "Amodiataire"}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-slate-500 mt-0.5">
                    Naviguez entre les feuilles pour consulter l&apos;ensemble des données de la licence et de la zone.
                  </DialogDescription>
                </div>
                {isAgentOrAdmin && selectedAmo && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs gap-1.5"
                      onClick={() => openEditProfileForAmo(selectedAmo)}
                    >
                      <Edit3 className="h-3.5 w-3.5 text-emerald-700" />
                      Gérer Profil
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs gap-1.5 border-blue-200 text-blue-700 hover:bg-blue-50"
                      onClick={() => openSmsForAmo(selectedAmo)}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      SMS / Notification
                    </Button>
                  </div>
                )}
              </div>
            </DialogHeader>
            <div className="flex-1 overflow-y-auto p-5 bg-slate-50/50">
              {renderExcelWorkbook()}
            </div>
            <DialogFooter className="px-5 py-3 border-t border-slate-200 bg-white shrink-0">
              <Button variant="outline" size="sm" onClick={() => setShowDetailsModal(false)}>
                Fermer
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

      {/* MODALE CRÉATION AMODIATAIRE */}
      <Dialog
        open={showCreateModal}
        onOpenChange={(open) => {
          setShowCreateModal(open);
          if (!open) setShowAmoPassword(false);
        }}
      >
        <DialogContent className="w-[95vw] max-w-[520px] max-h-[88vh] overflow-y-auto p-5 rounded-xl">
          <DialogHeader className="pb-1">
            <DialogTitle className="text-lg">Nouvel Amodiataire</DialogTitle>
            <DialogDescription className="text-xs">
              Fiche amodiataire (Domaine Chasse), zones associées et activation automatique du compte.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-1">
            {/* Section 1 : Identité & Contact */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                Identité et Contact
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">Nom / Raison sociale *</Label>
                  <Input
                    value={amoForm.name}
                    onChange={(e) => setAmoForm({ ...amoForm, name: e.target.value })}
                    placeholder="Ex: RENE BANCAL ou GIE KOLERE"
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">Société / GIE (optionnel)</Label>
                  <Input
                    value={amoForm.companyName}
                    onChange={(e) => setAmoForm({ ...amoForm, companyName: e.target.value })}
                    placeholder="Ex: GIE / Société"
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">Téléphone (9 chiffres)</Label>
                  <Input
                    type="tel"
                    inputMode="numeric"
                    maxLength={12}
                    value={amoForm.phone}
                    onChange={(e) => setAmoForm({ ...amoForm, phone: formatSenegalPhone(e.target.value) })}
                    placeholder="XX XXX XX XX"
                    className="mt-1 h-9 text-sm bg-white"
                  />
                  {amoForm.phone.trim() !== "" && !isValidSenegalPhone(amoForm.phone) && (
                    <p className="text-[11px] text-amber-700 mt-0.5">Format attendu : XX XXX XX XX (9 chiffres)</p>
                  )}
                </div>
                <div>
                  <Label className="text-xs">Email</Label>
                  <Input
                    type="email"
                    value={amoForm.email}
                    onChange={(e) => setAmoForm({ ...amoForm, email: e.target.value })}
                    placeholder="nom@domaine.com"
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label className="text-xs">Photo de l&apos;amodiataire</Label>
                  <Input
                    type="file"
                    accept="image/*"
                    onChange={async (e) => {
                      const raw = e.target.files?.[0];
                      setAmoPhotoFile(raw ? await compressImageFileToWebp(raw, { maxDimension: 1024, quality: 0.82 }) : null);
                    }}
                    className="mt-1 h-9 text-xs bg-white"
                  />
                </div>
              </div>
            </div>

            {/* Section 2 : Localisation & Zones */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                Localisation et Zones amodiées
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">Région</Label>
                  <Select
                    value={amoForm.region || undefined}
                    onValueChange={(val) => setAmoForm({ ...amoForm, region: val, departement: "", zoneIds: [] })}
                  >
                    <SelectTrigger className="mt-1 h-9 text-sm bg-white">
                      <SelectValue placeholder="Sélectionner une région" />
                    </SelectTrigger>
                    <SelectContent>
                      {dbRegions.map((r) => (
                        <SelectItem key={r.id ?? r.nom} value={r.nom}>
                          {r.nom}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Département</Label>
                  <Select
                    value={amoForm.departement || undefined}
                    onValueChange={(val) => setAmoForm({ ...amoForm, departement: val, zoneIds: [] })}
                    disabled={!amoForm.region && filteredDbDepartements.length === 0}
                  >
                    <SelectTrigger className="mt-1 h-9 text-sm bg-white">
                      <SelectValue placeholder={amoForm.region ? "Sélectionner un département" : "Choisir d'abord une région"} />
                    </SelectTrigger>
                    <SelectContent>
                      {filteredDbDepartements.map((d) => (
                        <SelectItem key={d.id ?? d.nom} value={d.nom}>
                          {d.nom}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Zones amodiées gérées ({selectedZoneObjects.length} sélectionnée(s))</Label>
                <Select
                  value=""
                  onValueChange={(val) => {
                    const id = Number(val);
                    if (!Number.isFinite(id) || amoForm.zoneIds.includes(id)) return;
                    setAmoForm((prev) => ({ ...prev, zoneIds: [...prev.zoneIds, id] }));
                  }}
                  disabled={filteredZoneOptions.length === 0}
                >
                  <SelectTrigger className="h-9 text-sm bg-white">
                    <SelectValue
                      placeholder={
                        filteredZoneOptions.length === 0
                          ? amoForm.region
                            ? "Aucune zone amodiée disponible pour cette région / département"
                            : "Aucune zone amodiée disponible"
                          : "Choisir une zone amodiée à associer..."
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {filteredZoneOptions.map((z) => (
                      <SelectItem key={z.id} value={String(z.id)}>
                        {z.name} ({z.region || "-"}
                        {z.departement ? ` • ${z.departement}` : ""} •{" "}
                        {Math.round(Number(z.superficieHa) || 0).toLocaleString("fr-FR")} Ha)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {selectedZoneObjects.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {selectedZoneObjects.map((z) => (
                      <Badge
                        key={z.id}
                        variant="secondary"
                        className="bg-emerald-50 text-emerald-800 border border-emerald-200 gap-1.5 pr-1.5 py-0.5 text-xs"
                      >
                        <span>
                          {z.name} ({Math.round(Number(z.superficieHa) || 0).toLocaleString("fr-FR")} Ha)
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setAmoForm((prev) => ({
                              ...prev,
                              zoneIds: prev.zoneIds.filter((id) => id !== z.id),
                            }))
                          }
                          className="rounded-full hover:bg-emerald-200/70 p-0.5 text-emerald-900"
                          title="Retirer cette zone (elle redeviendra disponible dans la liste)"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Section 3 : Compte d'accès Chasse */}
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
              <label className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-emerald-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={amoForm.createAccount}
                  onChange={(e) => setAmoForm({ ...amoForm, createAccount: e.target.checked })}
                  className="rounded border-emerald-400 text-emerald-700"
                />
                Activer un compte de connexion (Domaine Chasse)
              </label>
              <p className="text-[11px] text-emerald-800/90">
                Lié directement au domaine Chasse : activé automatiquement dès qu&apos;un nom d&apos;utilisateur et un mot de passe sont saisis.
              </p>
              {amoForm.createAccount && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <div>
                    <Label className="text-xs">Nom d&apos;utilisateur *</Label>
                    <Input
                      value={amoForm.username}
                      onChange={(e) => setAmoForm({ ...amoForm, username: e.target.value })}
                      placeholder="Min. 3 caractères"
                      autoComplete="off"
                      className="mt-1 h-9 text-sm bg-white"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Mot de passe *</Label>
                    <div className="relative mt-1">
                      <Input
                        type={showAmoPassword ? "text" : "password"}
                        value={amoForm.password}
                        onChange={(e) => setAmoForm({ ...amoForm, password: e.target.value })}
                        placeholder="Min. 6 caractères"
                        autoComplete="new-password"
                        className="h-9 text-sm bg-white pr-9"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAmoPassword((v) => !v)}
                        className="absolute inset-y-0 right-0 px-2.5 flex items-center text-slate-500 hover:text-slate-800"
                        aria-label={showAmoPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                      >
                        {showAmoPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <DialogFooter className="pt-2 gap-2">
            <Button variant="outline" onClick={() => setShowCreateModal(false)}>Annuler</Button>
            <Button onClick={() => createAmoMutation.mutate()} disabled={createAmoMutation.isPending} className="bg-emerald-700 hover:bg-emerald-800">
              {createAmoMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE LICENCE */}
      <Dialog open={showLicenceModal} onOpenChange={setShowLicenceModal}>
        <DialogContent className="w-[95vw] max-w-[520px] max-h-[88vh] overflow-y-auto p-5 rounded-xl">
          <DialogHeader className="pb-1">
            <DialogTitle className="text-lg">Enregistrer et Confirmer une Licence</DialogTitle>
            <DialogDescription className="text-xs">
              Le numéro de licence et les pièces jointes apparaîtront immédiatement sur le dossier de l&apos;amodiataire.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div>
                <Label className="text-xs">N° Licence *</Label>
                <Input value={licenceForm.licenceNumber} onChange={(e) => setLicenceForm({ ...licenceForm, licenceNumber: e.target.value })} placeholder="Ex: 00244 IREF.SL" className="mt-1 h-9 text-sm bg-white" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">Date de délivrance</Label>
                  <Input type="date" value={licenceForm.licenceDate} onChange={(e) => setLicenceForm({ ...licenceForm, licenceDate: e.target.value })} className="mt-1 h-9 text-sm bg-white" />
                </div>
                <div>
                  <Label className="text-xs">Montant (FCFA)</Label>
                  <Input type="number" value={licenceForm.amount} onChange={(e) => setLicenceForm({ ...licenceForm, amount: e.target.value })} className="mt-1 h-9 text-sm bg-white" />
                </div>
              </div>
              <div>
                <Label className="text-xs">N° Quittance Licence</Label>
                <Input value={licenceForm.receiptNumber} onChange={(e) => setLicenceForm({ ...licenceForm, receiptNumber: e.target.value })} placeholder="Ex: 0193190/22 JS du 12 décembre 2025" className="mt-1 h-9 text-sm bg-white" />
              </div>
              <div>
                <Label className="text-xs">Pièces jointes (Licence scannée, quittance...)</Label>
                <Input
                  type="file"
                  multiple
                  onChange={async (e) => {
                    const list = Array.from(e.target.files || []);
                    setLicenceFiles(list.length ? await compressImageFilesToWebp(list, { maxDimension: 1600, quality: 0.82 }) : null);
                  }}
                  className="mt-1 h-9 text-xs bg-white"
                />
              </div>
            </div>
          </div>
          <DialogFooter className="pt-2 gap-2">
            <Button variant="outline" onClick={() => setShowLicenceModal(false)}>Annuler</Button>
            <Button onClick={() => addLicenceMutation.mutate()} disabled={addLicenceMutation.isPending} className="bg-emerald-700 hover:bg-emerald-800">
              {addLicenceMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Confirmer la Licence
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE TAXE AMODIATION */}
      <Dialog open={showAmodiationModal} onOpenChange={setShowAmodiationModal}>
        <DialogContent className="w-[95vw] max-w-[520px] max-h-[88vh] overflow-y-auto p-5 rounded-xl">
          <DialogHeader className="pb-1">
            <DialogTitle className="text-lg">Enregistrer une Taxe d&apos;amodiation</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div>
                <Label className="text-xs">Zone amodiée *</Label>
                <Select
                  value={amoPayForm.zoneId}
                  onValueChange={(val) => {
                    const z = (dashboard?.zones || []).find((item: any) => String(item.id) === val);
                    const ha = z ? Math.round(Number(z.superficieHa) || 0) : 0;
                    setAmoPayForm((prev) => ({
                      ...prev,
                      zoneId: val,
                      superficieHa: ha ? String(ha) : "",
                      amount: ha ? String(ha * 35) : prev.amount,
                    }));
                  }}
                >
                  <SelectTrigger className="mt-1 h-9 text-sm bg-white"><SelectValue placeholder="Choisir la zone" /></SelectTrigger>
                  <SelectContent>
                    {(dashboard?.zones || []).map((z: any) => (
                      <SelectItem key={z.id} value={String(z.id)}>
                        {z.name} ({Math.round(Number(z.superficieHa) || 0).toLocaleString("fr-FR")} Ha)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">Montant (FCFA) *</Label>
                  <Input type="number" value={amoPayForm.amount} onChange={(e) => setAmoPayForm({ ...amoPayForm, amount: e.target.value })} className="mt-1 h-9 text-sm bg-white" />
                </div>
                <div>
                  <Label className="text-xs">Date de paiement</Label>
                  <Input type="date" value={amoPayForm.paidAt} onChange={(e) => setAmoPayForm({ ...amoPayForm, paidAt: e.target.value })} className="mt-1 h-9 text-sm bg-white" />
                </div>
              </div>
              <div>
                <Label className="text-xs">N° Quittance Taxe d&apos;amodiation *</Label>
                <Input value={amoPayForm.receiptNumber} onChange={(e) => setAmoPayForm({ ...amoPayForm, receiptNumber: e.target.value })} placeholder="Ex: 0193191/22 JS du 12 décembre 2025" className="mt-1 h-9 text-sm bg-white" />
              </div>
              <div>
                <Label className="text-xs">Pièces jointes (Quittance scannée...)</Label>
                <Input
                  type="file"
                  multiple
                  onChange={async (e) => {
                    const list = Array.from(e.target.files || []);
                    setAmoPayFiles(list.length ? await compressImageFilesToWebp(list, { maxDimension: 1600, quality: 0.82 }) : null);
                  }}
                  className="mt-1 h-9 text-xs bg-white"
                />
              </div>
            </div>
          </div>
          <DialogFooter className="pt-2 gap-2">
            <Button variant="outline" onClick={() => setShowAmodiationModal(false)}>Annuler</Button>
            <Button onClick={() => addAmodiationMutation.mutate()} disabled={addAmodiationMutation.isPending} className="bg-emerald-700 hover:bg-emerald-800">
              {addAmodiationMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Confirmer le paiement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE PISTEUR (mêmes réglages, validation et cohérence visuelle que Nouvel Amodiataire) */}
      <Dialog open={showPisteurModal} onOpenChange={setShowPisteurModal}>
        <DialogContent className="w-[95vw] max-w-[520px] max-h-[88vh] overflow-y-auto p-5 rounded-xl">
          <DialogHeader className="pb-1">
            <DialogTitle className="text-lg">Ajouter un Pisteur</DialogTitle>
            <DialogDescription className="text-xs">
              Rattachez un pisteur à une zone amodiée avec ses coordonnées et justificatifs.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5 py-1">
            {/* Section 1 : Affectation & Identité */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                Affectation et Identité
              </p>
              <div>
                <Label className="text-xs">Zone amodiée *</Label>
                <Select value={pisteurForm.zoneId} onValueChange={(v) => setPisteurForm({ ...pisteurForm, zoneId: v })}>
                  <SelectTrigger className="mt-1 h-9 text-sm bg-white"><SelectValue placeholder="Sélectionner la zone" /></SelectTrigger>
                  <SelectContent>
                    {(dashboard?.zones || []).map((z: any) => (
                      <SelectItem key={z.id} value={String(z.id)}>{z.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">Prénom *</Label>
                  <Input
                    value={pisteurForm.firstName}
                    onChange={(e) => setPisteurForm({ ...pisteurForm, firstName: e.target.value })}
                    placeholder="Prénom"
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">Nom *</Label>
                  <Input
                    value={pisteurForm.lastName}
                    onChange={(e) => setPisteurForm({ ...pisteurForm, lastName: e.target.value })}
                    placeholder="Nom"
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
              </div>
            </div>

            {/* Section 2 : Contact & Justificatifs */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                Contact et Justificatifs
              </p>
              <div>
                <Label className="text-xs">Téléphone (9 chiffres)</Label>
                <Input
                  type="tel"
                  inputMode="numeric"
                  maxLength={12}
                  placeholder="XX XXX XX XX"
                  value={pisteurForm.phone}
                  onChange={(e) => setPisteurForm({ ...pisteurForm, phone: formatSenegalPhone(e.target.value) })}
                  className="mt-1 h-9 text-sm bg-white"
                />
                {pisteurForm.phone.trim() !== "" && !isValidSenegalPhone(pisteurForm.phone) && (
                  <p className="text-[11px] text-amber-700 mt-0.5">Format attendu : XX XXX XX XX (9 chiffres)</p>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">N° Attestation</Label>
                  <Input
                    value={pisteurForm.attestationNumber}
                    onChange={(e) => setPisteurForm({ ...pisteurForm, attestationNumber: e.target.value })}
                    placeholder="Ex: ATT-2026-001"
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">N° Quittance</Label>
                  <Input
                    value={pisteurForm.receiptNumber}
                    onChange={(e) => setPisteurForm({ ...pisteurForm, receiptNumber: e.target.value })}
                    placeholder="Ex: Q-2026-001"
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
              </div>
            </div>
          </div>
          <DialogFooter className="pt-2 gap-2">
            <Button variant="outline" onClick={() => setShowPisteurModal(false)}>Annuler</Button>
            <Button onClick={() => addPisteurMutation.mutate()} disabled={addPisteurMutation.isPending} className="bg-emerald-700 hover:bg-emerald-800">
              {addPisteurMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE HABITAT */}
      <Dialog open={showHabitatModal} onOpenChange={setShowHabitatModal}>
        <DialogContent className="w-[95vw] max-w-[520px] max-h-[88vh] overflow-y-auto p-5 rounded-xl">
          <DialogHeader className="pb-1">
            <DialogTitle className="text-lg">Déclarer une réalisation (Habitat de la faune)</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div>
                <Label className="text-xs">Zone *</Label>
                <Select value={habitatForm.zoneId} onValueChange={(v) => setHabitatForm({ ...habitatForm, zoneId: v })}>
                  <SelectTrigger className="mt-1 h-9 text-sm bg-white"><SelectValue placeholder="Sélectionner la zone" /></SelectTrigger>
                  <SelectContent>
                    {(dashboard?.zones || []).map((z: any) => (
                      <SelectItem key={z.id} value={String(z.id)}>{z.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">Catégorie *</Label>
                  <Select
                    value={habitatForm.category}
                    onValueChange={(v: any) => {
                      const cat = HABITAT_CATEGORIES.find((c) => c.code === v);
                      setHabitatForm({ ...habitatForm, category: v, activityType: cat?.types[0] || "Autres" });
                    }}
                  >
                    <SelectTrigger className="mt-1 h-9 text-sm bg-white"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {HABITAT_CATEGORIES.map((c) => (
                        <SelectItem key={c.code} value={c.code}>{c.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Type de réalisation *</Label>
                  <Select value={habitatForm.activityType} onValueChange={(v) => setHabitatForm({ ...habitatForm, activityType: v })}>
                    <SelectTrigger className="mt-1 h-9 text-sm bg-white"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(HABITAT_CATEGORIES.find((c) => c.code === habitatForm.category)?.types || []).map((t) => (
                        <SelectItem key={t} value={t}>{t}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div><Label className="text-xs">Valeur en FCFA</Label><Input type="number" value={habitatForm.amountFcfa} onChange={(e) => setHabitatForm({ ...habitatForm, amountFcfa: e.target.value })} className="mt-1 h-9 text-sm bg-white" /></div>
                <div><Label className="text-xs">Date</Label><Input type="date" value={habitatForm.activityDate} onChange={(e) => setHabitatForm({ ...habitatForm, activityDate: e.target.value })} className="mt-1 h-9 text-sm bg-white" /></div>
              </div>
              <div><Label className="text-xs">Description / Observations</Label><Textarea value={habitatForm.description} onChange={(e) => setHabitatForm({ ...habitatForm, description: e.target.value })} className="mt-1 text-sm bg-white" /></div>
              <AmodiataireGeoResourceFields
                value={habitatForm}
                onChange={(patch) => setHabitatForm((prev) => ({ ...prev, ...patch }))}
                requiredCoords={false}
                showResolvedCommune={false}
              />
              <div>
                <Label className="text-xs">Preuves (Photos, factures, PV...)</Label>
                <Input
                  type="file"
                  multiple
                  onChange={async (e) => {
                    const list = Array.from(e.target.files || []);
                    setHabitatFiles(list.length ? await compressImageFilesToWebp(list, { maxDimension: 1400, quality: 0.82 }) : null);
                  }}
                  className="mt-1 h-9 text-xs bg-white"
                />
              </div>
            </div>
          </div>
          <DialogFooter className="pt-2 gap-2">
            <Button variant="outline" onClick={() => setShowHabitatModal(false)}>Annuler</Button>
            <Button onClick={() => addHabitatMutation.mutate()} disabled={addHabitatMutation.isPending} className="bg-emerald-700 hover:bg-emerald-800">
              {addHabitatMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Soumettre
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE SOCIO-ÉCONOMIQUE */}
      <Dialog open={showSocioModal} onOpenChange={setShowSocioModal}>
        <DialogContent className="w-[95vw] max-w-[520px] max-h-[88vh] overflow-y-auto p-5 rounded-xl">
          <DialogHeader className="pb-1">
            <DialogTitle className="text-lg">Déclarer un investissement socio-économique</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">Zone *</Label>
                  <Select value={socioForm.zoneId} onValueChange={(v) => setSocioForm({ ...socioForm, zoneId: v })}>
                    <SelectTrigger className="mt-1 h-9 text-sm bg-white"><SelectValue placeholder="Zone" /></SelectTrigger>
                    <SelectContent>
                      {(dashboard?.zones || []).map((z: any) => (
                        <SelectItem key={z.id} value={String(z.id)}>{z.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Domaine *</Label>
                  <Select value={socioForm.domain} onValueChange={(v) => setSocioForm({ ...socioForm, domain: v })}>
                    <SelectTrigger className="mt-1 h-9 text-sm bg-white"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {SOCIO_DOMAINS.map((d) => (
                        <SelectItem key={d} value={d}>{d}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div><Label className="text-xs">Réalisation *</Label><Input value={socioForm.realisation} onChange={(e) => setSocioForm({ ...socioForm, realisation: e.target.value })} placeholder="Ex: Réhabilitation poste de santé / Forage..." className="mt-1 h-9 text-sm bg-white" /></div>
              <AmodiataireGeoResourceFields
                value={socioForm}
                onChange={(patch) => setSocioForm((prev) => ({ ...prev, ...patch }))}
                requiredCoords={true}
                showResolvedCommune={true}
                onResolvedLocation={(loc) => {
                  setSocioForm((prev) => ({
                    ...prev,
                    commune: loc?.commune || "",
                    village: prev.village || loc?.localite || "",
                  }));
                }}
              />
              <div>
                <Label className="text-xs">Village / Localité</Label>
                <Input
                  value={socioForm.village}
                  onChange={(e) => setSocioForm({ ...socioForm, village: e.target.value })}
                  placeholder="Déduit automatiquement si disponible, ou saisir le village"
                  className="mt-1 h-9 text-sm bg-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div><Label className="text-xs">Valeur en FCFA</Label><Input type="number" value={socioForm.amountFcfa} onChange={(e) => setSocioForm({ ...socioForm, amountFcfa: e.target.value })} className="mt-1 h-9 text-sm bg-white" /></div>
                <div><Label className="text-xs">Date</Label><Input type="date" value={socioForm.investmentDate} onChange={(e) => setSocioForm({ ...socioForm, investmentDate: e.target.value })} className="mt-1 h-9 text-sm bg-white" /></div>
              </div>
              <div>
                <Label className="text-xs">Preuves (Photos, reçus, attestations...)</Label>
                <Input
                  type="file"
                  multiple
                  onChange={async (e) => {
                    const list = Array.from(e.target.files || []);
                    setSocioFiles(list.length ? await compressImageFilesToWebp(list, { maxDimension: 1400, quality: 0.82 }) : null);
                  }}
                  className="mt-1 h-9 text-xs bg-white"
                />
              </div>
            </div>
          </div>
          <DialogFooter className="pt-2 gap-2">
            <Button variant="outline" onClick={() => setShowSocioModal(false)}>Annuler</Button>
            <Button onClick={() => addSocioMutation.mutate()} disabled={addSocioMutation.isPending} className="bg-emerald-700 hover:bg-emerald-800">
              {addSocioMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Soumettre
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE GESTION / CONSULTATION PROFIL AMODIATAIRE (SuperAdmin / Agent) */}
      <Dialog open={showEditProfileModal} onOpenChange={setShowEditProfileModal}>
        <DialogContent className="w-[95vw] max-w-[520px] max-h-[88vh] overflow-y-auto p-5 rounded-xl">
          <DialogHeader className="pb-1">
            <DialogTitle className="text-lg flex items-center gap-2">
              <UserIcon className="h-4 w-4 text-emerald-700" />
              Profil Amodiataire - {editProfileTarget?.name || ""}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Consultez et mettez à jour les informations personnelles et la localisation géographique.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                Identité et Contact
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">Nom / Raison sociale *</Label>
                  <Input
                    value={editProfileForm.name}
                    onChange={(e) => setEditProfileForm({ ...editProfileForm, name: e.target.value })}
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">Société / GIE</Label>
                  <Input
                    value={editProfileForm.companyName}
                    onChange={(e) => setEditProfileForm({ ...editProfileForm, companyName: e.target.value })}
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">Téléphone (9 chiffres)</Label>
                  <Input
                    type="tel"
                    inputMode="numeric"
                    maxLength={12}
                    placeholder="XX XXX XX XX"
                    value={editProfileForm.phone}
                    onChange={(e) =>
                      setEditProfileForm({ ...editProfileForm, phone: formatSenegalPhone(e.target.value) })
                    }
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">Email</Label>
                  <Input
                    type="email"
                    value={editProfileForm.email}
                    onChange={(e) => setEditProfileForm({ ...editProfileForm, email: e.target.value })}
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label className="text-xs">N° Pièce d&apos;identité / NINEA</Label>
                  <Input
                    value={editProfileForm.idNumber}
                    onChange={(e) => setEditProfileForm({ ...editProfileForm, idNumber: e.target.value })}
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                Localisation (Région et Département)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">Région</Label>
                  <Select
                    value={editProfileForm.region || "__none__"}
                    onValueChange={(v) =>
                      setEditProfileForm({
                        ...editProfileForm,
                        region: v === "__none__" ? "" : v,
                        departement: "",
                      })
                    }
                  >
                    <SelectTrigger className="mt-1 h-9 text-sm bg-white">
                      <SelectValue placeholder="Sélectionner une région" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Non définie</SelectItem>
                      {(locationsData?.regions || []).map((r) => (
                        <SelectItem key={r.nom} value={r.nom}>
                          {r.nom}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Département</Label>
                  <Select
                    value={editProfileForm.departement || "__none__"}
                    onValueChange={(v) =>
                      setEditProfileForm({
                        ...editProfileForm,
                        departement: v === "__none__" ? "" : v,
                      })
                    }
                    disabled={!editProfileForm.region}
                  >
                    <SelectTrigger className="mt-1 h-9 text-sm bg-white">
                      <SelectValue placeholder="Choisir un département" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Non défini</SelectItem>
                      {(locationsData?.departements || [])
                        .filter(
                          (d) =>
                            !editProfileForm.region ||
                            normalizeGeoKey(d.regionNom || "") === normalizeGeoKey(editProfileForm.region)
                        )
                        .map((d) => (
                          <SelectItem key={`${d.regionNom || ""}-${d.nom}`} value={d.nom}>
                            {d.nom}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <Label className="text-xs">Adresse</Label>
                  <Input
                    value={editProfileForm.address}
                    onChange={(e) => setEditProfileForm({ ...editProfileForm, address: e.target.value })}
                    className="mt-1 h-9 text-sm bg-white"
                  />
                </div>
              </div>
              <div>
                <Label className="text-xs">Notes</Label>
                <Textarea
                  rows={2}
                  value={editProfileForm.notes}
                  onChange={(e) => setEditProfileForm({ ...editProfileForm, notes: e.target.value })}
                  className="mt-1 text-sm bg-white"
                />
              </div>
            </div>

            {/* Zones amodiées associées (avec dissociation réservée aux Admin & Agents régionaux) */}
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-900">
                Zones amodiées associées ({editProfileZones.length})
              </p>
              {editProfileZones.length === 0 ? (
                <p className="text-xs text-slate-500">Aucune zone amodiée associée à cet amodiataire.</p>
              ) : (
                <div className="space-y-1.5">
                  {editProfileZones.map((z) => (
                    <div
                      key={z.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-emerald-200/80 bg-white px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 truncate">{z.name}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {z.region || "-"}{z.departement ? ` • ${z.departement}` : ""} • {Math.round(Number(z.superficieHa) || 0).toLocaleString("fr-FR")} Ha
                        </p>
                      </div>
                      {canDissociateZones && editProfileTarget?.id && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={dissociateZoneMutation.isPending}
                          onClick={() => {
                            setConfirmDissociateTarget({
                              amoId: editProfileTarget.id,
                              amoName: editProfileTarget.name,
                              zoneId: Number(z.id),
                              zoneName: z.name,
                            });
                          }}
                          className="h-7 px-2 text-xs border-red-200 text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                        >
                          <Unlink className="h-3 w-3 mr-1 shrink-0" />
                          Dissocier
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <DialogFooter className="pt-2 gap-2">
            <Button variant="outline" onClick={() => setShowEditProfileModal(false)}>
              Annuler
            </Button>
            <Button
              onClick={() => updateAmoProfileMutation.mutate()}
              disabled={updateAmoProfileMutation.isPending}
              className="bg-emerald-700 hover:bg-emerald-800"
            >
              {updateAmoProfileMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE DE CONFIRMATION SCODI : DISSOCIATION DE ZONE AMODIÉE */}
      <Dialog
        open={Boolean(confirmDissociateTarget)}
        onOpenChange={(open) => {
          if (!open && !dissociateZoneMutation.isPending) setConfirmDissociateTarget(null);
        }}
      >
        <DialogContent className="w-[92vw] max-w-md rounded-xl p-5">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-red-100 text-red-700 shrink-0">
                <Unlink className="h-4 w-4" />
              </span>
              Confirmer la dissociation
            </DialogTitle>
            <DialogDescription className="text-sm text-slate-600 pt-1">
              Voulez-vous vraiment dissocier la zone{" "}
              <strong className="text-slate-900">{confirmDissociateTarget?.zoneName}</strong> de{" "}
              <strong className="text-slate-900">{confirmDissociateTarget?.amoName}</strong> ?
              La zone redeviendra immédiatement disponible pour une nouvelle attribution.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="pt-3 gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={dissociateZoneMutation.isPending}
              onClick={() => setConfirmDissociateTarget(null)}
              className="whitespace-nowrap shrink-0"
            >
              Annuler
            </Button>
            <Button
              type="button"
              disabled={dissociateZoneMutation.isPending}
              onClick={() => {
                if (!confirmDissociateTarget) return;
                dissociateZoneMutation.mutate({
                  amoId: confirmDissociateTarget.amoId,
                  zoneId: confirmDissociateTarget.zoneId,
                });
              }}
              className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap shrink-0"
            >
              {dissociateZoneMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Dissocier
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE DE CONFIRMATION SCODI : SUPPRESSION D'UN AMODIATAIRE */}
      <Dialog
        open={Boolean(confirmDeleteAmoTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteAmodiataireMutation.isPending) setConfirmDeleteAmoTarget(null);
        }}
      >
        <DialogContent className="w-[92vw] max-w-md rounded-xl p-5">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-red-100 text-red-700 shrink-0">
                <Trash2 className="h-4 w-4" />
              </span>
              Supprimer l&apos;amodiataire
            </DialogTitle>
            <DialogDescription className="text-sm text-slate-600 pt-1 space-y-1.5">
              <span className="block">
                Voulez-vous vraiment supprimer définitivement{" "}
                <strong className="text-slate-900">{confirmDeleteAmoTarget?.name}</strong> ?
              </span>
              {confirmDeleteAmoTarget && confirmDeleteAmoTarget.zonesCount > 0 && (
                <span className="block text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5 text-xs">
                  {confirmDeleteAmoTarget.zonesCount} zone(s) amodiée(s) associée(s) seront automatiquement dissociées et redeviendront disponibles.
                </span>
              )}
              {confirmDeleteAmoTarget?.hasAccount && (
                <span className="block text-xs text-red-700">
                  Le compte de connexion associé à cet amodiataire sera également supprimé. Cette action est irréversible.
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="pt-3 gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={deleteAmodiataireMutation.isPending}
              onClick={() => setConfirmDeleteAmoTarget(null)}
              className="whitespace-nowrap shrink-0"
            >
              Annuler
            </Button>
            <Button
              type="button"
              disabled={deleteAmodiataireMutation.isPending}
              onClick={() => {
                if (!confirmDeleteAmoTarget) return;
                deleteAmodiataireMutation.mutate(confirmDeleteAmoTarget.id);
              }}
              className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap shrink-0"
            >
              {deleteAmodiataireMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Supprimer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE ENVOI SMS / NOTIFICATION À L'AMODIATAIRE */}
      <Dialog open={showSmsModal} onOpenChange={setShowSmsModal}>
        <DialogContent className="w-[95vw] max-w-[480px] p-5 rounded-xl">
          <DialogHeader className="pb-1">
            <DialogTitle className="text-lg flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-blue-600" />
              Envoyer un SMS / Notification
            </DialogTitle>
            <DialogDescription className="text-xs">
              Destinataire : <strong>{smsTargetAmo?.name || "Amodiataire"}</strong>
              {smsTargetAmo?.username ? ` (@${smsTargetAmo.username})` : ""}
              {smsTargetAmo?.phone ? ` • ${smsTargetAmo.phone}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div>
              <Label className="text-xs">Objet</Label>
              <Input
                value={smsSubject}
                onChange={(e) => setSmsSubject(e.target.value)}
                placeholder="Objet de la notification"
                className="mt-1 h-9 text-sm"
              />
            </div>
            <div>
              <Label className="text-xs">Message / Alerte SMS *</Label>
              <Textarea
                rows={4}
                value={smsContent}
                onChange={(e) => setSmsContent(e.target.value)}
                placeholder="Saisissez le message ou la notification à envoyer à cet amodiataire..."
                className="mt-1 text-sm"
              />
            </div>
          </div>
          <DialogFooter className="pt-2 gap-2">
            <Button variant="outline" onClick={() => setShowSmsModal(false)}>
              Annuler
            </Button>
            <Button
              onClick={() => sendAmoSmsMutation.mutate()}
              disabled={sendAmoSmsMutation.isPending || !smsContent.trim()}
              className="bg-blue-600 hover:bg-blue-700 text-white gap-1.5"
            >
              {sendAmoSmsMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              Envoyer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </div>
      </div>
    </main>
  );
}
