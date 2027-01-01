import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { usePagination } from "@/hooks/usePagination";
import { useAdminDivisions } from "@/hooks/useAdminDivisions";
import { apiRequest } from "@/lib/queryClient";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Flag, Info, MoreVertical, Pencil, Trash2, User, Download, Upload } from "lucide-react";
import { useMemo, useState, useRef } from "react";
import Papa from "papaparse";
import { useAuth } from "@/contexts/AuthContext";

type AgentRow = {
  idAgent: number | null;
  userId: number;
  matriculeSol: string;
  nom: string | null;
  prenom: string | null;
  grade: string | null;
  genre?: string | null;
  roleMetierId: number | null;
  roleMetierCode?: string | null;
  roleMetierLabel: string | null;
  roleMetierIsSupervisor?: boolean | null;
  roleMetierTerritorialScope?: string | null;
  roleMetierPilotageDomains?: string[] | null;
  userDomains?: Array<{ domain: string; domaineNom?: string | null; role?: string | null }>;
  contact: any;
  createdAt: string;
  username: string | null;
  email: string | null;
  phone: string | null;
  region: string | null;
  departement: string | null;
  commune: string | null;
  arrondissement: string | null;
  userRole: string | null;
  adminDomainName?: string | null;
  adminDomainId?: number | null;
};

type RoleMetier = {
  id: number;
  code: string;
  labelFr: string;
  description?: string | null;
  territorialScope?: string | null;
  isActive: boolean;
  createdAt: string;
};

type GeoScopePolicy = {
  scope: "national" | "regional" | "departemental" | "arrondissement" | "communal" | null;
  label: string | null;
  forceNational: boolean;
  allowNationalOption: boolean;
  allowRegion: boolean;
  allowDepartement: boolean;
  allowArrondissement: boolean;
  allowCommune: boolean;
};

function getGeoScopePolicy(rawScope?: string | null): GeoScopePolicy {
  const scope = String(rawScope || "").trim().toLowerCase();
  switch (scope) {
    case "national":
      return {
        scope: "national",
        label: "National",
        forceNational: true,
        allowNationalOption: true,
        allowRegion: false,
        allowDepartement: false,
        allowArrondissement: false,
        allowCommune: false,
      };
    case "regional":
      return {
        scope: "regional",
        label: "Régional",
        forceNational: false,
        allowNationalOption: false,
        allowRegion: true,
        allowDepartement: false,
        allowArrondissement: false,
        allowCommune: false,
      };
    case "departemental":
      return {
        scope: "departemental",
        label: "Départemental",
        forceNational: false,
        allowNationalOption: false,
        allowRegion: true,
        allowDepartement: true,
        allowArrondissement: false,
        allowCommune: false,
      };
    case "arrondissement":
      return {
        scope: "arrondissement",
        label: "Arrondissement",
        forceNational: false,
        allowNationalOption: false,
        allowRegion: true,
        allowDepartement: true,
        allowArrondissement: true,
        allowCommune: false,
      };
    case "communal":
      return {
        scope: "communal",
        label: "Communal",
        forceNational: false,
        allowNationalOption: false,
        allowRegion: true,
        allowDepartement: true,
        allowArrondissement: true,
        allowCommune: true,
      };
    default:
      return {
        scope: null,
        label: null,
        forceNational: false,
        allowNationalOption: true,
        allowRegion: true,
        allowDepartement: true,
        allowArrondissement: true,
        allowCommune: true,
      };
  }
}

type AgentGradeOption = {
  id: number;
  code: string;
  label: string;
  isActive: boolean;
};

function feminizeGrade(raw: string) {
  const v = String(raw || "").trim();
  if (!v) return v;

  const map: Record<string, string> = {
    "Lieutenant": "Lieutenante",
    "Sous-Lieutenant": "Sous-Lieutenante",
    "Capitaine": "Capitaine",
    "Commandant": "Commandante",
    "Colonel": "Colonelle",
    "Lieutenant Colonel": "Lieutenante-Colonelle",
    "Lieutenant-colonel": "Lieutenante-Colonelle",
    "General": "Générale",
    "Général": "Générale",
    "Sous-Lieutenantant": "Sous-Lieutenante",
  };

  return map[v] || v;
}

function normalizeNom(raw: string) {
  return String(raw || "").trim().toUpperCase();
}

function capitalizeWords(raw: string, delimiterRegex: RegExp, joinWith: string) {
  const cleaned = String(raw || "").trim();
  if (!cleaned) return "";
  return cleaned
    .split(delimiterRegex)
    .filter((p) => p !== "")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join(joinWith);
}

function normalizePrenom(raw: string) {
  // Chaque mot commence par une majuscule, séparé par espaces
  return capitalizeWords(raw, /\s+/, " ");
}

function formatPhoneNumber(value: string) {
  const numbers = value.replace(/\D/g, "");
  const truncated = numbers.slice(0, 9);
  if (truncated.length <= 2) return truncated;
  if (truncated.length <= 5) return `${truncated.slice(0, 2)} ${truncated.slice(2)}`;
  if (truncated.length <= 7) return `${truncated.slice(0, 2)} ${truncated.slice(2, 5)} ${truncated.slice(5)}`;
  return `${truncated.slice(0, 2)} ${truncated.slice(2, 5)} ${truncated.slice(5, 7)} ${truncated.slice(7)}`;
}

