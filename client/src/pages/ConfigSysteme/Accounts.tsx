import AddAgentForm from "@/components/agents/AddAgentForm";
import HuntingCampaignCard from "@/components/settings/HuntingCampaignCard";
import ExportActionPoliciesCard from "@/components/superadmin/ExportActionPoliciesCard";
import NavMenuVisibilityTab from "@/components/superadmin/NavMenuVisibilityTab";
import PartnerApiAccountsTab, { type PartnerDirectoryItem } from "@/components/superadmin/PartnerApiAccountsTab";
import { MsnBuddyIcon } from "@/components/superadmin/PartnerAllowedContactsManager";
import { exportMultiSheetExcel } from "@/lib/excelWorkbook";
import AgentForm from "@/components/agents/AgentForm";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle
} from "@/components/ui/card";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
    Table,
    TableBody,
    TableCaption,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import {
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
} from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { useAuth } from "@/contexts/AuthContext";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { usePortalDomains } from "@/hooks/usePortalDomains";
import { isUserSuperAdmin } from "@/utils/navigation";
import { apiRequest } from "@/lib/queryClient";
import { exportArrayToCsv } from "@/utils/export";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Filter, KeyRound, Laptop, LayoutGrid, Loader2, MapPin, Settings2, Users as UsersIcon } from "lucide-react";

function VirtualScrollWrapper<T>({
  items,
  rowHeight,
  resetKey,
  className,
  children,
}: {
  items: readonly T[];
  rowHeight: number;
  resetKey: string;
  className: string;
  children: (win: {
    visibleItems: T[];
    topSpacerHeight: number;
    bottomSpacerHeight: number;
  }) => React.ReactNode;
}) {
  const win = useVirtualTableWindow(items, {
    rowHeight,
    viewportHeight: 520,
    overscan: 12,
    threshold: 40,
    resetKey,
  });
  return (
    <div ref={win.scrollRef} onScroll={win.onScroll} className={className}>
      {children(win)}
    </div>
  );
}

type UserActivitySummary = {
  userId: number;
  isOnline: boolean;
  lastSeenAt: string | null;
  disconnectedAt: string | null;
  deviceLabel: string;
  domain: string | null;
  ipAddress: string | null;
  passwordResetCount: number;
  passwordChangeCount: number;
};

