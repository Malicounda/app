import ResponsivePage from "@/components/layout/ResponsivePage";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { exportMultiSheetXlsx, type ExcelSheetData } from "@/utils/export";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Award,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Crosshair,
  Download,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  HeartHandshake,
  Landmark,
  Loader2,
  MapPin,
  Paperclip,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Trees,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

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

function AttachmentLinks({ items }: { items?: AttachmentItem[] }) {
  if (!items || items.length === 0) {
    return <span className="text-xs text-slate-400">Aucune pièce</span>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((att, idx) => (
        <a
          key={`${att.url}-${idx}`}
          href={att.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 transition-colors"
          title={att.name}
        >
          <Paperclip className="h-3 w-3 shrink-0" />
          <span className="max-w-[140px] truncate">{att.name || "Pièce jointe"}</span>
          <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
        </a>
      ))}
    </div>
  );
}

export default function AmodiatairesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const isAmodiataireUser = String(user?.role || "").toLowerCase() === "amodiataire";
  const isAgentOrAdmin =
    !isAmodiataireUser &&
    (Boolean((user as any)?.isSuperAdmin) ||
      ["admin", "agent", "sub-agent", "brigade", "triage", "poste-control", "sous-secteur"].includes(
        String(user?.role || "").toLowerCase()
      ));

  const [search, setSearch] = useState("");
  const [regionFilter, setRegionFilter] = useState("toutes");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("profil");

  // Modales
  const [showCreateModal, setShowCreateModal] = useState(false);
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
  const [licenceFiles, setLicenceFiles] = useState<FileList | null>(null);

  const [amoPayForm, setAmoPayForm] = useState({
    zoneId: "",
    superficieHa: "",
    amount: "",
    receiptNumber: "",
    paidAt: new Date().toISOString().slice(0, 10),
    campagneLabel: "Campagne 2025-2026",
    notes: "",
  });
  const [amoPayFiles, setAmoPayFiles] = useState<FileList | null>(null);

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
  });
  const [habitatFiles, setHabitatFiles] = useState<FileList | null>(null);

  const [socioForm, setSocioForm] = useState({
    zoneId: "",
    commune: "",
    village: "",
    domain: "Santé",
    realisation: "",
    amountFcfa: "",
    investmentDate: new Date().toISOString().slice(0, 10),
    observations: "",
  });
  const [socioFiles, setSocioFiles] = useState<FileList | null>(null);

  useEffect(() => {
    document.title = isAmodiataireUser
      ? "Mon Espace Amodiataire | SCoDiPP"
      : "Amodiataires & Zones Amodiées | SCoDiPP";
  }, [isAmodiataireUser]);

  // Si amodiataire connecté, charger son profil
  const { data: myAmodiataire } = useQuery<AmodiataireSummary>({
    queryKey: ["/api/amodiataires/me"],
    queryFn: async () => {
      const res = await fetch("/api/amodiataires/me", { credentials: "include" });
      if (!res.ok) throw new Error("Impossible de charger votre profil amodiataire");
      return res.json();
    },
    enabled: isAmodiataireUser,
  });

  // Liste des amodiataires (agents/admin)
  const { data: amodiataires = [], isLoading: loadingList } = useQuery<AmodiataireSummary[]>({
    queryKey: ["/api/amodiataires"],
    queryFn: async () => {
      const res = await fetch("/api/amodiataires", { credentials: "include" });
      if (!res.ok) throw new Error("Erreur chargement amodiataires");
      return res.json();
    },
    enabled: !isAmodiataireUser,
  });

  // Zones amodiées disponibles (pour liaison lors création/édition)
  const { data: zoneOptions = [] } = useQuery<AmodiataireZone[]>({
    queryKey: ["/api/amodiataires/zones-options"],
    queryFn: async () => {
      const res = await fetch("/api/amodiataires/zones-options", { credentials: "include" });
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
      const res = await fetch("/api/amodiataires/locations", { credentials: "include" });
      if (!res.ok) return { regions: [], departements: [] };
      return res.json();
    },
    enabled: isAgentOrAdmin,
  });

  const dbRegions = locationsData?.regions || [];
  const filteredDbDepartements = useMemo(() => {
    const deps = locationsData?.departements || [];
    if (!amoForm.region) return deps;
    const norm = (s: string) =>
      s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const targetReg = norm(amoForm.region);
    const matched = deps.filter((d) => norm(d.regionNom || "") === targetReg);
    return matched.length > 0 ? matched : deps;
  }, [locationsData, amoForm.region]);

  const filteredZoneOptions = useMemo(() => {
    const norm = (s: string) =>
      s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    return zoneOptions.filter((z: any) => {
      // Exclure toute zone déjà attribuée à un responsable en base
      if (z.amodiataireId || (z.responsibleName && String(z.responsibleName).trim() !== "")) {
        return false;
      }
      // Exclure toute zone déjà choisie dans le formulaire (retirée de la liste déroulante)
      if (amoForm.zoneIds.includes(Number(z.id))) {
        return false;
      }
      if (amoForm.region && z.region && norm(z.region) !== norm(amoForm.region)) {
        return false;
      }
      if (amoForm.departement && z.departement && norm(z.departement) !== norm(amoForm.departement)) {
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
      const res = await fetch(`/api/amodiataires/${effectiveSelectedId}/dashboard`, {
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
      if (a.region) s.add(a.region);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b, "fr"));
  }, [amodiataires]);

  const filteredAmodiataires = useMemo(() => {
    const q = search.trim().toLowerCase();
    return amodiataires.filter((a) => {
      if (regionFilter !== "toutes" && (a.region || "").toLowerCase() !== regionFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      const zonesNames = (a.zones || []).map((z) => z.name.toLowerCase()).join(" ");
      return (
        a.name.toLowerCase().includes(q) ||
        (a.companyName || "").toLowerCase().includes(q) ||
        (a.region || "").toLowerCase().includes(q) ||
        (a.departement || "").toLowerCase().includes(q) ||
        (a.latestLicence?.licenceNumber || "").toLowerCase().includes(q) ||
        zonesNames.includes(q)
      );
    });
  }, [amodiataires, search, regionFilter]);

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
      const fd = new FormData();
      Object.entries(amoForm).forEach(([k, v]) => {
        if (k === "zoneIds") fd.append("zoneIds", JSON.stringify(v));
        else fd.append(k, String(v));
      });
      if (amoPhotoFile) fd.append("photo", amoPhotoFile);
      const res = await fetch("/api/amodiataires", {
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
      toast({ title: "Amodiataire créé", description: `${created.name} a été enregistré.` });
      setShowCreateModal(false);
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
      const res = await fetch(`/api/amodiataires/${effectiveSelectedId}/licences`, {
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
      const res = await fetch(`/api/amodiataires/${effectiveSelectedId}/amodiation-payments`, {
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
      const res = await fetch(`/api/amodiataires/${effectiveSelectedId}/pisteurs`, {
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
      const res = await fetch(`/api/amodiataires/${effectiveSelectedId}/habitat`, {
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
      invalidateAll();
    },
    onError: (err: Error) => {
      toast({ title: "Erreur", description: err.message, variant: "destructive" });
    },
  });

  const addSocioMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveSelectedId) throw new Error("Aucun amodiataire sélectionné");
      const fd = new FormData();
      Object.entries(socioForm).forEach(([k, v]) => fd.append(k, String(v)));
      if (socioFiles) {
        Array.from(socioFiles).forEach((f) => fd.append("files", f));
      }
      const res = await fetch(`/api/amodiataires/${effectiveSelectedId}/socio`, {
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
      const res = await fetch(`/api/amodiataires/${kind}/${id}/review`, {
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
              `${m.zoneName || ""}${m.description ? ` — ${m.description}` : ""}`,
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

  return (
    <ResponsivePage className="p-4 sm:p-6 space-y-5 max-w-7xl mx-auto">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <Award className="h-6 w-6 text-emerald-700" />
            {isAmodiataireUser ? "Mon Espace Amodiataire" : "Amodiataires & Zones Amodiées"}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {isAmodiataireUser
              ? "Consultez votre licence officielle, vos quittances, vos chasseurs accueillis, vos KPI et soumettez vos réalisations."
              : "Gestion complète des amodiataires, licences, taxes d'amodiation, chasseurs accueillis, KPI et preuves d'actions."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleExportDroitsExploitation} className="gap-1.5">
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
            Export Droits d&apos;Exploitation
          </Button>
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

      {/* Sélecteur d'amodiataire (Agents / Admin) */}
      {!isAmodiataireUser && (
        <Card className="border-slate-200">
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Rechercher un amodiataire, une zone amodiée, un N° de licence..."
                  className="pl-9"
                />
              </div>
              <Select value={regionFilter} onValueChange={setRegionFilter}>
                <SelectTrigger className="w-full sm:w-56">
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
            </div>

            {loadingList ? (
              <div className="py-6 flex items-center justify-center text-slate-500 gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Chargement des amodiataires...
              </div>
            ) : filteredAmodiataires.length === 0 ? (
              <div className="py-6 text-center text-sm text-slate-500">
                Aucun amodiataire trouvé. Cliquez sur « Nouvel Amodiataire » ou associez un responsable à une zone amodiée.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 max-h-64 overflow-y-auto subtle-scrollbar pr-1">
                {filteredAmodiataires.map((amo) => {
                  const isSel = Number(amo.id) === Number(effectiveSelectedId);
                  return (
                    <button
                      key={amo.id}
                      type="button"
                      onClick={() => setSelectedId(amo.id)}
                      className={`text-left rounded-xl border p-3 transition-all flex items-start gap-3 ${
                        isSel
                          ? "border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-500"
                          : "border-slate-200 bg-white hover:border-emerald-300"
                      }`}
                    >
                      <Avatar className="h-11 w-11 shrink-0 border border-slate-200">
                        <AvatarImage src={amo.photo || undefined} alt={amo.name} />
                        <AvatarFallback className="bg-emerald-100 text-emerald-800 font-semibold">
                          {amo.name.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-slate-900 truncate">{amo.name}</span>
                          {amo.pendingValidationsCount > 0 && (
                            <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-[10px] px-1.5">
                              {amo.pendingValidationsCount} à valider
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 truncate">
                          {(amo.zones || []).map((z) => z.name).join(", ") || "Aucune zone liée"}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          {amo.latestLicence ? (
                            <Badge variant="outline" className="bg-white text-emerald-700 border-emerald-300">
                              Lic. {amo.latestLicence.licenceNumber}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-slate-500">
                              Licence non enregistrée
                            </Badge>
                          )}
                          <span className="text-slate-500">
                            {amo.totalSuperficieHa.toLocaleString("fr-FR")} Ha
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Espace détaillé (6 onglets) */}
      {loadingDashboard && effectiveSelectedId ? (
        <div className="py-12 flex items-center justify-center gap-2 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-emerald-700" />
          Chargement du tableau de bord de l&apos;amodiataire...
        </div>
      ) : dashboard && selectedAmo ? (
        <div className="space-y-4">
          {/* Carte d'identité + N° Licence bien visible */}
          <Card className="border-emerald-200 bg-gradient-to-r from-emerald-50/80 via-white to-white shadow-sm">
            <CardContent className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <Avatar className="h-16 w-16 border-2 border-emerald-600 shadow-sm shrink-0">
                  <AvatarImage src={selectedAmo.photo || undefined} alt={selectedAmo.name} />
                  <AvatarFallback className="bg-emerald-700 text-white text-lg font-bold">
                    {selectedAmo.name.slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-bold text-slate-900">{selectedAmo.name}</h2>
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

              {/* Encart Licence officielle sur le tableau de bord */}
              <div className="rounded-xl border border-emerald-300 bg-white p-3.5 shadow-sm min-w-[260px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-emerald-800 flex items-center gap-1.5">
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
                  <div className="mt-1.5 space-y-1">
                    <div className="text-base font-bold text-slate-900">
                      N° {latestConfirmedLicence.licenceNumber}
                    </div>
                    <div className="text-xs text-slate-500">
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

          {/* Onglets */}
          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
            <TabsList className="flex flex-wrap h-auto gap-1 bg-slate-100 p-1 rounded-xl">
              <TabsTrigger value="profil" className="gap-1.5 text-xs sm:text-sm">
                <Building2 className="h-4 w-4" />
                Profil & Zones
              </TabsTrigger>
              <TabsTrigger value="droits" className="gap-1.5 text-xs sm:text-sm">
                <FileCheck2 className="h-4 w-4" />
                Droits & Quittances
              </TabsTrigger>
              <TabsTrigger value="equipe" className="gap-1.5 text-xs sm:text-sm">
                <Users className="h-4 w-4" />
                Guides, Pisteurs & Chasseurs
              </TabsTrigger>
              <TabsTrigger value="kpi" className="gap-1.5 text-xs sm:text-sm">
                <BarChart3 className="h-4 w-4" />
                KPI Zone & Prélèvements
              </TabsTrigger>
              <TabsTrigger value="habitat" className="gap-1.5 text-xs sm:text-sm">
                <Trees className="h-4 w-4" />
                Habitat de la Faune
              </TabsTrigger>
              <TabsTrigger value="socio" className="gap-1.5 text-xs sm:text-sm">
                <HeartHandshake className="h-4 w-4" />
                Investissements Socio-Éco
              </TabsTrigger>
            </TabsList>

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
                        <TableHead>Commune</TableHead>
                        <TableHead className="text-right">Superficie (Ha)</TableHead>
                        <TableHead>Statut</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(dashboard.zones || []).length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={6} className="text-center text-slate-500 py-6">
                            Aucune zone amodiée rattachée pour le moment.
                          </TableCell>
                        </TableRow>
                      ) : (
                        dashboard.zones.map((z: AmodiataireZone) => (
                          <TableRow key={z.id}>
                            <TableCell className="font-semibold">{z.name}</TableCell>
                            <TableCell>{z.region || "—"}</TableCell>
                            <TableCell>{z.departement || "—"}</TableCell>
                            <TableCell>{z.commune || "—"}</TableCell>
                            <TableCell className="text-right font-mono">
                              {Math.round(Number(z.superficieHa) || 0).toLocaleString("fr-FR")} Ha
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{z.status || "active"}</Badge>
                            </TableCell>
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
                          <TableHead>N° Licence & Date</TableHead>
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
                                  {lic.licenceDate || "—"} • par {lic.confirmedByName || "Agent"}
                                </div>
                              </TableCell>
                              <TableCell className="text-xs">{lic.receiptNumber || "—"}</TableCell>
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
                                  {p.paidAt || "—"}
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
                              <TableCell className="text-xs">{g.zoneName || g.departement || "—"}</TableCell>
                              <TableCell className="text-xs">{g.phone || "—"}</TableCell>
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
                              <TableCell className="text-xs">{p.zoneName || "—"}</TableCell>
                              <TableCell className="text-xs">
                                {p.attestationNumber || "—"}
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
                                <div className="text-slate-500 mt-0.5">{h.nationality || h.pays || "—"}</div>
                              </TableCell>
                              <TableCell className="text-xs">{h.guideName || "—"}</TableCell>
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
                                  : "—"}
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
                  <CardContent className="p-4">
                    <div className="text-xs text-slate-500">Chasseurs accueillis</div>
                    <div className="text-2xl font-bold text-slate-900 mt-1">{kpis?.totalHuntersHosted || 0}</div>
                    <div className="text-xs text-slate-500 mt-1">{kpis?.totalGuides || 0} guides • {kpis?.totalPisteurs || 0} pisteurs</div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <div className="text-xs text-slate-500">Permis touristes / zone</div>
                    <div className="text-2xl font-bold text-emerald-700 mt-1">{kpis?.touristMatrix?.totalGeneral || 0}</div>
                    <div className="text-xs text-slate-500 mt-1">{kpis?.totalPermits || 0} permis au total</div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <div className="text-xs text-slate-500">Espèces prélevées</div>
                    <div className="text-2xl font-bold text-amber-700 mt-1">{kpis?.totalPiecesHarvested || 0}</div>
                    <div className="text-xs text-slate-500 mt-1">{kpis?.speciesHarvested?.length || 0} espèce(s)</div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <div className="text-xs text-slate-500">Recettes totales générées</div>
                    <div className="text-xl font-bold text-purple-800 mt-1">{fmtFcfa(kpis?.revenues?.totalRevenue)}</div>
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
                    <Button size="sm" variant="outline" onClick={handleExportHabitatExcel} className="gap-1.5">
                      <Download className="h-4 w-4" />
                      Export Fiche Habitat
                    </Button>
                    <Button
                      size="sm"
                      className="bg-emerald-700 hover:bg-emerald-800 gap-1.5"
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
                            RAS — Aucune activité déclarée pour le moment.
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
                            <TableCell className="text-xs">{act.zoneName || "—"}</TableCell>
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
                    <Button size="sm" variant="outline" onClick={handleExportSocioExcel} className="gap-1.5">
                      <Download className="h-4 w-4" />
                      Export Fiche Socio-Éco
                    </Button>
                    <Button
                      size="sm"
                      className="bg-emerald-700 hover:bg-emerald-800 gap-1.5"
                      onClick={() => {
                        setSocioForm((prev) => ({
                          ...prev,
                          zoneId: String(dashboard.zones?.[0]?.id || ""),
                          commune: dashboard.zones?.[0]?.commune || "",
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
                        <TableHead>Domaine & Réalisation</TableHead>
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
                            RAS — Aucun investissement socio-économique déclaré.
                          </TableCell>
                        </TableRow>
                      ) : (
                        dashboard.socioInvestments.map((inv: any) => (
                          <TableRow key={inv.id}>
                            <TableCell>
                              <Badge variant="outline" className="mr-1.5">{inv.domain}</Badge>
                              <span className="font-medium">{inv.realisation}</span>
                            </TableCell>
                            <TableCell className="text-xs">
                              {inv.commune || "—"}
                              {inv.village ? ` / ${inv.village}` : ""}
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
          </Tabs>
        </div>
      ) : null}

      {/* MODALE CRÉATION AMODIATAIRE */}
      <Dialog open={showCreateModal} onOpenChange={setShowCreateModal}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Nouvel Amodiataire</DialogTitle>
            <DialogDescription>
              Créez la fiche de l&apos;amodiataire, associez-lui une ou plusieurs zones amodiées et optionnellement son compte de connexion.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <div>
              <Label>Nom / Raison sociale *</Label>
              <Input value={amoForm.name} onChange={(e) => setAmoForm({ ...amoForm, name: e.target.value })} placeholder="Ex: RENE BANCAL ou GIE KOLERE" />
            </div>
            <div>
              <Label>Société / GIE (optionnel)</Label>
              <Input value={amoForm.companyName} onChange={(e) => setAmoForm({ ...amoForm, companyName: e.target.value })} />
            </div>
            <div>
              <Label>Téléphone</Label>
              <Input value={amoForm.phone} onChange={(e) => setAmoForm({ ...amoForm, phone: e.target.value })} />
            </div>
            <div>
              <Label>Email</Label>
              <Input value={amoForm.email} onChange={(e) => setAmoForm({ ...amoForm, email: e.target.value })} />
            </div>
            <div>
              <Label>Région</Label>
              <Select
                value={amoForm.region || undefined}
                onValueChange={(val) => setAmoForm({ ...amoForm, region: val, departement: "", zoneIds: [] })}
              >
                <SelectTrigger>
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
              <Label>Département</Label>
              <Select
                value={amoForm.departement || undefined}
                onValueChange={(val) => setAmoForm({ ...amoForm, departement: val, zoneIds: [] })}
                disabled={!amoForm.region && filteredDbDepartements.length === 0}
              >
                <SelectTrigger>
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
            <div className="sm:col-span-2">
              <Label>Photo de l&apos;amodiataire</Label>
              <Input type="file" accept="image/*" onChange={(e) => setAmoPhotoFile(e.target.files?.[0] || null)} />
            </div>
            <div className="sm:col-span-2 space-y-2">
              <Label>Zones amodiées gérées ({selectedZoneObjects.length} sélectionnée(s))</Label>
              <Select
                value=""
                onValueChange={(val) => {
                  const id = Number(val);
                  if (!Number.isFinite(id) || amoForm.zoneIds.includes(id)) return;
                  setAmoForm((prev) => ({ ...prev, zoneIds: [...prev.zoneIds, id] }));
                }}
                disabled={filteredZoneOptions.length === 0}
              >
                <SelectTrigger>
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
                      {z.name} ({z.region || "—"}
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
                      className="bg-emerald-50 text-emerald-800 border border-emerald-200 gap-1.5 pr-1.5 py-1"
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

            <div className="sm:col-span-2 border-t pt-3">
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={amoForm.createAccount}
                  onChange={(e) => setAmoForm({ ...amoForm, createAccount: e.target.checked })}
                />
                Créer un compte de connexion dédié pour cet amodiataire
              </label>
              {amoForm.createAccount && (
                <div className="grid grid-cols-2 gap-3 mt-2">
                  <div>
                    <Label>Nom d&apos;utilisateur *</Label>
                    <Input value={amoForm.username} onChange={(e) => setAmoForm({ ...amoForm, username: e.target.value })} />
                  </div>
                  <div>
                    <Label>Mot de passe *</Label>
                    <Input type="password" value={amoForm.password} onChange={(e) => setAmoForm({ ...amoForm, password: e.target.value })} />
                  </div>
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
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
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enregistrer &amp; Confirmer une Licence</DialogTitle>
            <DialogDescription>
              Le numéro de licence et les pièces jointes apparaîtront immédiatement sur le tableau de bord de l&apos;amodiataire.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>N° Licence *</Label>
              <Input value={licenceForm.licenceNumber} onChange={(e) => setLicenceForm({ ...licenceForm, licenceNumber: e.target.value })} placeholder="Ex: 00244 IREF.SL" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Date de délivrance</Label>
                <Input type="date" value={licenceForm.licenceDate} onChange={(e) => setLicenceForm({ ...licenceForm, licenceDate: e.target.value })} />
              </div>
              <div>
                <Label>Montant (FCFA)</Label>
                <Input type="number" value={licenceForm.amount} onChange={(e) => setLicenceForm({ ...licenceForm, amount: e.target.value })} />
              </div>
            </div>
            <div>
              <Label>N° Quittance Licence</Label>
              <Input value={licenceForm.receiptNumber} onChange={(e) => setLicenceForm({ ...licenceForm, receiptNumber: e.target.value })} placeholder="Ex: 0193190/22 JS du 12 décembre 2025" />
            </div>
            <div>
              <Label>Pièces jointes (Licence scannée, quittance...)</Label>
              <Input type="file" multiple onChange={(e) => setLicenceFiles(e.target.files)} />
            </div>
          </div>
          <DialogFooter>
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
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enregistrer une Taxe d&apos;amodiation</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>Zone amodiée *</Label>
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
                <SelectTrigger><SelectValue placeholder="Choisir la zone" /></SelectTrigger>
                <SelectContent>
                  {(dashboard?.zones || []).map((z: any) => (
                    <SelectItem key={z.id} value={String(z.id)}>
                      {z.name} ({Math.round(Number(z.superficieHa) || 0).toLocaleString("fr-FR")} Ha)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Montant (FCFA) *</Label>
                <Input type="number" value={amoPayForm.amount} onChange={(e) => setAmoPayForm({ ...amoPayForm, amount: e.target.value })} />
              </div>
              <div>
                <Label>Date de paiement</Label>
                <Input type="date" value={amoPayForm.paidAt} onChange={(e) => setAmoPayForm({ ...amoPayForm, paidAt: e.target.value })} />
              </div>
            </div>
            <div>
              <Label>N° Quittance Taxe d&apos;amodiation *</Label>
              <Input value={amoPayForm.receiptNumber} onChange={(e) => setAmoPayForm({ ...amoPayForm, receiptNumber: e.target.value })} placeholder="Ex: 0193191/22 JS du 12 décembre 2025" />
            </div>
            <div>
              <Label>Pièces jointes (Quittance scannée...)</Label>
              <Input type="file" multiple onChange={(e) => setAmoPayFiles(e.target.files)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAmodiationModal(false)}>Annuler</Button>
            <Button onClick={() => addAmodiationMutation.mutate()} disabled={addAmodiationMutation.isPending} className="bg-emerald-700 hover:bg-emerald-800">
              {addAmodiationMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Confirmer le paiement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE PISTEUR */}
      <Dialog open={showPisteurModal} onOpenChange={setShowPisteurModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ajouter un Pisteur</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>Zone *</Label>
              <Select value={pisteurForm.zoneId} onValueChange={(v) => setPisteurForm({ ...pisteurForm, zoneId: v })}>
                <SelectTrigger><SelectValue placeholder="Sélectionner la zone" /></SelectTrigger>
                <SelectContent>
                  {(dashboard?.zones || []).map((z: any) => (
                    <SelectItem key={z.id} value={String(z.id)}>{z.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Prénom *</Label><Input value={pisteurForm.firstName} onChange={(e) => setPisteurForm({ ...pisteurForm, firstName: e.target.value })} /></div>
              <div><Label>Nom *</Label><Input value={pisteurForm.lastName} onChange={(e) => setPisteurForm({ ...pisteurForm, lastName: e.target.value })} /></div>
            </div>
            <div><Label>Téléphone</Label><Input value={pisteurForm.phone} onChange={(e) => setPisteurForm({ ...pisteurForm, phone: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>N° Attestation</Label><Input value={pisteurForm.attestationNumber} onChange={(e) => setPisteurForm({ ...pisteurForm, attestationNumber: e.target.value })} /></div>
              <div><Label>N° Quittance</Label><Input value={pisteurForm.receiptNumber} onChange={(e) => setPisteurForm({ ...pisteurForm, receiptNumber: e.target.value })} /></div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowPisteurModal(false)}>Annuler</Button>
            <Button onClick={() => addPisteurMutation.mutate()} disabled={addPisteurMutation.isPending} className="bg-emerald-700 hover:bg-emerald-800">
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE HABITAT */}
      <Dialog open={showHabitatModal} onOpenChange={setShowHabitatModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Déclarer une réalisation (Habitat de la faune)</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>Zone *</Label>
              <Select value={habitatForm.zoneId} onValueChange={(v) => setHabitatForm({ ...habitatForm, zoneId: v })}>
                <SelectTrigger><SelectValue placeholder="Sélectionner la zone" /></SelectTrigger>
                <SelectContent>
                  {(dashboard?.zones || []).map((z: any) => (
                    <SelectItem key={z.id} value={String(z.id)}>{z.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Catégorie *</Label>
                <Select
                  value={habitatForm.category}
                  onValueChange={(v: any) => {
                    const cat = HABITAT_CATEGORIES.find((c) => c.code === v);
                    setHabitatForm({ ...habitatForm, category: v, activityType: cat?.types[0] || "Autres" });
                  }}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {HABITAT_CATEGORIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>{c.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Type de réalisation *</Label>
                <Select value={habitatForm.activityType} onValueChange={(v) => setHabitatForm({ ...habitatForm, activityType: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(HABITAT_CATEGORIES.find((c) => c.code === habitatForm.category)?.types || []).map((t) => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Valeur en FCFA</Label><Input type="number" value={habitatForm.amountFcfa} onChange={(e) => setHabitatForm({ ...habitatForm, amountFcfa: e.target.value })} /></div>
              <div><Label>Date</Label><Input type="date" value={habitatForm.activityDate} onChange={(e) => setHabitatForm({ ...habitatForm, activityDate: e.target.value })} /></div>
            </div>
            <div><Label>Description / Observations</Label><Textarea value={habitatForm.description} onChange={(e) => setHabitatForm({ ...habitatForm, description: e.target.value })} /></div>
            <div><Label>Preuves (Photos, factures, PV...)</Label><Input type="file" multiple onChange={(e) => setHabitatFiles(e.target.files)} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowHabitatModal(false)}>Annuler</Button>
            <Button onClick={() => addHabitatMutation.mutate()} disabled={addHabitatMutation.isPending} className="bg-emerald-700 hover:bg-emerald-800">
              Soumettre
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE SOCIO-ÉCONOMIQUE */}
      <Dialog open={showSocioModal} onOpenChange={setShowSocioModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Déclarer un investissement socio-économique</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Zone *</Label>
                <Select value={socioForm.zoneId} onValueChange={(v) => setSocioForm({ ...socioForm, zoneId: v })}>
                  <SelectTrigger><SelectValue placeholder="Zone" /></SelectTrigger>
                  <SelectContent>
                    {(dashboard?.zones || []).map((z: any) => (
                      <SelectItem key={z.id} value={String(z.id)}>{z.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Domaine *</Label>
                <Select value={socioForm.domain} onValueChange={(v) => setSocioForm({ ...socioForm, domain: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SOCIO_DOMAINS.map((d) => (
                      <SelectItem key={d} value={d}>{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div><Label>Réalisation *</Label><Input value={socioForm.realisation} onChange={(e) => setSocioForm({ ...socioForm, realisation: e.target.value })} placeholder="Ex: Réhabilitation poste de santé / Forage..." /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Commune</Label><Input value={socioForm.commune} onChange={(e) => setSocioForm({ ...socioForm, commune: e.target.value })} /></div>
              <div><Label>Village</Label><Input value={socioForm.village} onChange={(e) => setSocioForm({ ...socioForm, village: e.target.value })} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Valeur en FCFA</Label><Input type="number" value={socioForm.amountFcfa} onChange={(e) => setSocioForm({ ...socioForm, amountFcfa: e.target.value })} /></div>
              <div><Label>Date</Label><Input type="date" value={socioForm.investmentDate} onChange={(e) => setSocioForm({ ...socioForm, investmentDate: e.target.value })} /></div>
            </div>
            <div><Label>Preuves (Photos, reçus, attestations...)</Label><Input type="file" multiple onChange={(e) => setSocioFiles(e.target.files)} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowSocioModal(false)}>Annuler</Button>
            <Button onClick={() => addSocioMutation.mutate()} disabled={addSocioMutation.isPending} className="bg-emerald-700 hover:bg-emerald-800">
              Soumettre
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ResponsivePage>
  );
}