function GradeSelectField({
  value,
  onChange,
  disabled,
  options,
  triggerClassName,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  options: AgentGradeOption[];
  triggerClassName?: string;
}) {
  const current = value?.trim() || "";
  const matchedOption = current
    ? options.find(
        (g) =>
          g.label.toLowerCase() === current.toLowerCase() ||
          (g.code && g.code.toLowerCase() === current.toLowerCase())
      )
    : undefined;
  const selectValue = matchedOption ? matchedOption.label : "none";

  return (
    <Select
      value={selectValue}
      onValueChange={(v) => {
        if (v === "none") onChange("");
        else onChange(v);
      }}
      disabled={disabled}
    >
      <SelectTrigger className={triggerClassName}>
        <SelectValue placeholder="Sélectionner un grade" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">Aucun</SelectItem>
        {options.map((g) => (
          <SelectItem key={g.id} value={g.label}>
            {g.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export default function SuperAdminAgentsPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const { showExportCsv, canExportCsv, guardExportCsv } = useActionPolicy("agents");

  const { data: domainesData } = useQuery({
    queryKey: ["/api/domaines"],
    queryFn: () => apiRequest<any[]>({ url: "/api/domaines", method: "GET" }),
    enabled: !!user?.isSuperAdmin,
  });
  const domainesList = Array.isArray(domainesData) ? domainesData : [];

  const { data, isLoading } = useQuery({
    queryKey: ["/api/agents"],
    queryFn: () => apiRequest<AgentRow[]>({ url: "/api/agents", method: "GET" }),
  });

  const { data: affectationsData = [] } = useQuery<any[]>({
    queryKey: ["/api/affectations"],
    queryFn: () => apiRequest<any[]>({ url: "/api/affectations", method: "GET" }),
    enabled: !!user?.isSuperAdmin,
  });

  const affectationsByAgentId = useMemo(() => {
    const map = new Map<number, any[]>();
    if (!Array.isArray(affectationsData)) return map;
    for (const aff of affectationsData) {
      const aid = Number(aff?.agentId);
      if (!Number.isFinite(aid)) continue;
      const list = map.get(aid) || [];
      list.push(aff);
      map.set(aid, list);
    }
    return map;
  }, [affectationsData]);

  const deleteMutation = useMutation({
    mutationFn: async (idAgent: number) => {
      return apiRequest<any>({
        url: `/api/agents/${idAgent}`,
        method: "DELETE",
      });
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
      ]);
      toast({ title: "Agent supprimé" });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Suppression impossible", variant: "destructive" });
    },
  });

  const { data: rolesMetierData } = useQuery({
    queryKey: ["/api/roles-metier"],
    queryFn: () => apiRequest<RoleMetier[]>({ url: "/api/roles-metier", method: "GET" }),
  });

  const { data: gradesData } = useQuery({
    queryKey: ["/api/agent-grades"],
    queryFn: () => apiRequest<AgentGradeOption[]>({ url: "/api/agent-grades", method: "GET" }),
  });

  const gradeOptions = useMemo(
    () => (Array.isArray(gradesData) ? gradesData.filter((g) => g.isActive) : []),
    [gradesData]
  );

  const getOfficialGradeLabel = (rawGrade?: string | null): string => {
    const cur = String(rawGrade || "").trim();
    if (!cur) return "";
    const curLow = cur.toLowerCase();
    const matched = gradeOptions.find(
      (g) => g.label.toLowerCase() === curLow || (g.code && g.code.toLowerCase() === curLow)
    );
    return matched ? matched.label : "";
  };

  const { regions: regionEnum, departmentsByRegion } = useAdminDivisions();
  const { data: departementsFeature } = useQuery({
    queryKey: ["/api/departements"],
    queryFn: () => apiRequest<any>({ url: "/api/departements", method: "GET" }),
  });
  const departementsList = departementsFeature?.features || [];

  const rows = useMemo(() => {
    const list = Array.isArray(data) ? data : [];

    // Déduplication par userId: on garde la ligne la plus complète (celle qui a idAgent)
    const byUserId = new Map<number, any>();
    for (const r of list as any[]) {
      const uid = Number(r?.userId);
      if (!Number.isFinite(uid)) continue;
      const existing = byUserId.get(uid);
      if (!existing) {
        byUserId.set(uid, r);
        continue;
      }

      const existingHasAgent = !!existing?.idAgent;
      const currentHasAgent = !!r?.idAgent;
      if (!existingHasAgent && currentHasAgent) {
        byUserId.set(uid, r);
        continue;
      }
    }

    return Array.from(byUserId.values());
  }, [data]);
  const rolesMetier = useMemo(
    () => (Array.isArray(rolesMetierData) ? rolesMetierData : []).filter((r) => r.isActive),
    [rolesMetierData]
  );

  const [searchMatricule, setSearchMatricule] = useState("");
  const [filterRegion, setFilterRegion] = useState("all");
  const [filterDepartement, setFilterDepartement] = useState("all");
  const [filterArrondissement, setFilterArrondissement] = useState("all");
  const [filterCommune, setFilterCommune] = useState("all");
  const [filterProfile, setFilterProfile] = useState<"all" | "supervisor" | "terrain" | "admin">("all");
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());

  const uniqueRegions = useMemo(() => Array.from(new Set(rows.map(r => r.region).filter(Boolean))).sort(), [rows]);
  const uniqueDepartements = useMemo(() => Array.from(new Set(rows.map(r => r.departement).filter(Boolean))).sort(), [rows]);
  const uniqueArrondissements = useMemo(() => Array.from(new Set(rows.map(r => r.arrondissement).filter(Boolean))).sort(), [rows]);
  const uniqueCommunes = useMemo(() => Array.from(new Set(rows.map(r => r.commune).filter(Boolean))).sort(), [rows]);

  const filteredRows = useMemo(() => {
    let result = rows;
    const q = searchMatricule.trim().toLowerCase();
    
    if (q) {
      result = result.filter((r) => String(r.matriculeSol || "").toLowerCase().includes(q));
    }
    if (filterRegion !== "all") result = result.filter(r => r.region === filterRegion);
    if (filterDepartement !== "all") result = result.filter(r => r.departement === filterDepartement);
    if (filterArrondissement !== "all") result = result.filter(r => r.arrondissement === filterArrondissement);
    if (filterCommune !== "all") result = result.filter(r => r.commune === filterCommune);
    if (filterProfile === "admin") {
      result = result.filter(r => String(r?.userRole || "").toLowerCase() === "admin");
    } else if (filterProfile === "supervisor") {
      result = result.filter(r => String(r?.userRole || "").toLowerCase() !== "admin" && Boolean(r.roleMetierIsSupervisor));
    } else if (filterProfile === "terrain") {
      result = result.filter(r => String(r?.userRole || "").toLowerCase() !== "admin" && !r.roleMetierIsSupervisor);
    }
    
    return result;
  }, [rows, searchMatricule, filterRegion, filterDepartement, filterArrondissement, filterCommune, filterProfile]);

  const adminRows = useMemo(
    () => filteredRows.filter((r: any) => String(r?.userRole || "").toLowerCase() === "admin"),
    [filteredRows]
  );
  const otherRows = useMemo(
    () => filteredRows.filter((r: any) => String(r?.userRole || "").toLowerCase() !== "admin"),
    [filteredRows]
  );

  const enableListScroll = filteredRows.length > 12;
  const agentsWindow = useVirtualTableWindow(filteredRows, {
    rowHeight: 52,
    viewportHeight: 600,
    overscan: 10,
    threshold: 60,
    resetKey: `${searchMatricule}|${filterRegion}|${filterDepartement}|${filterArrondissement}|${filterCommune}|${filterProfile}|${filteredRows.length}`,
  });

  const [infoRow, setInfoRow] = useState<AgentRow | null>(null);

  const [editing, setEditing] = useState<AgentRow | null>(null);
  const [matriculeSol, setMatriculeSol] = useState("");
  const [nom, setNom] = useState("");
  const [prenom, setPrenom] = useState("");
  const [grade, setGrade] = useState("");
  const [genre, setGenre] = useState<string>("");
  const [roleMetierId, setRoleMetierId] = useState<string>("");
  const [editSystemRole, setEditSystemRole] = useState("agent");
  const [editAdminDomainId, setEditAdminDomainId] = useState("");
  const [initialEditSystemRole, setInitialEditSystemRole] = useState("agent");
  const [initialEditAdminDomainId, setInitialEditAdminDomainId] = useState("");
  const [contactTelephone, setContactTelephone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [enablePasswordChange, setEnablePasswordChange] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [editUnlocked, setEditUnlocked] = useState(false);
  const [roleMetierUnlocked, setRoleMetierUnlocked] = useState(false);
  const [matriculeUnlocked, setMatriculeUnlocked] = useState(false);
  const [gradeUnlocked, setGradeUnlocked] = useState(false);
  const [genreUnlocked, setGenreUnlocked] = useState(false);
  const [prenomUnlocked, setPrenomUnlocked] = useState(false);
  const [nomUnlocked, setNomUnlocked] = useState(false);
  const [contactTelephoneUnlocked, setContactTelephoneUnlocked] = useState(false);
  const [contactEmailUnlocked, setContactEmailUnlocked] = useState(false);
  const [editRegion, setEditRegion] = useState("");
  const [editDepartement, setEditDepartement] = useState("");
  const [editCommune, setEditCommune] = useState("");
  const [editArrondissement, setEditArrondissement] = useState("");
  const [regionUnlocked, setRegionUnlocked] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [userMatricule, setUserMatricule] = useState("");
  const [newNom, setNewNom] = useState("");
  const [newPrenom, setNewPrenom] = useState("");
  const [newGrade, setNewGrade] = useState("");
  const [newGenre, setNewGenre] = useState("");
  const [newRoleMetierId, setNewRoleMetierId] = useState("");
  const [newSystemRole, setNewSystemRole] = useState("agent");
  const [newAdminDomainId, setNewAdminDomainId] = useState("");
  const [newContactTelephone, setNewContactTelephone] = useState("");
  const [newContactEmail, setNewContactEmail] = useState("");
  const [newRegion, setNewRegion] = useState("");
  const [newDepartement, setNewDepartement] = useState("");
  const [newCommune, setNewCommune] = useState("");
  const [newArrondissement, setNewArrondissement] = useState("");

  const editRolePolicy = useMemo(() => {
    const found = roleMetierId
      ? rolesMetier.find((r) => String(r.id) === String(roleMetierId))
      : undefined;
    const rawScope =
      found?.territorialScope ??
      (editing && String(editing.roleMetierId || "") === String(roleMetierId || "")
        ? editing.roleMetierTerritorialScope
        : null);
    return getGeoScopePolicy(rawScope);
  }, [rolesMetier, roleMetierId, editing]);

  const newRolePolicy = useMemo(() => {
    const found = newRoleMetierId
      ? rolesMetier.find((r) => String(r.id) === String(newRoleMetierId))
      : undefined;
    return getGeoScopePolicy(found?.territorialScope);
  }, [rolesMetier, newRoleMetierId]);

  const handleEditRoleMetierChange = (nextRoleId: string) => {
    setRoleMetierId(nextRoleId);
    const found = nextRoleId ? rolesMetier.find((r) => String(r.id) === String(nextRoleId)) : undefined;
    const policy = getGeoScopePolicy(found?.territorialScope);
    if (policy.forceNational) {
      setEditRegion("national");
      setEditDepartement("");
      setEditArrondissement("");
      setEditCommune("");
    } else {
      if (!policy.allowNationalOption && editRegion === "national") {
        setEditRegion("");
      }
      if (!policy.allowDepartement) setEditDepartement("");
      if (!policy.allowArrondissement) setEditArrondissement("");
      if (!policy.allowCommune) setEditCommune("");
    }
  };

  const handleNewRoleMetierChange = (nextRoleId: string) => {
    setNewRoleMetierId(nextRoleId);
    const found = nextRoleId ? rolesMetier.find((r) => String(r.id) === String(nextRoleId)) : undefined;
    const policy = getGeoScopePolicy(found?.territorialScope);
    if (policy.forceNational) {
      setNewRegion("national");
      setNewDepartement("");
      setNewArrondissement("");
      setNewCommune("");
    } else {
      if (!policy.allowNationalOption && newRegion === "national") {
        setNewRegion("");
      }
      if (!policy.allowDepartement) setNewDepartement("");
      if (!policy.allowArrondissement) setNewArrondissement("");
      if (!policy.allowCommune) setNewCommune("");
    }
  };

  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importProgress, setImportProgress] = useState({ current: 0, total: 0 });
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importSuccessCount, setImportSuccessCount] = useState(0);
  const [isImporting, setIsImporting] = useState(false);
  const [importUpdateExisting, setImportUpdateExisting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [deletePassword, setDeletePassword] = useState("");
  const [showDeletePasswordDialog, setShowDeletePasswordDialog] = useState(false);
  const [isVerifyingPassword, setIsVerifyingPassword] = useState(false);
  const [pendingDeleteAction, setPendingDeleteAction] = useState<(() => Promise<void>) | null>(null);

  // Normalize a string for comparison (remove accents, lowercase)
  const normalizeStr = (s: string) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[-_\s]+/g, "");

  const resolveRegionAndDepartement = (rawRegion?: string | null, rawDepartement?: string | null) => {
    const cleanReg = String(rawRegion || "").trim();
    const cleanDep = String(rawDepartement || "").trim();
    const normReg = normalizeStr(cleanReg);
    const normDep = normalizeStr(cleanDep.replace(/^secteur\s+/i, ""));

    let matchedRegion = "";
    if (normReg === "national") {
      matchedRegion = "national";
    } else if (normReg) {
      const foundReg = regionEnum.find(
        (r) => normalizeStr(r.value) === normReg || normalizeStr(r.label) === normReg
      );
      if (foundReg) {
        matchedRegion = foundReg.value;
      }
    }

    let matchedDepartement = "";
    if (normDep) {
      const entries = Object.entries(departmentsByRegion) as [string, { value: string; label: string }[]][];
      // Chercher d'abord dans la région déjà identifiée, sinon dans toutes les régions
      const orderedEntries = matchedRegion
        ? [
            ...entries.filter(([k]) => k === matchedRegion),
            ...entries.filter(([k]) => k !== matchedRegion),
          ]
        : entries;

      for (const [regKey, depts] of orderedEntries) {
        const foundDep = depts.find(
          (d) =>
            normalizeStr(d.value) === normDep ||
            normalizeStr(d.label.replace(/^secteur\s+/i, "")) === normDep ||
            normalizeStr(d.label) === normDep
        );
        if (foundDep) {
          matchedDepartement = foundDep.value;
          if (!matchedRegion) {
            matchedRegion = regKey;
          }
          break;
        }
      }
    }

    return {
      region: matchedRegion || cleanReg,
      departement: matchedDepartement || cleanDep,
    };
  };

  const normalizeGenreValue = (rawGenre?: string | null) => {
    const g = String(rawGenre || "").trim().toUpperCase();
    if (!g) return "";
    if (g === "H" || g === "M" || g.startsWith("HOM") || g.startsWith("MAS")) return "H";
    if (g === "F" || g.startsWith("FEM") || g.startsWith("FÉ")) return "F";
    return "";
  };

  const getDisplayRegion = (r: AgentRow) => {
    if (r.region && String(r.region).trim()) return r.region;
    if (r.departement) {
      const { region } = resolveRegionAndDepartement(r.region, r.departement);
      if (region) {
        return regionEnum.find((reg) => reg.value === region)?.label || region.toUpperCase();
      }
    }
    return "-";
  };

  const addDepId = departementsList.find((f: any) =>
    normalizeStr(String(f.properties?.nom || "")) === normalizeStr(newDepartement) ||
    normalizeStr(String(f.properties?.code || "")) === normalizeStr(newDepartement)
  )?.properties?.id;
  const editDepId = departementsList.find((f: any) =>
    normalizeStr(String(f.properties?.nom || "")) === normalizeStr(editDepartement) ||
    normalizeStr(String(f.properties?.code || "")) === normalizeStr(editDepartement)
  )?.properties?.id;

  const { data: arrondissementsAddFeature } = useQuery({
    queryKey: ["/api/arrondissements", addDepId],
    queryFn: () => apiRequest<any>({ url: `/api/arrondissements${addDepId ? `?departementId=${addDepId}` : ""}`, method: "GET" }),
    enabled: !!addDepId,
  });
  const arrondissementsAddList = arrondissementsAddFeature?.features || [];

  const { data: communesAddFeature } = useQuery({
    queryKey: ["/api/communes", addDepId],
    queryFn: () => apiRequest<any>({ url: `/api/communes${addDepId ? `?departementId=${addDepId}` : ""}`, method: "GET" }),
    enabled: !!addDepId,
  });
  const communesAddList = communesAddFeature?.features || [];

  const { data: arrondissementsEditFeature } = useQuery({
    queryKey: ["/api/arrondissements", editDepId],
    queryFn: () => apiRequest<any>({ url: `/api/arrondissements${editDepId ? `?departementId=${editDepId}` : ""}`, method: "GET" }),
    enabled: !!editDepId,
  });
  const arrondissementsEditList = arrondissementsEditFeature?.features || [];

  const { data: communesEditFeature } = useQuery({
    queryKey: ["/api/communes", editDepId],
    queryFn: () => apiRequest<any>({ url: `/api/communes${editDepId ? `?departementId=${editDepId}` : ""}`, method: "GET" }),
    enabled: !!editDepId,
  });
  const communesEditList = communesEditFeature?.features || [];


  const handleAddOpenChange = (open: boolean) => {
    setAddOpen(open);
    if (!open) {
      setNewSystemRole("agent");
      setNewAdminDomainId("");
    }
  };

  const showAddError = (title: string, message: string) => {
    toast({ title, description: message, variant: "destructive" });
  };

  const resolveApiErrorMessage = (e: any): string => {
    if (e?.body?.message) return String(e.body.message);
    if (e?.body?.errors && Array.isArray(e.body.errors)) {
      return e.body.errors.map((err: any) => `${err.path?.join(".") || "champ"}: ${err.message}`).join("\n");
    }
    if (e?.message) return String(e.message);
    if (e?.status === 401) return "Session expirée. Reconnectez-vous puis réessayez.";
    if (e?.status === 409) return "Conflit : matricule ou email déjà utilisé par un compte actif.";
    return "Ajout impossible. Vérifiez les champs ou réessayez.";
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const m = userMatricule.trim();
      if (!m) throw new Error("Matricule utilisateur requis");

      const mDigits = m.replace(/\s+/g, "");
      if (/^\d{9}$/.test(mDigits)) {
        throw new Error("Matricule invalide (ne doit pas être un numéro de téléphone)");
      }

      const email = newContactEmail.trim().toLowerCase();
      const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
      if (!emailOk) {
        throw new Error("Email invalide");
      }

      const nNom = normalizeNom(newNom);
      const nPrenom = normalizePrenom(newPrenom);
      const nGrade = newGrade.trim() || null;

      const nameLetters = /^[\p{L} ]+$/u;
      if (nNom && !nameLetters.test(nNom)) {
        throw new Error("Nom invalide (lettres uniquement)");
      }
      if (nPrenom && !nameLetters.test(nPrenom)) {
        throw new Error("Prénom invalide (lettres uniquement)");
      }

      return apiRequest<any>({
        url: "/api/agents",
        method: "POST",
        data: {
          userMatricule: m,
          email,
          phone: newContactTelephone.trim() || null,
          firstName: nPrenom || null,
          lastName: nNom || null,
          nom: nNom || null,
          prenom: nPrenom || null,
          grade: nGrade,
          genre: newGenre && newGenre !== "none" ? newGenre : null,
          roleMetierId: newRoleMetierId && newRoleMetierId !== "none" ? Number(newRoleMetierId) : null,
          region: newRolePolicy.forceNational ? "national" : newRegion || null,
          departement: newRolePolicy.allowDepartement ? newDepartement || null : null,
          commune: newRolePolicy.allowCommune ? newCommune || null : null,
          arrondissement: newRolePolicy.allowArrondissement ? newArrondissement || null : null,
          userRole: user?.isSuperAdmin ? newSystemRole : undefined,
          adminDomainId: user?.isSuperAdmin && newSystemRole === 'admin' ? Number(newAdminDomainId) : undefined,
          contact: {
            telephone: newContactTelephone.trim() || null,
            email: email || null,
          },
        },
      });
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
      ]);
      toast({ title: "Agent ajouté" });
      setAddOpen(false);
      setUserMatricule("");
      setNewNom("");
      setNewPrenom("");
      setNewGrade("");
      setNewGenre("");
      setNewRoleMetierId("");
      setNewSystemRole("agent");
      setNewAdminDomainId("");
      setNewContactTelephone("");
      setNewContactEmail("");
      setNewRegion("");
      setNewDepartement("");
      setNewCommune("");
      setNewArrondissement("");
    },
    onError: (e: any) => {
      const msg = resolveApiErrorMessage(e);
      const title =
        e?.status === 401
          ? "Session expirée"
          : e?.status === 409
            ? "Doublon détecté"
            : e?.status === 400
              ? "Données invalides"
              : "Erreur";
      showAddError(title, msg);
    },
  });

  const handleCreateAgent = () => {
    if (document.body.hasAttribute("data-session-locked")) {
      showAddError(
        "Session expirée ou verrouillée",
        "Reconnectez-vous ou déverrouillez l'écran avant d'ajouter un agent."
      );
      return;
    }
    if (!userMatricule.trim()) {
      showAddError("Champ requis", "Le matricule utilisateur est obligatoire.");
      return;
    }
    if (!newContactEmail.trim()) {
      showAddError("Champ requis", "L'email de contact est obligatoire.");
      return;
    }
    createMutation.mutate();
  };

  const openEdit = (row: AgentRow) => {
    setEditing(row);
    setEditUnlocked(false);
    setRoleMetierUnlocked(false);
    setMatriculeUnlocked(false);
    setGradeUnlocked(false);
    setGenreUnlocked(false);
    setPrenomUnlocked(false);
    setNomUnlocked(false);
    setContactTelephoneUnlocked(false);
    setContactEmailUnlocked(false);
    setMatriculeSol(row.matriculeSol || "");
    setNom(row.nom || "");
    setPrenom(row.prenom || "");
    setGrade(getOfficialGradeLabel(row.grade));
    setGenre(normalizeGenreValue(row.genre));

    const matchedRoleId = row.roleMetierId
      ? String(row.roleMetierId)
      : row.roleMetierLabel
        ? String(
            rolesMetier.find(
              (rm) =>
                normalizeStr(rm.labelFr) === normalizeStr(row.roleMetierLabel || "") ||
                normalizeStr(rm.code) === normalizeStr(row.roleMetierLabel || "")
            )?.id || ""
          )
        : "";
    setRoleMetierId(matchedRoleId);

    let defaultSysRole = "agent";
    if (row.userRole?.toLowerCase() === "admin") {
      defaultSysRole = row.adminDomainName ? "admin" : "super-admin";
    } else if (row.userRole) {
      const rLow = row.userRole.toLowerCase();
      if (["agent", "sub-agent", "super-admin"].includes(rLow)) {
        defaultSysRole = rLow;
      }
    }
    setEditSystemRole(defaultSysRole);
    setEditAdminDomainId(row.adminDomainId ? String(row.adminDomainId) : "");
    setInitialEditSystemRole(defaultSysRole);
    setInitialEditAdminDomainId(row.adminDomainId ? String(row.adminDomainId) : "");

    setEnablePasswordChange(false);
    setNewPassword("");
    setShowPassword(false);

    const c = row.contact || {};
    const rawPhone = String(c?.telephone || c?.phone || row.phone || "");
    setContactTelephone(rawPhone ? formatPhoneNumber(rawPhone) : "");
    setContactEmail(String(c?.email || row.email || ""));

    const { region: resolvedRegion, departement: resolvedDepartement } = resolveRegionAndDepartement(
      row.region,
      row.departement
    );
    const matchedRoleObj = matchedRoleId
      ? rolesMetier.find((rm) => String(rm.id) === matchedRoleId)
      : undefined;
    const openPolicy = getGeoScopePolicy(
      matchedRoleObj?.territorialScope ?? row.roleMetierTerritorialScope
    );
    setEditRegion(openPolicy.forceNational ? "national" : resolvedRegion);
    setEditDepartement(openPolicy.allowDepartement ? resolvedDepartement : "");
    setEditCommune(openPolicy.allowCommune && row.commune ? String(row.commune).trim() : "");
    setEditArrondissement(
      openPolicy.allowArrondissement && row.arrondissement ? String(row.arrondissement).trim() : ""
    );
    setRegionUnlocked(false);
  };

  const clearEditFields = () => {
    // Conserver rôle métier (roleMetierId) comme demandé
    setEditUnlocked(true);
    setMatriculeUnlocked(false);
    setGradeUnlocked(false);
    setGenreUnlocked(false);
    setPrenomUnlocked(false);
    setNomUnlocked(false);
    setContactTelephoneUnlocked(false);
    setContactEmailUnlocked(false);
    setMatriculeSol("");
    setGrade("");
    setGenre("");
    setPrenom("");
    setNom("");
    setContactTelephone("");
    setContactEmail("");
    setEditRegion("");
    setEditDepartement("");
    setEditCommune("");
    setEditArrondissement("");
    setRegionUnlocked(false);
    setEditSystemRole("agent");
    setEditAdminDomainId("");
    // Ne pas impacter la section mot de passe (gérée indépendamment)
  };

  const updateMutation = useMutation({
    mutationFn: async (payload: { idAgent: number; data: any }) => {
      const byUserId = payload?.data?.__byUserId;
      if (byUserId) {
        const data = { ...(payload.data || {}) };
        delete data.__byUserId;
        return apiRequest<AgentRow>({
          url: `/api/agents/by-user/${Number(byUserId)}`,
          method: "PUT",
          data,
        });
      }

      return apiRequest<AgentRow>({
        url: `/api/agents/${payload.idAgent}`,
        method: "PUT",
        data: payload.data,
      });
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
      ]);
      toast({ title: "Agent mis à jour" });
      setEditing(null);
    },
    onError: (e: any) => {
      let msg = String(e?.message || "Mise à jour impossible");
      if (e?.body?.errors && Array.isArray(e.body.errors)) {
        msg = e.body.errors.map((err: any) => `${err.path?.join('.')}: ${err.message}`).join(', ');
      }
      toast({
        title: "Erreur",
        description: msg,
        variant: "destructive",
      });
    },
  });

  const save = () => {
    if (!editing) return;

    if (enablePasswordChange) {
      const pwd = newPassword.trim();
      if (pwd && pwd.length < 6) {
        toast({
          title: "Erreur",
          description: "Le mot de passe doit contenir au moins 6 caractères.",
          variant: "destructive",
        });
        return;
      }
    }

    const contact = {
      telephone: contactTelephone || null,
      email: contactEmail || null,
    };

    const data: any = {
      __byUserId: editing.userId,
      matriculeSol: matriculeSol.trim() || null,
      nom: normalizeNom(nom) || null,
      prenom: normalizePrenom(prenom) || null,
      grade: grade.trim() || null,
      genre: genre && genre !== "none" ? genre : null,
      roleMetierId: roleMetierId && roleMetierId !== "none" ? Number(roleMetierId) : null,
      contact: Object.keys(contact).length ? contact : null,
      region: editRolePolicy.forceNational ? "national" : editRegion || null,
      departement: editRolePolicy.allowDepartement ? editDepartement || null : null,
      commune: editRolePolicy.allowCommune ? editCommune || null : null,
      arrondissement: editRolePolicy.allowArrondissement ? editArrondissement || null : null,
    };

    if (user?.isSuperAdmin) {
      data.userRole = editSystemRole;
      if (editSystemRole === 'admin' && editAdminDomainId) {
        data.adminDomainId = Number(editAdminDomainId);
      } else {
        data.adminDomainId = null;
      }
    }

    if (enablePasswordChange && newPassword.trim()) {
      data.password = newPassword.trim();
    }

    updateMutation.mutate({ idAgent: editing.idAgent || 0, data });
  };

  const handleDownloadTemplate = () => {
    const template = [
      ["Matricule", "Prenom", "Nom", "Numero Telephone", "Email", "Region", "Departement", "Arrondissement", "Commune", "Genre", "Grade"],
      ["A001", "Moussa", "Diop", "771234567", "m.diop@scodi.com", "THIES", "Dakar", "Dakar Plateau", "Plateau", "M", "Capitaine"]
    ];
    const csv = Papa.unparse(template, { delimiter: ";" });
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", "modele_import_agents.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportCSV = () => {
    if (!filteredRows || filteredRows.length === 0) {
      toast({ title: "Aucune donnée à exporter", variant: "destructive" });
      return;
    }
    const data = filteredRows.map(r => ({
      Matricule: r.matriculeSol || "",
      Prenom: r.prenom || "",
      Nom: r.nom || "",
      Grade: getOfficialGradeLabel(r.grade),
      Genre: r.genre || "",
      "Rôle Métier": r.roleMetierLabel || "",
      Telephone: (r.contact && (r.contact.telephone || r.contact.phone)) || "",
      Email: r.email || (r.contact && r.contact.email) || "",
      Region: r.region || "",
      Departement: r.departement || "",
      Commune: r.commune || "",
      Arrondissement: r.arrondissement || ""
    }));
    const csv = Papa.unparse(data, { delimiter: ";" });
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", "export_agents_scodi.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleImportCSV = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      encoding: "windows-1252",
      complete: async (results) => {
        const rows = results.data as any[];
        if (rows.length === 0) {
          toast({ title: "Le fichier est vide", variant: "destructive" });
          if (fileInputRef.current) fileInputRef.current.value = "";
          return;
        }

        setIsImporting(true);
        setImportDialogOpen(true);
        setImportProgress({ current: 0, total: rows.length });
        setImportErrors([]);
        setImportSuccessCount(0);

        let successCount = 0;
        const errors: string[] = [];
        const matriculesInFile = new Set<string>();
        
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const normalizedRow: any = {};
          Object.keys(row).forEach(key => {
            const normalizedKey = key.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s_\-]/g, "");
            normalizedRow[normalizedKey] = row[key];
          });

          const matricule = (normalizedRow.matricule || "").trim();
          let prenom = (normalizedRow.prenom || "").trim();
          let nom = (normalizedRow.nom || "").trim();
          const telephone = (normalizedRow.numerotelephone || normalizedRow.telephone || "").trim();
          let email = (normalizedRow.email || "").trim();
          const grade = (normalizedRow.grade || "").trim();
          const genre = (normalizedRow.genre || "").trim();
          const region = (normalizedRow.region || normalizedRow.niveau || "").trim();
          const departement = (normalizedRow.departement || "").trim();
          const arrondissement = (normalizedRow.arrondissement || "").trim();
          const commune = (normalizedRow.commune || "").trim();

          if (!matricule || !prenom || !nom) {
            errors.push(`Ligne ${i + 2}: Matricule, Prénom ou Nom manquant.`);
            setImportProgress({ current: i + 1, total: rows.length });
            continue;
          }

          if (matriculesInFile.has(matricule)) {
            errors.push(`Ligne ${i + 2}: Matricule en double dans le fichier (${matricule}).`);
            setImportProgress({ current: i + 1, total: rows.length });
            continue;
          }
          matriculesInFile.add(matricule);

          if (!email) {
            const safeMatricule = matricule.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
            const safePrenom = prenom.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
            const safeNom = nom.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
            email = `${safeMatricule}.${safePrenom}.${safeNom}@scodi.com`;
          }

          const existingAgent = rows.find((r: any) => r.matriculeSol?.toLowerCase() === matricule.toLowerCase());

          if (existingAgent && !importUpdateExisting) {
            errors.push(`Ligne ${i + 2}: Matricule existant en base (${matricule}). Activez "Mettre à jour" pour l'écraser.`);
            setImportProgress({ current: i + 1, total: rows.length });
            continue;
          }

          try {
            const agentData = {
              userMatricule: matricule,
              email,
              phone: telephone || null,
              firstName: prenom,
              lastName: nom,
              nom,
              prenom,
              grade: grade || null,
              genre: genre || null,
              region: region || null,
              departement: departement || null,
              commune: commune || null,
              arrondissement: arrondissement || null,
              contact: {
                telephone: telephone || null,
                email
              },
            };

            if (existingAgent && importUpdateExisting) {
              if (existingAgent.idAgent) {
                await apiRequest<any>({
                  url: `/api/agents/${existingAgent.idAgent}`,
                  method: "PUT",
                  data: agentData,
                });
              } else {
                await apiRequest<any>({
                  url: `/api/agents/by-user/${existingAgent.userId}`,
                  method: "PUT",
                  data: agentData,
                });
              }
            } else {
              await apiRequest<any>({
                url: "/api/agents",
                method: "POST",
                data: agentData,
              });
            }
            successCount++;
          } catch (err: any) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', err);
            const msg = err?.body?.message || err?.message || "Erreur inconnue";
            errors.push(`Ligne ${i + 2 } (${matricule}): ${msg}`);
          }
          setImportProgress({ current: i + 1, total: rows.length });
          setImportSuccessCount(successCount);
        }

        setIsImporting(false);
        setImportErrors(errors);
        qc.invalidateQueries({ queryKey: ["/api/agents"] });
        qc.invalidateQueries({ queryKey: ["/api/affectations"] });
        if (fileInputRef.current) fileInputRef.current.value = "";
      },
      error: (error) => {
        toast({ title: "Erreur de lecture du fichier CSV", description: error.message, variant: "destructive" });
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    });
  };

  const handleBulkDelete = async () => {
    if (selectedRows.size === 0) return;

    const requiresPassword = Array.from(selectedRows).some((id) => {
      const agent = filteredRows.find((r: any) => r.idAgent === id);
      return agent?.userRole?.toLowerCase() === 'admin' || agent?.userRole?.toLowerCase() === 'super-admin';
    });

    const executeDelete = async () => {
      for (const id of Array.from(selectedRows)) {
        try {
          await apiRequest({ url: `/api/agents/${id}`, method: "DELETE" });
        } catch (e) {
          console.error("Failed to delete agent", id, e);
        }
      }
      setSelectedRows(new Set());
      qc.invalidateQueries({ queryKey: ["/api/agents"] });
      qc.invalidateQueries({ queryKey: ["/api/affectations"] });
      toast({ title: "Agents supprimés" });
      setShowDeletePasswordDialog(false);
      setDeletePassword("");
    };

    if (requiresPassword) {
      setPendingDeleteAction(() => executeDelete);
      setShowDeletePasswordDialog(true);
      return;
    }

    await executeDelete();
  };

  const handlePasswordVerification = async () => {
    if (!deletePassword) return;
    setIsVerifyingPassword(true);
    try {
      await apiRequest({
        url: "/api/auth/verify-password",
        method: "POST",
        data: { password: deletePassword },
      });
      if (pendingDeleteAction) {
        await pendingDeleteAction();
      }
    } catch (e: any) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      toast({ title: "Erreur", description: "Mot de passe incorrect", variant: "destructive"  });
    } finally {
      setIsVerifyingPassword(false);
    }
  };

  return (
    <div className="scodi-table-page">
        <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center px-2 py-0.5 rounded font-medium bg-emerald-100 text-emerald-800">
              Contrôle des Agents
            </span>
            <span>• Liste des agents: {filteredRows.length}</span>
          </div>
          <Button onClick={() => setAddOpen(true)} className="whitespace-nowrap shrink-0 w-full sm:w-auto">
            Ajouter un Agent
          </Button>
        </div>

        <div className="shrink-0 bg-card rounded-lg border border-border shadow-2xs p-3">
          <div className="flex flex-col xl:flex-row gap-3 xl:items-center justify-between">
              <div className="w-full flex flex-wrap gap-2 items-center">
                <Input
                  placeholder="Rechercher par matricule"
                  value={searchMatricule}
                  onChange={(e) => setSearchMatricule(e.target.value)}
                  className="w-full md:max-w-[180px] h-9 text-sm"
                />
                <Select value={filterRegion} onValueChange={setFilterRegion}>
                  <SelectTrigger className="w-full md:w-[150px] h-9 text-sm"><SelectValue placeholder="Région" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Toutes les régions</SelectItem>
                    {uniqueRegions.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filterDepartement} onValueChange={setFilterDepartement}>
                  <SelectTrigger className="w-full md:w-[150px] h-9 text-sm"><SelectValue placeholder="Département" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tous les dépt.</SelectItem>
                    {uniqueDepartements.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filterCommune} onValueChange={setFilterCommune}>
                  <SelectTrigger className="w-full md:w-[150px] h-9 text-sm"><SelectValue placeholder="Commune" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Toutes les comm.</SelectItem>
                    {uniqueCommunes.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filterArrondissement} onValueChange={setFilterArrondissement}>
                  <SelectTrigger className="w-full md:w-[150px] h-9 text-sm"><SelectValue placeholder="Arrondissement" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tous les arrond.</SelectItem>
                    {uniqueArrondissements.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filterProfile} onValueChange={(v) => setFilterProfile(v as any)}>
                  <SelectTrigger className="w-full md:w-[165px] h-9 text-sm"><SelectValue placeholder="Profil" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tous les profils</SelectItem>
                    <SelectItem value="supervisor">Superviseurs (KPI)</SelectItem>
                    <SelectItem value="terrain">Agents Terrain</SelectItem>
                    <SelectItem value="admin">Administrateurs</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap items-center gap-2 justify-start sm:justify-end w-full xl:w-auto shrink-0">
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant={selectedRows.size > 0 ? "destructive" : "outline"} disabled={selectedRows.size === 0}>
                      <Trash2 className="mr-2 h-4 w-4" />
                      Supprimer{selectedRows.size > 0 ? ` (${selectedRows.size})` : ""}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Confirmer la suppression</AlertDialogTitle>
                      <AlertDialogDescription>
                        Voulez-vous vraiment supprimer les {selectedRows.size} agents sélectionnés ?
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Annuler</AlertDialogCancel>
                      <AlertDialogAction onClick={handleBulkDelete}>
                        Supprimer
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>

                <Dialog open={showDeletePasswordDialog} onOpenChange={(open) => {
                  setShowDeletePasswordDialog(open);
                  if (!open) {
                    setDeletePassword("");
                  }
                }}>
                  <DialogContent className="max-w-md">
                    <DialogHeader>
                      <DialogTitle>Autorisation requise</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                      <p className="text-sm text-muted-foreground">
                        Vous tentez de supprimer un ou plusieurs administrateurs. Veuillez entrer votre mot de passe pour confirmer cette action critique.
                      </p>
                      <div className="space-y-2">
                        <Label>Mot de passe</Label>
                        <Input
                          type="password"
                          value={deletePassword}
                          onChange={(e) => setDeletePassword(e.target.value)}
                          placeholder="Votre mot de passe..."
                        />
                      </div>
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setShowDeletePasswordDialog(false)}>Annuler</Button>
                      <Button onClick={handlePasswordVerification} disabled={isVerifyingPassword || !deletePassword}>
                        {isVerifyingPassword ? "Vérification..." : "Confirmer la suppression"}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>

                <Button variant="outline" onClick={handleDownloadTemplate}>
                  Modèle CSV
                </Button>
                {showExportCsv && (
                  <Button
                    variant="outline"
                    disabled={!canExportCsv}
                    title={!canExportCsv ? "Export désactivé par le Super Administrateur" : undefined}
                    onClick={() => guardExportCsv(handleExportCSV)}
                  >
                    <Download className="mr-2 h-4 w-4" />
                    Exporter
                  </Button>
                )}
                <div className="relative">
                  <input
                    type="file"
                    accept=".csv"
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    onChange={handleImportCSV}
                    ref={fileInputRef}
                  />
                  <Button variant="outline" size="sm" type="button" className="h-9 whitespace-nowrap shrink-0">
                    <Upload className="mr-2 h-4 w-4 shrink-0" />
                    Importer
                  </Button>
                </div>
              </div>
          </div>
        </div>

        <div className="scodi-table-card bg-card rounded-lg border border-border shadow-2xs min-w-0">
            {isLoading ? (
              <div className="flex-1 flex items-center justify-center p-8 text-center text-sm text-muted-foreground">Chargement...</div>
            ) : (
              <div
                ref={agentsWindow.scrollRef}
                onScroll={agentsWindow.onScroll}
                className="scodi-table-scroll w-full min-w-0 bg-card"
              >
                <table className="w-max min-w-full table-fixed border-separate border-spacing-0 text-sm caption-bottom">
                  <colgroup>
                    <col className="w-[46px]" />
                    <col className="w-[40px]" />
                    <col className="w-[110px]" />
                    <col className="w-[130px]" />
                    <col className="w-[120px]" />
                    <col className="w-[115px]" />
                    <col className="w-[160px]" />
                    <col className="w-[72px]" />
                    <col className="w-[130px]" />
                    <col className="w-[130px]" />
                    <col className="w-[130px]" />
                    <col className="w-[130px]" />
                    <col className="w-[130px]" />
                    <col className="w-[150px]" />
                    <col className="w-[150px]" />
                    <col className="w-[76px]" />
                  </colgroup>
                  <TableHeader className="sticky top-0 bg-background z-20 shadow-sm">
                    <TableRow className="border-b">
                      <TableHead className="w-[46px] lg:sticky lg:left-0 lg:z-30 bg-background border-b">
                        <Checkbox
                          checked={filteredRows.length > 0 && selectedRows.size === filteredRows.filter(r => r.idAgent).length}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              const allIds = new Set(filteredRows.filter(r => r.idAgent).map(r => r.idAgent as number));
                              setSelectedRows(allIds);
                            } else {
                              setSelectedRows(new Set());
                            }
                          }}
                        />
                      </TableHead>
                      <TableHead className="w-[40px] lg:sticky lg:left-[46px] lg:z-30 bg-background border-b"></TableHead>
                      <TableHead className="w-[110px] lg:sticky lg:left-[86px] lg:z-30 bg-background border-b">Matricule</TableHead>
                      <TableHead className="w-[130px] lg:sticky lg:left-[196px] lg:z-30 bg-background border-b">Prénom</TableHead>
                      <TableHead className="w-[120px] lg:sticky lg:left-[326px] lg:z-30 bg-background border-b">Nom</TableHead>
                      <TableHead className="w-[115px] text-center lg:sticky lg:left-[446px] lg:z-30 bg-background border-b">Grade</TableHead>
                      <TableHead className="w-[160px] lg:sticky lg:left-[561px] lg:z-30 bg-background border-b lg:border-r lg:border-border lg:shadow-[4px_0_8px_-4px_rgba(15,23,42,0.14)]">Rôle métier</TableHead>
                      <TableHead className="text-center border-b">Genre</TableHead>
                      <TableHead className="border-b">Téléphone</TableHead>
                      <TableHead className="border-b">Région</TableHead>
                      <TableHead className="border-b">Département</TableHead>
                      <TableHead className="border-b">Commune</TableHead>
                      <TableHead className="border-b">Arrondissement</TableHead>
                      <TableHead className="border-b">Profil / KPI</TableHead>
                      <TableHead className="border-b">Affectations</TableHead>
                      <TableHead className="w-[76px] text-center lg:sticky lg:right-0 lg:z-30 bg-background border-b lg:border-l lg:border-border lg:shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.1)]">Actions</TableHead>
                    </TableRow>
                  </TableHeader>

                  <TableBody>
                    {agentsWindow.topSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={16} style={{ height: agentsWindow.topSpacerHeight, padding: 0, border: 0 }} />
                      </tr>
                    )}
                    {agentsWindow.visibleItems.map((r: any) => (
                      <TableRow key={r.idAgent ?? `u-${r.userId}`} className="group h-[52px] hover:bg-slate-50 dark:hover:bg-slate-800/70">
                        <TableCell className="lg:sticky lg:left-0 lg:z-10 bg-card group-hover:bg-slate-50 dark:group-hover:bg-slate-800 border-b">
                          {r.idAgent ? (
                            <Checkbox
                              checked={selectedRows.has(r.idAgent)}
                              onCheckedChange={(checked) => {
                                const next = new Set(selectedRows);
                                if (checked) next.add(r.idAgent);
                                else next.delete(r.idAgent);
                                setSelectedRows(next);
                              }}
                            />
                          ) : null}
                        </TableCell>
                        <TableCell className="lg:sticky lg:left-[46px] lg:z-10 bg-card group-hover:bg-slate-50 dark:group-hover:bg-slate-800 border-b">
                          <User className={`h-4 w-4 ${r.userRole?.toLowerCase() === 'admin' ? 'text-blue-600' : r.roleMetierIsSupervisor ? 'text-violet-600' : 'text-green-600'}`} />
                        </TableCell>
                        <TableCell className="lg:sticky lg:left-[86px] lg:z-10 bg-card group-hover:bg-slate-50 dark:group-hover:bg-slate-800 border-b truncate" title={r.matriculeSol || "-"}>
                          {r.matriculeSol}
                        </TableCell>
                        <TableCell className="lg:sticky lg:left-[196px] lg:z-10 bg-card group-hover:bg-slate-50 dark:group-hover:bg-slate-800 border-b truncate" title={r.prenom || "-"}>
                          {r.prenom || "-"}
                        </TableCell>
                        <TableCell className="lg:sticky lg:left-[326px] lg:z-10 bg-card group-hover:bg-slate-50 dark:group-hover:bg-slate-800 border-b truncate" title={r.nom || "-"}>
                          {r.nom || "-"}
                        </TableCell>
                        <TableCell className="text-center lg:sticky lg:left-[446px] lg:z-10 bg-card group-hover:bg-slate-50 dark:group-hover:bg-slate-800 border-b truncate" title={getOfficialGradeLabel(r.grade) || "-"}>
                          {getOfficialGradeLabel(r.grade) || "-"}
                        </TableCell>
                        <TableCell className="lg:sticky lg:left-[561px] lg:z-10 bg-card group-hover:bg-slate-50 dark:group-hover:bg-slate-800 border-b lg:border-r lg:border-border lg:shadow-[4px_0_8px_-4px_rgba(15,23,42,0.14)] truncate" title={r.roleMetierLabel || (r.roleMetierId ? String(r.roleMetierId) : "-")}>
                          {r.roleMetierLabel || (r.roleMetierId ? String(r.roleMetierId) : "-")}
                        </TableCell>
                        <TableCell className="text-center border-b">{r.genre || "-"}</TableCell>
                        <TableCell className="border-b truncate">{r.phone || (r.contact && (r.contact.telephone || r.contact.phone)) || "-"}</TableCell>
                        <TableCell className="border-b truncate">{getDisplayRegion(r)}</TableCell>
                        <TableCell className="border-b truncate">{r.departement || "-"}</TableCell>
                        <TableCell className="border-b truncate">{r.commune || "-"}</TableCell>
                        <TableCell className="border-b truncate">{r.arrondissement || "-"}</TableCell>
                        <TableCell className="border-b">
                          {(() => {
                            const isAdmin = String(r?.userRole || "").toLowerCase() === "admin";
                            const isSup = Boolean(r?.roleMetierIsSupervisor);
                            const hasKpiScope = Boolean(r?.roleMetierTerritorialScope);
                            const pilotage: string[] = Array.isArray(r?.roleMetierPilotageDomains) ? r.roleMetierPilotageDomains : [];
                            const pilotageLabel = hasKpiScope
                              ? pilotage.includes("ALL")
                                ? "KPI : Tous domaines"
                                : pilotage.length > 0
                                  ? `KPI : ${pilotage.join(", ")}`
                                  : null
                              : null;

                            if (isAdmin) {
                              return (
                                <div className="flex flex-col gap-1 items-start">
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap bg-sky-50 text-sky-700 border border-sky-200">
                                    Admin Domaine
                                  </span>
                                  {r.adminDomainName && (
                                    <span className="text-[10px] text-slate-500">{r.adminDomainName}</span>
                                  )}
                                </div>
                              );
                            }

                            if (isSup) {
                              return (
                                <div className="flex flex-col gap-1 items-start">
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap bg-violet-50 text-violet-700 border border-violet-200">
                                    Superviseur
                                  </span>
                                  {pilotageLabel && (
                                    <span className="text-[10px] text-violet-600 font-medium">{pilotageLabel}</span>
                                  )}
                                </div>
                              );
                            }

                            if (hasKpiScope) {
                              return (
                                <div className="flex flex-col gap-1 items-start">
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap bg-amber-50 text-amber-800 border border-amber-200">
                                    Observateur KPI
                                  </span>
                                  {pilotageLabel && (
                                    <span className="text-[10px] text-amber-700 font-medium">{pilotageLabel}</span>
                                  )}
                                </div>
                              );
                            }

                            return (
                              <div className="flex flex-col gap-1 items-start">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Standard
                                </span>
                              </div>
                            );
                          })()}
                        </TableCell>
                        <TableCell className="border-b">
                          {(() => {
                            const agentAffs = r.idAgent ? affectationsByAgentId.get(Number(r.idAgent)) || [] : [];
                            if (agentAffs.length === 0) {
                              return (
                                <span
                                  className="text-xs text-muted-foreground"
                                  title={r.roleMetierIsSupervisor ? "Superviseur KPI non encore affecté dans un domaine" : "Aucune affectation domaine"}
                                >
                                  -
                                </span>
                              );
                            }
                            return (
                              <div className="flex flex-wrap gap-1 max-w-[200px]">
                                {agentAffs.map((aff: any) => (
                                  <span
                                    key={aff.id}
                                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                                      aff.active
                                        ? "bg-teal-50 text-teal-700 border-teal-200"
                                        : "bg-slate-100 text-slate-500 border-slate-200 line-through"
                                    }`}
                                    title={`${aff.domaineNom || ""} • ${aff.niveauHierarchique} • ${aff.codeZone}`}
                                  >
                                    {aff.domaineNom || `D#${aff.domaineId}`}
                                  </span>
                                ))}
                              </div>
                            );
                          })()}
                        </TableCell>
                        <TableCell className="text-center lg:sticky lg:right-0 lg:z-10 bg-card group-hover:bg-slate-50 dark:group-hover:bg-slate-800 border-b lg:border-l lg:border-border lg:shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.1)]">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700"
                                title="Actions"
                                aria-label="Actions"
                              >
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-48">
                              <DropdownMenuItem onClick={() => setInfoRow(r)} className="gap-2 cursor-pointer">
                                <Info className="h-4 w-4 text-emerald-600" />
                                <span>Détails et affectations</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => openEdit(r)} className="gap-2 cursor-pointer">
                                <Pencil className="h-4 w-4 text-slate-600" />
                                <span>Modifier</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    ))}
                    {agentsWindow.bottomSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={16} style={{ height: agentsWindow.bottomSpacerHeight, padding: 0, border: 0 }} />
                      </tr>
                    )}
                  </TableBody>
                </table>
              </div>
            )}
        </div>

        <Dialog open={!!infoRow} onOpenChange={(open) => !open && setInfoRow(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Profil d'accès et Affectations</DialogTitle>
            </DialogHeader>
            {infoRow && (() => {
              const isAdmin = String(infoRow?.userRole || "").toLowerCase() === "admin";
              const isSup = Boolean(infoRow?.roleMetierIsSupervisor);
              const hasKpiScope = Boolean(infoRow?.roleMetierTerritorialScope);
              const pilotage: string[] = Array.isArray(infoRow?.roleMetierPilotageDomains) ? infoRow.roleMetierPilotageDomains : [];
              const affs = infoRow.idAgent ? (affectationsByAgentId.get(Number(infoRow.idAgent)) || []) : [];
              const scopeLabel = infoRow.roleMetierTerritorialScope || (infoRow.region === "national" ? "national" : infoRow.departement ? "départemental" : infoRow.region ? "régional" : "-");

              return (
                <div className="space-y-4 text-sm">
                  <div className="rounded-lg border bg-slate-50 p-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {[infoRow.prenom, infoRow.nom].filter(Boolean).join(" ") || infoRow.matriculeSol}
                      </span>
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap border ${
                        isAdmin
                          ? "bg-sky-50 text-sky-700 border-sky-200"
                          : isSup
                            ? "bg-violet-50 text-violet-700 border-violet-200"
                            : hasKpiScope
                              ? "bg-amber-50 text-amber-800 border-amber-200"
                              : "bg-emerald-50 text-emerald-700 border-emerald-200"
                      }`}>
                        {isAdmin
                          ? "Administrateur de Domaine"
                          : isSup
                            ? "Superviseur"
                            : hasKpiScope
                              ? "Observateur KPI"
                              : "Standard"}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600">
                      Matricule : <span className="font-mono">{infoRow.matriculeSol}</span>
                      {infoRow.roleMetierLabel ? ` · ${infoRow.roleMetierLabel}` : ""}
                      {scopeLabel !== "-" ? ` · Portée : ${scopeLabel}` : ""}
                    </div>
                  </div>

                  {isAdmin && (
                    <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3 text-sky-900">
                      Cet utilisateur est administrateur du domaine <strong>{infoRow.adminDomainName || "-"}</strong>.
                    </div>
                  )}

                  {!isAdmin && (
                    <div className={`rounded-lg border p-3 space-y-1.5 ${isSup ? "border-violet-200 bg-violet-50/60" : "border-slate-200 bg-white"}`}>
                      <div className="font-semibold text-xs uppercase tracking-wide text-slate-700">
                        Habilitation Superviseur / Pilotage KPI
                      </div>
                      {isSup || pilotage.length > 0 ? (
                        <>
                          <div className="text-xs text-slate-800">
                            Domaines KPI accessibles :{" "}
                            <strong>
                              {pilotage.includes("ALL") ? "Tous les domaines" : pilotage.length > 0 ? pilotage.join(", ") : "Aucun"}
                            </strong>
                          </div>
                          {isSup && (
                            <p className="text-xs text-violet-800">
                              L'accès Superviseur KPI est distinct d'une affectation opérationnelle : cet agent n'est affecté dans un domaine que lorsqu'un administrateur ou agent du domaine l'y affecte explicitement.
                            </p>
                          )}
                        </>
                      ) : (
                        <div className="text-xs text-slate-500">Aucune habilitation Superviseur KPI (profil Terrain).</div>
                      )}
                    </div>
                  )}

                  <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-3 space-y-2">
                    <div className="font-semibold text-xs uppercase tracking-wide text-teal-900">
                      Affectations opérationnelles (Domaine / Terrain)
                    </div>
                    {affs.length === 0 ? (
                      <div className="text-xs text-slate-600">
                        Aucune affectation domaine active pour le moment.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {affs.map((aff: any) => (
                          <div key={aff.id} className="flex items-center justify-between text-xs bg-white border border-teal-100 rounded px-2.5 py-1.5">
                            <div>
                              <span className="font-semibold text-teal-900">{aff.domaineNom || `Domaine #${aff.domaineId}`}</span>
                              <span className="text-slate-500 ml-2">{aff.niveauHierarchique} · {aff.codeZone}</span>
                            </div>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${aff.active ? "bg-teal-100 text-teal-800" : "bg-slate-100 text-slate-500"}`}>
                              {aff.active ? "Actif" : "Inactif"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
            <DialogFooter>
              <Button variant="outline" onClick={() => setInfoRow(null)}>
                Fermer
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <div className="flex items-center justify-center gap-4">
                <DialogTitle>Modifier un agent</DialogTitle>
                <Button type="button" variant="outline" onClick={clearEditFields}>
                  Effacer
                </Button>
              </div>
            </DialogHeader>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Matricule</Label>
                <div className="relative">
                  <Input
                    value={matriculeSol}
                    onChange={(e) => setMatriculeSol(e.target.value)}
                    disabled={!editUnlocked && !matriculeUnlocked}
                    className={!editUnlocked && !matriculeUnlocked ? "bg-muted text-muted-foreground pr-10" : "pr-10"}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-1 top-1/2 -translate-y-1/2"
                    onClick={() => setMatriculeUnlocked(true)}
                    disabled={editUnlocked || matriculeUnlocked}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Grade</Label>
                <div className="relative">
                  <GradeSelectField
                    value={grade}
                    onChange={setGrade}
                    disabled={!editUnlocked && !gradeUnlocked}
                    options={gradeOptions}
                    triggerClassName={!editUnlocked && !gradeUnlocked ? "bg-muted text-muted-foreground pr-10" : "pr-10"}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-1 top-1/2 -translate-y-1/2 z-10"
                    onClick={() => setGradeUnlocked(true)}
                    disabled={editUnlocked || gradeUnlocked}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Genre</Label>
                <Select
                  value={genre ? genre : "none"}
                  onValueChange={(v) => setGenre(v === "none" ? "" : v)}
                  disabled={!editUnlocked && !genreUnlocked}
                >
                  <div className="relative">
                    <SelectTrigger className={!editUnlocked && !genreUnlocked ? "bg-muted text-muted-foreground pr-10" : "pr-10"}>
                      <SelectValue placeholder="Aucun" />
                    </SelectTrigger>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-1 top-1/2 -translate-y-1/2"
                      onClick={() => setGenreUnlocked(true)}
                      disabled={editUnlocked || genreUnlocked}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </div>
                  <SelectContent>
                    <SelectItem value="none">Aucun</SelectItem>
                    <SelectItem value="H">H</SelectItem>
                    <SelectItem value="F">F</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Prénom</Label>
                <div className="relative">
                  <Input
                    value={prenom}
                    onChange={(e) => setPrenom(e.target.value.replace(/[\p{N}\p{P}\p{S}_]+/gu, ""))}
                    onBlur={() => setPrenom((v) => normalizePrenom(v))}
                    disabled={!editUnlocked && !prenomUnlocked}
                    className={!editUnlocked && !prenomUnlocked ? "bg-muted text-muted-foreground pr-10" : "pr-10"}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-1 top-1/2 -translate-y-1/2"
                    onClick={() => setPrenomUnlocked(true)}
                    disabled={editUnlocked || prenomUnlocked}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Nom</Label>
                <div className="relative">
                  <Input
                    value={nom}
                    onChange={(e) => setNom(e.target.value.replace(/[\p{N}\p{P}\p{S}_]+/gu, ""))}
                    onBlur={() => setNom((v) => normalizeNom(v))}
                    disabled={!editUnlocked && !nomUnlocked}
                    className={!editUnlocked && !nomUnlocked ? "bg-muted text-muted-foreground pr-10" : "pr-10"}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-1 top-1/2 -translate-y-1/2"
                    onClick={() => setNomUnlocked(true)}
                    disabled={editUnlocked || nomUnlocked}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Rôle métier</Label>
                <Select
                  value={roleMetierId ? roleMetierId : "none"}
                  onValueChange={(v) => handleEditRoleMetierChange(v === "none" ? "" : v)}
                  disabled={!roleMetierUnlocked}
                >
                  <div className="relative">
                    <SelectTrigger
                      className={!roleMetierUnlocked ? "bg-muted text-muted-foreground pr-10" : "pr-10"}
                    >
                      <SelectValue placeholder="Aucun" />
                    </SelectTrigger>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-1 top-1/2 -translate-y-1/2"
                      onClick={() => setRoleMetierUnlocked(true)}
                      disabled={roleMetierUnlocked}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </div>
                  <SelectContent>
                    <SelectItem value="none">Aucun</SelectItem>
                    {rolesMetier.map((r) => (
                      <SelectItem key={r.id} value={String(r.id)}>
                        {r.labelFr}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {editRolePolicy.label && (
                  <p className="text-[11px] text-muted-foreground">
                    Niveau territorial du rôle : <span className="font-medium text-foreground">{editRolePolicy.label}</span>
                  </p>
                )}
              </div>
              {user?.isSuperAdmin && (
                <>
                  <div className="space-y-2">
                    <Label>Rôle système</Label>
                    <Select value={editSystemRole} onValueChange={(v) => { setEditSystemRole(v); if(v !== 'admin') setEditAdminDomainId(""); }}>
                      <SelectTrigger>
                        <SelectValue placeholder="Sélectionner le rôle système" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="agent">Agent</SelectItem>
                        <SelectItem value="sub-agent">Sous-agent</SelectItem>
                        <SelectItem value="admin">Administrateur de Domaine</SelectItem>
                        <SelectItem value="super-admin">Super Administrateur</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {editSystemRole === 'admin' && (
                    <div className="space-y-2">
                      <Label>Domaine administré</Label>
                      <Select value={editAdminDomainId || "none"} onValueChange={(v) => setEditAdminDomainId(v === "none" ? "" : v)}>
                        <SelectTrigger>
                          <SelectValue placeholder="Sélectionner le domaine" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Aucun</SelectItem>
                          {domainesList.map((d: any) => (
                            <SelectItem key={d.id} value={String(d.id)}>{d.nomDomaine || d.domain}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </>
              )}
              <div className="space-y-2">
                <Label>Téléphone (contact)</Label>
                <div className="relative">
                  <Input
                    value={contactTelephone}
                    placeholder="XX XXX XX XX"
                    onChange={(e) => setContactTelephone(formatPhoneNumber(e.target.value))}
                    disabled={!editUnlocked && !contactTelephoneUnlocked}
                    className={!editUnlocked && !contactTelephoneUnlocked ? "bg-muted text-muted-foreground pr-10" : "pr-10"}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-1 top-1/2 -translate-y-1/2"
                    onClick={() => setContactTelephoneUnlocked(true)}
                    disabled={editUnlocked || contactTelephoneUnlocked}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Email (contact)</Label>
                <div className="relative">
                  <Input
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    disabled={!editUnlocked && !contactEmailUnlocked}
                    className={!editUnlocked && !contactEmailUnlocked ? "bg-muted text-muted-foreground pr-10" : "pr-10"}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-1 top-1/2 -translate-y-1/2"
                    onClick={() => setContactEmailUnlocked(true)}
                    disabled={editUnlocked || contactEmailUnlocked}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Région / Niveau</Label>
                <div className="relative">
                  <Select
                    value={editRolePolicy.forceNational ? "national" : editRegion || "none"}
                    onValueChange={(v) => {
                      setEditRegion(v === "none" ? "" : v);
                      setEditDepartement("");
                      setEditArrondissement("");
                      setEditCommune("");
                      setRegionUnlocked(true);
                    }}
                    disabled={editRolePolicy.forceNational || (!editUnlocked && !regionUnlocked)}
                  >
                    <div className="relative">
                      <SelectTrigger
                        className={
                          editRolePolicy.forceNational || (!editUnlocked && !regionUnlocked)
                            ? "bg-muted text-muted-foreground pr-10"
                            : "pr-10"
                        }
                      >
                        <SelectValue placeholder="Sélectionner une région" />
                      </SelectTrigger>
                      {!editRolePolicy.forceNational && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="absolute right-1 top-1/2 -translate-y-1/2"
                          onClick={() => setRegionUnlocked(true)}
                          disabled={editUnlocked || regionUnlocked}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                    <SelectContent>
                      <SelectItem value="none">Aucune</SelectItem>
                      {editRolePolicy.allowNationalOption && (
                        <SelectItem value="national">NATIONAL</SelectItem>
                      )}
                      {regionEnum.map((r) => (
                        <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                      ))}
                      {editRegion &&
                        editRegion !== "national" &&
                        !regionEnum.some((r) => r.value === editRegion) && (
                          <SelectItem value={editRegion}>{editRegion}</SelectItem>
                        )}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {(((editRegion && (departmentsByRegion as any)[editRegion]) || editDepartement || !editRolePolicy.allowDepartement)) && (
                <div className="space-y-2">
                  <Label className={!editRolePolicy.allowDepartement ? "text-muted-foreground" : ""}>
                    Département / Secteur
                  </Label>
                  <Select
                    value={editRolePolicy.allowDepartement ? editDepartement || "none" : "none"}
                    onValueChange={(v) => { setEditDepartement(v === "none" ? "" : v); setEditArrondissement(""); setEditCommune(""); }}
                    disabled={!editRolePolicy.allowDepartement || (!editUnlocked && !regionUnlocked)}
                  >
                    <SelectTrigger
                      className={
                        !editRolePolicy.allowDepartement || (!editUnlocked && !regionUnlocked)
                          ? "bg-muted text-muted-foreground"
                          : ""
                      }
                    >
                      <SelectValue
                        placeholder={
                          !editRolePolicy.allowDepartement
                            ? `Non applicable (${editRolePolicy.label})`
                            : "Sélectionner un département"
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">
                        {!editRolePolicy.allowDepartement ? `Non applicable (${editRolePolicy.label})` : "Aucun"}
                      </SelectItem>
                      {((departmentsByRegion as any)[editRegion] || []).map((d: any) => (
                        <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                      ))}
                      {editDepartement &&
                        !((departmentsByRegion as any)[editRegion] || []).some(
                          (d: any) => d.value === editDepartement
                        ) && <SelectItem value={editDepartement}>{editDepartement}</SelectItem>}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {editDepartement && editRolePolicy.allowDepartement && (
                <>
                  <div className="space-y-2">
                    <Label className={!editRolePolicy.allowArrondissement ? "text-muted-foreground" : ""}>
                      Arrondissement
                    </Label>
                    <Select
                      value={
                        editRolePolicy.allowArrondissement
                          ? (editArrondissement &&
                              arrondissementsEditList.find(
                                (a: any) => normalizeStr(a.properties?.nom) === normalizeStr(editArrondissement)
                              )?.properties?.nom) ||
                            editArrondissement ||
                            "none"
                          : "none"
                      }
                      onValueChange={(v) => setEditArrondissement(v === "none" ? "" : v)}
                      disabled={!editRolePolicy.allowArrondissement || (!editUnlocked && !regionUnlocked)}
                    >
                      <SelectTrigger
                        className={
                          !editRolePolicy.allowArrondissement || (!editUnlocked && !regionUnlocked)
                            ? "bg-muted text-muted-foreground"
                            : ""
                        }
                      >
                        <SelectValue placeholder="Sélectionner un arrondissement" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">
                          {!editRolePolicy.allowArrondissement
                            ? `Non applicable (${editRolePolicy.label})`
                            : "Aucun"}
                        </SelectItem>
                        {arrondissementsEditList.map((a: any) => (
                          <SelectItem key={a.properties.id} value={a.properties.nom}>{a.properties.nom}</SelectItem>
                        ))}
                        {editArrondissement &&
                          !arrondissementsEditList.some(
                            (a: any) => normalizeStr(a.properties?.nom) === normalizeStr(editArrondissement)
                          ) && <SelectItem value={editArrondissement}>{editArrondissement}</SelectItem>}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label className={!editRolePolicy.allowCommune ? "text-muted-foreground" : ""}>
                      Commune
                    </Label>
                    <Select
                      value={
                        editRolePolicy.allowCommune
                          ? (editCommune &&
                              communesEditList.find(
                                (c: any) => normalizeStr(c.properties?.nom) === normalizeStr(editCommune)
                              )?.properties?.nom) ||
                            editCommune ||
                            "none"
                          : "none"
                      }
                      onValueChange={(v) => setEditCommune(v === "none" ? "" : v)}
                      disabled={!editRolePolicy.allowCommune || (!editUnlocked && !regionUnlocked)}
                    >
                      <SelectTrigger
                        className={
                          !editRolePolicy.allowCommune || (!editUnlocked && !regionUnlocked)
                            ? "bg-muted text-muted-foreground"
                            : ""
                        }
                      >
                        <SelectValue placeholder="Sélectionner une commune" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">
                          {!editRolePolicy.allowCommune
                            ? `Non applicable (${editRolePolicy.label})`
                            : "Aucune"}
                        </SelectItem>
                        {communesEditList.map((c: any) => (
                          <SelectItem key={c.properties.id} value={c.properties.nom}>{c.properties.nom}</SelectItem>
                        ))}
                        {editCommune &&
                          !communesEditList.some(
                            (c: any) => normalizeStr(c.properties?.nom) === normalizeStr(editCommune)
                          ) && <SelectItem value={editCommune}>{editCommune}</SelectItem>}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}
              <div className="md:col-span-2 flex items-center gap-3">
                <div className="flex items-center gap-2">
                  <Flag className="h-4 w-4" />
                  <Label>Modifier le mot de passe</Label>
                </div>
                <Switch
                  checked={enablePasswordChange}
                  onCheckedChange={(checked) => {
                    setEnablePasswordChange(checked);
                    if (checked) setNewPassword("");
                  }}
                />
              </div>
              {enablePasswordChange && (
                <div className="space-y-2">
                  <Label>Nouveau mot de passe</Label>
                  <div className="relative">
                    <Input
                      type={showPassword ? "text" : "password"}
                      name="agent_new_password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="pr-10"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-1 top-1/2 -translate-y-1/2"
                      onClick={() => setShowPassword((v) => !v)}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </Button>
                  </div>
                  {newPassword.trim().length < 6 && (
                    <div className="text-xs text-destructive">
                      Saisir au moins 6 caractères
                    </div>
                  )}
                </div>
              )}
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setEditing(null)}>
                Annuler
              </Button>
              <Button
                onClick={save}
                disabled={
                  updateMutation.isPending ||
                  (!editUnlocked &&
                    !matriculeUnlocked &&
                    !gradeUnlocked &&
                    !genreUnlocked &&
                    !prenomUnlocked &&
                    !nomUnlocked &&
                    !contactTelephoneUnlocked &&
                    !contactEmailUnlocked &&
                    !(enablePasswordChange && newPassword.trim().length >= 6) &&
                    !roleMetierUnlocked &&
                    !regionUnlocked &&
                    !(editRegion && !editing?.region) &&
                    !(user?.isSuperAdmin && (editSystemRole !== initialEditSystemRole || editAdminDomainId !== initialEditAdminDomainId))) ||
                  (enablePasswordChange && newPassword.trim().length < 6)
                }
              >
                Enregistrer
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={addOpen} onOpenChange={handleAddOpenChange}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Ajouter un agent</DialogTitle>
            </DialogHeader>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Matricule utilisateur (nouveau) *</Label>
                <Input placeholder="Ex: 740 364/B" value={userMatricule} onChange={(e) => setUserMatricule(e.target.value)} />
                {!userMatricule.trim() && <p className="text-xs text-destructive">Ce champ est requis</p>}
              </div>
              <div className="space-y-2">
                <Label>Prénom</Label>
                <Input
                  value={newPrenom}
                  onChange={(e) => setNewPrenom(e.target.value.replace(/[\p{N}\p{P}\p{S}_]+/gu, ""))}
                  onBlur={() => setNewPrenom((v) => normalizePrenom(v))}
                />
              </div>
              <div className="space-y-2">
                <Label>Nom</Label>
                <Input
                  value={newNom}
                  onChange={(e) => setNewNom(e.target.value.replace(/[\p{N}\p{P}\p{S}_]+/gu, ""))}
                  onBlur={() => setNewNom((v) => normalizeNom(v))}
                />
              </div>
              <div className="space-y-2">
                <Label>Grade</Label>
                <GradeSelectField value={newGrade} onChange={setNewGrade} options={gradeOptions} />
              </div>
              <div className="space-y-2">
                <Label>Genre</Label>
                <Select value={newGenre ? newGenre : "none"} onValueChange={(v) => setNewGenre(v === "none" ? "" : v)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Aucun" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Aucun</SelectItem>
                    <SelectItem value="H">H</SelectItem>
                    <SelectItem value="F">F</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Rôle métier</Label>
                <Select
                  value={newRoleMetierId ? newRoleMetierId : "none"}
                  onValueChange={(v) => handleNewRoleMetierChange(v === "none" ? "" : v)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Aucun" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Aucun</SelectItem>
                    {rolesMetier.map((r) => (
                      <SelectItem key={r.id} value={String(r.id)}>
                        {r.labelFr}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {newRolePolicy.label && (
                  <p className="text-[11px] text-muted-foreground">
                    Niveau territorial du rôle : <span className="font-medium text-foreground">{newRolePolicy.label}</span>
                  </p>
                )}
              </div>
              {user?.isSuperAdmin && (
                <>
                  <div className="space-y-2">
                    <Label>Rôle système</Label>
                    <Select value={newSystemRole} onValueChange={(v) => { setNewSystemRole(v); if(v !== 'admin') setNewAdminDomainId(""); }}>
                      <SelectTrigger>
                        <SelectValue placeholder="Sélectionner le rôle système" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="agent">Agent</SelectItem>
                        <SelectItem value="sub-agent">Sous-agent</SelectItem>
                        <SelectItem value="admin">Administrateur de Domaine</SelectItem>
                        <SelectItem value="super-admin">Super Administrateur</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {newSystemRole === 'admin' && (
                    <div className="space-y-2">
                      <Label>Domaine administré</Label>
                      <Select value={newAdminDomainId || "none"} onValueChange={(v) => setNewAdminDomainId(v === "none" ? "" : v)}>
                        <SelectTrigger>
                          <SelectValue placeholder="Sélectionner le domaine" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Aucun</SelectItem>
                          {domainesList.map((d: any) => (
                            <SelectItem key={d.id} value={String(d.id)}>{d.nomDomaine || d.domain}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </>
              )}
              <div className="space-y-2">
                <Label>Téléphone (contact)</Label>
                <Input
                  placeholder="XX XXX XX XX"
                  value={newContactTelephone}
                  onChange={(e) => setNewContactTelephone(formatPhoneNumber(e.target.value))}
                />
              </div>
              <div className="space-y-2">
                <Label>Email (contact) *</Label>
                <Input type="email" placeholder="exemple@email.com" value={newContactEmail} onChange={(e) => setNewContactEmail(e.target.value)} />
                {!newContactEmail.trim() && <p className="text-xs text-destructive">Ce champ est requis</p>}
              </div>
              <div className="space-y-2">
                <Label>Niveau / Région</Label>
                <Select
                  value={newRolePolicy.forceNational ? "national" : newRegion || "none"}
                  onValueChange={(v) => {
                    setNewRegion(v === "none" ? "" : v);
                    setNewDepartement("");
                    setNewArrondissement("");
                    setNewCommune("");
                  }}
                  disabled={newRolePolicy.forceNational}
                >
                  <SelectTrigger className={newRolePolicy.forceNational ? "bg-muted text-muted-foreground" : ""}>
                    <SelectValue placeholder="Sélectionner un niveau" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Aucune</SelectItem>
                    {newRolePolicy.allowNationalOption && (
                      <SelectItem value="national">NATIONAL</SelectItem>
                    )}
                    {regionEnum.map((r) => (
                      <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {((newRegion && (departmentsByRegion as any)[newRegion]) || !newRolePolicy.allowDepartement) && (
                <div className="space-y-2">
                  <Label className={!newRolePolicy.allowDepartement ? "text-muted-foreground" : ""}>
                    Département / Secteur
                  </Label>
                  <Select
                    value={newRolePolicy.allowDepartement ? newDepartement || "none" : "none"}
                    onValueChange={(v) => { setNewDepartement(v === "none" ? "" : v); setNewArrondissement(""); setNewCommune(""); }}
                    disabled={!newRolePolicy.allowDepartement}
                  >
                    <SelectTrigger className={!newRolePolicy.allowDepartement ? "bg-muted text-muted-foreground" : ""}>
                      <SelectValue
                        placeholder={
                          !newRolePolicy.allowDepartement
                            ? `Non applicable (${newRolePolicy.label})`
                            : "Sélectionner un département"
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">
                        {!newRolePolicy.allowDepartement ? `Non applicable (${newRolePolicy.label})` : "Aucun"}
                      </SelectItem>
                      {((departmentsByRegion as any)[newRegion] || []).map((d: any) => (
                        <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {newDepartement && newRolePolicy.allowDepartement && (
                <>
                  <div className="space-y-2">
                    <Label className={!newRolePolicy.allowArrondissement ? "text-muted-foreground" : ""}>
                      Arrondissement
                    </Label>
                    <Select
                      value={newRolePolicy.allowArrondissement ? newArrondissement || "none" : "none"}
                      onValueChange={(v) => setNewArrondissement(v === "none" ? "" : v)}
                      disabled={!newRolePolicy.allowArrondissement}
                    >
                      <SelectTrigger className={!newRolePolicy.allowArrondissement ? "bg-muted text-muted-foreground" : ""}>
                        <SelectValue placeholder="Sélectionner un arrondissement" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">
                          {!newRolePolicy.allowArrondissement
                            ? `Non applicable (${newRolePolicy.label})`
                            : "Aucun"}
                        </SelectItem>
                        {arrondissementsAddList.map((a: any) => (
                          <SelectItem key={a.properties.id} value={a.properties.nom}>{a.properties.nom}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label className={!newRolePolicy.allowCommune ? "text-muted-foreground" : ""}>
                      Commune
                    </Label>
                    <Select
                      value={newRolePolicy.allowCommune ? newCommune || "none" : "none"}
                      onValueChange={(v) => setNewCommune(v === "none" ? "" : v)}
                      disabled={!newRolePolicy.allowCommune}
                    >
                      <SelectTrigger className={!newRolePolicy.allowCommune ? "bg-muted text-muted-foreground" : ""}>
                        <SelectValue placeholder="Sélectionner une commune" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">
                          {!newRolePolicy.allowCommune
                            ? `Non applicable (${newRolePolicy.label})`
                            : "Aucune"}
                        </SelectItem>
                        {communesAddList.map((c: any) => (
                          <SelectItem key={c.properties.id} value={c.properties.nom}>{c.properties.nom}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => handleAddOpenChange(false)}>
                Annuler
              </Button>
              <Button
                onClick={handleCreateAgent}
                disabled={createMutation.isPending}
              >
                {createMutation.isPending ? "Création…" : "Ajouter"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={importDialogOpen} onOpenChange={(open) => !isImporting && setImportDialogOpen(open)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Importation des agents</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="flex items-center space-x-2 border p-3 rounded-md mb-2">
                <Switch 
                  id="import-update" 
                  checked={importUpdateExisting} 
                  onCheckedChange={setImportUpdateExisting} 
                  disabled={isImporting}
                />
                <Label htmlFor="import-update">
                  Mettre à jour les agents existants (remplace les doublons)
                </Label>
              </div>

              <div className="text-sm">
                Progression : {importProgress.current} / {importProgress.total}
              </div>
              <div className="w-full bg-secondary h-2 rounded-full overflow-hidden">
                <div 
                  className="bg-primary h-full transition-all duration-300" 
                  style={{ width: `${importProgress.total > 0 ? (importProgress.current / importProgress.total) * 100 : 0}%` }} 
                />
              </div>
              
              {!isImporting && (
                <div className="mt-4">
                  <div className="font-semibold text-green-600 mb-2">
                    Succès : {importSuccessCount} agent(s) importé(s).
                  </div>
                  <div className="text-sm text-muted-foreground mb-4">
                    Les nouveaux agents ont été créés avec le mot de passe par défaut (0000).
                  </div>
                  {importErrors.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-semibold text-red-600">Erreurs ({importErrors.length}) :</div>
                      <div className="max-h-40 overflow-y-auto text-sm bg-muted p-2 rounded-md">
                        {importErrors.map((err, idx) => (
                          <div key={idx} className="text-red-500 mb-1">{err}</div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            <DialogFooter>
              <Button onClick={() => setImportDialogOpen(false)} disabled={isImporting}>
                Fermer
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
    </div>
  );
}