function formatDisconnectDuration(iso?: string | null): string {
  if (!iso) return "Jamais connecté";
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return "Inconnu";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "à l'instant";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `il y a ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `il y a ${diffH} h`;
  const diffD = Math.floor(diffH / 24);
  if (diffD < 30) return `depuis ${diffD} j`;
  return `le ${new Date(ts).toLocaleDateString("fr-FR")}`;
}
import { AlertTriangle, Check, ChevronDownIcon, Download, Edit, Eye, EyeOff, Printer, RefreshCw, Search, Trash2, User, UserPlus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

// Types
type TabKey = 'allUsers' | 'admins' | 'agents' | 'subagents' | 'guides' | 'hunters' | 'amodiataires' | 'kpiObservers';

interface User {
  id: number;
  username: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: 'admin' | 'agent' | 'sub-agent' | 'hunter' | 'guide' | 'hunting-guide' | 'amodiataire';
  phone: string | null;
  region?: string | null;
  isSuspended?: boolean;
  matricule?: string | null;
  serviceLocation?: string | null;
  assignmentPost?: string | null;
  guideId?: number;  // ID référençant un guide de chasse
  isKpiObserver?: boolean;
  roleMetierLabel?: string | null;
  activeDomains?: string[];
}

interface Guide {
  id: number;
  lastName: string;
  firstName: string;
  phone: string;
  zone?: string | null;
  region?: string | null;
  idNumber: string;
  photo?: string | null;
  userId?: number;  // ID référençant l'utilisateur associé
  username?: string; // Nom d'utilisateur associé
}

export default function Accounts() {
  const { user: authUser } = useAuth();
  const isViewerSuperAdmin = isUserSuperAdmin(authUser);
  const { toast } = useToast();
  const { showExportCsv, canExportCsv, guardExportCsv, canPrint, guardPrint } = useActionPolicy("accounts");
  const queryClient = useQueryClient();
  const [agentPermitAccessUnavailable, setAgentPermitAccessUnavailable] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [isResetPasswordDialogOpen, setIsResetPasswordDialogOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [deletingGuide, setDeletingGuide] = useState<Guide | null>(null);
  const [isEditAgentDialogOpen, setIsEditAgentDialogOpen] = useState(false);
  const [isSuspensionDialogOpen, setIsSuspensionDialogOpen] = useState(false);
  const [suspensionAction, setSuspensionAction] = useState<'suspend' | 'reactivate'>('suspend');
  const [isAddAgentDialogOpen, setIsAddAgentDialogOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [onlyOnline, setOnlyOnline] = useState(false);
  const [selectedDomain, setSelectedDomain] = useState<string>("ALL");
  const [selectedRoleTab, setSelectedRoleTab] = useState<TabKey>("allUsers");
  const { activeDomaines: portalDomaines } = usePortalDomains();
  const [selectedIdsByTab, setSelectedIdsByTab] = useState<Partial<Record<TabKey, number[]>>>({});
  const [bulkDeleteTarget, setBulkDeleteTarget] = useState<{
    tab: TabKey;
    ids: number[];
    label: string;
  } | null>(null);

  // --- Feature flag: filtrage régional des zones protégées ---
  const { data: regionalProtectedFilterData, isLoading: isLoadingRegionalProtectedFilter } = useQuery<{ enabled: boolean }>({
    queryKey: ["/api/settings/regional-filter-protected-zones"],
    queryFn: async () =>
      apiRequest<{ enabled: boolean }>({
        url: "/api/settings/regional-filter-protected-zones",
        method: "GET",
      }),
    refetchOnWindowFocus: false,
  });

  const toggleRegionalProtectedFilterMutation = useMutation({
    mutationFn: async (enabled: boolean) =>
      apiRequest<{ enabled: boolean }>({
        url: "/api/settings/regional-filter-protected-zones",
        method: "POST",
        data: { enabled },
      }),
    onSuccess: (_data, enabled) => {
      queryClient.invalidateQueries({ queryKey: ["/api/settings/regional-filter-protected-zones"] });
      toast({
        title: "Paramètre mis à jour",
        description: enabled
          ? "Filtrage régional des zones protégées activé."
          : "Filtrage régional des zones protégées désactivé.",
      });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: err?.response?.data?.message || "Échec de la mise à jour du filtrage régional.",
      });
    },
  });

  // --- Feature flag: visibilité des zones amodiées sur la carte des amodiataires ---
  const { data: amodiataireMapZonesData, isLoading: isLoadingAmodiataireMapZones } = useQuery<{ enabled: boolean }>({
    queryKey: ["/api/settings/amodiataire-map-zones"],
    queryFn: async () =>
      apiRequest<{ enabled: boolean }>({
        url: "/api/settings/amodiataire-map-zones",
        method: "GET",
      }),
    refetchOnWindowFocus: false,
  });

  const toggleAmodiataireMapZonesMutation = useMutation({
    mutationFn: async (enabled: boolean) =>
      apiRequest<{ enabled: boolean }>({
        url: "/api/settings/amodiataire-map-zones",
        method: "POST",
        data: { enabled },
      }),
    onSuccess: (_data, enabled) => {
      queryClient.invalidateQueries({ queryKey: ["/api/settings/amodiataire-map-zones"] });
      toast({
        title: "Paramètre mis à jour",
        description: enabled
          ? "Les amodiataires peuvent visualiser leurs zones amodiées sur la carte."
          : "Les zones amodiées sont désormais masquées sur la carte des amodiataires.",
      });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: err?.response?.data?.message || "Échec de la mise à jour de l'option carte amodiataires.",
      });
    },
  });

  // --- Validation modulaire des déclarations de guides ---
  const [autoDelayHoursInput, setAutoDelayHoursInput] = useState<string>("24");
  const { data: guideValidationData, isLoading: isLoadingGuideValidation } = useQuery<{
    autoApproveImmediate: boolean;
    autoApproveDelayHours: number;
  }>({
    queryKey: ["/api/settings/guide-declaration-validation"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{
          autoApproveImmediate?: boolean;
          autoApproveDelayHours?: number;
        }>({
          url: "/api/settings/guide-declaration-validation",
          method: "GET",
          silent: true,
        });
        const hours = Math.round(Number(res?.autoApproveDelayHours ?? 24));
        return {
          autoApproveImmediate: Boolean(res?.autoApproveImmediate),
          autoApproveDelayHours: Number.isFinite(hours) && hours >= 1 && hours <= 168 ? hours : 24,
        };
      } catch {
        return { autoApproveImmediate: false, autoApproveDelayHours: 24 };
      }
    },
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (guideValidationData?.autoApproveDelayHours) {
      setAutoDelayHoursInput(String(guideValidationData.autoApproveDelayHours));
    }
  }, [guideValidationData?.autoApproveDelayHours]);

  const updateGuideValidationMutation = useMutation({
    mutationFn: async (payload: { autoApproveImmediate: boolean; autoApproveDelayHours: number }) =>
      apiRequest<{ autoApproveImmediate: boolean; autoApproveDelayHours: number }>({
        url: "/api/settings/guide-declaration-validation",
        method: "POST",
        data: payload,
      }),
    onSuccess: (res) => {
      const saved = {
        autoApproveImmediate: Boolean(res?.autoApproveImmediate),
        autoApproveDelayHours: Math.max(1, Math.min(168, Math.round(Number(res?.autoApproveDelayHours ?? 24)))),
      };
      setAutoDelayHoursInput(String(saved.autoApproveDelayHours));
      queryClient.setQueryData(["/api/settings/guide-declaration-validation"], saved);
      toast({
        title: "Option de validation mise à jour",
        description: saved.autoApproveImmediate
          ? "Les déclarations des guides sont désormais validées immédiatement."
          : `Validation manuelle active avec validation automatique après ${saved.autoApproveDelayHours}h.`,
      });
    },
    onError: (err: any) => {
      setAutoDelayHoursInput(String(guideValidationData?.autoApproveDelayHours ?? 24));
      toast({
        variant: "destructive",
        title: "Erreur",
        description: err?.response?.data?.message || err?.message || "Impossible de mettre à jour cette option.",
      });
    },
  });

  const commitAutoDelayHours = () => {
    const currentHours = guideValidationData?.autoApproveDelayHours ?? 24;
    const parsed = Math.round(Number(autoDelayHoursInput));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 168) {
      setAutoDelayHoursInput(String(currentHours));
      toast({
        variant: "destructive",
        title: "Valeur invalide",
        description: "Le délai automatique doit être compris entre 1 et 168 heures.",
      });
      return;
    }
    if (parsed !== currentHours) {
      updateGuideValidationMutation.mutate({
        autoApproveImmediate: Boolean(guideValidationData?.autoApproveImmediate),
        autoApproveDelayHours: parsed,
      });
    } else {
      setAutoDelayHoursInput(String(parsed));
    }
  };

  // --- Feature flag: override national pour agents ---
  const { data: nationalOverrideData, isLoading: isLoadingOverride } = useQuery<{ enabled: boolean}>({
    queryKey: ["/api/settings/national-override"],
    queryFn: async () => apiRequest<{ enabled: boolean}>({ url: "/api/settings/national-override", method: "GET" }),
    refetchOnWindowFocus: false,
  });

  // --- Feature flag: allow agents to open hunter permit details from hunter modal ---
  // local fallback key (used when backend route is not available)
  const AGENT_PERMIT_ACCESS_LOCAL_KEY = 'agentPermitAccess';
  const readLocalAgentPermitAccess = () => {
    try {
      if (typeof window === 'undefined') return null;
      const raw = localStorage.getItem(AGENT_PERMIT_ACCESS_LOCAL_KEY);
      if (!raw) return null;
      return { enabled: raw === 'true' } as { enabled: boolean };
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return null;
     }
  };

  const { data: agentPermitAccessData, isLoading: isLoadingAgentPermitAccess } = useQuery<{ enabled: boolean } | null>({
    queryKey: ["/api/settings/agent-permit-access"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ enabled: boolean }>({ url: "/api/settings/agent-permit-access", method: "GET" });
        return res as any;
      } catch (err: any) {
        // If backend route not found (404) or other error, fallback to localStorage
        console.warn('agent-permit-access fetch failed, falling back to localStorage', err?.message || err);
        try { setAgentPermitAccessUnavailable(true); } catch (_) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', _);  }
        const local = readLocalAgentPermitAccess();
        return local ?? { enabled: false };
      }
    },
    initialData: readLocalAgentPermitAccess() ?? { enabled: false },
    refetchOnWindowFocus: false,
    retry: false,
  });

  const toggleAgentPermitAccessMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      // Attempt server update first
      return apiRequest<{ enabled: boolean }>({ url: "/api/settings/agent-permit-access", method: "PUT", data: { enabled } });
    },
    onMutate: async (enabled: boolean) => {
      const key = ["/api/settings/agent-permit-access"];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, { enabled });
      return { previous };
    },
    onError: (err: any, variables: any, context: any) => {
      // If backend route missing (404) or network error, persist locally so the toggle doesn't immediately revert
      const status = err?.status || err?.response?.status;
      const msg = err?.response?.data?.message || err?.message || "Échec de la mise à jour du paramètre.";
      if (status === 404 || String(msg).toLowerCase().includes('route') || String(msg).toLowerCase().includes('non trouv')) {
        try {
          if (typeof window !== 'undefined') {
            localStorage.setItem(AGENT_PERMIT_ACCESS_LOCAL_KEY, String(variables));
          }
          queryClient.setQueryData(["/api/settings/agent-permit-access"], { enabled: variables });
          toast({ title: "Paramètre enregistré localement", description: "Le backend ne fournit pas encore ce paramètre. La valeur est conservée localement pour votre navigateur.", });
          return;
        } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
          // fallback to showing error
         }
      }
      // generic rollback
      toast({ variant: "destructive", title: "Erreur", description: msg });
      if (context?.previous) {
        queryClient.setQueryData(["/api/settings/agent-permit-access"], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/settings/agent-permit-access"] });
    }
  });

  const toggleOverrideMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      return apiRequest<{ enabled: boolean}>({ url: "/api/settings/national-override", method: "PUT", data: { enabled } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/settings/national-override"] });
      toast({ title: "Paramètre mis à jour", description: "L'autorisation nationale pour les agents a été mise à jour." });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message || "Échec de la mise à jour du paramètre.";
      toast({ variant: "destructive", title: "Erreur", description: msg });
    }
  });

  // Tolérance GPS silencieuse des déclarations de chasse (défaut 2 min, entre 1 et 60 min)
  const [gpsToleranceInput, setGpsToleranceInput] = useState<string>("2");
  const { data: gpsToleranceData } = useQuery<{ maxAgeMinutes: number }>({
    queryKey: ["/api/settings/declaration-gps-tolerance"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ maxAgeMinutes?: number }>({
          url: "/api/settings/declaration-gps-tolerance",
          method: "GET",
          silent: true,
        });
        const val = Math.round(Number((res as any)?.maxAgeMinutes ?? 2));
        return { maxAgeMinutes: Number.isFinite(val) && val >= 1 && val <= 60 ? val : 2 };
      } catch {
        return { maxAgeMinutes: 2 };
      }
    },
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (gpsToleranceData?.maxAgeMinutes) {
      setGpsToleranceInput(String(gpsToleranceData.maxAgeMinutes));
    }
  }, [gpsToleranceData?.maxAgeMinutes]);

  const updateGpsToleranceMutation = useMutation({
    mutationFn: async (maxAgeMinutes: number) =>
      apiRequest<{ maxAgeMinutes: number }>({
        url: "/api/settings/declaration-gps-tolerance",
        method: "POST",
        data: { maxAgeMinutes },
      }),
    onSuccess: (res, value) => {
      const saved = Math.round(Number((res as any)?.maxAgeMinutes ?? value));
      setGpsToleranceInput(String(saved));
      queryClient.setQueryData(["/api/settings/declaration-gps-tolerance"], { maxAgeMinutes: saved });
      toast({
        title: "Tolérance GPS enregistrée",
        description: `Durée définie à ${saved} min en cas de coupure temporaire du signal.`,
      });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message || err?.message || "Impossible d'enregistrer la tolérance GPS.";
      setGpsToleranceInput(String(gpsToleranceData?.maxAgeMinutes ?? 2));
      toast({ variant: "destructive", title: "Erreur", description: msg });
    },
  });

  const commitGpsTolerance = () => {
    const currentSaved = gpsToleranceData?.maxAgeMinutes ?? 2;
    const parsed = Math.round(Number(gpsToleranceInput));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 60) {
      setGpsToleranceInput(String(currentSaved));
      toast({
        variant: "destructive",
        title: "Valeur invalide",
        description: "La tolérance GPS doit être comprise entre 1 et 60 minutes.",
      });
      return;
    }
    if (parsed !== currentSaved) {
      updateGpsToleranceMutation.mutate(parsed);
    } else {
      setGpsToleranceInput(String(parsed));
    }
  };

  // Politique du Carnet de Chasse : espèces par défaut par catégorie + mode photo
  type CarnetSpeciesPolicy = {
    showDefaultSpecies: { water: boolean; small: boolean; large: boolean };
    photoMode: "camera_or_default" | "camera_only";
    allowCustomSpeciesName: boolean;
  };
  const DEFAULT_CARNET_SPECIES_POLICY: CarnetSpeciesPolicy = {
    showDefaultSpecies: { water: true, small: true, large: true },
    photoMode: "camera_or_default",
    allowCustomSpeciesName: true,
  };

  const { data: carnetSpeciesPolicyData, isLoading: isLoadingCarnetSpeciesPolicy } = useQuery<CarnetSpeciesPolicy>({
    queryKey: ["/api/settings/carnet-species-policy"],
    queryFn: async () => {
      try {
        const res = await apiRequest<Partial<CarnetSpeciesPolicy>>({
          url: "/api/settings/carnet-species-policy",
          method: "GET",
          silent: true,
        });
        const sds = (res as any)?.showDefaultSpecies || {};
        return {
          showDefaultSpecies: {
            water: sds.water !== false,
            small: sds.small !== false,
            large: sds.large !== false,
          },
          photoMode: (res as any)?.photoMode === "camera_only" ? "camera_only" : "camera_or_default",
          allowCustomSpeciesName: (res as any)?.allowCustomSpeciesName !== false,
        };
      } catch {
        return DEFAULT_CARNET_SPECIES_POLICY;
      }
    },
    refetchOnWindowFocus: false,
  });

  const effectiveCarnetSpeciesPolicy: CarnetSpeciesPolicy = carnetSpeciesPolicyData ?? DEFAULT_CARNET_SPECIES_POLICY;

  const updateCarnetSpeciesPolicyMutation = useMutation({
    mutationFn: async (nextPolicy: CarnetSpeciesPolicy) =>
      apiRequest<CarnetSpeciesPolicy>({
        url: "/api/settings/carnet-species-policy",
        method: "POST",
        data: nextPolicy,
      }),
    onMutate: async (nextPolicy) => {
      const key = ["/api/settings/carnet-species-policy"];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<CarnetSpeciesPolicy>(key);
      queryClient.setQueryData(key, nextPolicy);
      return { previous };
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(["/api/settings/carnet-species-policy"], saved);
      toast({
        title: "Règles du Carnet mises à jour",
        description: "L'affichage des espèces et le mode photo ont été enregistrés.",
      });
    },
    onError: (err: any, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(["/api/settings/carnet-species-policy"], ctx.previous);
      }
      const msg = err?.response?.data?.message || err?.message || "Impossible d'enregistrer les règles du Carnet.";
      toast({ variant: "destructive", title: "Erreur", description: msg });
    },
  });

  // Enregistrement simplifié des chasseurs (Agents uniquement)
  const { data: hunterSimplifiedData, isLoading: isLoadingHunterSimplified } = useQuery<{ enabled: boolean }>({
    queryKey: ["/api/settings/hunter-simplified-creation"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ enabled?: boolean }>({
          url: "/api/settings/hunter-simplified-creation",
          method: "GET",
          silent: true,
        });
        return { enabled: Boolean((res as any)?.enabled) };
      } catch {
        return { enabled: false };
      }
    },
    refetchOnWindowFocus: false,
  });

  const toggleHunterSimplifiedMutation = useMutation({
    mutationFn: async (enabled: boolean) =>
      apiRequest<{ enabled: boolean }>({
        url: "/api/settings/hunter-simplified-creation",
        method: "POST",
        data: { enabled },
      }),
    onMutate: async (enabled) => {
      const key = ["/api/settings/hunter-simplified-creation"];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<{ enabled: boolean }>(key);
      queryClient.setQueryData(key, { enabled });
      return { previous };
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(["/api/settings/hunter-simplified-creation"], saved);
      toast({
        title: saved.enabled ? "Enregistrement simplifié activé" : "Enregistrement complet rétabli",
        description: saved.enabled
          ? "Les agents peuvent créer un chasseur avec Prénom, Nom, Pays / Nationalité, Téléphone et Photo du chasseur uniquement."
          : "Le formulaire complet est de nouveau exigé lors de la création d'un chasseur.",
      });
    },
    onError: (err: any, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(["/api/settings/hunter-simplified-creation"], ctx.previous);
      }
      const msg = err?.response?.data?.message || err?.message || "Impossible de mettre à jour ce paramètre.";
      toast({ variant: "destructive", title: "Erreur", description: msg });
    },
  });

  const { data: usersActivity = [] } = useQuery<UserActivitySummary[]>({
    queryKey: ["/api/domaines/nav-menu/users-activity"],
    queryFn: () =>
      apiRequest<UserActivitySummary[]>({
        url: "/api/domaines/nav-menu/users-activity",
        method: "GET",
        silent: true,
      }),
    enabled: isViewerSuperAdmin,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    staleTime: 15_000,
  });

  const userActivityMap = new Map<number, UserActivitySummary>(
    (Array.isArray(usersActivity) ? usersActivity : []).map((item) => [item.userId, item])
  );
  const onlineUsersCount = (Array.isArray(usersActivity) ? usersActivity : []).filter((a) => a.isOnline).length;

  const {
    data: partnerDirectoryData,
    isLoading: isLoadingPartnerDirectory,
    refetch: refetchPartnerDirectory,
  } = useQuery<{ items: PartnerDirectoryItem[]; total: number }>({
    queryKey: ["/api/superadmin/api-center/partners/activity-directory"],
    queryFn: () =>
      apiRequest<{ items: PartnerDirectoryItem[]; total: number }>({
        url: "/api/superadmin/api-center/partners/activity-directory",
        method: "GET",
        silent: true,
      }),
    enabled: isViewerSuperAdmin,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    staleTime: 15_000,
  });
  const partnerDirectoryItems = Array.isArray(partnerDirectoryData?.items)
    ? partnerDirectoryData.items
    : [];

  // Requête pour récupérer tous les utilisateurs
  const { data: users = [], isLoading, refetch: refetchUsers } = useQuery<User[]>({
    queryKey: ["/api/users", { limit: 1000 }],
    queryFn: async () => {
      const response: any = await apiRequest<any>({ url: "/api/users?limit=1000", method: "GET" });
      // Vérifier si la réponse directe est un tableau
      if (Array.isArray(response)) {
        return response;
      }
      // Vérifier si la réponse est un objet contenant une propriété 'data' qui est un tableau
      if (response && Array.isArray(response.data)) {
        return response.data;
      }
      // Si la structure est inattendue ou si la réponse est vide, retourner un tableau vide pour éviter les erreurs
      console.warn("La réponse de /api/users n'a pas la structure attendue ou est vide:", response);
      return [];
    },
    refetchOnWindowFocus: false,
  });

  console.log('[Accounts.tsx] Données brutes de /api/users:', users);

  // Requête pour récupérer tous les guides de chasse avec leurs infos utilisateur
  const { data: guides = [], isLoading: isLoadingGuides, refetch: refetchGuides } = useQuery<Guide[]>({
    queryKey: ["/api/guides/with-users"],
    queryFn: async () => {
      // Récupérer les guides
      const guidesData = await apiRequest<Guide[]>({ url: "/api/guides", method: "GET" });

      // Les données serveur incluent déjà userId et username via jointure.
      // On sécurise néanmoins en recomplétant depuis /api/users si absent.
      const guideUsers = users.filter(u => u.role === 'guide' || u.role === 'hunting-guide');

      return guidesData.map((guide: Guide) => {
        if (guide.username && guide.userId) return guide;
        // 1) Tentative par clé étrangère (userId)
        let matchingUser = guideUsers.find(u => u.id === guide.userId);
        // 2) Si pas trouvé, tentative par noms
        if (!matchingUser) {
          matchingUser = guideUsers.find(u =>
            (u.firstName?.toLowerCase() === guide.firstName.toLowerCase()) &&
            (u.lastName?.toLowerCase() === guide.lastName.toLowerCase())
          );
        }
        // 3) Si toujours pas, tentative par téléphone
        if (!matchingUser && guide.phone) {
          matchingUser = guideUsers.find(u => (u.phone || '').replace(/\s+/g, '') === (guide.phone || '').replace(/\s+/g, ''));
        }
        return {
          ...guide,
          userId: guide.userId ?? matchingUser?.id,
          username: guide.username ?? matchingUser?.username,
        };
      });
    },
    enabled: !isLoading, // Attendre que les utilisateurs soient chargés
    refetchOnWindowFocus: false,
  });

  const getUserDomainCodes = (u: User): string[] => {
    const raw = Array.isArray(u.activeDomains) ? u.activeDomains : [];
    const cleaned = Array.from(new Set(raw.map((c) => String(c || "").trim().toUpperCase()).filter(Boolean)));
    if (cleaned.length > 0) return cleaned;
    // Compatibilité métier : un compte chasse/guide/amodiataire sans ligne user_domains explicite relève de CHASSE
    if (u.role === "hunter" || u.role === "guide" || u.role === "hunting-guide" || u.role === "amodiataire") {
      return ["CHASSE"];
    }
    return [];
  };

  const domainLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    map.set("CHASSE", "Chasse");
    map.set("ALERTE", "Alerte");
    map.set("CITES", "e-CITES");
    map.set("E-CITES", "e-CITES");
    map.set("REBOISEMENT", "Reboisement");
    map.set("INFRACTIONS", "Infractions");
    map.set("FORET", "Forêts");
    for (const d of portalDomaines || []) {
      const code = String(d.nomDomaine || d.codeSlug || "").trim().toUpperCase();
      if (!code) continue;
      if (!map.has(code)) {
        const pretty = (d.nomDomaine || d.codeSlug || code)
          .toLowerCase()
          .replace(/(^|\s|-)\S/g, (ch: string) => ch.toUpperCase());
        map.set(code, pretty);
      }
    }
    return map;
  }, [portalDomaines]);

  const domainTabs = useMemo(() => {
    const counts = new Map<string, number>();
    let unassignedCount = 0;

    for (const d of portalDomaines || []) {
      const code = String(d.nomDomaine || "").trim().toUpperCase();
      if (code && !counts.has(code)) counts.set(code, 0);
    }

    for (const u of users) {
      const doms = getUserDomainCodes(u);
      if (doms.length === 0) {
        unassignedCount += 1;
        continue;
      }
      for (const code of doms) {
        counts.set(code, (counts.get(code) || 0) + 1);
      }
    }

    const items = Array.from(counts.entries())
      .map(([code, count]) => ({
        code,
        label: domainLabelMap.get(code) || code,
        count,
      }))
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return a.label.localeCompare(b.label, "fr");
      });

    if (unassignedCount > 0) {
      items.push({ code: "NONE", label: "Sans domaine", count: unassignedCount });
    }
    return items;
  }, [portalDomaines, users, domainLabelMap]);

  const scopedUsers = useMemo(() => {
    if (selectedDomain === "ALL" || selectedDomain === "PARTNER_API") return users;
    if (selectedDomain === "NONE") return users.filter((u) => getUserDomainCodes(u).length === 0);
    return users.filter((u) => getUserDomainCodes(u).includes(selectedDomain));
  }, [users, selectedDomain]);

  // Filtrer les utilisateurs par rôle (à l'intérieur du domaine actif)
  const admins = scopedUsers.filter((user: User) => user.role === "admin");
  const agents = scopedUsers.filter((user: User) => user.role === "agent");
  const subAgents = scopedUsers.filter((user: User) => user.role === "sub-agent");
  const hunters = scopedUsers.filter((user: User) => user.role === "hunter");
  const amodiataires = scopedUsers.filter((user: User) => user.role === "amodiataire");
  const kpiObservers = scopedUsers.filter((user: User) => Boolean(user.isKpiObserver));
  const guideUsers = scopedUsers.filter((user: User) => user.role === "guide" || user.role === "hunting-guide");

  // Résoudre le compte utilisateur associé à un guide
  const findGuideUser = (guide: Guide): User | undefined =>
    users.find(
      (u) =>
        (guide.userId != null && u.id === guide.userId) ||
        (u.guideId != null && u.guideId === guide.id)
    );

  const scopedGuides = useMemo(() => {
    if (selectedDomain === "ALL" || selectedDomain === "PARTNER_API") return guides;
    return guides.filter((guide) => {
      const linked = findGuideUser(guide);
      const doms = linked ? getUserDomainCodes(linked) : ["CHASSE"];
      if (selectedDomain === "NONE") return doms.length === 0;
      return doms.includes(selectedDomain);
    });
  }, [guides, users, selectedDomain]);

  console.log('[Accounts.tsx] Agents Régionaux filtrés:', agents);
  console.log('[Accounts.tsx] Agents Secteurs filtrés:', subAgents);

  // Filtrage des utilisateurs par recherche + filtre "En ligne"
  const filterUsers = <T extends { id?: number; username?: string | null; firstName?: string | null; lastName?: string | null; email?: string | null; phone?: string | null; region?: string | null }>(userList: T[]): T[] => {
    const searchLower = searchTerm.trim().toLowerCase();
    return userList.filter((user) => {
      if (onlyOnline && (!user.id || !userActivityMap.get(user.id)?.isOnline)) {
        return false;
      }
      if (!searchLower) return true;
      return (
        (user.username || "").toLowerCase().includes(searchLower) ||
        (user.firstName || "").toLowerCase().includes(searchLower) ||
        (user.lastName || "").toLowerCase().includes(searchLower) ||
        (user.email || "").toLowerCase().includes(searchLower) ||
        (user.phone || "").toLowerCase().includes(searchLower) ||
        (user.region || "").toLowerCase().includes(searchLower)
      );
    });
  };

  // Filtrage des guides par recherche + filtre "En ligne" (dans le domaine actif)
  const filteredGuides = scopedGuides.filter((guide) => {
    if (onlyOnline) {
      const linkedUser = findGuideUser(guide);
      const uid = guide.userId ?? linkedUser?.id;
      if (!uid || !userActivityMap.get(uid)?.isOnline) return false;
    }
    const searchLower = searchTerm.trim().toLowerCase();
    if (!searchLower) return true;
    return (
      guide.lastName.toLowerCase().includes(searchLower) ||
      guide.firstName.toLowerCase().includes(searchLower) ||
      guide.phone.toLowerCase().includes(searchLower) ||
      (guide.zone && guide.zone.toLowerCase().includes(searchLower)) ||
      (guide.region && guide.region.toLowerCase().includes(searchLower)) ||
      guide.idNumber.toLowerCase().includes(searchLower) ||
      (guide.username && guide.username.toLowerCase().includes(searchLower))
    );
  });

  // Helpers sélection multiple par onglet (hors administrateurs)
  const toggleRowSelection = (tab: TabKey, id: number) => {
    setSelectedIdsByTab((prev) => {
      const current = prev[tab] || [];
      const next = current.includes(id)
        ? current.filter((x) => x !== id)
        : [...current, id];
      return { ...prev, [tab]: next };
    });
  };

  const toggleSelectAllInTab = (tab: TabKey, eligibleIds: number[]) => {
    setSelectedIdsByTab((prev) => {
      const current = prev[tab] || [];
      const allSelected =
        eligibleIds.length > 0 && eligibleIds.every((id) => current.includes(id));
      return {
        ...prev,
        [tab]: allSelected ? [] : eligibleIds,
      };
    });
  };

  const clearTabSelection = (tab: TabKey) => {
    setSelectedIdsByTab((prev) => ({ ...prev, [tab]: [] }));
  };

  // Mutation pour réinitialiser le mot de passe d'un utilisateur
  const resetPasswordMutation = useMutation({
    mutationFn: async ({ userId, password }: { userId: number; password: string }) => {
      return apiRequest({
        url: `/api/users/${userId}`,
        method: "PUT",
        data: { password },
      });
    },
    onSuccess: () => {
      toast({
        title: "Mot de passe réinitialisé",
        description: "Le mot de passe a été mis à jour avec succès.",
      });
      setIsResetPasswordDialogOpen(false);
      setNewPassword("");
      setConfirmPassword("");
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
    },
    onError: () => {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Échec de la réinitialisation du mot de passe.",
      });
    },
  });

  // Mutation unifiée pour supprimer un guide de chasse individuellement
  const deleteGuideMutation = useMutation({
    mutationFn: async (guideId: number) => {
      return apiRequest({
        url: `/api/guides/${guideId}?force=true`,
        method: "DELETE",
      });
    },
    onSuccess: () => {
      toast({
        title: "Guide de chasse supprimé",
        description: "Le guide de chasse et son compte associé ont été supprimés.",
      });
      setDeletingGuide(null);
      queryClient.invalidateQueries({ queryKey: ["/api/guides/with-users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/guides"] });
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: error?.response?.data?.message || "Échec de la suppression du guide de chasse.",
      });
    },
  });

  // Mutation unifiée pour suppression groupée de la sélection dans un onglet (hors admins)
  const bulkDeleteMutation = useMutation({
    mutationFn: async ({ tab, ids }: { tab: TabKey; ids: number[] }) => {
      const promises = ids.map((id) =>
        apiRequest({
          url: tab === "guides" ? `/api/guides/${id}?force=true` : `/api/users/${id}?force=true`,
          method: "DELETE",
        })
      );
      const results = await Promise.allSettled(promises);
      const successful = results.filter((r) => r.status === "fulfilled").length;
      const failed = results.filter((r) => r.status === "rejected").length;
      return { tab, successful, failed };
    },
    onSuccess: ({ tab, successful, failed }) => {
      toast({
        title: "Suppression groupée effectuée",
        description:
          failed > 0
            ? `${successful} compte(s) supprimé(s), ${failed} échec(s).`
            : `${successful} compte(s) supprimé(s) avec succès.`,
      });
      clearTabSelection(tab);
      setBulkDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters"] });
      queryClient.invalidateQueries({ queryKey: ["/api/guides/with-users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/guides"] });
    },
    onError: () => {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Échec de la suppression groupée.",
      });
    },
  });

  // Mutation pour supprimer un utilisateur
  const deleteUserMutation = useMutation({
    mutationFn: async (userId: number) => {
      const isAdmin = localStorage.getItem('userRole') === 'admin';
      const url = isAdmin ? `/api/users/${userId}?force=true` : `/api/users/${userId}`;
      return apiRequest({
        url: url,
        method: "DELETE",
      });
    },
    onSuccess: () => {
      toast({
        title: "Utilisateur supprimé",
        description: "L'utilisateur a été supprimé avec succès.",
      });
      setIsDeleteDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters"] });
    },
    onError: (error: any) => {
      let errorMessage = "Échec de la suppression de l'utilisateur.";
      if (error.response?.status === 403) {
        errorMessage = "Vous n'avez pas les permissions nécessaires pour supprimer cet utilisateur.";
      } else if (error.response?.status === 404) {
        errorMessage = "Utilisateur introuvable.";
      } else if (error.response?.data?.message) {
        errorMessage = error.response.data.message;
      }
      toast({
        variant: "destructive",
        title: "Erreur",
        description: errorMessage,
      });
    },
  });

  // Mutation pour suspendre/réactiver un utilisateur
  const toggleSuspensionMutation = useMutation({
    mutationFn: async ({ userId, action }: { userId: number; action: 'suspend' | 'reactivate' }) => {
      return apiRequest({
        url: `/api/users/${userId}/${action}`,
        method: "POST",
      });
    },
    onSuccess: () => {
      toast({
        title: suspensionAction === 'suspend' ? "Compte suspendu" : "Compte réactivé",
        description: suspensionAction === 'suspend'
          ? "Le compte utilisateur a été suspendu avec succès."
          : "Le compte utilisateur a été réactivé avec succès.",
      });
      setIsSuspensionDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
    },
    onError: () => {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: suspensionAction === 'suspend'
          ? "Échec de la suspension du compte."
          : "Échec de la réactivation du compte.",
      });
    },
  });

  const handleResetPassword = (user: User) => {
    setSelectedUser(user);
    setNewPassword("");
    setConfirmPassword("");
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setIsResetPasswordDialogOpen(true);
  };

  const handleDeleteUser = (user: User) => {
    setSelectedUser(user);
    setIsDeleteDialogOpen(true);
  };

  const handleEditAgent = (user: User) => {
    setSelectedUser(user);
    setIsEditAgentDialogOpen(true);
  };

  const handleToggleSuspension = (user: User) => {
    setSelectedUser(user);
    setSuspensionAction(user.isSuspended ? 'reactivate' : 'suspend');
    setIsSuspensionDialogOpen(true);
  };

  const confirmResetPassword = () => {
    if (!selectedUser) return;
    if (!newPassword || newPassword.length < 6) {
      toast({
        variant: "destructive",
        title: "Mot de passe invalide",
        description: "Le mot de passe doit contenir au moins 6 caractères.",
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({
        variant: "destructive",
        title: "Confirmation incorrecte",
        description: "Les deux mots de passe ne correspondent pas.",
      });
      return;
    }
    resetPasswordMutation.mutate({ userId: selectedUser.id, password: newPassword });
  };

  const confirmDeleteUser = () => {
    if (selectedUser) {
      deleteUserMutation.mutate(selectedUser.id);
    }
  };

  const confirmSuspensionAction = () => {
    if (selectedUser) {
      toggleSuspensionMutation.mutate({
        userId: selectedUser.id,
        action: suspensionAction
      });
    }
  };

  const handleRefresh = async () => {
    await Promise.all([refetchUsers(), refetchGuides()]);
    toast({
      title: "Données actualisées",
      description: "Les données des utilisateurs et des guides ont été actualisées.",
    });
  };

  const handlePrint = () => {
    if (!canPrint) {
      guardPrint(() => {});
      return;
    }
    window.print();
  };

  const handleExport = () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    const header = ["Nom d'utilisateur", "Rôle", "Nom", "Prénom", "Email", "Téléphone", "Région", "Statut"];
    type ExportableAccount = {
      username?: string | null;
      role?: string | null;
      lastName?: string | null;
      firstName?: string | null;
      email?: string | null;
      phone?: string | null;
      region?: string | null;
      isSuspended?: boolean;
    };
    const toRows = (list: ExportableAccount[], fallbackRole = "") =>
      filterUsers(list).map((u) => [
        u.username || "",
        u.role || fallbackRole,
        u.lastName || "",
        u.firstName || "",
        u.email || "",
        u.phone || "",
        u.region || "",
        u.isSuspended ? "Suspendu" : "Actif",
      ]);

    exportMultiSheetExcel(
      [
        { name: "Tous les utilisateurs", headers: header, rows: toRows(users) },
        { name: "Administrateurs", headers: header, rows: toRows(admins) },
        { name: "Agents Régionaux", headers: header, rows: toRows(agents) },
        { name: "Agents Secteur", headers: header, rows: toRows(subAgents) },
        { name: "Guides de Chasse", headers: header, rows: toRows(guides, "hunting-guide") },
        { name: "Chasseurs", headers: header, rows: toRows(hunters) },
        { name: "Amodiataires", headers: header, rows: toRows(amodiataires, "amodiataire") },
        { name: "Superviseurs KPI", headers: header, rows: toRows(kpiObservers) },
      ],
      `utilisateurs_scodi_${new Date().toISOString().split("T")[0]}.xls`
    );
    toast({
      title: "Export réussi",
      description: "Classeur généré avec 8 onglets (incluant Amodiataires et Superviseurs KPI).",
    });
  };

  // Rendu de tableau d'utilisateurs (liste défilable sans pagination + sélection multiple hors admins)
  const renderUsersTable = (userList: User[], tab: TabKey) => {
    const filteredList = filterUsers(userList);
    const hideId =
      tab === 'agents' ||
      tab === 'subagents' ||
      tab === 'hunters' ||
      tab === 'admins' ||
      tab === 'allUsers' ||
      tab === 'amodiataires' ||
      tab === 'kpiObservers';
    const allowBulkSelect = tab !== 'admins';
    const eligibleUsers = allowBulkSelect
      ? filteredList.filter((u) => u.role !== 'admin' && !(u as any).isSuperAdmin)
      : [];
    const eligibleIds = eligibleUsers.map((u) => u.id);
    const selectedIds = (selectedIdsByTab[tab] || []).filter((id) => eligibleIds.includes(id));
    const allEligibleSelected =
      eligibleIds.length > 0 && eligibleIds.every((id) => selectedIds.includes(id));
    const someSelected = selectedIds.length > 0 && !allEligibleSelected;

    const emptyColSpan = (hideId ? 9 : 10) + (allowBulkSelect ? 1 : 0);
    const tabLabelMap: Record<TabKey, string> = {
      allUsers: "utilisateur(s)",
      admins: "administrateur(s)",
      agents: "agent(s) régional(aux)",
      subagents: "agent(s) de secteur",
      guides: "guide(s) de chasse",
      hunters: "chasseur(s)",
      amodiataires: "amodiataire(s)",
      kpiObservers: "superviseur(s) KPI",
    };

    return (
      <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
        {allowBulkSelect && selectedIds.length > 0 && (
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50/80 px-3 py-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-red-900">
              <Badge variant="destructive" className="text-[11px]">
                {selectedIds.length} sélectionné(s)
              </Badge>
              <span className="hidden sm:inline">
                Prêt pour une action groupée (les comptes administrateurs sont protégés).
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => clearTabSelection(tab)}
                className="h-8 text-xs whitespace-nowrap shrink-0 bg-white"
              >
                Désélectionner
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() =>
                  setBulkDeleteTarget({
                    tab,
                    ids: selectedIds,
                    label: tabLabelMap[tab],
                  })
                }
                className="h-8 text-xs whitespace-nowrap shrink-0"
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5 shrink-0" />
                Supprimer la sélection ({selectedIds.length})
              </Button>
            </div>
          </div>
        )}

        <VirtualScrollWrapper
          items={filteredList}
          rowHeight={60}
          resetKey={`${tab}|${searchTerm}|${onlyOnline ? "1" : "0"}`}
          className="scodi-table-scroll border border-gray-200 rounded-md bg-white"
        >
          {({ visibleItems, topSpacerHeight, bottomSpacerHeight }) => (
          <table className="w-full min-w-[1080px] table-fixed text-sm border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-50 border-b text-xs text-muted-foreground">
            <tr className="border-b">
              {allowBulkSelect && (
                <th className="w-10 h-11 px-2 text-center font-medium">
                  <Checkbox
                    checked={allEligibleSelected ? true : someSelected ? "indeterminate" : false}
                    disabled={eligibleIds.length === 0}
                    onCheckedChange={() => toggleSelectAllInTab(tab, eligibleIds)}
                    aria-label="Tout sélectionner dans cet onglet"
                  />
                </th>
              )}
              {!hideId && (<th className="hidden md:table-cell w-[64px] h-11 px-3 text-left font-medium truncate">ID</th>)}
              <th className="w-[215px] h-11 px-3 text-left font-medium truncate">Nom d&apos;utilisateur</th>
              <th className="w-[115px] h-11 px-3 text-left font-medium truncate">Nom</th>
              <th className="hidden sm:table-cell w-[115px] h-11 px-3 text-left font-medium truncate">Prénom</th>
              <th className="hidden md:table-cell w-[185px] h-11 px-3 text-left font-medium truncate">Email</th>
              <th className="w-[120px] h-11 px-3 text-left font-medium truncate">Téléphone</th>
              <th className="hidden sm:table-cell w-[105px] h-11 px-3 text-left font-medium truncate">Région</th>
              <th className="hidden lg:table-cell w-[175px] h-11 px-3 text-left font-medium truncate">Présence et Appareil</th>
              <th className="hidden xl:table-cell w-[125px] h-11 px-3 text-left font-medium truncate">Sécurité MDP</th>
              <th className="text-right w-[105px] h-11 px-3 font-medium truncate">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {filteredList.length === 0 ? (
              <tr>
                <td colSpan={emptyColSpan} className="text-center py-8 text-muted-foreground">
                  {onlyOnline ? "Aucun utilisateur actuellement en ligne dans cet onglet" : "Aucun utilisateur trouvé"}
                </td>
              </tr>
            ) : (
              <>
              {topSpacerHeight > 0 && (
                <tr aria-hidden="true" className="border-0">
                  <td colSpan={emptyColSpan} className="p-0 border-0" style={{ height: topSpacerHeight }} />
                </tr>
              )}
              {visibleItems.map((user) => {
                const isProtectedAdmin = user.role === 'admin' || Boolean((user as any).isSuperAdmin);
                const isSelected = allowBulkSelect && selectedIds.includes(user.id);
                return (
                <TableRow key={user.id} className={isSelected ? "bg-red-50/40" : undefined}>
                  {allowBulkSelect && (
                    <TableCell className="w-10 text-center">
                      {!isProtectedAdmin ? (
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => toggleRowSelection(tab, user.id)}
                          aria-label={`Sélectionner ${user.username}`}
                        />
                      ) : (
                        <span className="text-xs text-slate-300" title="Compte administrateur protégé">-</span>
                      )}
                    </TableCell>
                  )}
                  {!hideId && (<TableCell className="hidden md:table-cell">{user.id}</TableCell>)}
                  <TableCell className="font-medium overflow-hidden">
                    <div className="flex items-center gap-2 min-w-0">
                      {(tab === 'agents' || tab === 'subagents' || tab === 'hunters' || tab === 'admins' || tab === 'allUsers' || tab === 'amodiataires' || tab === 'kpiObservers') && (
                        <Avatar className="h-8 w-8 shrink-0">
                          <AvatarFallback className={`${
                              user.role === 'hunter'
                                ? 'bg-amber-100 text-amber-600'
                                : user.role === 'guide' || user.role === 'hunting-guide'
                                  ? 'bg-blue-100 text-blue-600'
                                  : user.role === 'amodiataire'
                                    ? 'bg-purple-100 text-purple-700'
                                    : user.role === 'admin'
                                      ? 'bg-emerald-700 text-white'
                                      : user.role === 'sub-agent'
                                        ? 'bg-blue-600 text-white'
                                        : 'bg-green-600 text-white'
                            }`}>
                            <User className="h-4 w-4" />
                          </AvatarFallback>
                        </Avatar>
                      )}
                      <span className="truncate" title={user.username}>{user.username}</span>
                    </div>
                    <Badge className="ml-2" variant={
                      user.role === 'admin' ? "destructive" :
                        user.role === 'agent' ? "outline" :
                          user.role === 'sub-agent' ? "default" :
                            "secondary"
                    }>
                      {
                        user.role === 'admin' ? 'Admin' :
                          user.role === 'agent' ? 'Agent Régional' :
                            user.role === 'hunting-guide' ? 'Guide de chasse' :
                              user.role === 'amodiataire' ? 'Amodiataire' :
                                user.role === 'hunter' ? 'Chasseur' :
                                  user.role === 'sub-agent' ? (
                                    user.serviceLocation === 'Brigade' ? 'Brigade' :
                                    user.serviceLocation === 'Triage' ? 'Triage' :
                                    user.serviceLocation === 'Poste de contrôle' ? 'Poste Contrôle' :
                                    user.serviceLocation === 'Sous-Secteur' ? 'Sous-secteur' :
                                    'Agent Secteur'
                                  ) : user.role
                      }
                    </Badge>
                    {user.isKpiObserver && (
                      <Badge className="ml-1 bg-indigo-100 text-indigo-800 border-indigo-200">
                        {user.roleMetierLabel ? `KPI : ${user.roleMetierLabel}` : 'Observateur KPI'}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="overflow-hidden truncate" title={user.lastName || "-"}>{user.lastName || "-"}</TableCell>
                  <TableCell className="hidden sm:table-cell overflow-hidden truncate" title={user.firstName || "-"}>{user.firstName || "-"}</TableCell>
                  <TableCell className="hidden md:table-cell overflow-hidden truncate" title={user.email || "-"}>{user.email}</TableCell>
                  <TableCell className="overflow-hidden truncate whitespace-nowrap" title={user.phone || "-"}>{user.phone || "-"}</TableCell>
                  <TableCell className="hidden sm:table-cell overflow-hidden truncate" title={user.region || "-"}>{user.region || "-"}</TableCell>
                  <TableCell className="hidden lg:table-cell">
                    {(() => {
                      const act = userActivityMap.get(user.id);
                      const online = Boolean(act?.isOnline);
                      return (
                        <div className="space-y-1 min-w-[165px]">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${
                                online ? "bg-emerald-500 animate-pulse" : "bg-slate-300"
                              }`}
                            />
                            <span
                              className={`text-xs font-medium ${
                                online ? "text-emerald-700" : "text-slate-600"
                              }`}
                            >
                              {online
                                ? "En ligne"
                                : act?.disconnectedAt
                                  ? `Déconnecté ${formatDisconnectDuration(act.disconnectedAt)}`
                                  : "Jamais connecté"}
                            </span>
                          </div>
                          {act?.deviceLabel && act.deviceLabel !== "Non renseigné" && (
                            <div
                              className="flex items-center gap-1 text-[11px] text-slate-500 truncate max-w-[200px]"
                              title={`${act.deviceLabel}${act.ipAddress ? ` · IP ${act.ipAddress}` : ""}`}
                            >
                              <Laptop className="h-3 w-3 shrink-0 text-slate-400" />
                              <span className="truncate">{act.deviceLabel}</span>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </TableCell>
                  <TableCell className="hidden xl:table-cell">
                    {(() => {
                      const act = userActivityMap.get(user.id);
                      const resets = act?.passwordResetCount ?? 0;
                      const changes = act?.passwordChangeCount ?? 0;
                      return (
                        <div
                          className="flex flex-col gap-1 text-[11px] min-w-[125px]"
                          title={`Réinitialisations par e-mail OTP : ${resets} | Changements de mot de passe : ${changes}`}
                        >
                          <span className="inline-flex items-center gap-1 text-slate-700">
                            <KeyRound className="h-3 w-3 text-amber-600 shrink-0" />
                            Réinit. : <strong>{resets}</strong>
                          </span>
                          <span className="text-slate-500">
                            Modifs : <strong className="text-slate-700">{changes}</strong>
                          </span>
                        </div>
                      );
                    })()}
                  </TableCell>
                  <TableCell className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm">
                          Actions <ChevronDownIcon className="ml-1 h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuLabel>Options</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        {(user.role === 'agent' || user.role === 'sub-agent') && (
                          <DropdownMenuItem onClick={() => handleEditAgent(user)}>
                            <Edit className="mr-2 h-4 w-4" />
                            Modifier
                          </DropdownMenuItem>
                        )}
                        {(user.role !== 'admin' || (isViewerSuperAdmin && !(user as any).isSuperAdmin && Number(user.id) !== Number(authUser?.id))) && (
                          <DropdownMenuItem onClick={() => handleResetPassword(user)}>
                            <RefreshCw className="mr-2 h-4 w-4" />
                            Réinitialiser le mot de passe
                          </DropdownMenuItem>
                        )}
                        {user.role !== 'admin' && (
                          <>
                            <DropdownMenuItem onClick={() => handleToggleSuspension(user)}>
                              {user.isSuspended ? (
                                <>
                                  <Check className="mr-2 h-4 w-4" />
                                  Réactiver le compte
                                </>
                              ) : (
                                <>
                                  <AlertTriangle className="mr-2 h-4 w-4" />
                                  Suspendre le compte
                                </>
                              )}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => handleDeleteUser(user)}
                              className="text-destructive"
                            >
                              <Trash2 className="mr-2 h-4 w-4" />
                              Supprimer
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
                );
              })}
              {bottomSpacerHeight > 0 && (
                <tr aria-hidden="true" className="border-0">
                  <td colSpan={emptyColSpan} className="p-0 border-0" style={{ height: bottomSpacerHeight }} />
                </tr>
              )}
              </>
            )}
          </tbody>
          </table>
          )}
        </VirtualScrollWrapper>

        <div className="shrink-0 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground bg-slate-50/70 border rounded-md">
          <span>
            {filteredList.length > 0
              ? `${filteredList.length} ${tabLabelMap[tab]} affiché(s)${onlyOnline ? " (en ligne uniquement)" : ""}`
              : "Aucun résultat"}
          </span>
          {allowBulkSelect && eligibleIds.length > 0 && (
            <button
              type="button"
              onClick={() => toggleSelectAllInTab(tab, eligibleIds)}
              className="text-slate-700 hover:text-slate-900 font-medium underline-offset-2 hover:underline whitespace-nowrap"
            >
              {allEligibleSelected ? "Tout désélectionner" : `Tout sélectionner (${eligibleIds.length})`}
            </button>
          )}
        </div>
      </div>
    );
  };

  // Rendu du tableau des guides de chasse (liste défilable + menu Actions complet + sélection multiple)
  const renderGuidesTable = () => {
    const eligibleIds = filteredGuides.map((g) => g.id);
    const selectedIds = (selectedIdsByTab.guides || []).filter((id) => eligibleIds.includes(id));
    const allSelected =
      eligibleIds.length > 0 && eligibleIds.every((id) => selectedIds.includes(id));
    const someSelected = selectedIds.length > 0 && !allSelected;
    const emptyColSpan = 10;

    return (
      <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
        {selectedIds.length > 0 && (
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50/80 px-3 py-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-red-900">
              <Badge variant="destructive" className="text-[11px]">
                {selectedIds.length} guide(s) sélectionné(s)
              </Badge>
              <span className="hidden sm:inline">
                Suppression définitive des fiches et comptes associés.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => clearTabSelection("guides")}
                className="h-8 text-xs whitespace-nowrap shrink-0 bg-white"
              >
                Désélectionner
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() =>
                  setBulkDeleteTarget({
                    tab: "guides",
                    ids: selectedIds,
                    label: "guide(s) de chasse",
                  })
                }
                className="h-8 text-xs whitespace-nowrap shrink-0"
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5 shrink-0" />
                Supprimer la sélection ({selectedIds.length})
              </Button>
            </div>
          </div>
        )}

        <VirtualScrollWrapper
          items={filteredGuides}
          rowHeight={60}
          resetKey={`guides|${searchTerm}|${onlyOnline ? "1" : "0"}`}
          className="scodi-table-scroll border border-gray-200 rounded-md bg-white"
        >
          {({ visibleItems, topSpacerHeight, bottomSpacerHeight }) => (
          <table className="w-full min-w-[1060px] table-fixed text-sm border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-50 border-b text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="w-10 h-11 px-2 text-center font-medium">
                <Checkbox
                  checked={allSelected ? true : someSelected ? "indeterminate" : false}
                  disabled={eligibleIds.length === 0}
                  onCheckedChange={() => toggleSelectAllInTab("guides", eligibleIds)}
                  aria-label="Tout sélectionner les guides de chasse"
                />
              </th>
              <th className="w-[205px] h-11 px-3 text-left font-medium truncate">Nom d&apos;utilisateur</th>
              <th className="w-[115px] h-11 px-3 text-left font-medium truncate">Nom</th>
              <th className="w-[115px] h-11 px-3 text-left font-medium truncate">Prénom</th>
              <th className="w-[120px] h-11 px-3 text-left font-medium truncate">Téléphone</th>
              <th className="w-[120px] h-11 px-3 text-left font-medium truncate">Zone/Lieu</th>
              <th className="w-[105px] h-11 px-3 text-left font-medium truncate">Région</th>
              <th className="w-[135px] h-11 px-3 text-left font-medium truncate">N° Pièce d&apos;identité</th>
              <th className="hidden lg:table-cell w-[170px] h-11 px-3 text-left font-medium truncate">Présence et Appareil</th>
              <th className="text-right w-[105px] h-11 px-3 font-medium truncate">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {filteredGuides.length === 0 ? (
              <tr>
                <td colSpan={emptyColSpan} className="text-center py-8 text-muted-foreground">
                  {onlyOnline ? "Aucun guide de chasse actuellement en ligne" : "Aucun guide de chasse trouvé"}
                </td>
              </tr>
            ) : (
              <>
              {topSpacerHeight > 0 && (
                <tr aria-hidden="true" className="border-0">
                  <td colSpan={emptyColSpan} className="p-0 border-0" style={{ height: topSpacerHeight }} />
                </tr>
              )}
              {visibleItems.map((guide) => {
                const linkedUser = findGuideUser(guide);
                const act = linkedUser ? userActivityMap.get(linkedUser.id) : (guide.userId ? userActivityMap.get(guide.userId) : undefined);
                const online = Boolean(act?.isOnline);
                const isSelected = selectedIds.includes(guide.id);
                return (
                <TableRow key={guide.id} className={isSelected ? "bg-red-50/40" : undefined}>
                  <TableCell className="w-10 text-center">
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={() => toggleRowSelection("guides", guide.id)}
                      aria-label={`Sélectionner ${guide.firstName} ${guide.lastName}`}
                    />
                  </TableCell>
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-2">
                      <Avatar className="h-8 w-8">
                        <AvatarFallback className="bg-blue-100 text-blue-600">
                          <User className="h-4 w-4" />
                        </AvatarFallback>
                      </Avatar>
                      <span>{guide.username || linkedUser?.username || "Non assigné"}</span>
                    </div>
                    <Badge className="ml-2" variant="secondary">
                      Guide de chasse
                    </Badge>
                  </TableCell>
                  <TableCell>{guide.lastName}</TableCell>
                  <TableCell>{guide.firstName}</TableCell>
                  <TableCell>{guide.phone}</TableCell>
                  <TableCell>{guide.zone || "-"}</TableCell>
                  <TableCell>{guide.region || "-"}</TableCell>
                  <TableCell>{guide.idNumber}</TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <div className="space-y-1 min-w-[155px]">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            online ? "bg-emerald-500 animate-pulse" : "bg-slate-300"
                          }`}
                        />
                        <span className={`text-xs font-medium ${online ? "text-emerald-700" : "text-slate-600"}`}>
                          {online
                            ? "En ligne"
                            : act?.disconnectedAt
                              ? `Déconnecté ${formatDisconnectDuration(act.disconnectedAt)}`
                              : "Jamais connecté"}
                        </span>
                      </div>
                      {act?.deviceLabel && act.deviceLabel !== "Non renseigné" && (
                        <div className="flex items-center gap-1 text-[11px] text-slate-500 truncate max-w-[180px]">
                          <Laptop className="h-3 w-3 shrink-0 text-slate-400" />
                          <span className="truncate">{act.deviceLabel}</span>
                        </div>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" className="whitespace-nowrap">
                          Actions <ChevronDownIcon className="ml-1 h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuLabel>Options</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        {linkedUser && (
                          <DropdownMenuItem onClick={() => handleResetPassword(linkedUser)}>
                            <RefreshCw className="mr-2 h-4 w-4" />
                            Réinitialiser le mot de passe
                          </DropdownMenuItem>
                        )}
                        {linkedUser && (
                          <DropdownMenuItem onClick={() => handleToggleSuspension(linkedUser)}>
                            {linkedUser.isSuspended ? (
                              <>
                                <Check className="mr-2 h-4 w-4" />
                                Réactiver le compte
                              </>
                            ) : (
                              <>
                                <AlertTriangle className="mr-2 h-4 w-4" />
                                Suspendre le compte
                              </>
                            )}
                          </DropdownMenuItem>
                        )}
                        {linkedUser && <DropdownMenuSeparator />}
                        <DropdownMenuItem
                          onClick={() => setDeletingGuide(guide)}
                          className="text-destructive"
                        >
                          <Trash2 className="mr-2 h-4 w-4" />
                          Supprimer
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
                );
              })}
              {bottomSpacerHeight > 0 && (
                <tr aria-hidden="true" className="border-0">
                  <td colSpan={emptyColSpan} className="p-0 border-0" style={{ height: bottomSpacerHeight }} />
                </tr>
              )}
              </>
            )}
          </tbody>
        </table>
        )}
        </VirtualScrollWrapper>

        <div className="shrink-0 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground bg-slate-50/70 border rounded-md">
          <span>
            {filteredGuides.length > 0
              ? `${filteredGuides.length} guide(s) de chasse affiché(s)${onlyOnline ? " (en ligne uniquement)" : ""}`
              : "Aucun résultat"}
          </span>
          {eligibleIds.length > 0 && (
            <button
              type="button"
              onClick={() => toggleSelectAllInTab("guides", eligibleIds)}
              className="text-slate-700 hover:text-slate-900 font-medium underline-offset-2 hover:underline whitespace-nowrap"
            >
              {allSelected ? "Tout désélectionner" : `Tout sélectionner (${eligibleIds.length})`}
            </button>
          )}
        </div>
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="flex-1 p-8 flex items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-green-600"></div>
      </div>
    );
  }

  return (
    <div className="scodi-table-page">
      <Tabs defaultValue="users" className="scodi-table-tabs gap-3">
        <div className="shrink-0 overflow-x-auto">
          <TabsList className="inline-flex h-auto flex-wrap sm:flex-nowrap gap-1 bg-slate-100 p-1 rounded-xl border">
            <TabsTrigger value="users" className="gap-2 px-4 py-2 rounded-lg data-[state=active]:bg-white data-[state=active]:shadow-sm">
              <UsersIcon className="h-4 w-4" />
              <span>Gestion des utilisateurs</span>
              <Badge variant="secondary" className="ml-0.5 text-[11px]">
                {users.length}
              </Badge>
              {onlineUsersCount > 0 && (
                <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[11px]">
                  {onlineUsersCount} en ligne
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="options" className="gap-2 px-4 py-2 rounded-lg data-[state=active]:bg-white data-[state=active]:shadow-sm">
              <Settings2 className="h-4 w-4" />
              <span>Options administratives</span>
            </TabsTrigger>
            <TabsTrigger value="menus" className="gap-2 px-4 py-2 rounded-lg data-[state=active]:bg-white data-[state=active]:shadow-sm">
              <LayoutGrid className="h-4 w-4" />
              <span>Menus et Visibilité des pages</span>
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="options" className="scodi-table-tab-scroll mt-0 pr-0.5 pb-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Colonne principale gauche : Campagne cynégétique + Contrôle des exports */}
            <div className="xl:col-span-8 space-y-5 min-w-0">
              <HuntingCampaignCard canEditDefaultPassword={isViewerSuperAdmin} />
              {isViewerSuperAdmin && <ExportActionPoliciesCard />}
            </div>

            {/* Colonne latérale droite : Options administratives + Paramètres Terrain et GPS */}
            <div className="xl:col-span-4 space-y-5 min-w-0">
              <Card className="min-w-0 overflow-hidden">
                <CardHeader className="p-4 sm:p-5 pb-3 border-b border-slate-100">
                  <CardTitle className="text-base sm:text-lg">Options administratives</CardTitle>
                  <CardDescription className="text-xs sm:text-sm">
                    Paramètres globaux de comportement et visibilité.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-0 divide-y divide-slate-100">
                  {/* Accès aux détails des permis */}
                  <div className="p-4 bg-white flex items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <Label htmlFor="agent-permit-access" className="text-sm font-semibold text-slate-900 cursor-pointer block">
                        Accès aux détails des permis
                      </Label>
                      <p className="text-xs text-slate-500 leading-snug">
                        Permettre aux agents d&apos;accéder aux détails des permis depuis la fiche chasseur.
                      </p>
                      {agentPermitAccessUnavailable && (
                        <p className="text-[11px] text-amber-700">(Stocké localement)</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge
                        variant="secondary"
                        className="text-[11px] font-medium px-2 py-0.5 whitespace-nowrap"
                      >
                        {agentPermitAccessData?.enabled ? "Activé" : "Désactivé"}
                      </Badge>
                      <Switch
                        id="agent-permit-access"
                        checked={!!agentPermitAccessData?.enabled}
                        disabled={isLoadingAgentPermitAccess || toggleAgentPermitAccessMutation.isPending}
                        onCheckedChange={(_checked: boolean) => {
                          const next = !agentPermitAccessData?.enabled;
                          try {
                            if (typeof window !== "undefined") {
                              localStorage.setItem(AGENT_PERMIT_ACCESS_LOCAL_KEY, String(next));
                            }
                          } catch {
                            // ignore
                          }
                          queryClient.setQueryData(["/api/settings/agent-permit-access"], { enabled: next });
                          toggleAgentPermitAccessMutation.mutate(Boolean(next));
                        }}
                      />
                    </div>
                  </div>

                  {/* Délivrance permis/taxes (National) */}
                  <div className="p-4 bg-white flex items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <Label htmlFor="national-override" className="text-sm font-semibold text-slate-900 cursor-pointer block">
                        Délivrance permis/taxes (National)
                      </Label>
                      <p className="text-xs text-slate-500 leading-snug">
                        Autoriser les agents à délivrer permis et taxes à tous les chasseurs (National).
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge
                        variant="secondary"
                        className="text-[11px] font-medium px-2 py-0.5 whitespace-nowrap"
                      >
                        {nationalOverrideData?.enabled ? "Activé" : "Désactivé"}
                      </Badge>
                      <Switch
                        id="national-override"
                        checked={!!nationalOverrideData?.enabled}
                        disabled={isLoadingOverride || toggleOverrideMutation.isPending}
                        onCheckedChange={(checked: boolean) => toggleOverrideMutation.mutate(checked)}
                      />
                    </div>
                  </div>

                  {/* Filtrage régional des zones protégées */}
                  <div className="p-4 bg-sky-50/75 flex items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                        <Label htmlFor="regional-filter-protected-toggle" className="text-sm font-semibold text-sky-950 cursor-pointer">
                          Filtrage régional des zones protégées
                        </Label>
                      </div>
                      <p className="text-xs text-sky-900/80 leading-snug">
                        {regionalProtectedFilterData?.enabled
                          ? "Les agents régionaux et de secteur voient uniquement les zones protégées de leur région."
                          : "Tous les agents consultent l'ensemble des zones protégées sur la carte nationale."}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Switch
                        id="regional-filter-protected-toggle"
                        checked={!!regionalProtectedFilterData?.enabled}
                        disabled={isLoadingRegionalProtectedFilter || toggleRegionalProtectedFilterMutation.isPending}
                        onCheckedChange={(checked: boolean) => toggleRegionalProtectedFilterMutation.mutate(checked)}
                        className="data-[state=checked]:bg-emerald-600"
                      />
                    </div>
                  </div>

                  {/* Visibilité des zones amodiées */}
                  <div className="p-4 bg-emerald-50/70 flex items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Eye className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                        <Label htmlFor="amodiataire-map-zones-toggle" className="text-sm font-semibold text-emerald-950 cursor-pointer">
                          Visibilité des zones amodiées
                        </Label>
                      </div>
                      <p className="text-xs text-emerald-900/80 leading-snug">
                        {amodiataireMapZonesData?.enabled !== false
                          ? "Les amodiataires visualisent leurs zones amodiées directement sur leur carte."
                          : "Les zones amodiées sont masquées sur la carte des amodiataires."}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge
                        variant="secondary"
                        className="text-[11px] font-medium px-2 py-0.5 bg-white/80 text-emerald-900 whitespace-nowrap"
                      >
                        {amodiataireMapZonesData?.enabled !== false ? "Activé" : "Désactivé"}
                      </Badge>
                      <Switch
                        id="amodiataire-map-zones-toggle"
                        checked={amodiataireMapZonesData?.enabled !== false}
                        disabled={isLoadingAmodiataireMapZones || toggleAmodiataireMapZonesMutation.isPending}
                        onCheckedChange={(checked: boolean) => toggleAmodiataireMapZonesMutation.mutate(checked)}
                        className="data-[state=checked]:bg-emerald-600"
                      />
                    </div>
                  </div>

                  {/* Validation automatique des déclarations des guides */}
                  <div className="p-4 space-y-3 bg-white">
                    <div className="flex items-center justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <Label htmlFor="guide-decl-auto-immediate-toggle" className="text-sm font-semibold text-slate-900 cursor-pointer block">
                          Validation directe des déclarations
                        </Label>
                        <p className="text-xs text-slate-500 leading-snug">
                          {guideValidationData?.autoApproveImmediate
                            ? "Les déclarations soumises par un guide sont ajoutées immédiatement au carnet."
                            : "Le chasseur valide ou rejette avant l'expiration du délai automatique."}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant="secondary" className="text-[11px] font-medium px-2 py-0.5 whitespace-nowrap">
                          {guideValidationData?.autoApproveImmediate ? "Activé" : "Désactivé"}
                        </Badge>
                        <Switch
                          id="guide-decl-auto-immediate-toggle"
                          checked={Boolean(guideValidationData?.autoApproveImmediate)}
                          disabled={isLoadingGuideValidation || updateGuideValidationMutation.isPending}
                          onCheckedChange={(checked: boolean) =>
                            updateGuideValidationMutation.mutate({
                              autoApproveImmediate: checked,
                              autoApproveDelayHours: guideValidationData?.autoApproveDelayHours ?? 24,
                            })
                          }
                          className="data-[state=checked]:bg-emerald-600"
                        />
                      </div>
                    </div>

                    {!guideValidationData?.autoApproveImmediate && (
                      <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-slate-100">
                        <div className="space-y-0.5 min-w-0">
                          <Label htmlFor="guide-decl-auto-delay-hours" className="text-xs font-semibold text-slate-800 block">
                            Délai de validation automatique
                          </Label>
                          <p className="text-[11px] text-slate-500 leading-snug">
                            Approbation automatique si le chasseur ne répond pas.
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 border border-slate-200 rounded-lg bg-slate-50/70 px-2.5 py-1 shrink-0">
                          <Input
                            id="guide-decl-auto-delay-hours"
                            type="number"
                            min={1}
                            max={168}
                            step={1}
                            value={autoDelayHoursInput}
                            disabled={updateGuideValidationMutation.isPending}
                            onChange={(e) => setAutoDelayHoursInput(e.target.value)}
                            onBlur={commitAutoDelayHours}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.currentTarget.blur();
                            }}
                            className="w-12 h-7 p-0 border-0 bg-transparent text-center text-sm font-semibold shadow-none focus-visible:ring-0"
                          />
                          {updateGuideValidationMutation.isPending ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700 shrink-0" />
                          ) : (
                            <span className="text-xs text-slate-500 whitespace-nowrap">h (1 à 168)</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Enregistrement simplifié des chasseurs (Agents uniquement) */}
                  <div className="p-4 bg-white flex items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <UserPlus className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                        <Label htmlFor="hunter-simplified-creation-toggle" className="text-sm font-semibold text-slate-900 cursor-pointer">
                          Enregistrement simplifié des chasseurs (Agents)
                        </Label>
                      </div>
                      <p className="text-xs text-slate-500 leading-snug">
                        {hunterSimplifiedData?.enabled
                          ? "Seuls Prénom, Nom, Pays / Nationalité, Téléphone et Photo du chasseur sont obligatoires pour les agents (les autres champs restent déverrouillables au crayon et marqués À compléter)."
                          : "Le formulaire complet reste exigé lors de la création d'un compte chasseur par un agent."}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant="secondary" className="text-[11px] font-medium px-2 py-0.5 whitespace-nowrap">
                        {hunterSimplifiedData?.enabled ? "Activé" : "Désactivé"}
                      </Badge>
                      <Switch
                        id="hunter-simplified-creation-toggle"
                        checked={Boolean(hunterSimplifiedData?.enabled)}
                        disabled={isLoadingHunterSimplified || toggleHunterSimplifiedMutation.isPending}
                        onCheckedChange={(checked: boolean) => toggleHunterSimplifiedMutation.mutate(checked)}
                        className="data-[state=checked]:bg-emerald-600"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Paramètres Terrain et GPS */}
              <Card className="min-w-0 overflow-hidden">
                <CardHeader className="p-4 sm:p-5 pb-3 border-b border-slate-100">
                  <CardTitle className="text-base sm:text-lg">Paramètres Terrain et GPS</CardTitle>
                  <CardDescription className="text-xs sm:text-sm">
                    Gestion de la géolocalisation, tolérance et règles du Carnet de Chasse.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-0 divide-y divide-slate-100">
                  <div className="p-4 sm:p-5 flex items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <Label htmlFor="terrain-gps-tolerance" className="text-sm font-semibold text-slate-900 block">
                        Tolérance GPS des déclarations
                      </Label>
                      <p className="text-xs text-slate-500 leading-snug">
                        Maintien du dernier point GPS connu en cas de coupure temporaire du signal.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 border border-slate-200 rounded-lg bg-slate-50/70 px-2.5 py-1 shrink-0">
                      <Input
                        id="terrain-gps-tolerance"
                        type="number"
                        min={1}
                        max={60}
                        step={1}
                        value={gpsToleranceInput}
                        disabled={updateGpsToleranceMutation.isPending}
                        onChange={(e) => setGpsToleranceInput(e.target.value)}
                        onBlur={commitGpsTolerance}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-12 h-7 p-0 border-0 bg-transparent text-center text-sm font-semibold shadow-none focus-visible:ring-0"
                      />
                      {updateGpsToleranceMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700 shrink-0" />
                      ) : (
                        <span className="text-xs text-slate-500 whitespace-nowrap">min (1 à 60)</span>
                      )}
                    </div>
                  </div>

                  {/* Espèces par défaut affichées dans le Carnet de Chasse par catégorie de permis */}
                  <div className="p-4 sm:p-5 space-y-3">
                    <div className="space-y-0.5 min-w-0">
                      <Label className="text-sm font-semibold text-slate-900 block">
                        Espèces par défaut dans le Carnet de Chasse
                      </Label>
                      <p className="text-xs text-slate-500 leading-snug">
                        Activez ou masquez la liste des espèces prédéfinies par catégorie. Si désactivé, seuls le bouton « + » et les espèces épinglées du chasseur apparaissent.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {(
                        [
                          { key: "water", label: "Gibier d'eau" },
                          { key: "small", label: "Petite chasse" },
                          { key: "large", label: "Grande chasse" },
                        ] as const
                      ).map((catItem) => {
                        const checked = effectiveCarnetSpeciesPolicy.showDefaultSpecies[catItem.key];
                        return (
                          <div
                            key={catItem.key}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors ${
                              checked
                                ? "bg-emerald-50/50 border-emerald-200/80"
                                : "bg-slate-50/70 border-slate-200"
                            }`}
                          >
                            <div className="min-w-0">
                              <Label
                                htmlFor={`carnet-default-species-${catItem.key}`}
                                className="text-xs font-semibold text-slate-800 cursor-pointer block truncate"
                              >
                                {catItem.label}
                              </Label>
                              <span className="text-[11px] text-slate-500">
                                {checked ? "Affichées" : "Masquées"}
                              </span>
                            </div>
                            <Switch
                              id={`carnet-default-species-${catItem.key}`}
                              checked={checked}
                              disabled={isLoadingCarnetSpeciesPolicy || updateCarnetSpeciesPolicyMutation.isPending}
                              onCheckedChange={(nextVal: boolean) =>
                                updateCarnetSpeciesPolicyMutation.mutate({
                                  ...effectiveCarnetSpeciesPolicy,
                                  showDefaultSpecies: {
                                    ...effectiveCarnetSpeciesPolicy.showDefaultSpecies,
                                    [catItem.key]: nextVal,
                                  },
                                })
                              }
                              className="data-[state=checked]:bg-emerald-600 shrink-0"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Mode photo des déclarations dans le Carnet de Chasse */}
                  <div className="p-4 sm:p-5 space-y-2.5">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Camera className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                        <Label className="text-sm font-semibold text-slate-900 block">
                          Mode photo des déclarations
                        </Label>
                      </div>
                      <p className="text-xs text-slate-500 leading-snug">
                        Détermine si le chasseur peut utiliser la photo prédéfinie du catalogue ou doit obligatoirement capturer une photo caméra.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="radiogroup" aria-label="Mode photo des déclarations">
                      <label
                        className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                          effectiveCarnetSpeciesPolicy.photoMode === "camera_or_default"
                            ? "bg-emerald-50/70 border-emerald-400"
                            : "bg-white border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <input
                          type="radio"
                          name="carnet-photo-mode"
                          value="camera_or_default"
                          checked={effectiveCarnetSpeciesPolicy.photoMode === "camera_or_default"}
                          disabled={isLoadingCarnetSpeciesPolicy || updateCarnetSpeciesPolicyMutation.isPending}
                          onChange={() =>
                            updateCarnetSpeciesPolicyMutation.mutate({
                              ...effectiveCarnetSpeciesPolicy,
                              photoMode: "camera_or_default",
                            })
                          }
                          className="mt-0.5 h-4 w-4 accent-emerald-600 shrink-0"
                        />
                        <div className="min-w-0">
                          <span className="text-xs font-semibold text-slate-900 block">
                            Caméra ou photo prédéfinie
                          </span>
                          <span className="text-[11px] text-slate-500 leading-snug block">
                            Choix libre entre capture caméra et photo par défaut du catalogue.
                          </span>
                        </div>
                      </label>

                      <label
                        className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                          effectiveCarnetSpeciesPolicy.photoMode === "camera_only"
                            ? "bg-amber-50/70 border-amber-400"
                            : "bg-white border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <input
                          type="radio"
                          name="carnet-photo-mode"
                          value="camera_only"
                          checked={effectiveCarnetSpeciesPolicy.photoMode === "camera_only"}
                          disabled={isLoadingCarnetSpeciesPolicy || updateCarnetSpeciesPolicyMutation.isPending}
                          onChange={() =>
                            updateCarnetSpeciesPolicyMutation.mutate({
                              ...effectiveCarnetSpeciesPolicy,
                              photoMode: "camera_only",
                            })
                          }
                          className="mt-0.5 h-4 w-4 accent-amber-600 shrink-0"
                        />
                        <div className="min-w-0">
                          <span className="text-xs font-semibold text-slate-900 block">
                            Photo caméra uniquement
                          </span>
                          <span className="text-[11px] text-slate-500 leading-snug block">
                            Capture caméra obligatoire (hors espèces déjà épinglées par le chasseur).
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* Option dynamique : bouton "Renseigner le nom (facultatif)" */}
                  <div className="p-4 sm:p-5 flex items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <Label
                        htmlFor="carnet-allow-custom-name-toggle"
                        className="text-sm font-semibold text-slate-900 cursor-pointer block"
                      >
                        Option « Renseigner le nom (facultatif) »
                      </Label>
                      <p className="text-xs text-slate-500 leading-snug">
                        {effectiveCarnetSpeciesPolicy.allowCustomSpeciesName
                          ? "Les chasseurs et guides peuvent activer la saisie manuelle d'un nom d'espèce lors d'une déclaration photo."
                          : "Le bouton « Renseigner le nom (facultatif) » est masqué dans le Carnet de Chasse."}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge
                        variant="secondary"
                        className="text-[11px] font-medium px-2 py-0.5 whitespace-nowrap"
                      >
                        {effectiveCarnetSpeciesPolicy.allowCustomSpeciesName ? "Affiché" : "Masqué"}
                      </Badge>
                      <Switch
                        id="carnet-allow-custom-name-toggle"
                        checked={effectiveCarnetSpeciesPolicy.allowCustomSpeciesName}
                        disabled={isLoadingCarnetSpeciesPolicy || updateCarnetSpeciesPolicyMutation.isPending}
                        onCheckedChange={(checked: boolean) =>
                          updateCarnetSpeciesPolicyMutation.mutate({
                            ...effectiveCarnetSpeciesPolicy,
                            allowCustomSpeciesName: checked,
                          })
                        }
                        className="data-[state=checked]:bg-emerald-600"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="users" className="scodi-table-tab-panel mt-0 gap-3">
          <div className="shrink-0 bg-card rounded-lg border border-border shadow-2xs p-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Rechercher (nom, email, région, rôle)"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-10 h-9 text-sm bg-background"
                  />
                </div>
                <Button
                  type="button"
                  variant={onlyOnline ? "default" : "outline"}
                  size="sm"
                  onClick={() => setOnlyOnline((prev) => !prev)}
                  className={`h-9 px-3 gap-2 whitespace-nowrap shrink-0 ${
                    onlyOnline
                      ? "bg-emerald-700 hover:bg-emerald-800 text-white"
                      : "border-emerald-200 text-emerald-800 hover:bg-emerald-50"
                  }`}
                  title="Afficher uniquement les comptes actuellement connectés"
                >
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      onlyOnline ? "bg-white animate-pulse" : "bg-emerald-500 animate-pulse"
                    }`}
                  />
                  <span>En ligne ({onlineUsersCount})</span>
                </Button>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {showExportCsv && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!canExportCsv}
                    title={!canExportCsv ? "Export désactivé par l'administrateur" : undefined}
                    onClick={handleExport}
                    className="h-9 whitespace-nowrap shrink-0"
                  >
                    <Download className="mr-2 h-4 w-4 shrink-0" />
                    Exporter (Classeur)
                  </Button>
                )}
              </div>
            </div>
          </div>

          <div className="scodi-table-card bg-card rounded-lg border border-border shadow-2xs min-w-0">
            {/* Niveau 1 : Onglets dynamiques par Domaine */}
            <div className="shrink-0 overflow-x-auto border-b border-border bg-muted/40">
              <div className="flex items-center flex-nowrap gap-1 p-1.5 w-max min-w-full">
                <button
                  type="button"
                  onClick={() => setSelectedDomain("ALL")}
                  className={`h-8 px-3 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    selectedDomain === "ALL"
                      ? "bg-background text-foreground shadow-xs border border-border"
                      : "text-muted-foreground hover:text-foreground hover:bg-background/60"
                  }`}
                >
                  Tous les domaines ({users.length})
                </button>
                {domainTabs.map((dom) => {
                  const active = selectedDomain === dom.code;
                  return (
                    <button
                      key={dom.code}
                      type="button"
                      onClick={() => {
                        setSelectedDomain(dom.code);
                        setSelectedRoleTab("allUsers");
                      }}
                      className={`h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? "bg-background text-foreground shadow-xs border border-border font-semibold"
                          : "text-muted-foreground hover:text-foreground hover:bg-background/60"
                      }`}
                    >
                      {dom.label} ({dom.count})
                    </button>
                  );
                })}
                {isViewerSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => setSelectedDomain("PARTNER_API")}
                    className={`h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ml-auto ${
                      selectedDomain === "PARTNER_API"
                        ? "bg-background text-foreground shadow-xs border border-border font-semibold"
                        : "text-muted-foreground hover:text-foreground hover:bg-background/60"
                    }`}
                  >
                    <MsnBuddyIcon className="h-4 w-4 shrink-0" />
                    <span>Clés API ({partnerDirectoryItems.length})</span>
                  </button>
                )}
              </div>
            </div>

            {selectedDomain === "PARTNER_API" && isViewerSuperAdmin ? (
              <div className="flex-1 min-h-0 overflow-y-auto p-4">
                <PartnerApiAccountsTab
                  items={partnerDirectoryItems}
                  isLoading={isLoadingPartnerDirectory}
                  onRefresh={() => refetchPartnerDirectory()}
                />
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-3 sm:p-4 gap-3">
                {/* Niveau 2 : Filtres par rôle dynamiques à l'intérieur du domaine actif + action Ajouter un agent */}
                <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 pb-1">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    {(
                      [
                        { key: "allUsers" as TabKey, label: "Tous les rôles", count: scopedUsers.length },
                        { key: "admins" as TabKey, label: "Administrateurs", count: admins.length },
                        { key: "agents" as TabKey, label: "Agents Régionaux", count: agents.length },
                        { key: "subagents" as TabKey, label: "Agents Secteur", count: subAgents.length },
                        { key: "guides" as TabKey, label: "Guides de Chasse", count: scopedGuides.length },
                        { key: "hunters" as TabKey, label: "Chasseurs", count: hunters.length },
                        { key: "amodiataires" as TabKey, label: "Amodiataires", count: amodiataires.length },
                        { key: "kpiObservers" as TabKey, label: "Superviseurs KPI", count: kpiObservers.length },
                      ] as const
                    )
                      .filter((r) => r.key === "allUsers" || r.count > 0 || selectedRoleTab === r.key)
                      .map((roleItem) => {
                        const active = selectedRoleTab === roleItem.key;
                        return (
                          <button
                            key={roleItem.key}
                            type="button"
                            onClick={() => setSelectedRoleTab(roleItem.key)}
                            className={`h-7 px-2.5 rounded-md text-xs font-medium border whitespace-nowrap shrink-0 transition-colors ${
                              active
                                ? "bg-slate-900 text-white border-slate-900"
                                : "bg-background text-slate-700 border-slate-200 hover:bg-slate-100"
                            }`}
                          >
                            {roleItem.label} ({roleItem.count})
                          </button>
                        );
                      })}
                  </div>

                  {(selectedRoleTab === "agents" || selectedRoleTab === "allUsers") && (
                    <Button
                      variant="default"
                      size="sm"
                      className="h-8 bg-slate-900 hover:bg-slate-800 text-white whitespace-nowrap shrink-0 text-xs"
                      onClick={() => {
                        if (document.body.hasAttribute("data-session-locked")) {
                          toast({
                            variant: "destructive",
                            title: "Session expirée ou verrouillée",
                            description:
                              "Reconnectez-vous ou déverrouillez l'écran avant d'ajouter un agent.",
                          });
                          return;
                        }
                        setIsAddAgentDialogOpen(true);
                      }}
                    >
                      <UserPlus className="mr-1.5 h-3.5 w-3.5" />
                      Ajouter un agent
                    </Button>
                  )}
                </div>

                {selectedRoleTab === "allUsers" && renderUsersTable(scopedUsers, "allUsers")}
                {selectedRoleTab === "admins" && renderUsersTable(admins, "admins")}
                {selectedRoleTab === "agents" && renderUsersTable(agents, "agents")}
                {selectedRoleTab === "subagents" && renderUsersTable(subAgents, "subagents")}
                {selectedRoleTab === "guides" && renderGuidesTable()}
                {selectedRoleTab === "hunters" && renderUsersTable(hunters, "hunters")}
                {selectedRoleTab === "amodiataires" && renderUsersTable(amodiataires, "amodiataires")}
                {selectedRoleTab === "kpiObservers" && renderUsersTable(kpiObservers, "kpiObservers")}
              </div>
            )}

            {/* Formulaire d'ajout d'agent */}
            <AddAgentForm
              open={isAddAgentDialogOpen}
              onClose={() => setIsAddAgentDialogOpen(false)}
            />
          </div>
        </TabsContent>

        <TabsContent value="menus" className="scodi-table-tab-scroll mt-0 pr-0.5 pb-4">
          <NavMenuVisibilityTab users={users} />
        </TabsContent>
      </Tabs>

      {/* Dialogue de confirmation pour réinitialiser le mot de passe */}
      <Dialog open={isResetPasswordDialogOpen} onOpenChange={setIsResetPasswordDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Réinitialiser le mot de passe</DialogTitle>
            <DialogDescription>
              Définir un nouveau mot de passe pour l'utilisateur {selectedUser?.username}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="newPassword">Nouveau mot de passe</Label>
              <div className="relative">
                <Input
                  id="newPassword"
                  name="newPassword"
                  type={showNewPassword ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center"
                  aria-label={showNewPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                >
                  {showNewPassword ? (
                    <EyeOff className="h-4 w-4 text-gray-500" />
                  ) : (
                    <Eye className="h-4 w-4 text-gray-500" />
                  )}
                </button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirmPassword">Confirmer le mot de passe</Label>
              <div className="relative">
                <Input
                  id="confirmPassword"
                  name="confirmPassword"
                  type={showConfirmPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center"
                  aria-label={showConfirmPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                >
                  {showConfirmPassword ? (
                    <EyeOff className="h-4 w-4 text-gray-500" />
                  ) : (
                    <Eye className="h-4 w-4 text-gray-500" />
                  )}
                </button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsResetPasswordDialogOpen(false)}>
              Annuler
            </Button>
            <Button
              variant="default"
              onClick={confirmResetPassword}
              disabled={resetPasswordMutation.isPending}
            >
              {resetPasswordMutation.isPending ? (
                <>
                  <div className="animate-spin mr-2 h-4 w-4 border-2 border-b-transparent border-white rounded-full"></div>
                  En cours...
                </>
              ) : (
                <>
                  <Check className="mr-2 h-4 w-4" />
                  Mettre à jour
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialogue de confirmation pour supprimer un utilisateur */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer l'utilisateur</AlertDialogTitle>
            <AlertDialogDescription>
              Êtes-vous sûr de vouloir supprimer l'utilisateur {selectedUser?.username} ?
              Cette action est irréversible et supprimera toutes les données associées à cet utilisateur.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDeleteUser}
              className="bg-destructive"
              disabled={deleteUserMutation.isPending}
            >
              {deleteUserMutation.isPending ? (
                <>
                  <div className="animate-spin mr-2 h-4 w-4 border-2 border-b-transparent border-white rounded-full"></div>
                  En cours...
                </>
              ) : (
                <>
                  <Trash2 className="mr-2 h-4 w-4" />
                  Supprimer
                </>
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialogue de confirmation pour supprimer un guide de chasse */}
      <AlertDialog open={Boolean(deletingGuide)} onOpenChange={(o) => !o && setDeletingGuide(null)}>
        <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce guide de chasse ?</AlertDialogTitle>
            <AlertDialogDescription>
              Vous allez supprimer le guide{" "}
              <span className="font-semibold text-slate-900">
                {deletingGuide ? `${deletingGuide.firstName} ${deletingGuide.lastName}` : ""}
              </span>{" "}
              ainsi que son compte utilisateur associé. Cette action est irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteGuideMutation.isPending} className="whitespace-nowrap">
              Annuler
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deletingGuide && deleteGuideMutation.mutate(deletingGuide.id)}
              className="bg-destructive whitespace-nowrap"
              disabled={deleteGuideMutation.isPending}
            >
              {deleteGuideMutation.isPending ? "Suppression..." : "Supprimer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialogue de confirmation pour suppression groupée de la sélection */}
      <AlertDialog open={Boolean(bulkDeleteTarget)} onOpenChange={(o) => !o && setBulkDeleteTarget(null)}>
        <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmer la suppression groupée</AlertDialogTitle>
            <AlertDialogDescription>
              Vous êtes sur le point de supprimer définitivement{" "}
              <span className="font-semibold text-slate-900">
                {bulkDeleteTarget?.ids.length || 0} {bulkDeleteTarget?.label || "compte(s)"}
              </span>
              . Cette action est irréversible. Les comptes administrateurs sont protégés et ne sont jamais supprimés.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDeleteMutation.isPending} className="whitespace-nowrap">
              Annuler
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                bulkDeleteTarget &&
                bulkDeleteMutation.mutate({
                  tab: bulkDeleteTarget.tab,
                  ids: bulkDeleteTarget.ids,
                })
              }
              className="bg-destructive whitespace-nowrap"
              disabled={bulkDeleteMutation.isPending}
            >
              {bulkDeleteMutation.isPending
                ? "Suppression en cours..."
                : `Supprimer (${bulkDeleteTarget?.ids.length || 0})`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialogue de confirmation pour suspendre/réactiver un compte */}
      <AlertDialog open={isSuspensionDialogOpen} onOpenChange={setIsSuspensionDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {suspensionAction === 'suspend' ? 'Suspendre le compte' : 'Réactiver le compte'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {suspensionAction === 'suspend'
                ? `Êtes-vous sûr de vouloir suspendre temporairement le compte de ${selectedUser?.username} ? L'utilisateur ne pourra plus se connecter jusqu'à la réactivation de son compte.`
                : `Êtes-vous sûr de vouloir réactiver le compte de ${selectedUser?.username} ? L'utilisateur pourra à nouveau se connecter.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmSuspensionAction}
              className={suspensionAction === 'suspend' ? 'bg-destructive' : 'bg-primary'}
              disabled={toggleSuspensionMutation.isPending}
            >
              {toggleSuspensionMutation.isPending ? (
                <>
                  <div className="animate-spin mr-2 h-4 w-4 border-2 border-b-transparent border-white rounded-full"></div>
                  En cours...
                </>
              ) : (
                <>
                  {suspensionAction === 'suspend' ? (
                    <>
                      <AlertTriangle className="mr-2 h-4 w-4" />
                      Suspendre
                    </>
                  ) : (
                    <>
                      <Check className="mr-2 h-4 w-4" />
                      Réactiver
                    </>
                  )}
                </>
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Formulaire d'édition d'agent */}
      {selectedUser && (
        <AgentForm
          open={isEditAgentDialogOpen}
          onClose={() => setIsEditAgentDialogOpen(false)}
          agent={selectedUser}
        />
      )}
      </div>
  );
}
