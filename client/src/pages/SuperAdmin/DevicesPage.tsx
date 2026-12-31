import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { ScrollableTabsBar } from "@/components/ui/scrollable-tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertTriangle,
  BarChart3,
  Camera,
  CameraOff,
  CheckCircle2,
  Copy,
  Cpu,
  Eye,
  FileUp,
  Globe,
  Link2,
  Loader2,
  Monitor,
  MonitorSmartphone,
  MoreVertical,
  PackageCheck,
  Plus,
  Search,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Unlink,
  Users,
} from "lucide-react";
import {
  DEVICE_TYPE_LABELS,
  OFFICIAL_DEVICE_TYPES,
  isAppCompatibleWithDevices,
  reconcileDevicesAndApps,
  type AllowedClientBuildRecord,
  type DeviceDomainFilterOption,
  type DeviceRoleFilterOption,
  type DeviceSecurityAuditLogRecord,
  type DynamicAppOption,
  type ObservedClientBuildRecord,
  type OfficialDeviceType,
  type UserDeviceSecurityRecord,
} from "@shared/deviceSecurity";
import { CLIENT_APP_REGISTRY, formatDomainLabel } from "@shared/clientApps";

const FALLBACK_ROLE_LABELS: Record<string, string> = {
  admin: "Administrateur",
  agent: "Agent Régional",
  "sub-agent": "Agent Secteur",
  brigade: "Agent de Brigade",
  "poste-control": "Poste de contrôle",
  triage: "Agent de Triage",
  "sous-secteur": "Sous-secteur",
  "hunting-guide": "Guide de Chasse",
  hunter: "Chasseur",
  amodiataire: "Amodiataire",
  "cites-applicant": "Demandeur CITES",
};

function normalizeRoleKey(raw: string | null | undefined): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-");
}

function formatRoleDisplayLabel(role: string | null | undefined): string {
  const key = normalizeRoleKey(role);
  if (FALLBACK_ROLE_LABELS[key]) return FALLBACK_ROLE_LABELS[key];
  return key
    .split("-")
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ") || "-";
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  ADMIN_USER_DEVICE_POLICY_UPDATED: "Politique utilisateur mise à jour",
  ADMIN_ROLE_DEVICE_POLICY_APPLIED: "Politique appliquée à un rôle",
  ADMIN_USER_DEVICE_UNBOUND: "Liaison appareil réinitialisée",
  ADMIN_BUILD_REGISTERED: "Build officiel enregistré",
  ADMIN_BUILD_UPDATED: "Build officiel mis à jour",
  ADMIN_BUILD_DELETED: "Build officiel supprimé",
  DEVICE_TYPE_BLOCKED: "Terminal refusé",
  APP_NOT_ALLOWED_BLOCKED: "Application non autorisée",
  DEVICE_BINDING_MISMATCH_BLOCKED: "Appareil différent bloqué",
  SCREEN_PROTECTION_REQUIRED_BLOCKED: "Protection écran requise",
  BUILD_SIGNATURE_REQUIRED_BLOCKED: "Signature build manquante",
  BUILD_SIGNATURE_MISSING_BLOCKED: "Signature build manquante",
  BUILD_SIGNATURE_INVALID_BLOCKED: "Signature build non reconnue",
  BUILD_SIGNATURE_REJECTED: "Signature build non reconnue",
  DEVICE_AUTO_BOUND: "Appareil lié automatiquement",
};

const SHORT_DEVICE_NAMES: Record<string, string> = {
  WEB_BROWSER: "Web",
  DESKTOP_APP: "Desktop",
  PHONE: "Tél.",
  TABLET: "Tab.",
  ANDROID_EMULATOR: "Émulateur",
};

function formatAuditActionLabel(action: string | null | undefined): string {
  const key = String(action || "").trim();
  if (!key) return "-";
  if (AUDIT_ACTION_LABELS[key]) return AUDIT_ACTION_LABELS[key];
  return key
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function formatAuditDetailsSummary(log: DeviceSecurityAuditLogRecord): string {
  const d = log.details as Record<string, any> | null;
  if (!d || typeof d !== "object" || Object.keys(d).length === 0) return "-";

  const action = String(log.action || "");

  if (action === "ADMIN_USER_DEVICE_POLICY_UPDATED" || action === "ADMIN_ROLE_DEVICE_POLICY_APPLIED") {
    const parts: string[] = [];
    if (typeof d.role_filter === "string" && d.role_filter) {
      parts.push(`Rôle : ${d.role_filter === "__supervisor__" ? "Superviseur" : d.role_filter}`);
    }
    if (typeof d.updated_count === "number") {
      parts.push(`${d.updated_count} compte(s)`);
    }
    const allowedRaw = d.allowed_devices ?? d.allowedDevices;
    if (Array.isArray(allowedRaw) && allowedRaw.length > 0) {
      const labels = allowedRaw.map((dt: string) => SHORT_DEVICE_NAMES[dt] || dt);
      parts.push(`Terminaux : ${labels.join(", ")}`);
    }
    const appsRaw = d.allowed_apps ?? d.allowedApps;
    if (Array.isArray(appsRaw) && appsRaw.length > 0) {
      parts.push(`Apps : ${appsRaw.join(", ")}`);
    }
    const screenshotsRaw = d.allow_screenshots ?? d.allowScreenshots;
    if (typeof screenshotsRaw === "boolean") {
      parts.push(`Captures : ${screenshotsRaw ? "Autorisées" : "Bloquées"}`);
    }
    const strictRaw = d.strict_device_binding ?? d.strictDeviceBinding;
    if (typeof strictRaw === "boolean") {
      parts.push(`Liaison : ${strictRaw ? "Stricte" : "Libre"}`);
    }
    if (d.actor_username && d.actor_username !== log.username) {
      parts.push(`Par ${d.actor_username}`);
    }
    return parts.join(" - ") || "Paramètres mis à jour";
  }

  if (action === "ADMIN_USER_DEVICE_UNBOUND") {
    const actor = d.actor_username ? ` par ${d.actor_username}` : "";
    return `Appareil dissocié${actor}`;
  }

  if (
    action === "ADMIN_BUILD_REGISTERED" ||
    action === "ADMIN_BUILD_UPDATED" ||
    action === "ADMIN_BUILD_DELETED"
  ) {
    const parts: string[] = [];
    if (d.version_label) parts.push(`Version ${d.version_label}`);
    if (d.app_channel && d.app_channel !== "all") parts.push(String(d.app_channel));
    if (typeof d.is_active === "boolean") parts.push(d.is_active ? "Actif" : "Révoqué");
    if (d.deprecated_at) parts.push("Déprécié (MAJ)");
    if (d.source === "deploy_token_cli") parts.push("via CLI");
    return parts.join(" - ") || "Opération sur build";
  }

  // Événements télémétriques / blocages connexion
  const parts: string[] = [];
  if (typeof d.reason === "string" && d.reason.trim()) {
    parts.push(d.reason.trim());
  }
  if (typeof d.emulator_score === "number" && d.emulator_score > 0) {
    const triggers = Array.isArray(d.emulator_triggers) && d.emulator_triggers.length > 0
      ? ` (${d.emulator_triggers.slice(0, 3).join(", ")})`
      : "";
    parts.push(`Score émulateur ${d.emulator_score}/100${triggers}`);
  }
  if (Array.isArray(d.allowed_devices) && d.allowed_devices.length > 0) {
    parts.push(
      `Autorisés : ${d.allowed_devices.map((dt: string) => SHORT_DEVICE_NAMES[dt] || dt).join(", ")}`
    );
  }
  if (d.device_name) {
    parts.push(String(d.device_name));
  }
  if (d.os_info) {
    parts.push(String(d.os_info));
  }
  if (parts.length > 0) {
    return parts.join(" - ");
  }

  // Repli propre sans jamais afficher d'accolades JSON ni d'identifiants internes
  const hiddenKeys = new Set(["actor_id", "user_id", "signature_hash", "signature_hash_prefix", "build_id"]);
  const readablePairs = Object.entries(d)
    .filter(([k, v]) => !hiddenKeys.has(k) && v !== null && v !== undefined && v !== "")
    .slice(0, 4)
    .map(([k, v]) => {
      const label = k.replace(/_/g, " ");
      const val = typeof v === "boolean" ? (v ? "Oui" : "Non") : Array.isArray(v) ? v.join(", ") : String(v);
      return `${label.charAt(0).toUpperCase() + label.slice(1)} : ${val}`;
    });
  return readablePairs.join(" - ") || "-";
}

interface DevicesOverviewResponse {
  metrics: {
    totalUsers: number;
    observedDevices: number;
    strictBindingEnabled: number;
    boundDevicesCount: number;
    screenshotsAllowedCount: number;
    androidIdFallbackCount: number;
    byDeviceType: Record<OfficialDeviceType, number>;
    activeApkTerminals: number;
    totalBuilds: number;
    activeBuilds: number;
    deprecatedBuilds: number;
    emulatorHits14d: number;
    blocked14d: number;
  };
}

type DevicesTabKey = "users" | "builds" | "audit";

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function DeviceTypeBadge({ type }: { type: OfficialDeviceType | string | null | undefined }) {
  switch (type) {
    case "DESKTOP_APP":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap">
          <Monitor className="h-3 w-3 shrink-0" />
          Desktop
        </span>
      );
    case "PHONE":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap">
          <Smartphone className="h-3 w-3 shrink-0" />
          Téléphone
        </span>
      );
    case "TABLET":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 text-teal-700 border border-teal-200 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap">
          <Tablet className="h-3 w-3 shrink-0" />
          Tablette
        </span>
      );
    case "ANDROID_EMULATOR":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-50 text-red-700 border border-red-200 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap">
          <Cpu className="h-3 w-3 shrink-0" />
          Émulateur
        </span>
      );
    case "WEB_BROWSER":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap">
          <Globe className="h-3 w-3 shrink-0" />
          Web
        </span>
      );
    default:
      return <span className="text-xs text-muted-foreground">-</span>;
  }
}

export default function DevicesPage() {
  const { user: currentUser } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<DevicesTabKey>("users");
  const [searchTerm, setSearchTerm] = useState("");
  const deferredSearch = useDeferredValue(searchTerm);
  const [domainFilter, setDomainFilter] = useState("all");
  const [roleFilter, setRoleFilter] = useState("all");
  const [deviceFilter, setDeviceFilter] = useState("all");
  const [alertFilter, setAlertFilter] = useState<"all" | "android_id" | "bound" | "screenshots">("all");
  const [auditActionFilter, setAuditActionFilter] = useState("all");

  // Modales SCODI (zéro window.confirm)
  const [analysisModalOpen, setAnalysisModalOpen] = useState(false);
  const [editUserTarget, setEditUserTarget] = useState<UserDeviceSecurityRecord | null>(null);
  const [draftAllowedDevices, setDraftAllowedDevices] = useState<OfficialDeviceType[]>([]);
  const [draftAllowedApps, setDraftAllowedApps] = useState<string[] | null>(null);
  const [draftAllowScreenshots, setDraftAllowScreenshots] = useState(false);
  const [draftStrictBinding, setDraftStrictBinding] = useState(false);
  const [unbindTarget, setUnbindTarget] = useState<UserDeviceSecurityRecord | null>(null);

  // Modale application groupée par rôle ou par sélection multiple
  const [selectedUserIds, setSelectedUserIds] = useState<number[]>([]);
  const [bulkApplyMode, setBulkApplyMode] = useState<"role" | "selection">("role");
  const [rolePolicyOpen, setRolePolicyOpen] = useState(false);
  const [rolePolicyTarget, setRolePolicyTarget] = useState<string>("__supervisor__");
  const [roleDraftDevices, setRoleDraftDevices] = useState<OfficialDeviceType[]>(["WEB_BROWSER", "TABLET"]);
  const [roleDraftApps, setRoleDraftApps] = useState<string[] | null>(null);
  const [roleDraftScreenshotsMode, setRoleDraftScreenshotsMode] = useState<"keep" | "allow" | "block">("keep");
  const [roleDraftBindingMode, setRoleDraftBindingMode] = useState<"keep" | "enable" | "disable">("keep");

  const [addBuildOpen, setAddBuildOpen] = useState(false);
  const [buildClientType, setBuildClientType] = useState<"APK" | "DESKTOP">("DESKTOP");
  const [buildAppChannel, setBuildAppChannel] = useState("chasse-desktop");
  const [buildVersion, setBuildVersion] = useState("");
  const [buildHash, setBuildHash] = useState("");
  const [buildNotes, setBuildNotes] = useState("");
  const [buildIsActive, setBuildIsActive] = useState(true);
  const [hashingLocalFile, setHashingLocalFile] = useState(false);
  const [buildDetailTarget, setBuildDetailTarget] = useState<AllowedClientBuildRecord | null>(null);
  const [deleteBuildTarget, setDeleteBuildTarget] = useState<AllowedClientBuildRecord | null>(null);

  const { data: overviewData, isLoading: loadingOverview } = useQuery<DevicesOverviewResponse>({
    queryKey: ["/api/superadmin/devices/overview"],
    queryFn: () => apiRequest({ url: "/api/superadmin/devices/overview", method: "GET" }),
    staleTime: 20_000,
  });

  const { data: usersData, isLoading: loadingUsers } = useQuery<{
    users: UserDeviceSecurityRecord[];
    roleOptions?: DeviceRoleFilterOption[];
    domainOptions?: DeviceDomainFilterOption[];
    appCatalog?: DynamicAppOption[];
  }>({
    queryKey: ["/api/superadmin/devices/users"],
    queryFn: () => apiRequest({ url: "/api/superadmin/devices/users", method: "GET" }),
    staleTime: 20_000,
  });

  const { data: buildsData, isLoading: loadingBuilds } = useQuery<{
    builds: AllowedClientBuildRecord[];
    observedBuilds?: ObservedClientBuildRecord[];
  }>({
    queryKey: ["/api/superadmin/devices/builds"],
    queryFn: () => apiRequest({ url: "/api/superadmin/devices/builds", method: "GET" }),
    staleTime: 20_000,
  });

  const { data: auditData, isLoading: loadingAudit } = useQuery<{ logs: DeviceSecurityAuditLogRecord[] }>({
    queryKey: ["/api/superadmin/devices/audit", auditActionFilter],
    queryFn: () =>
      apiRequest({
        url: `/api/superadmin/devices/audit?limit=150&action=${encodeURIComponent(auditActionFilter)}`,
        method: "GET",
      }),
    staleTime: 15_000,
  });

  // Synchronisation avec le bouton Actualiser global de l'en-tête
  useEffect(() => {
    const onGlobalRefresh = () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/superadmin/devices/overview"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/superadmin/devices/users"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/superadmin/devices/builds"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/superadmin/devices/audit"] });
    };
    window.addEventListener("scodi:refresh-all", onGlobalRefresh);
    return () => window.removeEventListener("scodi:refresh-all", onGlobalRefresh);
  }, [queryClient]);

  const invalidateAllDeviceQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ["/api/superadmin/devices/overview"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/superadmin/devices/users"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/superadmin/devices/builds"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/superadmin/devices/audit"] });
  };

  const patchUserMutation = useMutation({
    mutationFn: (payload: {
      userId: number;
      allowedDevices?: OfficialDeviceType[];
      allowedApps?: string[] | null;
      allowScreenshots?: boolean;
      strictDeviceBinding?: boolean;
    }) =>
      apiRequest({
        url: `/api/superadmin/devices/users/${payload.userId}`,
        method: "PATCH",
        data: {
          allowedDevices: payload.allowedDevices,
          ...(payload.allowedApps !== undefined ? { allowedApps: payload.allowedApps } : {}),
          allowScreenshots: payload.allowScreenshots,
          strictDeviceBinding: payload.strictDeviceBinding,
        },
      }),
    onSuccess: () => {
      invalidateAllDeviceQueries();
      setEditUserTarget(null);
      toast({
        title: "Politique utilisateur appliquée",
        description: "La configuration terminal et applications a été sauvegardée.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de mettre à jour cet utilisateur.",
        variant: "destructive",
      });
    },
  });

  const applyRolePolicyMutation = useMutation({
    mutationFn: (payload: {
      roleFilter?: string;
      userIds?: number[];
      allowedDevices: OfficialDeviceType[];
      allowedApps: string[] | null;
      allowScreenshots?: boolean;
      strictDeviceBinding?: boolean;
    }) =>
      apiRequest<{ ok: boolean; updatedCount: number }>({
        url: "/api/superadmin/devices/roles/apply",
        method: "POST",
        data: payload,
      }),
    onSuccess: (res) => {
      invalidateAllDeviceQueries();
      setRolePolicyOpen(false);
      setSelectedUserIds([]);
      toast({
        title: bulkApplyMode === "selection" ? "Politique appliquée à la sélection" : "Politique appliquée au rôle",
        description: `${res?.updatedCount ?? 0} compte(s) mis à jour et synchronisés.`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible d'appliquer cette politique au rôle.",
        variant: "destructive",
      });
    },
  });

  const unbindMutation = useMutation({
    mutationFn: (userId: number) =>
      apiRequest({
        url: `/api/superadmin/devices/users/${userId}/unbind`,
        method: "POST",
      }),
    onSuccess: () => {
      invalidateAllDeviceQueries();
      setUnbindTarget(null);
      toast({
        title: "Appareil délié",
        description: "L'empreinte liée a été réinitialisée. Le prochain appareil autorisé sera enregistré.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de délier cet appareil.",
        variant: "destructive",
      });
    },
  });

  const createBuildMutation = useMutation({
    mutationFn: () =>
      apiRequest({
        url: "/api/superadmin/devices/builds",
        method: "POST",
        data: {
          clientType: buildClientType,
          appChannel: buildAppChannel,
          versionLabel: buildVersion.trim(),
          signatureHash: buildHash.trim(),
          notes: buildNotes.trim() || undefined,
          isActive: buildIsActive,
        },
      }),
    onSuccess: () => {
      invalidateAllDeviceQueries();
      setAddBuildOpen(false);
      setBuildVersion("");
      setBuildHash("");
      setBuildNotes("");
      setBuildIsActive(true);
      toast({
        title: "Build officiel enregistré",
        description: buildIsActive
          ? "La signature SHA-256 est active en contrôle strict pour ce canal."
          : "La signature a été ajoutée en mode observation.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Enregistrement refusé",
        description: err?.message || "Vérifiez que l'empreinte SHA-256 comporte bien 64 caractères hexadécimaux.",
        variant: "destructive",
      });
    },
  });

  const quickAuthorizeBuildMutation = useMutation({
    mutationFn: (obs: ObservedClientBuildRecord) =>
      apiRequest({
        url: "/api/superadmin/devices/builds",
        method: "POST",
        data: {
          clientType: obs.clientType,
          appChannel: obs.appChannel,
          versionLabel: obs.clientType === "DESKTOP" ? "1.0.0" : "1.2.4",
          signatureHash: obs.signatureHash,
          notes: `Validé automatiquement depuis terrain (${obs.sampleDeviceName || obs.appChannel})`,
          isActive: true,
        },
      }),
    onSuccess: (_data, obs) => {
      invalidateAllDeviceQueries();
      toast({
        title: "Build autorisé en 1 clic",
        description: `${obs.appChannel} (${obs.signatureHash.slice(0, 12)}...) est désormais officiel et actif.`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Autorisation impossible",
        description: err?.message || "Erreur lors de l'enregistrement automatique.",
        variant: "destructive",
      });
    },
  });

  const copyHashToClipboard = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      toast({ title: "Empreinte copiée", description: `${hash.slice(0, 20)}...` });
    } catch {
      toast({ title: "Copie impossible", description: hash, variant: "destructive" });
    }
  };

  const handleHashLocalDesktopFile = async (file: File | null | undefined) => {
    if (!file) return;
    setHashingLocalFile(true);
    try {
      const buffer = await file.arrayBuffer();
      const digest = await window.crypto.subtle.digest("SHA-256", buffer);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      setBuildHash(hex);
      if (!buildNotes.trim()) {
        setBuildNotes(`Calculé depuis ${file.name}`);
      }
      toast({
        title: "SHA-256 calculé",
        description: `Empreinte générée depuis ${file.name} (${hex.slice(0, 14)}...).`,
      });
    } catch {
      toast({
        title: "Calcul impossible",
        description: "Impossible de calculer le SHA-256 de ce fichier.",
        variant: "destructive",
      });
    } finally {
      setHashingLocalFile(false);
    }
  };

  const patchBuildMutation = useMutation({
    mutationFn: (payload: { id: number; isActive?: boolean; deprecatedAt?: string | null }) =>
      apiRequest({
        url: `/api/superadmin/devices/builds/${payload.id}`,
        method: "PATCH",
        data: payload,
      }),
    onSuccess: () => {
      invalidateAllDeviceQueries();
      toast({
        title: "Build mis à jour",
        description: "Le cycle de vie du build a été actualisé.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de modifier ce build.",
        variant: "destructive",
      });
    },
  });

  const deleteBuildMutation = useMutation({
    mutationFn: (id: number) =>
      apiRequest({
        url: `/api/superadmin/devices/builds/${id}`,
        method: "DELETE",
      }),
    onSuccess: () => {
      invalidateAllDeviceQueries();
      setDeleteBuildTarget(null);
      toast({
        title: "Build supprimé",
        description: "L'entrée a été retirée des builds autorisés.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de supprimer ce build.",
        variant: "destructive",
      });
    },
  });

  const users = usersData?.users ?? [];
  const builds = buildsData?.builds ?? [];
  const observedBuilds = buildsData?.observedBuilds ?? [];
  const auditLogs = auditData?.logs ?? [];
  const metrics = overviewData?.metrics;

  const dynamicRoleOptions = useMemo<DeviceRoleFilterOption[]>(() => {
    if (Array.isArray(usersData?.roleOptions) && usersData.roleOptions.length > 0) {
      return usersData.roleOptions;
    }
    // Repli local dynamique si l'API ne renvoie pas encore roleOptions
    const counts = new Map<string, number>();
    let supervisorCount = 0;
    for (const u of users) {
      const k = normalizeRoleKey(u.role);
      if (k) counts.set(k, (counts.get(k) || 0) + 1);
      if (u.isSupervisor) supervisorCount += 1;
    }
    const baseKeys = Object.keys(FALLBACK_ROLE_LABELS);
    const allKeys = Array.from(new Set([...baseKeys, ...Array.from(counts.keys())]));
    return [
      { value: "__supervisor__", label: "Superviseur", count: supervisorCount, kind: "supervisor" },
      ...allKeys.map((k) => ({
        value: k,
        label: formatRoleDisplayLabel(k),
        count: counts.get(k) || 0,
        kind: "role" as const,
      })),
    ];
  }, [usersData?.roleOptions, users]);

  const dynamicDomainOptions = useMemo<DeviceDomainFilterOption[]>(() => {
    if (Array.isArray(usersData?.domainOptions) && usersData.domainOptions.length > 0) {
      return usersData.domainOptions;
    }
    const counts = new Map<string, number>();
    for (const u of users) {
      for (const d of u.domains || []) {
        counts.set(d, (counts.get(d) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).map(([code, count]) => ({
      value: code,
      label: formatDomainLabel(code),
      count,
    }));
  }, [usersData?.domainOptions, users]);

  const filteredUsers = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (domainFilter !== "all") {
        const userDoms = u.domains || [];
        if (!userDoms.includes(domainFilter)) return false;
      }
      if (roleFilter !== "all") {
        if (roleFilter === "__supervisor__") {
          if (!u.isSupervisor) return false;
        } else if (roleFilter.startsWith("metier:")) {
          const expectedLabel = roleFilter.slice("metier:".length).trim().toLowerCase();
          const userMetier = String(u.roleMetierLabel || "").trim().toLowerCase();
          const userRoleLabel = formatRoleDisplayLabel(u.role).trim().toLowerCase();
          if (userMetier !== expectedLabel && userRoleLabel !== expectedLabel) return false;
        } else if (normalizeRoleKey(u.role) !== normalizeRoleKey(roleFilter)) {
          return false;
        }
      }
      if (deviceFilter !== "all") {
        const lastType = u.lastDeviceInfo?.device_type || "";
        if (lastType !== deviceFilter) return false;
      }
      if (alertFilter === "android_id" && u.lastDeviceInfo?.uuid_source !== "ANDROID_ID") return false;
      if (alertFilter === "bound" && !u.boundDeviceUuid && !u.strictDeviceBinding) return false;
      if (alertFilter === "screenshots" && !u.allowScreenshots) return false;

      if (!q) return true;
      const haystack = [
        u.username,
        u.firstName,
        u.lastName,
        u.email,
        u.matricule,
        u.region,
        u.departement,
        u.role,
        formatRoleDisplayLabel(u.role),
        u.roleMetierLabel,
        u.isSupervisor ? "superviseur" : "",
        ...(u.domains || []).map((d) => `${d} ${formatDomainLabel(d)}`),
        u.boundDeviceUuid,
        u.lastDeviceInfo?.device_name,
        u.lastDeviceInfo?.os_info,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [users, deferredSearch, domainFilter, roleFilter, deviceFilter, alertFilter]);

  const usersWindow = useVirtualTableWindow(filteredUsers, { rowHeight: 58, overscan: 8 });
  const auditWindow = useVirtualTableWindow(auditLogs, { rowHeight: 52, overscan: 8 });

  const dynamicAppCatalog = useMemo<DynamicAppOption[]>(() => {
    if (Array.isArray(usersData?.appCatalog) && usersData.appCatalog.length > 0) {
      return usersData.appCatalog;
    }
    return CLIENT_APP_REGISTRY.map((def) => ({
      key: def.key,
      label: def.label,
      channel: def.channel,
      domain: def.domain,
      domainLabel: formatDomainLabel(def.domain),
      badgeClass: def.badgeClass,
    }));
  }, [usersData?.appCatalog]);

  const appLabelByKey = useMemo(() => {
    const map = new Map<string, DynamicAppOption>();
    for (const app of dynamicAppCatalog) {
      map.set(app.key.toLowerCase(), app);
    }
    return map;
  }, [dynamicAppCatalog]);

  // Helper de cohérence bidirectionnelle Supports <-> Applications (partagé modale Utilisateur et Rôle)
  const toggleCoupledDevice = (
    dt: OfficialDeviceType,
    currentDevices: OfficialDeviceType[],
    currentApps: string[] | null,
    setDevices: (next: OfficialDeviceType[]) => void,
    setApps: (next: string[] | null) => void,
    isSuperAdminTarget: boolean
  ) => {
    let nextDevices: OfficialDeviceType[];
    if (currentDevices.includes(dt)) {
      if (isSuperAdminTarget && (dt === "WEB_BROWSER" || dt === "DESKTOP_APP")) return;
      if (currentDevices.length <= 1) return;
      nextDevices = currentDevices.filter((item) => item !== dt);
    } else {
      nextDevices = [...currentDevices, dt];
    }
    const reconciled = reconcileDevicesAndApps({
      allowedDevices: nextDevices,
      allowedApps: currentApps,
      catalog: dynamicAppCatalog,
      isSuperAdmin: isSuperAdminTarget,
    });
    setDevices(reconciled.allowedDevices);
    setApps(reconciled.allowedApps);
  };

  const toggleCoupledApp = (
    app: DynamicAppOption,
    currentDevices: OfficialDeviceType[],
    currentApps: string[] | null,
    setDevices: (next: OfficialDeviceType[]) => void,
    setApps: (next: string[] | null) => void,
    isSuperAdminTarget: boolean
  ) => {
    const key = app.key.toLowerCase();
    // Si le mode "Toutes apps" était actif, partir des apps actuellement compatibles
    const baseApps =
      currentApps !== null
        ? [...currentApps]
        : dynamicAppCatalog
            .filter((item) => isAppCompatibleWithDevices(item.channel, currentDevices))
            .map((item) => item.key.toLowerCase());

    const isSelected = baseApps.includes(key);
    let nextDevices = [...currentDevices];
    let nextApps: string[];

    if (isSelected) {
      if (isSuperAdminTarget && key === "web") return;
      nextApps = baseApps.filter((k) => k !== key);
    } else {
      nextApps = [...baseApps, key];
      // Cohérence automatique : cocher une app active son support physique si absent
      if (app.channel === "web" && !nextDevices.includes("WEB_BROWSER")) {
        nextDevices.push("WEB_BROWSER");
      } else if (app.channel === "desktop" && !nextDevices.includes("DESKTOP_APP")) {
        nextDevices.push("DESKTOP_APP");
      } else if (
        app.channel === "apk" &&
        !nextDevices.includes("PHONE") &&
        !nextDevices.includes("TABLET")
      ) {
        nextDevices.push("PHONE", "TABLET");
      }
    }

    const reconciled = reconcileDevicesAndApps({
      allowedDevices: nextDevices,
      allowedApps: nextApps.length > 0 ? nextApps : null,
      catalog: dynamicAppCatalog,
      isSuperAdmin: isSuperAdminTarget,
    });
    setDevices(reconciled.allowedDevices);
    setApps(reconciled.allowedApps);
  };

  const selectableFilteredIds = useMemo(
    () => filteredUsers.filter((u) => !u.isSuperAdmin).map((u) => u.id),
    [filteredUsers]
  );

  const selectedSet = useMemo(() => new Set(selectedUserIds), [selectedUserIds]);
  const allFilteredSelected =
    selectableFilteredIds.length > 0 &&
    selectableFilteredIds.every((id) => selectedSet.has(id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedUserIds((prev) => prev.filter((id) => !selectableFilteredIds.includes(id)));
    } else {
      setSelectedUserIds((prev) => Array.from(new Set([...prev, ...selectableFilteredIds])));
    }
  };

  const toggleSelectUser = (userId: number) => {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const openBulkRoleModal = (presetRole?: string) => {
    setBulkApplyMode("role");
    const chosen = presetRole && presetRole !== "all" ? presetRole : roleFilter !== "all" ? roleFilter : "__supervisor__";
    setRolePolicyTarget(chosen);
    setRolePolicyOpen(true);
  };

  const openBulkSelectionModal = () => {
    if (selectedUserIds.length === 0) return;
    setBulkApplyMode("selection");
    setRolePolicyOpen(true);
  };

  const openEditUserModal = (u: UserDeviceSecurityRecord) => {
    setEditUserTarget(u);
    setDraftAllowedDevices([...u.allowedDevices]);
    setDraftAllowedApps(u.allowedApps ? [...u.allowedApps] : null);
    setDraftAllowScreenshots(u.allowScreenshots);
    setDraftStrictBinding(u.strictDeviceBinding);
  };

  return (
    <div className="space-y-4 w-full min-w-0 py-2">
      {/* Ligne d'en-tête sobre directement sur le fond neutre */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded font-semibold bg-emerald-100 text-emerald-800">
            <MonitorSmartphone className="h-3.5 w-3.5 shrink-0" />
            Sécurité Terminaux et Anti-Capture
          </span>
          <span>• Comptes suivis : {users.length}</span>
          {metrics && <span>• Terminaux observés : {metrics.observedDevices}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => openBulkRoleModal()}
            className="gap-1.5 whitespace-nowrap shrink-0 bg-card hover:bg-muted/60"
            title="Appliquer une politique terminaux et applications à tout un rôle"
          >
            <Users className="h-4 w-4 text-emerald-700 shrink-0" />
            Appliquer par rôle
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setAnalysisModalOpen(true)}
            className="gap-1.5 whitespace-nowrap shrink-0 bg-card hover:bg-muted/60"
            title="Voir l'analyse synthétique des terminaux"
          >
            <BarChart3 className="h-4 w-4 text-teal-600 shrink-0" />
            Analyse
          </Button>
          <Button
            size="sm"
            onClick={() => setAddBuildOpen(true)}
            className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4 mr-1.5 shrink-0" />
            Enregistrer un build
          </Button>
        </div>
      </div>

      {/* Onglets horizontaux fluides */}
      <ScrollableTabsBar className="border-b border-border">
        <div role="tablist" className="inline-flex items-center gap-1 min-w-max">
          {(
            [
              { id: "users" as const, label: `Terminaux et Utilisateurs (${filteredUsers.length})` },
              { id: "builds" as const, label: `Builds autorisés (${builds.length})` },
              { id: "audit" as const, label: `Journal sécurité (${auditLogs.length})` },
            ]
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 text-xs sm:text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                  active
                    ? "border-[#0b5d3f] text-[#0b5d3f] font-semibold"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </ScrollableTabsBar>

      {/* ONGLET 1 : TERMINAUX ET UTILISATEURS */}
      {activeTab === "users" && (
        <div className="space-y-3">
          <div className="bg-card rounded-lg border border-border shadow-2xs p-3 flex flex-col md:flex-row md:items-center gap-2.5 justify-between">
            <div className="relative w-full md:max-w-sm">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Rechercher (utilisateur, nom, matricule, UUID, appareil)..."
                className="pl-9 h-9 text-sm bg-background"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select value={domainFilter} onValueChange={setDomainFilter}>
                <SelectTrigger className="w-[165px] h-9 text-xs bg-background">
                  <SelectValue placeholder="Tous les domaines" />
                </SelectTrigger>
                <SelectContent className="max-h-[320px]">
                  <SelectItem value="all">Tous les domaines</SelectItem>
                  {dynamicDomainOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.count > 0 ? `${opt.label} (${opt.count})` : opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger className="w-[185px] h-9 text-xs bg-background">
                  <SelectValue placeholder="Tous les rôles" />
                </SelectTrigger>
                <SelectContent className="max-h-[320px]">
                  <SelectItem value="all">Tous les rôles</SelectItem>
                  {dynamicRoleOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.count > 0 ? `${opt.label} (${opt.count})` : opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={deviceFilter} onValueChange={setDeviceFilter}>
                <SelectTrigger className="w-[155px] h-9 text-xs bg-background">
                  <SelectValue placeholder="Dernier terminal" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous les terminaux</SelectItem>
                  {OFFICIAL_DEVICE_TYPES.map((dt) => (
                    <SelectItem key={dt} value={dt}>
                      {DEVICE_TYPE_LABELS[dt]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={alertFilter}
                onValueChange={(v) => setAlertFilter(v as typeof alertFilter)}
              >
                <SelectTrigger className="w-[165px] h-9 text-xs bg-background">
                  <SelectValue placeholder="Filtre sécurité" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous les comptes</SelectItem>
                  <SelectItem value="android_id">Alerte ANDROID_ID</SelectItem>
                  <SelectItem value="bound">Liaison appareil active</SelectItem>
                  <SelectItem value="screenshots">Captures autorisées</SelectItem>
                </SelectContent>
              </Select>

              {selectedUserIds.length > 0 ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    onClick={openBulkSelectionModal}
                    className="h-9 bg-emerald-700 hover:bg-emerald-800 text-white text-xs whitespace-nowrap shrink-0"
                  >
                    <Users className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                    Configurer la sélection ({selectedUserIds.length})
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedUserIds([])}
                    className="h-9 px-2 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap shrink-0"
                  >
                    Effacer
                  </Button>
                </div>
              ) : (domainFilter !== "all" || roleFilter !== "all") && selectableFilteredIds.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    if (domainFilter === "all" && roleFilter !== "all") {
                      openBulkRoleModal(roleFilter);
                    } else {
                      setSelectedUserIds(selectableFilteredIds);
                      setBulkApplyMode("selection");
                      setRolePolicyOpen(true);
                    }
                  }}
                  className="h-9 bg-emerald-700 hover:bg-emerald-800 text-white text-xs whitespace-nowrap shrink-0"
                  title="Appliquer des supports et applications à tous les comptes de ce filtre"
                >
                  <Users className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  {domainFilter !== "all"
                    ? `Configurer ce groupe (${selectableFilteredIds.length})`
                    : `Configurer ce rôle (${selectableFilteredIds.length})`}
                </Button>
              ) : null}
            </div>
          </div>

          <div className="bg-card rounded-lg border border-border shadow-2xs overflow-hidden">
            {loadingUsers ? (
              <div className="py-12 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" />
                Chargement des terminaux...
              </div>
            ) : (
              <>
                <div
                  ref={usersWindow.scrollRef}
                  onScroll={usersWindow.onScroll}
                  className="w-full overflow-x-auto max-h-[max(260px,calc(100dvh-390px))] overflow-y-auto overscroll-y-contain"
                >
                  <table className="w-full min-w-[1060px] table-fixed text-xs sm:text-sm divide-y divide-border">
                    <colgroup>
                      <col className="w-[38px]" />
                      <col className="w-[18%]" />
                      <col className="w-[11%]" />
                      <col className="w-[18%]" />
                      <col className="w-[18%]" />
                      <col className="w-[10%]" />
                      <col className="w-[10%]" />
                      <col className="w-[11%]" />
                    </colgroup>
                    <thead className="bg-muted/60 sticky top-0 z-10 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-2.5 py-2.5 text-center">
                          <Checkbox
                            checked={allFilteredSelected}
                            disabled={selectableFilteredIds.length === 0}
                            onCheckedChange={toggleSelectAllFiltered}
                            aria-label="Sélectionner tous les comptes filtrés"
                          />
                        </th>
                        <th className="px-3 py-2.5 text-left font-semibold truncate">Utilisateur</th>
                        <th className="px-3 py-2.5 text-left font-semibold truncate">Rôle et Domaine</th>
                        <th className="px-3 py-2.5 text-left font-semibold truncate">Dernier terminal</th>
                        <th className="px-3 py-2.5 text-left font-semibold truncate">Terminaux autorisés</th>
                        <th className="px-3 py-2.5 text-center font-semibold truncate">Captures</th>
                        <th className="px-3 py-2.5 text-center font-semibold truncate">Liaison</th>
                        <th className="px-3 py-2.5 text-right font-semibold truncate">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="bg-card divide-y divide-border/70">
                      {filteredUsers.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-muted-foreground">
                            Aucun compte correspondant aux filtres.
                          </td>
                        </tr>
                      ) : (
                        <>
                          {usersWindow.topSpacerHeight > 0 && (
                            <tr aria-hidden="true" className="border-0">
                              <td colSpan={8} className="p-0 border-0" style={{ height: usersWindow.topSpacerHeight }} />
                            </tr>
                          )}
                          {usersWindow.visibleItems.map((u) => {
                            const fullName =
                              `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.username;
                            const isAndroidIdFallback = u.lastDeviceInfo?.uuid_source === "ANDROID_ID";
                            const emuScore = Number(u.lastDeviceInfo?.emulator_score ?? 0);
                            const isChecked = selectedSet.has(u.id);

                            return (
                              <tr
                                key={u.id}
                                className={`h-[58px] transition-colors ${
                                  isChecked ? "bg-emerald-50/50 hover:bg-emerald-50/75" : "hover:bg-muted/35"
                                }`}
                              >
                                <td className="px-2.5 py-2 text-center">
                                  <Checkbox
                                    checked={isChecked}
                                    disabled={u.isSuperAdmin}
                                    onCheckedChange={() => toggleSelectUser(u.id)}
                                    aria-label={`Sélectionner ${u.username}`}
                                    title={u.isSuperAdmin ? "Compte SuperAdmin protégé" : `Sélectionner ${fullName}`}
                                  />
                                </td>
                                <td className="px-3 py-2">
                                  <div className="min-w-0">
                                    <div className="font-semibold text-foreground truncate" title={fullName}>
                                      {fullName}
                                      {u.isSuperAdmin && (
                                        <span className="ml-1.5 inline-flex items-center px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                          SA
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-muted-foreground truncate">
                                      {u.username}
                                      {u.matricule ? ` - ${u.matricule}` : ""}
                                    </div>
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-xs text-muted-foreground">
                                  <div className="min-w-0 flex flex-col gap-0.5">
                                    <span
                                      className="truncate font-medium text-foreground/85"
                                      title={u.roleMetierLabel || formatRoleDisplayLabel(u.role)}
                                    >
                                      {u.roleMetierLabel || formatRoleDisplayLabel(u.role)}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1 overflow-hidden max-h-[20px]">
                                      {u.isSupervisor && (
                                        <span className="inline-flex w-fit items-center rounded bg-sky-50 text-sky-700 border border-sky-200 px-1.5 py-0 text-[9px] font-semibold whitespace-nowrap">
                                          Superviseur
                                        </span>
                                      )}
                                      {(u.domains || []).slice(0, 2).map((dom) => (
                                        <span
                                          key={dom}
                                          className="inline-flex w-fit items-center rounded bg-slate-100 text-slate-700 border border-slate-200 px-1.5 py-0 text-[9px] font-medium whitespace-nowrap"
                                        >
                                          {formatDomainLabel(dom)}
                                        </span>
                                      ))}
                                      {(u.domains || []).length > 2 && (
                                        <span className="text-[9px] text-muted-foreground">
                                          +{(u.domains || []).length - 2}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="px-3 py-2">
                                  <div className="flex flex-col gap-0.5 min-w-0">
                                    <div className="flex items-center gap-1.5 flex-nowrap overflow-hidden">
                                      <DeviceTypeBadge type={u.lastDeviceInfo?.device_type} />
                                      {isAndroidIdFallback && (
                                        <span
                                          title="Empreinte fallback ANDROID_ID (Widevine indisponible sur cet appareil)"
                                          className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap shrink-0"
                                        >
                                          <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                                          ANDROID_ID
                                        </span>
                                      )}
                                      {emuScore > 0 && (
                                        <span
                                          title={`Score émulateur : ${emuScore}/100`}
                                          className="inline-flex items-center rounded-full bg-red-100 text-red-700 px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap shrink-0"
                                        >
                                          Emu {emuScore}
                                        </span>
                                      )}
                                    </div>
                                    <span
                                      className="text-[11px] text-muted-foreground truncate"
                                      title={u.lastDeviceInfo?.device_name || u.lastDeviceInfo?.os_info || ""}
                                    >
                                      {u.lastDeviceInfo?.device_name ||
                                        u.lastDeviceInfo?.os_info ||
                                        (u.lastLogin ? `Vu le ${formatDateTime(u.lastLogin)}` : "Jamais observé")}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-3 py-2">
                                  <div className="flex flex-col gap-1 overflow-hidden max-h-[44px]">
                                    <div className="flex flex-wrap gap-1">
                                      {u.allowedDevices.map((dt) => (
                                        <span
                                          key={dt}
                                          className="inline-flex items-center px-1.5 py-0.5 rounded bg-muted text-foreground text-[10px] font-medium whitespace-nowrap"
                                        >
                                          {dt === "WEB_BROWSER"
                                            ? "Web"
                                            : dt === "DESKTOP_APP"
                                              ? "Desktop"
                                              : dt === "PHONE"
                                                ? "Tél."
                                                : dt === "TABLET"
                                                  ? "Tab."
                                                  : "Ému."}
                                        </span>
                                      ))}
                                    </div>
                                    {Array.isArray(u.allowedApps) && u.allowedApps.length > 0 && (
                                      <div className="flex flex-wrap gap-1">
                                        {u.allowedApps.slice(0, 2).map((appKey) => {
                                          const app = appLabelByKey.get(appKey.toLowerCase());
                                          return (
                                            <span
                                              key={appKey}
                                              className={`inline-flex items-center px-1.5 py-0 rounded border text-[9px] font-semibold whitespace-nowrap ${
                                                app?.badgeClass || "bg-sky-50 text-sky-800 border-sky-200"
                                              }`}
                                            >
                                              {app?.label || appKey}
                                            </span>
                                          );
                                        })}
                                        {u.allowedApps.length > 2 && (
                                          <span className="text-[9px] text-muted-foreground font-medium">
                                            +{u.allowedApps.length - 2}
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-center">
                                  <button
                                    type="button"
                                    disabled={patchUserMutation.isPending}
                                    onClick={() =>
                                      patchUserMutation.mutate({
                                        userId: u.id,
                                        allowScreenshots: !u.allowScreenshots,
                                      })
                                    }
                                    title={
                                      u.allowScreenshots
                                        ? "Captures autorisées - Cliquer pour bloquer"
                                        : "Captures bloquées par défaut - Cliquer pour autoriser"
                                    }
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                                      u.allowScreenshots
                                        ? "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100"
                                        : "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                    }`}
                                  >
                                    {u.allowScreenshots ? (
                                      <>
                                        <Camera className="h-3 w-3 shrink-0" />
                                        Autorisé
                                      </>
                                    ) : (
                                      <>
                                        <CameraOff className="h-3 w-3 shrink-0" />
                                        Bloqué
                                      </>
                                    )}
                                  </button>
                                </td>
                                <td className="px-3 py-2 text-center">
                                  <div className="inline-flex items-center gap-1">
                                    <Switch
                                      checked={u.strictDeviceBinding}
                                      disabled={patchUserMutation.isPending}
                                      aria-label={`Liaison stricte pour ${u.username}`}
                                      onCheckedChange={(checked) =>
                                        patchUserMutation.mutate({
                                          userId: u.id,
                                          strictDeviceBinding: checked,
                                        })
                                      }
                                    />
                                    {u.boundDeviceUuid && (
                                      <span
                                        title={`Appareil lié : ${u.boundDeviceUuid}`}
                                        className="text-emerald-600"
                                      >
                                        <Link2 className="h-3.5 w-3.5 shrink-0" />
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <div className="inline-flex items-center gap-1 justify-end">
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="h-7 px-2 text-xs whitespace-nowrap shrink-0"
                                      onClick={() => openEditUserModal(u)}
                                      title="Configurer les terminaux autorisés"
                                    >
                                      <Settings2 className="h-3.5 w-3.5" />
                                    </Button>
                                    {u.boundDeviceUuid && u.id !== currentUser?.id && (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="h-7 px-2 text-xs text-red-600 border-red-200 hover:bg-red-50 whitespace-nowrap shrink-0"
                                        onClick={() => setUnbindTarget(u)}
                                        title="Délier l'appareil actuel"
                                      >
                                        <Unlink className="h-3.5 w-3.5" />
                                      </Button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                          {usersWindow.bottomSpacerHeight > 0 && (
                            <tr aria-hidden="true" className="border-0">
                              <td colSpan={8} className="p-0 border-0" style={{ height: usersWindow.bottomSpacerHeight }} />
                            </tr>
                          )}
                        </>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="px-4 py-2 flex items-center justify-between text-xs text-muted-foreground bg-muted/40 border-t border-border">
                  <span>
                    Total : <strong className="text-foreground">{filteredUsers.length}</strong> utilisateur(s)
                  </span>
                  <span className="text-[11px]">Liste continue</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ONGLET 2 : BUILDS AUTORISÉS */}
      {activeTab === "builds" && (
        <div className="space-y-3">
          {/* Empreintes détectées automatiquement sur le terrain (autorisation 1 clic) */}
          {observedBuilds.length > 0 && (
            <div className="bg-emerald-50/70 dark:bg-emerald-950/30 rounded-lg border border-emerald-200 dark:border-emerald-800/70 overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-emerald-200/80 dark:border-emerald-800/70 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  <Sparkles className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span>
                    Empreintes détectées automatiquement sur le terrain ({observedBuilds.length})
                  </span>
                </div>
                <span className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                  Autorisez un build officiel en 1 clic sans saisir le SHA-256 à la main
                </span>
              </div>
              <div className="divide-y divide-emerald-200/60 dark:divide-emerald-800/50">
                {observedBuilds.map((obs) => (
                  <div
                    key={`${obs.clientType}:${obs.signatureHash}`}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline" className="bg-background text-[10px] font-semibold">
                          {obs.clientType}
                        </Badge>
                        <span className="font-semibold text-foreground">{obs.appChannel}</span>
                        <span className="text-[11px] text-muted-foreground">
                          {obs.usersCount} appareil(s) - {obs.sampleDeviceName || "Client observé"}
                        </span>
                        {obs.source === "blocked_attempt" && (
                          <Badge variant="destructive" className="text-[10px]">
                            Tentative bloquée
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
                        <code className="font-mono text-[10px] text-foreground/85">
                          SHA-256 : {obs.signatureHash.slice(0, 24)}...
                        </code>
                        {obs.lastSeenAt && <span>- Vu le {formatDateTime(obs.lastSeenAt)}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-[11px] whitespace-nowrap shrink-0 bg-background"
                        onClick={() => {
                          setBuildClientType(obs.clientType);
                          setBuildAppChannel(obs.appChannel);
                          setBuildVersion(obs.clientType === "DESKTOP" ? "1.0.0" : "1.2.4");
                          setBuildHash(obs.signatureHash);
                          setBuildNotes(`Observé sur ${obs.sampleDeviceName || obs.appChannel}`);
                          setBuildIsActive(true);
                          setAddBuildOpen(true);
                        }}
                      >
                        Personnaliser
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={quickAuthorizeBuildMutation.isPending}
                        className="h-7 px-2.5 text-[11px] bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0 gap-1"
                        onClick={() => quickAuthorizeBuildMutation.mutate(obs)}
                      >
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        <span>Autoriser</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-card rounded-lg border border-border shadow-2xs overflow-hidden">
            {loadingBuilds ? (
              <div className="py-12 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" />
                Chargement des builds officiels...
              </div>
            ) : builds.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <Shield className="h-8 w-8 mx-auto text-muted-foreground/60" />
                <div className="text-sm font-semibold text-foreground">
                  Aucun build officiel enregistré (mode observation actif)
                </div>
                <p className="text-xs text-muted-foreground max-w-md mx-auto">
                  Dès qu&apos;un APK ou un logiciel Desktop officiel se connecte, son empreinte apparaît ci-dessus pour autorisation en 1 clic. Tant qu&apos;aucun build actif n&apos;est enregistré sur un canal, le serveur journalise sans bloquer.
                </p>
              </div>
            ) : (
              <div className="w-full overflow-x-auto">
                <table className="w-full min-w-[920px] table-fixed text-xs sm:text-sm divide-y divide-border">
                  <colgroup>
                    <col className="w-[10%]" />
                    <col className="w-[14%]" />
                    <col className="w-[10%]" />
                    <col className="w-[13%]" />
                    <col className="w-[23%]" />
                    <col className="w-[14%]" />
                    <col className="w-[16%]" />
                  </colgroup>
                  <thead className="bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Client</th>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Application</th>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Version</th>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Appareils vus</th>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Signature SHA-256</th>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Statut</th>
                      <th className="px-3 py-2.5 text-right font-semibold truncate">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {builds.map((b) => {
                      const isDeprecated =
                        Boolean(b.deprecatedAt) && new Date(b.deprecatedAt!).getTime() <= Date.now();
                      return (
                        <tr key={b.id} className="h-[54px] hover:bg-muted/35">
                          <td className="px-3 py-2 font-semibold">{b.clientType}</td>
                          <td className="px-3 py-2 truncate text-muted-foreground" title={b.appChannel}>
                            {b.appChannel}
                          </td>
                          <td className="px-3 py-2 font-mono text-xs truncate">v{b.versionLabel.replace(/^v/i, "")}</td>
                          <td className="px-3 py-2">
                            <div className="text-xs font-medium text-foreground">
                              {b.observedUsersCount ?? 0} actif(s)
                            </div>
                            <div className="text-[10px] text-muted-foreground truncate">
                              {b.lastSeenAt ? formatDateTime(b.lastSeenAt) : "Pas encore observé"}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <code className="font-mono text-[11px] truncate text-muted-foreground" title={b.signatureHash}>
                                {b.signatureHash.slice(0, 18)}...
                              </code>
                              <button
                                type="button"
                                onClick={() => void copyHashToClipboard(b.signatureHash)}
                                title="Copier l'empreinte SHA-256 complète"
                                className="text-muted-foreground hover:text-foreground shrink-0"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            </div>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {!b.isActive ? (
                              <Badge variant="outline" className="bg-slate-100 text-slate-700 border-slate-300 text-[10px]">
                                Observation
                              </Badge>
                            ) : isDeprecated ? (
                              <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 text-[10px]">
                                Déprécié (MAJ)
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]">
                                Actif (Strict)
                              </Badge>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center gap-1 justify-end">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={patchBuildMutation.isPending}
                                className={`h-7 px-2.5 text-[11px] whitespace-nowrap shrink-0 ${
                                  b.isActive
                                    ? "text-amber-800 border-amber-200 hover:bg-amber-50"
                                    : "text-emerald-800 border-emerald-200 hover:bg-emerald-50"
                                }`}
                                onClick={() =>
                                  patchBuildMutation.mutate({
                                    id: b.id,
                                    isActive: !b.isActive,
                                  })
                                }
                              >
                                {b.isActive ? "Observation" : "Activer"}
                              </Button>

                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    title="Détails et actions sur ce build"
                                    className="h-7 w-7 p-0 shrink-0"
                                  >
                                    <MoreVertical className="h-3.5 w-3.5" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-52">
                                  <DropdownMenuItem
                                    onClick={() => setBuildDetailTarget(b)}
                                    className="text-xs gap-2 cursor-pointer"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                    <span>Détails et SHA-256</span>
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onClick={() =>
                                      patchBuildMutation.mutate({
                                        id: b.id,
                                        deprecatedAt: isDeprecated ? null : "now",
                                      })
                                    }
                                    className="text-xs gap-2 cursor-pointer"
                                  >
                                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                                    <span>{isDeprecated ? "Retirer avertissement MAJ" : "Déprécier (MAJ)"}</span>
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onClick={() =>
                                      patchBuildMutation.mutate({
                                        id: b.id,
                                        isActive: !b.isActive,
                                      })
                                    }
                                    className="text-xs gap-2 cursor-pointer"
                                  >
                                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                                    <span>{b.isActive ? "Passer en Observation" : "Activer (Mode strict)"}</span>
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    onClick={() => setDeleteBuildTarget(b)}
                                    className="text-xs gap-2 cursor-pointer text-red-600 focus:text-red-700 focus:bg-red-50"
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
        </div>
      )}

      {/* ONGLET 3 : JOURNAL DE SÉCURITÉ TERMINAUX */}
      {activeTab === "audit" && (
        <div className="space-y-3">
          <div className="bg-card rounded-lg border border-border shadow-2xs p-3 flex flex-wrap items-center justify-between gap-2">
            <Select value={auditActionFilter} onValueChange={setAuditActionFilter}>
              <SelectTrigger className="w-[240px] h-9 text-xs bg-background">
                <SelectValue placeholder="Filtrer par événement" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tous les événements</SelectItem>
                <SelectItem value="DEVICE_TYPE_BLOCKED">Terminal bloqué</SelectItem>
                <SelectItem value="APP_NOT_ALLOWED_BLOCKED">Application refusée</SelectItem>
                <SelectItem value="DEVICE_BINDING_MISMATCH_BLOCKED">Appareil non lié bloqué</SelectItem>
                <SelectItem value="SCREEN_PROTECTION_REQUIRED_BLOCKED">Protection écran requise</SelectItem>
                <SelectItem value="ADMIN_USER_DEVICE_POLICY_UPDATED">Actions Admin (Utilisateurs)</SelectItem>
                <SelectItem value="ADMIN_ROLE_DEVICE_POLICY_APPLIED">Actions Admin (Par rôle)</SelectItem>
                <SelectItem value="ADMIN_BUILD_REGISTERED">Actions Admin (Builds)</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">
              Les actions `ADMIN_%` sont conservées indéfiniment ; les logs télémétriques sont purgés après 90 jours.
            </span>
          </div>

          <div className="bg-card rounded-lg border border-border shadow-2xs overflow-hidden">
            {loadingAudit ? (
              <div className="py-12 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" />
                Chargement du journal...
              </div>
            ) : (
              <div
                ref={auditWindow.scrollRef}
                onScroll={auditWindow.onScroll}
                className="w-full overflow-x-auto max-h-[max(260px,calc(100dvh-390px))] overflow-y-auto overscroll-y-contain"
              >
                <table className="w-full min-w-[920px] table-fixed text-xs divide-y divide-border">
                  <colgroup>
                    <col className="w-[14%]" />
                    <col className="w-[21%]" />
                    <col className="w-[12%]" />
                    <col className="w-[12%]" />
                    <col className="w-[11%]" />
                    <col className="w-[30%]" />
                  </colgroup>
                  <thead className="bg-muted/60 sticky top-0 z-10 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Date</th>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Action</th>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Utilisateur</th>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Terminal</th>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">IP</th>
                      <th className="px-3 py-2.5 text-left font-semibold truncate">Détails</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-muted-foreground">
                          Aucun événement enregistré pour ce filtre.
                        </td>
                      </tr>
                    ) : (
                      <>
                        {auditWindow.topSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={6} className="p-0 border-0" style={{ height: auditWindow.topSpacerHeight }} />
                          </tr>
                        )}
                        {auditWindow.visibleItems.map((log) => {
                          const actionLabel = formatAuditActionLabel(log.action);
                          const detailsSummary = formatAuditDetailsSummary(log);
                          return (
                          <tr key={log.id} className="h-[52px] hover:bg-muted/35">
                            <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                              {formatDateTime(log.createdAt)}
                            </td>
                            <td className="px-3 py-2 truncate font-medium" title={actionLabel}>
                              <span
                                className={
                                  log.severity === "critical"
                                    ? "text-red-600"
                                    : log.severity === "warning"
                                      ? "text-amber-700"
                                      : "text-foreground"
                                }
                              >
                                {actionLabel}
                              </span>
                            </td>
                            <td className="px-3 py-2 truncate">{log.username || "-"}</td>
                            <td className="px-3 py-2">
                              <DeviceTypeBadge type={log.deviceType} />
                            </td>
                            <td className="px-3 py-2 font-mono truncate text-muted-foreground">
                              {log.ipAddress || "-"}
                            </td>
                            <td
                              className="px-3 py-2 truncate text-muted-foreground"
                              title={detailsSummary}
                            >
                              {detailsSummary}
                            </td>
                          </tr>
                          );
                        })}
                        {auditWindow.bottomSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={6} className="p-0 border-0" style={{ height: auditWindow.bottomSpacerHeight }} />
                          </tr>
                        )}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODALE : ANALYSE SYNTHÉTIQUE DES TERMINAUX (4 CARTES CENTRÉES) */}
      <Dialog open={analysisModalOpen} onOpenChange={setAnalysisModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-3xl max-h-[90dvh] overflow-y-auto rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-teal-600 shrink-0" />
              Analyse des Terminaux et Sécurité
            </DialogTitle>
            <DialogDescription>
              Synthèse temps réel des terminaux observés, liaisons strictes, alertes et builds autorisés.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <div className="bg-card rounded-xl border border-border shadow-2xs p-4 flex flex-col items-center justify-center text-center gap-1.5 min-w-0">
              <div className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <MonitorSmartphone className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>Terminaux observés</span>
              </div>
              <div className="text-3xl font-bold text-foreground tabular-nums">
                {loadingOverview ? "-" : metrics?.observedDevices ?? 0}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Web : {metrics?.byDeviceType.WEB_BROWSER ?? 0} • PC : {metrics?.byDeviceType.DESKTOP_APP ?? 0} • Mobile : {(metrics?.byDeviceType.PHONE ?? 0) + (metrics?.byDeviceType.TABLET ?? 0)}
              </div>
            </div>

            <div className="bg-card rounded-xl border border-border shadow-2xs p-4 flex flex-col items-center justify-center text-center gap-1.5 min-w-0">
              <div className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <ShieldCheck className="h-4 w-4 text-teal-600 shrink-0" />
                <span>Liaison stricte et Anti-capture</span>
              </div>
              <div className="text-3xl font-bold text-foreground tabular-nums">
                {loadingOverview ? "-" : metrics?.strictBindingEnabled ?? 0}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Liés : {metrics?.boundDevicesCount ?? 0} • Captures autorisées : {metrics?.screenshotsAllowedCount ?? 0}
              </div>
            </div>

            <div className="bg-card rounded-xl border border-border shadow-2xs p-4 flex flex-col items-center justify-center text-center gap-1.5 min-w-0">
              <div className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
                <span>Alertes ANDROID_ID et Émulateurs</span>
              </div>
              <div className="text-3xl font-bold text-foreground tabular-nums">
                {loadingOverview
                  ? "-"
                  : (metrics?.androidIdFallbackCount ?? 0) + (metrics?.emulatorHits14d ?? 0)}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Fallback ANDROID_ID : {metrics?.androidIdFallbackCount ?? 0} • Émulateurs (14j) : {metrics?.emulatorHits14d ?? 0}
              </div>
            </div>

            <div className="bg-card rounded-xl border border-border shadow-2xs p-4 flex flex-col items-center justify-center text-center gap-1.5 min-w-0">
              <div className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <PackageCheck className="h-4 w-4 text-indigo-600 shrink-0" />
                <span>Builds officiels autorisés</span>
              </div>
              <div className="text-3xl font-bold text-foreground tabular-nums">
                {loadingOverview ? "-" : metrics?.activeBuilds ?? 0}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Dépréciés : {metrics?.deprecatedBuilds ?? 0} • Bloqués (14j) : {metrics?.blocked14d ?? 0}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setAnalysisModalOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE : CONFIGURER LES TERMINAUX ET APPLICATIONS D'UN UTILISATEUR */}
      <Dialog open={Boolean(editUserTarget)} onOpenChange={(o) => !o && setEditUserTarget(null)}>
        <DialogContent className="w-[95vw] sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl">
          <DialogHeader>
            <DialogTitle>Politique terminal - {editUserTarget?.username}</DialogTitle>
            <DialogDescription>
              Les supports physiques et les applications autorisées se synchronisent automatiquement pour éviter toute contradiction.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                1. Supports physiques autorisés
              </Label>
              <div className="space-y-2 rounded-lg border border-border p-3">
                {OFFICIAL_DEVICE_TYPES.map((dt) => {
                  const checked = draftAllowedDevices.includes(dt);
                  const locked = Boolean(
                    editUserTarget?.isSuperAdmin && (dt === "WEB_BROWSER" || dt === "DESKTOP_APP")
                  );
                  return (
                    <label
                      key={dt}
                      className={`flex items-center justify-between gap-2 text-sm ${locked ? "opacity-80 cursor-not-allowed" : "cursor-pointer"}`}
                    >
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={checked}
                          disabled={locked}
                          onCheckedChange={() =>
                            toggleCoupledDevice(
                              dt,
                              draftAllowedDevices,
                              draftAllowedApps,
                              setDraftAllowedDevices,
                              setDraftAllowedApps,
                              Boolean(editUserTarget?.isSuperAdmin)
                            )
                          }
                        />
                        <span>{DEVICE_TYPE_LABELS[dt]}</span>
                        {locked && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                            Protégé
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-muted-foreground">{dt}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  2. Applications autorisées (APK, Desktop, Web)
                </Label>
                <button
                  type="button"
                  className="text-[11px] font-medium text-emerald-700 hover:underline whitespace-nowrap"
                  onClick={() =>
                    setDraftAllowedApps((prev) =>
                      prev === null
                        ? dynamicAppCatalog
                            .filter((a) => isAppCompatibleWithDevices(a.channel, draftAllowedDevices))
                            .map((a) => a.key.toLowerCase())
                        : null
                    )
                  }
                >
                  {draftAllowedApps === null ? "Restreindre par application" : "Tout autoriser (selon supports)"}
                </button>
              </div>
              <div className="space-y-2 rounded-lg border border-border p-3">
                {draftAllowedApps === null ? (
                  <p className="text-xs text-muted-foreground">
                    Toutes les applications compatibles avec les supports cochés ci-dessus sont autorisées automatiquement. Cliquez sur « Restreindre par application » pour cibler un APK ou logiciel précis.
                  </p>
                ) : (
                  dynamicAppCatalog.map((app) => {
                    const key = app.key.toLowerCase();
                    const compatible = isAppCompatibleWithDevices(app.channel, draftAllowedDevices);
                    const checked = draftAllowedApps.includes(key);
                    const locked = Boolean(editUserTarget?.isSuperAdmin && key === "web");
                    return (
                      <label
                        key={app.key}
                        className={`flex items-center justify-between gap-2 text-sm ${
                          locked ? "opacity-80 cursor-not-allowed" : "cursor-pointer"
                        } ${!compatible && !checked ? "opacity-60" : ""}`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Checkbox
                            checked={checked}
                            disabled={locked}
                            onCheckedChange={() =>
                              toggleCoupledApp(
                                app,
                                draftAllowedDevices,
                                draftAllowedApps,
                                setDraftAllowedDevices,
                                setDraftAllowedApps,
                                Boolean(editUserTarget?.isSuperAdmin)
                              )
                            }
                          />
                          <span className="truncate font-medium">{app.label}</span>
                          {!compatible && (
                            <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                              (active le support au clic)
                            </span>
                          )}
                        </div>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold whitespace-nowrap ${app.badgeClass}`}
                        >
                          {app.domainLabel}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">Autoriser les captures d&apos;écran</div>
                <div className="text-xs text-muted-foreground">
                  Par défaut bloqué (FLAG_SECURE Android et setContentProtection Windows).
                </div>
              </div>
              <Switch
                checked={draftAllowScreenshots}
                onCheckedChange={setDraftAllowScreenshots}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">Liaison stricte à un appareil unique</div>
                <div className="text-xs text-muted-foreground">
                  Verrouille le compte sur l&apos;empreinte matérielle du premier appareil connecté.
                </div>
              </div>
              <Switch
                checked={draftStrictBinding}
                onCheckedChange={setDraftStrictBinding}
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditUserTarget(null)}>
              Annuler
            </Button>
            <Button
              disabled={patchUserMutation.isPending || !editUserTarget}
              onClick={() => {
                if (!editUserTarget) return;
                patchUserMutation.mutate({
                  userId: editUserTarget.id,
                  allowedDevices: draftAllowedDevices,
                  allowedApps: draftAllowedApps,
                  allowScreenshots: draftAllowScreenshots,
                  strictDeviceBinding: draftStrictBinding,
                });
              }}
            >
              <CheckCircle2 className="h-4 w-4 mr-1.5" />
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE : APPLIQUER UNE POLITIQUE TERMINAUX ET APPLICATIONS PAR RÔLE */}
      <Dialog open={rolePolicyOpen} onOpenChange={setRolePolicyOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="h-5 w-5 text-emerald-700 shrink-0" />
              {bulkApplyMode === "selection"
                ? `Appliquer à ${selectedUserIds.length} compte(s) sélectionné(s)`
                : "Appliquer par rôle"}
            </DialogTitle>
            <DialogDescription>
              {bulkApplyMode === "selection"
                ? "Définissez les supports et applications autorisés pour tous les comptes cochés en un clic (hors SuperAdmin protégés)."
                : "Définissez les supports et applications autorisés pour tous les comptes d'un rôle en un clic (hors comptes SuperAdmin protégés)."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {bulkApplyMode === "role" ? (
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Rôle cible
                </Label>
                <Select value={rolePolicyTarget} onValueChange={setRolePolicyTarget}>
                  <SelectTrigger className="h-9 text-sm bg-background">
                    <SelectValue placeholder="Choisir un rôle" />
                  </SelectTrigger>
                  <SelectContent>
                    {dynamicRoleOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label} ({opt.count})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 font-medium">
                Cible : {selectedUserIds.length} compte(s) coché(s) dans le tableau. Vous pourrez toujours ajuster un compte individuellement ensuite.
              </div>
            )}

            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                1. Supports physiques autorisés
              </Label>
              <div className="space-y-2 rounded-lg border border-border p-3">
                {OFFICIAL_DEVICE_TYPES.map((dt) => {
                  const checked = roleDraftDevices.includes(dt);
                  return (
                    <label key={dt} className="flex items-center justify-between gap-2 text-sm cursor-pointer">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() =>
                            toggleCoupledDevice(
                              dt,
                              roleDraftDevices,
                              roleDraftApps,
                              setRoleDraftDevices,
                              setRoleDraftApps,
                              false
                            )
                          }
                        />
                        <span>{DEVICE_TYPE_LABELS[dt]}</span>
                      </div>
                      <span className="text-[11px] font-mono text-muted-foreground">{dt}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  2. Applications autorisées
                </Label>
                <button
                  type="button"
                  className="text-[11px] font-medium text-emerald-700 hover:underline whitespace-nowrap"
                  onClick={() =>
                    setRoleDraftApps((prev) =>
                      prev === null
                        ? dynamicAppCatalog
                            .filter((a) => isAppCompatibleWithDevices(a.channel, roleDraftDevices))
                            .map((a) => a.key.toLowerCase())
                        : null
                    )
                  }
                >
                  {roleDraftApps === null ? "Restreindre par application" : "Tout autoriser (selon supports)"}
                </button>
              </div>
              <div className="space-y-2 rounded-lg border border-border p-3">
                {roleDraftApps === null ? (
                  <p className="text-xs text-muted-foreground">
                    Toutes les applications compatibles avec les supports sélectionnés seront autorisées pour ce rôle.
                  </p>
                ) : (
                  dynamicAppCatalog.map((app) => {
                    const key = app.key.toLowerCase();
                    const compatible = isAppCompatibleWithDevices(app.channel, roleDraftDevices);
                    const checked = roleDraftApps.includes(key);
                    return (
                      <label
                        key={app.key}
                        className={`flex items-center justify-between gap-2 text-sm cursor-pointer ${
                          !compatible && !checked ? "opacity-60" : ""
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() =>
                              toggleCoupledApp(
                                app,
                                roleDraftDevices,
                                roleDraftApps,
                                setRoleDraftDevices,
                                setRoleDraftApps,
                                false
                              )
                            }
                          />
                          <span className="truncate font-medium">{app.label}</span>
                        </div>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold whitespace-nowrap ${app.badgeClass}`}
                        >
                          {app.domainLabel}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Captures d&apos;écran</Label>
                <Select
                  value={roleDraftScreenshotsMode}
                  onValueChange={(v) => setRoleDraftScreenshotsMode(v as "keep" | "allow" | "block")}
                >
                  <SelectTrigger className="h-9 text-xs bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="keep">Conserver l&apos;existant</SelectItem>
                    <SelectItem value="block">Bloquer (recommandé)</SelectItem>
                    <SelectItem value="allow">Autoriser</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Liaison stricte</Label>
                <Select
                  value={roleDraftBindingMode}
                  onValueChange={(v) => setRoleDraftBindingMode(v as "keep" | "enable" | "disable")}
                >
                  <SelectTrigger className="h-9 text-xs bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="keep">Conserver l&apos;existant</SelectItem>
                    <SelectItem value="enable">Activer</SelectItem>
                    <SelectItem value="disable">Désactiver</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRolePolicyOpen(false)}>
              Annuler
            </Button>
            <Button
              disabled={
                applyRolePolicyMutation.isPending ||
                (bulkApplyMode === "selection" ? selectedUserIds.length === 0 : !rolePolicyTarget)
              }
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
              onClick={() =>
                applyRolePolicyMutation.mutate({
                  ...(bulkApplyMode === "selection"
                    ? { userIds: selectedUserIds }
                    : { roleFilter: rolePolicyTarget }),
                  allowedDevices: roleDraftDevices,
                  allowedApps: roleDraftApps,
                  ...(roleDraftScreenshotsMode !== "keep"
                    ? { allowScreenshots: roleDraftScreenshotsMode === "allow" }
                    : {}),
                  ...(roleDraftBindingMode !== "keep"
                    ? { strictDeviceBinding: roleDraftBindingMode === "enable" }
                    : {}),
                })
              }
            >
              <CheckCircle2 className="h-4 w-4 mr-1.5" />
              {bulkApplyMode === "selection"
                ? `Appliquer (${selectedUserIds.length})`
                : "Appliquer au rôle"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE : ENREGISTRER UN BUILD OFFICIEL */}
      <Dialog open={addBuildOpen} onOpenChange={setAddBuildOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl">
          <DialogHeader>
            <DialogTitle>Enregistrer un build officiel autorisé</DialogTitle>
            <DialogDescription>
              Ajoutez l&apos;empreinte SHA-256 du certificat APK ou calculez-la directement depuis le fichier app.asar Desktop.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Type de client</Label>
                <Select
                  value={buildClientType}
                  onValueChange={(v) => {
                    const nextType = v as "APK" | "DESKTOP";
                    setBuildClientType(nextType);
                    if (nextType === "DESKTOP" && buildAppChannel.endsWith("-apk")) {
                      setBuildAppChannel("chasse-desktop");
                    } else if (nextType === "APK" && buildAppChannel.endsWith("-desktop")) {
                      setBuildAppChannel("chasse-apk");
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DESKTOP">DESKTOP (Electron)</SelectItem>
                    <SelectItem value="APK">APK (Android)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Application / Canal</Label>
                <Input
                  value={buildAppChannel}
                  onChange={(e) => setBuildAppChannel(e.target.value)}
                  placeholder="ex: chasse-desktop, chasse-apk, alerte-apk, cites-apk"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Version</Label>
              <Input
                value={buildVersion}
                onChange={(e) => setBuildVersion(e.target.value)}
                placeholder="ex: 1.2.4 ou 1.0.0"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>Signature SHA-256 (64 caractères hexadécimaux)</Label>
                {buildClientType === "DESKTOP" && (
                  <label className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:underline cursor-pointer whitespace-nowrap">
                    <FileUp className="h-3.5 w-3.5 shrink-0" />
                    <span>{hashingLocalFile ? "Calcul..." : "Lire app.asar"}</span>
                    <input
                      type="file"
                      accept=".asar"
                      className="hidden"
                      onChange={(e) => {
                        void handleHashLocalDesktopFile(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                )}
              </div>
              <Input
                value={buildHash}
                onChange={(e) => setBuildHash(e.target.value)}
                placeholder="ex: a1b2c3d4..."
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label>Notes (optionnel)</Label>
              <Input
                value={buildNotes}
                onChange={(e) => setBuildNotes(e.target.value)}
                placeholder="ex: Release production signée"
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <div className="pr-2">
                <div className="text-xs font-medium">Activer immédiatement (Mode strict)</div>
                <div className="text-[11px] text-muted-foreground">
                  Désactivez pour pré-enregistrer en mode observation sans bloquer ce canal.
                </div>
              </div>
              <Switch checked={buildIsActive} onCheckedChange={setBuildIsActive} />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setAddBuildOpen(false)}>
              Annuler
            </Button>
            <Button
              disabled={createBuildMutation.isPending || !buildVersion.trim() || !buildHash.trim()}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
              onClick={() => createBuildMutation.mutate()}
            >
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE : DÉTAILS D'UN BUILD AUTORISÉ */}
      <Dialog open={Boolean(buildDetailTarget)} onOpenChange={(o) => !o && setBuildDetailTarget(null)}>
        <DialogContent className="w-[95vw] sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <PackageCheck className="h-4 w-4 text-emerald-700" />
              <span>Détails du build officiel</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {buildDetailTarget?.clientType} - {buildDetailTarget?.appChannel} (v
              {buildDetailTarget?.versionLabel.replace(/^v/i, "")})
            </DialogDescription>
          </DialogHeader>

          {buildDetailTarget && (
            <div className="space-y-3 py-1 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                  <div className="text-[11px] text-muted-foreground">Statut contrôle</div>
                  <div className="font-semibold mt-0.5">
                    {buildDetailTarget.isActive ? "Actif (Mode strict)" : "Mode observation"}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                  <div className="text-[11px] text-muted-foreground">Appareils observés</div>
                  <div className="font-semibold mt-0.5">
                    {buildDetailTarget.observedUsersCount ?? 0} actif(s)
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                  <div className="text-[11px] text-muted-foreground">Enregistré le</div>
                  <div className="font-medium mt-0.5">{formatDateTime(buildDetailTarget.createdAt)}</div>
                </div>
                <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                  <div className="text-[11px] text-muted-foreground">Dernière activité</div>
                  <div className="font-medium mt-0.5">{formatDateTime(buildDetailTarget.lastSeenAt)}</div>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-muted/20 p-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">Signature SHA-256 complète</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void copyHashToClipboard(buildDetailTarget.signatureHash)}
                    className="h-6 px-2 text-[11px] gap-1"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Copier</span>
                  </Button>
                </div>
                <code className="block font-mono text-[11px] break-all text-foreground">
                  {buildDetailTarget.signatureHash}
                </code>
              </div>

              {buildDetailTarget.notes && (
                <div className="rounded-lg border border-border bg-muted/20 p-2.5 space-y-1">
                  <div className="text-[11px] text-muted-foreground">Notes</div>
                  <p className="text-foreground">{buildDetailTarget.notes}</p>
                </div>
              )}

              <DialogFooter className="gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-red-600 border-red-200 hover:bg-red-50"
                  onClick={() => {
                    const target = buildDetailTarget;
                    setBuildDetailTarget(null);
                    setDeleteBuildTarget(target);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 mr-1" />
                  Supprimer
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setBuildDetailTarget(null)}>
                  Fermer
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* CONFIRMATION SCODI : DÉLIER UN APPAREIL */}
      <AlertDialog open={Boolean(unbindTarget)} onOpenChange={(o) => !o && setUnbindTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Délier l&apos;appareil de {unbindTarget?.username} ?</AlertDialogTitle>
            <AlertDialogDescription>
              L&apos;empreinte liée actuelle sera effacée et les sessions actives de ce compte seront immédiatement fermées. Le prochain terminal autorisé qui se connectera sera automatiquement associé.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700 text-white"
              onClick={() => unbindTarget && unbindMutation.mutate(unbindTarget.id)}
            >
              Délier l&apos;appareil
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* CONFIRMATION SCODI : SUPPRIMER UN BUILD */}
      <AlertDialog
        open={Boolean(deleteBuildTarget)}
        onOpenChange={(o) => !o && setDeleteBuildTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer le build {deleteBuildTarget?.versionLabel} ?</AlertDialogTitle>
            <AlertDialogDescription>
              Cette signature SHA-256 ne sera plus reconnue en mode strict.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700 text-white"
              onClick={() => deleteBuildTarget && deleteBuildMutation.mutate(deleteBuildTarget.id)}
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
