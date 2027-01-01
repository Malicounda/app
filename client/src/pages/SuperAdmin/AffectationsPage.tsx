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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { getAdminDivisionsSnapshot, useAdminDivisions } from "@/hooks/useAdminDivisions";
import { apiRequest } from "@/lib/queryClient";
import { exportArrayToCsv } from "@/utils/export";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Building2,
  CheckCircle2,
  Download,
  Edit3,
  Globe2,
  Layers,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

type NiveauHierarchique = "NATIONAL" | "REGIONAL" | "SECTEUR";

type AgentInfo = {
  idAgent: number;
  userId: number;
  matriculeSol: string;
  nom: string | null;
  prenom: string | null;
  grade: string | null;
  genre: string | null;
  roleMetierId: number | null;
  roleMetierLabel: string | null;
  roleMetierTerritorialScope?: string | null;
  region: string | null;
  departement: string | null;
  commune: string | null;
  arrondissement: string | null;
  userRole: string | null;
};

type Affectation = {
  id: number;
  agentId: number;
  domaineId: number;
  agentMatricule?: string | null;
  agentNom?: string | null;
  agentPrenom?: string | null;
  agentRegion?: string | null;
  agentDepartement?: string | null;
  domaineNom?: string | null;
  niveauHierarchique: NiveauHierarchique;
  roleMetierId?: number | null;
  codeZone: string;
  active: boolean;
  dateAffectation?: string | null;
};

type Domaine = {
  id: number;
  nomDomaine: string;
  codeSlug: string;
  description?: string | null;
  couleurTheme?: string | null;
  isActive: boolean;
  createdAt: string;
};

const NIVEAU_META: Record<NiveauHierarchique, { label: string; badgeClass: string; help: string }> = {
  NATIONAL: {
    label: "National",
    badgeClass: "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800",
    help: "Accès étendu à l'ensemble du territoire national.",
  },
  REGIONAL: {
    label: "Régional",
    badgeClass: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800",
    help: "Accès limité à la région administrative sélectionnée.",
  },
  SECTEUR: {
    label: "Secteur",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
    help: "Accès limité au département / secteur opérationnel sélectionné.",
  },
};

function normalizeStr(s: string | null | undefined): string {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[-_\s]+/g, " ")
    .trim();
}

function normalizeCompact(s: string | null | undefined): string {
  return normalizeStr(s).replace(/\s+/g, "");
}

function resolveRegionLabel(rawRegion?: string | null, rawDepartement?: string | null): string {
  const { regions: dynamicRegions, departmentsByRegion: dynamicDeptsByReg } = getAdminDivisionsSnapshot();
  const cleanReg = String(rawRegion || "").trim();
  if (cleanReg) {
    const normReg = normalizeCompact(cleanReg);
    if (normReg === "national") return "NATIONAL";
    const found = dynamicRegions.find(
      (r) => normalizeCompact(r.value) === normReg || normalizeCompact(r.label) === normReg
    );
    return found ? found.label : cleanReg.toUpperCase();
  }

  const cleanDep = String(rawDepartement || "").trim();
  if (cleanDep) {
    const normDep = normalizeCompact(cleanDep.replace(/^secteur\s+/i, ""));
    const entries = Object.entries(dynamicDeptsByReg);
    for (const [regKey, depts] of entries) {
      const foundDep = depts.find(
        (d) =>
          normalizeCompact(d.value) === normDep ||
          normalizeCompact(d.label.replace(/^secteur\s+/i, "")) === normDep ||
          normalizeCompact(d.label) === normDep
      );
      if (foundDep) {
        const foundReg = dynamicRegions.find((r) => r.value === regKey);
        return foundReg ? foundReg.label : regKey.toUpperCase();
      }
    }
  }

  return "";
}

function resolveSectorCode(rawDepartement?: string | null, rawRegion?: string | null): string {
  const { departmentsByRegion: dynamicDeptsByReg } = getAdminDivisionsSnapshot();
  const cleanDep = String(rawDepartement || "").trim();
  if (cleanDep) {
    const stripped = cleanDep.replace(/^secteur\s+/i, "").trim();
    const normDep = normalizeCompact(stripped);
    const entries = Object.entries(dynamicDeptsByReg);
    for (const [, depts] of entries) {
      const foundDep = depts.find(
        (d) =>
          normalizeCompact(d.value) === normDep ||
          normalizeCompact(d.label.replace(/^secteur\s+/i, "")) === normDep ||
          normalizeCompact(d.label) === normDep
      );
      if (foundDep) {
        return foundDep.label.replace(/^secteur\s+/i, "").toUpperCase();
      }
    }
    return stripped.toUpperCase();
  }
  return resolveRegionLabel(rawRegion, null);
}

function inferNiveauFromRoleScope(rawScope?: string | null): NiveauHierarchique | null {
  const s = String(rawScope || "").trim().toLowerCase();
  if (!s) return null;
  if (s === "national") return "NATIONAL";
  if (s === "regional") return "REGIONAL";
  if (s === "departemental" || s === "arrondissement" || s === "communal") return "SECTEUR";
  return null;
}

function inferDefaultNiveau(agent: AgentInfo | null): NiveauHierarchique {
  if (!agent) return "REGIONAL";
  const fromScope = inferNiveauFromRoleScope(agent.roleMetierTerritorialScope);
  if (fromScope) return fromScope;
  const r = String(agent.userRole || "").toLowerCase();
  if (r === "admin" || normalizeCompact(agent.region) === "national") return "NATIONAL";
  if (r === "sub-agent" || Boolean(agent.departement)) return "SECTEUR";
  return "REGIONAL";
}

function inferZoneForNiveau(agent: AgentInfo | null, niveau: NiveauHierarchique | ""): string {
  if (!niveau) return "";
  if (niveau === "NATIONAL") return "NATIONAL";
  if (!agent) return "";
  if (niveau === "REGIONAL") {
    return resolveRegionLabel(agent.region, agent.departement) || "";
  }
  return resolveSectorCode(agent.departement, agent.region) || "";
}

interface ZoneFieldProps {
  niveau: NiveauHierarchique | "";
  zone: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

/** Sélecteur de zone territorial aligné sur le niveau hiérarchique choisi. */
function ZoneSelector({ niveau, zone, onChange, disabled }: ZoneFieldProps) {
  const { regions: regionEnum, departmentsByRegion } = useAdminDivisions();
  const allSectorOptions = useMemo(() => {
    const items: Array<{ code: string; label: string; regionLabel: string }> = [];
    for (const [regKey, depts] of Object.entries(departmentsByRegion)) {
      const regionLabel = regionEnum.find((r) => r.value === regKey)?.label || regKey.toUpperCase();
      for (const d of depts) {
        const cleanName = d.label.replace(/^secteur\s+/i, "").toUpperCase();
        items.push({
          code: cleanName,
          label: `${cleanName} (${regionLabel})`,
          regionLabel,
        });
      }
    }
    return items.sort((a, b) => a.code.localeCompare(b.code, "fr"));
  }, [regionEnum, departmentsByRegion]);

  if (!niveau) {
    return (
      <Input
        disabled
        value=""
        placeholder="Choisissez d'abord un niveau"
        className="h-10 bg-muted/40"
      />
    );
  }

  if (niveau === "NATIONAL") {
    return (
      <div className={`h-10 px-3 rounded-md border bg-purple-50/60 dark:bg-purple-950/30 border-purple-200 dark:border-purple-800 flex items-center gap-2 text-sm font-medium text-purple-800 dark:text-purple-200 ${disabled ? "opacity-80" : ""}`}>
        <Globe2 className="w-4 h-4 shrink-0" />
        <span className="truncate">NATIONAL (Tout le territoire)</span>
      </div>
    );
  }

  if (niveau === "REGIONAL") {
    const hasExactRegion = regionEnum.some((r) => r.label === zone);
    return (
      <Select value={zone} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger className="h-10">
          <SelectValue placeholder="Sélectionner une région" />
        </SelectTrigger>
        <SelectContent>
          {zone && !hasExactRegion && (
            <SelectItem value={zone}>{zone}</SelectItem>
          )}
          {regionEnum.map((r) => (
            <SelectItem key={r.value} value={r.label}>
              {r.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  const hasExactSector = allSectorOptions.some((s) => s.code === zone);
  return (
    <Select value={zone} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className="h-10">
        <SelectValue placeholder="Sélectionner un secteur / département" />
      </SelectTrigger>
      <SelectContent>
        {zone && !hasExactSector && (
          <SelectItem value={zone}>{zone}</SelectItem>
        )}
        {allSectorOptions.map((s) => (
          <SelectItem key={s.code} value={s.code}>
            {s.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export default function AffectationsPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { showExportCsv, canExportCsv, guardExportCsv } = useActionPolicy("affectations");
  useAdminDivisions();

  // ===== DATA QUERIES =====
  const { data: affectations = [], isLoading: isLoadingAffectations } = useQuery({
    queryKey: ["/api/affectations"],
    queryFn: () => apiRequest<Affectation[]>({ url: "/api/affectations", method: "GET" }),
  });

  const { data: agentsList = [], isLoading: isLoadingAgents } = useQuery({
    queryKey: ["/api/agents"],
    queryFn: () => apiRequest<AgentInfo[]>({ url: "/api/agents", method: "GET" }),
  });

  const { data: domainesList = [], isLoading: isLoadingDomaines } = useQuery({
    queryKey: ["/api/domaines"],
    queryFn: () => apiRequest<Domaine[]>({ url: "/api/domaines", method: "GET" }),
  });

  const { data: gradesList = [] } = useQuery<Array<{ id: number; code: string; label: string; isActive: boolean }>>({
    queryKey: ["/api/agent-grades"],
    queryFn: () => apiRequest<Array<{ id: number; code: string; label: string; isActive: boolean }>>({ url: "/api/agent-grades", method: "GET" }),
  });

  const officialGradeLabels = useMemo(
    () => (Array.isArray(gradesList) ? gradesList.filter((g) => g.isActive) : []),
    [gradesList]
  );

  const resolveOfficialGrade = (raw?: string | null): string | null => {
    const k = normalizeCompact(raw);
    if (!k) return null;
    const match = officialGradeLabels.find(
      (g) => normalizeCompact(g.label) === k || normalizeCompact(g.code) === k
    );
    return match ? match.label : null;
  };

  const isLoading = isLoadingAffectations || isLoadingAgents || isLoadingDomaines;

  // ===== FORM STATE (Création ou Mise à jour intelligente) =====
  const [agentSearchQuery, setAgentSearchQuery] = useState("");
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [selectedDomaineId, setSelectedDomaineId] = useState("");
  const [selectedNiveau, setSelectedNiveau] = useState<NiveauHierarchique | "">("");
  const [selectedZone, setSelectedZone] = useState("");

  // ===== JOURNAL SEARCH & FILTERS =====
  const [searchQuery, setSearchQuery] = useState("");
  const [filterDomaineId, setFilterDomaineId] = useState("ALL");
  const [filterNiveau, setFilterNiveau] = useState("ALL");
  const [filterStatut, setFilterStatut] = useState("ALL");

  // ===== MODALES CRÉATION / ANALYSE / ÉDITION / SUPPRESSION =====
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [analysisModalOpen, setAnalysisModalOpen] = useState(false);
  const [editingAffectation, setEditingAffectation] = useState<Affectation | null>(null);
  const [editNiveau, setEditNiveau] = useState<NiveauHierarchique>("REGIONAL");
  const [editZone, setEditZone] = useState("");
  const [editActive, setEditActive] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<Affectation | null>(null);

  const agentsById = useMemo(() => {
    const map = new Map<number, AgentInfo>();
    for (const ag of agentsList) map.set(ag.idAgent, ag);
    return map;
  }, [agentsList]);

  const sortedAgents = useMemo(() => {
    return [...agentsList].sort((a, b) => {
      const nameA = `${a.nom || ""} ${a.prenom || ""} ${a.matriculeSol || ""}`.trim();
      const nameB = `${b.nom || ""} ${b.prenom || ""} ${b.matriculeSol || ""}`.trim();
      return nameA.localeCompare(nameB, "fr");
    });
  }, [agentsList]);

  const filteredFormAgents = useMemo(() => {
    const q = normalizeStr(agentSearchQuery);
    if (!q) return sortedAgents;
    const compactQ = normalizeCompact(agentSearchQuery);
    return sortedAgents.filter((ag) => {
      const hay = normalizeStr([ag.matriculeSol, ag.nom, ag.prenom, ag.region, ag.departement].filter(Boolean).join(" "));
      const compactMat = normalizeCompact(ag.matriculeSol);
      return hay.includes(q) || compactMat.includes(compactQ);
    });
  }, [sortedAgents, agentSearchQuery]);

  const handleAgentSearchChange = (value: string) => {
    setAgentSearchQuery(value);
    const compactQ = normalizeCompact(value);
    if (!compactQ) return;
    const exactMatch = sortedAgents.find((ag) => normalizeCompact(ag.matriculeSol) === compactQ);
    if (exactMatch) {
      handleSelectAgent(String(exactMatch.idAgent));
    }
  };

  const selectedAgent = useMemo(
    () => (selectedAgentId ? agentsById.get(Number(selectedAgentId)) || null : null),
    [selectedAgentId, agentsById]
  );

  // Affectations déjà existantes pour l'agent sélectionné
  const agentExistingAffectations = useMemo(() => {
    if (!selectedAgent) return [];
    return affectations.filter((a) => a.agentId === selectedAgent.idAgent);
  }, [affectations, selectedAgent]);

  // Détecte si l'agent a déjà une affectation sur le domaine sélectionné (évite tout conflit 409)
  const existingForPair = useMemo(() => {
    if (!selectedAgent || !selectedDomaineId) return null;
    return (
      affectations.find(
        (a) => a.agentId === selectedAgent.idAgent && String(a.domaineId) === selectedDomaineId
      ) || null
    );
  }, [affectations, selectedAgent, selectedDomaineId]);

  const selectedDomaine = useMemo(
    () => domainesList.find((d) => String(d.id) === selectedDomaineId) || null,
    [domainesList, selectedDomaineId]
  );

  const isAlerteDomaineItem = (d?: Domaine | null) =>
    Boolean(
      d &&
        (String(d.nomDomaine || "").trim().toUpperCase() === "ALERTE" ||
          String(d.codeSlug || "").trim().toUpperCase() === "ALERTE")
    );

  // Circonscription administrative héritée si l'agent possède déjà une affectation (ou une portée KPI)
  const getInheritedCirconscription = (ag: AgentInfo | null): {
    niveau: NiveauHierarchique;
    zone: string;
    fromAffectation: boolean;
    sourceLabel: string;
  } | null => {
    if (!ag) return null;
    const existingList = affectations.filter((a) => a.agentId === ag.idAgent);
    const refAff = existingList.find((a) => a.active) || existingList[0] || null;
    if (refAff) {
      return {
        niveau: refAff.niveauHierarchique,
        zone: refAff.codeZone,
        fromAffectation: true,
        sourceLabel: refAff.domaineNom || "affectation existante",
      };
    }
    const kpiNiveau = inferNiveauFromRoleScope(ag.roleMetierTerritorialScope);
    if (kpiNiveau) {
      const kpiZone = inferZoneForNiveau(ag, kpiNiveau);
      return {
        niveau: kpiNiveau,
        zone: kpiZone,
        fromAffectation: false,
        sourceLabel: ag.roleMetierLabel
          ? `rôle métier (${ag.roleMetierLabel})`
          : `rôle métier (${String(ag.roleMetierTerritorialScope || "").toLowerCase()})`,
      };
    }
    return null;
  };

  const inheritedCirconscription = useMemo(
    () => getInheritedCirconscription(selectedAgent),
    [selectedAgent, affectations]
  );

  // Lorsqu'on change d'agent, aligner automatiquement sa circonscription et filtrer les domaines déjà affectés
  const handleSelectAgent = (agentIdStr: string) => {
    setSelectedAgentId(agentIdStr);
    const ag = agentsById.get(Number(agentIdStr)) || null;
    if (!ag) {
      setSelectedNiveau("");
      setSelectedZone("");
      return;
    }

    const agentAssignedDomIds = new Set(
      affectations.filter((a) => a.agentId === ag.idAgent).map((a) => String(a.domaineId))
    );
    const activeDoms = domainesList.filter((d) => d.isActive !== false);

    // Vérifier que le domaine actuellement choisi est actif, autorisé et pas déjà affecté à cet agent
    let nextDomId = selectedDomaineId;
    const currentDom = activeDoms.find((d) => String(d.id) === nextDomId) || null;
    if (
      !currentDom ||
      agentAssignedDomIds.has(nextDomId) ||
      (ag.roleMetierTerritorialScope && !isAlerteDomaineItem(currentDom))
    ) {
      nextDomId = "";
      if (ag.roleMetierTerritorialScope) {
        const alerteDom = activeDoms.find((d) => isAlerteDomaineItem(d)) || null;
        if (alerteDom && !agentAssignedDomIds.has(String(alerteDom.id))) {
          nextDomId = String(alerteDom.id);
        }
      }
      setSelectedDomaineId(nextDomId);
    }

    const inherited = getInheritedCirconscription(ag);
    if (inherited) {
      setSelectedNiveau(inherited.niveau);
      setSelectedZone(inherited.zone);
    } else {
      const defNiveau = inferDefaultNiveau(ag);
      setSelectedNiveau(defNiveau);
      setSelectedZone(inferZoneForNiveau(ag, defNiveau));
    }
  };

  // Lorsqu'on change de domaine, conserver la circonscription héritée (ou pré-remplir par défaut)
  const handleSelectDomaine = (domIdStr: string) => {
    setSelectedDomaineId(domIdStr);
    if (!selectedAgent) return;
    const inherited = getInheritedCirconscription(selectedAgent);
    if (inherited) {
      setSelectedNiveau(inherited.niveau);
      setSelectedZone(inherited.zone);
    } else {
      const defNiveau = inferDefaultNiveau(selectedAgent);
      setSelectedNiveau(defNiveau);
      setSelectedZone(inferZoneForNiveau(selectedAgent, defNiveau));
    }
  };

  // Lorsqu'on change de niveau hiérarchique, ajuster automatiquement la zone cohérente
  const handleSelectNiveau = (next: string) => {
    if (inheritedCirconscription) return;
    const niveau = next as NiveauHierarchique;
    setSelectedNiveau(niveau);
    setSelectedZone(inferZoneForNiveau(selectedAgent, niveau));
  };

  const resetForm = () => {
    setAgentSearchQuery("");
    setSelectedAgentId("");
    setSelectedDomaineId("");
    setSelectedNiveau("");
    setSelectedZone("");
  };

  // ===== MUTATIONS =====
  const saveAffectationMutation = useMutation({
    mutationFn: async () => {
      if (!selectedAgent || !selectedDomaineId || !selectedNiveau || !selectedZone.trim()) {
        throw new Error("Veuillez sélectionner l'agent, le domaine, le niveau et la zone.");
      }
      const cleanZone = selectedZone.trim().toUpperCase();
      if (existingForPair) {
        return apiRequest<Affectation>({
          url: `/api/affectations/${existingForPair.id}`,
          method: "PUT",
          data: {
            niveauHierarchique: selectedNiveau,
            codeZone: cleanZone,
            active: true,
          },
        });
      }
      return apiRequest<Affectation>({
        url: "/api/affectations",
        method: "POST",
        data: {
          agentId: selectedAgent.idAgent,
          domaineId: Number(selectedDomaineId),
          niveauHierarchique: selectedNiveau,
          codeZone: cleanZone,
          active: true,
        },
      });
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/users"] }),
      ]);
      toast({
        title: existingForPair ? "Affectation mise à jour" : "Affectation enregistrée",
        description: selectedAgent
          ? `${selectedAgent.prenom || ""} ${selectedAgent.nom || ""} (${selectedAgent.matriculeSol}) - ${selectedDomaine?.nomDomaine || ""}`
          : undefined,
      });
      setSelectedDomaineId("");
      const nextInherited = getInheritedCirconscription(selectedAgent);
      if (nextInherited) {
        setSelectedNiveau(nextInherited.niveau);
        setSelectedZone(nextInherited.zone || inferZoneForNiveau(selectedAgent, nextInherited.niveau));
      } else {
        const nextDef = selectedAgent ? inferDefaultNiveau(selectedAgent) : "";
        setSelectedNiveau(nextDef);
        setSelectedZone(selectedAgent && nextDef ? inferZoneForNiveau(selectedAgent, nextDef) : "");
      }
      setCreateModalOpen(false);
    },
    onError: (e: any) => {
      toast({
        title: "Enregistrement impossible",
        description: e?.body?.message || e?.message || "Une erreur est survenue",
        variant: "destructive",
      });
    },
  });

  const updateAffectationMutation = useMutation({
    mutationFn: async (vars: { id: number; niveauHierarchique: NiveauHierarchique; codeZone: string; active: boolean }) => {
      return apiRequest<Affectation>({
        url: `/api/affectations/${vars.id}`,
        method: "PUT",
        data: {
          niveauHierarchique: vars.niveauHierarchique,
          codeZone: vars.codeZone.trim().toUpperCase(),
          active: vars.active,
        },
      });
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/users"] }),
      ]);
      setEditingAffectation(null);
      toast({ title: "Affectation modifiée avec succès" });
    },
    onError: (e: any) => {
      toast({
        title: "Modification impossible",
        description: e?.body?.message || e?.message || "Erreur lors de la mise à jour",
        variant: "destructive",
      });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async (vars: { id: number; active: boolean }) => {
      return apiRequest<Affectation>({
        url: `/api/affectations/${vars.id}/active/${vars.active ? "true" : "false"}`,
        method: "PATCH",
      });
    },
    onSuccess: async (_data, vars) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/users"] }),
      ]);
      toast({
        title: vars.active ? "Affectation activée" : "Affectation suspendue",
      });
    },
    onError: (e: any) => {
      toast({
        title: "Mise à jour impossible",
        description: e?.message || "Erreur serveur",
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      return apiRequest({ url: `/api/affectations/${id}`, method: "DELETE" });
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/users"] }),
      ]);
      setDeleteTarget(null);
      toast({ title: "Affectation supprimée" });
    },
    onError: (e: any) => {
      toast({
        title: "Suppression impossible",
        description: e?.message || "Erreur serveur",
        variant: "destructive",
      });
    },
  });

  // ===== FILTERING =====
  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    filterDomaineId !== "ALL" ||
    filterNiveau !== "ALL" ||
    filterStatut !== "ALL";

  const resetFilters = () => {
    setSearchQuery("");
    setFilterDomaineId("ALL");
    setFilterNiveau("ALL");
    setFilterStatut("ALL");
  };

  const filtered = useMemo(() => {
    const q = normalizeStr(searchQuery);
    return affectations.filter((a) => {
      if (filterDomaineId !== "ALL" && String(a.domaineId) !== filterDomaineId) return false;
      if (filterNiveau !== "ALL" && a.niveauHierarchique !== filterNiveau) return false;
      if (filterStatut === "ACTIVE" && !a.active) return false;
      if (filterStatut === "INACTIVE" && a.active) return false;
      if (!q) return true;

      const ag = agentsById.get(a.agentId);
      const haystack = normalizeStr(
        [
          a.agentMatricule,
          a.agentNom ?? ag?.nom,
          a.agentPrenom ?? ag?.prenom,
          a.domaineNom,
          a.niveauHierarchique,
          a.codeZone,
          a.agentRegion ?? ag?.region,
          a.agentDepartement ?? ag?.departement,
        ]
          .filter(Boolean)
          .join(" ")
      );
      return haystack.includes(q);
    });
  }, [affectations, searchQuery, filterDomaineId, filterNiveau, filterStatut, agentsById]);

  const affectationsWindow = useVirtualTableWindow(filtered, {
    rowHeight: 62,
    viewportHeight: 520,
    overscan: 12,
    threshold: 40,
    resetKey: `${searchQuery}|${filterDomaineId}|${filterNiveau}|${filterStatut}`,
  });

  // ===== STATS RÉELLES =====
  const activeCount = affectations.filter((a) => a.active).length;
  const activePct = affectations.length > 0 ? Math.round((activeCount / affectations.length) * 100) : 0;
  const zonesCount = new Set(affectations.filter((a) => a.active).map((a) => a.codeZone)).size;
  const deployedAgentsCount = new Set(affectations.filter((a) => a.active).map((a) => a.agentId)).size;
  const coveredDomainsCount = new Set(affectations.filter((a) => a.active).map((a) => a.domaineId)).size;

  const niveauBreakdown = useMemo(() => {
    const act = affectations.filter((a) => a.active);
    const nat = act.filter((a) => a.niveauHierarchique === "NATIONAL").length;
    const reg = act.filter((a) => a.niveauHierarchique === "REGIONAL").length;
    const sec = act.filter((a) => a.niveauHierarchique === "SECTEUR").length;
    if (act.length === 0) return "Aucune active";
    return [nat ? `${nat} Nat.` : "", reg ? `${reg} Rég.` : "", sec ? `${sec} Sect.` : ""]
      .filter(Boolean)
      .join(" • ");
  }, [affectations]);

  const openEditDialog = (aff: Affectation) => {
    setEditingAffectation(aff);
    setEditNiveau(aff.niveauHierarchique);
    setEditZone(aff.codeZone);
    setEditActive(!!aff.active);
  };

  const getDisplayName = (a: Affectation) => {
    const ag = agentsById.get(a.agentId);
    return [a.agentNom ?? ag?.nom, a.agentPrenom ?? ag?.prenom].filter(Boolean).join(" ") || "-";
  };

  const getZoneDisplay = (a: Affectation) => {
    if (a.niveauHierarchique === "NATIONAL") return "NATIONAL";
    if (a.codeZone && a.codeZone !== "NON DÉFINI") return a.codeZone;
    const ag = agentsById.get(a.agentId);
    return (
      resolveRegionLabel(a.agentRegion ?? ag?.region, a.agentDepartement ?? ag?.departement) ||
      a.codeZone ||
      "-"
    );
  };

  const handleExportCsv = () => {
    const header = ["Matricule", "Nom et Prénom", "Domaine", "Niveau", "Zone d'affectation", "Date", "Statut"];
    const rows = filtered.map((a) => [
      a.agentMatricule || "",
      getDisplayName(a),
      a.domaineNom || "",
      NIVEAU_META[a.niveauHierarchique]?.label || a.niveauHierarchique,
      getZoneDisplay(a),
      a.dateAffectation ? new Date(a.dateAffectation).toLocaleDateString("fr-FR") : "",
      a.active ? "Actif" : "Inactif",
    ]);
    exportArrayToCsv("affectations_agents.csv", header, rows);
    toast({ title: "Export CSV généré", description: `${rows.length} affectation(s) exportée(s).` });
  };

  const isSelectedAgentKpiObserver = Boolean(selectedAgent?.roleMetierTerritorialScope);
  const isSelectedDomaineAlerte = isAlerteDomaineItem(selectedDomaine);
  // Ne proposer dans la liste déroulante QUE les domaines actifs (et uniquement ALERTE pour un Observateur KPI)
  const selectableDomainesList = useMemo(() => {
    const activeOnly = domainesList.filter((d) => d.isActive !== false);
    return isSelectedAgentKpiObserver ? activeOnly.filter((d) => isAlerteDomaineItem(d)) : activeOnly;
  }, [domainesList, isSelectedAgentKpiObserver]);
  const showZoneField = Boolean(
    selectedAgent &&
      selectedNiveau &&
      selectedNiveau !== "NATIONAL" &&
      !inheritedCirconscription?.zone &&
      !inferZoneForNiveau(selectedAgent, selectedNiveau)
  );
  const isFormValid = Boolean(
    selectedAgent &&
      !existingForPair &&
      (!isSelectedAgentKpiObserver || isSelectedDomaineAlerte) &&
      selectedDomaineId &&
      selectedNiveau &&
      selectedZone.trim()
  );

  return (
    <div className="scodi-table-page max-w-[1440px] mx-auto px-1 sm:px-2">
      {/* Modale Synthèse / Analyse (4 cartes KPI centrées) */}
      <Dialog open={analysisModalOpen} onOpenChange={setAnalysisModalOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-2xl rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-[#0b5d3f]" />
              Analyse des Affectations
            </DialogTitle>
            <DialogDescription className="text-xs">
              Synthèse en temps réel des agents affectés, domaines couverts et zones territoriales actives.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-1">
            <div className="bg-card border border-border p-4 rounded-xl flex flex-col items-center text-center justify-center gap-1.5 shadow-2xs min-w-0">
              <div className="flex items-center justify-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">
                  Affectations actives
                </span>
              </div>
              <span className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">{activeCount}</span>
              <span className="text-xs font-semibold text-emerald-600">
                {activePct}% sur {affectations.length}
              </span>
            </div>

            <div className="bg-card border border-border p-4 rounded-xl flex flex-col items-center text-center justify-center gap-1.5 shadow-2xs min-w-0">
              <div className="flex items-center justify-center gap-1.5">
                <UserCheck className="w-4 h-4 text-teal-600 shrink-0" />
                <span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">
                  Agents affectés
                </span>
              </div>
              <span className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                {deployedAgentsCount}
              </span>
              <span className="text-xs text-muted-foreground font-medium">
                sur {agentsList.length} agent(s)
              </span>
            </div>

            <div className="bg-card border border-border p-4 rounded-xl flex flex-col items-center text-center justify-center gap-1.5 shadow-2xs min-w-0">
              <div className="flex items-center justify-center gap-1.5">
                <Layers className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">
                  Domaines couverts
                </span>
              </div>
              <span className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                {coveredDomainsCount}
              </span>
              <span className="text-xs text-muted-foreground font-medium">
                sur {domainesList.length} domaine(s)
              </span>
            </div>

            <div className="bg-card border border-border p-4 rounded-xl flex flex-col items-center text-center justify-center gap-1.5 shadow-2xs min-w-0">
              <div className="flex items-center justify-center gap-1.5">
                <MapPin className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">
                  Zones couvertes
                </span>
              </div>
              <span className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">{zonesCount}</span>
              <span className="text-xs text-muted-foreground font-medium truncate max-w-full">{niveauBreakdown}</span>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setAnalysisModalOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale structurée : Contrôle et attribution d'une affectation */}
      <Dialog open={createModalOpen} onOpenChange={setCreateModalOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-3xl max-h-[90dvh] overflow-y-auto rounded-2xl p-0">
          <div className="px-5 py-4 border-b border-border bg-muted/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pr-12">
            <div className="min-w-0">
              <DialogTitle className="text-base sm:text-lg font-semibold text-foreground flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#0b5d3f] shrink-0" />
                <span>Contrôle des Affectations</span>
              </DialogTitle>
              <DialogDescription className="text-xs mt-0.5">
                Attribuez à chaque agent un domaine d&apos;intervention aligné sur son rôle métier et sa circonscription.
              </DialogDescription>
            </div>
            {(selectedAgentId || selectedDomaineId || agentSearchQuery) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={resetForm}
                className="self-start sm:self-auto text-muted-foreground hover:text-foreground gap-1.5 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Réinitialiser
              </Button>
            )}
          </div>

          <div className="p-5 space-y-5">
            {/* Recherche rapide par matricule ou nom */}
            <div className="relative">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={agentSearchQuery}
                onChange={(e) => handleAgentSearchChange(e.target.value)}
                placeholder="Rechercher rapidement un agent par matricule, nom ou région..."
                className="h-9 pl-9 pr-8 bg-background"
              />
              {agentSearchQuery && (
                <button
                  type="button"
                  onClick={() => setAgentSearchQuery("")}
                  title="Effacer la recherche"
                  aria-label="Effacer la recherche"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Grille structurée en étapes numérotées */}
            <div className={`grid grid-cols-1 sm:grid-cols-2 ${showZoneField ? "lg:grid-cols-2" : "md:grid-cols-3"} gap-4`}>
              {/* Étape 1 : Agent */}
              <div className="flex flex-col gap-1.5 min-w-0">
                <Label className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-100 text-teal-800 text-[11px] font-bold">
                    1
                  </span>
                  Agent <span className="text-red-500">*</span>
                </Label>
                <Select value={selectedAgentId} onValueChange={handleSelectAgent} disabled={isLoadingAgents}>
                  <SelectTrigger className="h-10">
                    <SelectValue
                      placeholder={
                        isLoadingAgents
                          ? "Chargement..."
                          : agentSearchQuery
                            ? `${filteredFormAgents.length} agent(s) trouvé(s)`
                            : "Choisir un agent"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {filteredFormAgents.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-muted-foreground">Aucun agent correspondant</div>
                    ) : (
                      filteredFormAgents.map((agent) => (
                        <SelectItem key={agent.idAgent} value={String(agent.idAgent)}>
                          {agent.matriculeSol} - {[agent.nom, agent.prenom].filter(Boolean).join(" ") || "Sans nom"}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>

              {/* Étape 2 : Domaine */}
              <div className="flex flex-col gap-1.5 min-w-0">
                <Label className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-100 text-teal-800 text-[11px] font-bold">
                    2
                  </span>
                  Domaine <span className="text-red-500">*</span>
                </Label>
                <Select value={selectedDomaineId} onValueChange={handleSelectDomaine} disabled={isLoadingDomaines}>
                  <SelectTrigger className="h-10">
                    <SelectValue placeholder={isLoadingDomaines ? "Chargement..." : "Choisir un domaine"} />
                  </SelectTrigger>
                  <SelectContent>
                    {selectableDomainesList.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-muted-foreground">Aucun domaine actif disponible</div>
                    ) : (
                      selectableDomainesList.map((dom) => {
                        const already = Boolean(
                          selectedAgent &&
                            affectations.some(
                              (a) => a.agentId === selectedAgent.idAgent && a.domaineId === dom.id
                            )
                        );
                        return (
                          <SelectItem
                            key={dom.id}
                            value={String(dom.id)}
                            disabled={already}
                            className={already ? "opacity-50 text-muted-foreground" : ""}
                          >
                            {dom.nomDomaine}
                            {already ? " (Déjà affecté)" : ""}
                          </SelectItem>
                        );
                      })
                    )}
                  </SelectContent>
                </Select>
              </div>

              {/* Étape 3 : Niveau Hiérarchique */}
              <div className="flex flex-col gap-1.5 min-w-0">
                <Label className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-100 text-teal-800 text-[11px] font-bold">
                    3
                  </span>
                  Niveau hiérarchique <span className="text-red-500">*</span>
                </Label>
                <Select
                  value={selectedNiveau}
                  onValueChange={handleSelectNiveau}
                  disabled={Boolean(inheritedCirconscription)}
                >
                  <SelectTrigger className={`h-10 ${inheritedCirconscription ? "bg-muted text-muted-foreground" : ""}`}>
                    <SelectValue placeholder="Choisir le niveau" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NATIONAL">National</SelectItem>
                    <SelectItem value="REGIONAL">Régional</SelectItem>
                    <SelectItem value="SECTEUR">Secteur</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Étape 4 : Zone d'affectation (affichée uniquement en secours si aucune zone sur le profil de l'agent) */}
              {showZoneField && (
                <div className="flex flex-col gap-1.5 min-w-0">
                  <Label className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-100 text-teal-800 text-[11px] font-bold">
                      4
                    </span>
                    Zone d&apos;affectation <span className="text-red-500">*</span>
                  </Label>
                  <ZoneSelector
                    niveau={selectedNiveau}
                    zone={selectedZone}
                    onChange={setSelectedZone}
                    disabled={Boolean(inheritedCirconscription?.zone)}
                  />
                </div>
              )}
            </div>

            {selectedAgent && selectedNiveau && selectedZone && (
              <p className="text-xs text-teal-800 bg-teal-50/80 border border-teal-200 rounded-lg px-3 py-2">
                {inheritedCirconscription ? (
                  <>
                    Circonscription alignée automatiquement sur <strong>{inheritedCirconscription.sourceLabel}</strong> ({NIVEAU_META[selectedNiveau]?.label || selectedNiveau} - <strong>{selectedZone}</strong>).
                  </>
                ) : (
                  <>
                    Zone résolue automatiquement depuis le profil de l&apos;agent ({NIVEAU_META[selectedNiveau]?.label || selectedNiveau} - <strong>{selectedZone}</strong>).
                  </>
                )}
              </p>
            )}

            {/* Fiche contextuelle de l'agent sélectionné + ses affectations actuelles */}
            {selectedAgent && (
              <div className="rounded-xl border border-border/80 bg-muted/20 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold text-foreground">
                      {[resolveOfficialGrade(selectedAgent.grade), selectedAgent.prenom, selectedAgent.nom]
                        .filter(Boolean)
                        .join(" ") || selectedAgent.matriculeSol}
                    </span>
                    <Badge variant="outline" className="font-mono text-xs">
                      {selectedAgent.matriculeSol}
                    </Badge>
                    {selectedAgent.roleMetierLabel && (
                      <Badge variant="secondary" className="text-xs">
                        {selectedAgent.roleMetierLabel}
                      </Badge>
                    )}
                    {isSelectedAgentKpiObserver && (
                      <Badge className="bg-amber-100 text-amber-900 border border-amber-300 text-xs hover:bg-amber-100">
                        Observateur KPI (Pilotage)
                      </Badge>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {agentExistingAffectations.length} affectation(s) existante(s)
                  </span>
                </div>

                {isSelectedAgentKpiObserver && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                    <strong>Observateur KPI (portée {selectedAgent.roleMetierTerritorialScope}) :</strong> les domaines opérationnels (Chasse, Reboisement...) restent réservés au pilotage Web dans{" "}
                    <strong>Rôles Métier - Portée KPI</strong>. Seule l&apos;habilitation explicite au domaine{" "}
                    <strong>ALERTE</strong> est autorisée ici pour lui ouvrir l&apos;accès à l&apos;APK Alerte.
                  </div>
                )}

                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider">Région d&apos;origine</p>
                    <p className="font-medium truncate">
                      {resolveRegionLabel(selectedAgent.region, selectedAgent.departement) ||
                        selectedAgent.region ||
                        "Non renseignée"}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider">Département</p>
                    <p className="font-medium truncate">{selectedAgent.departement || "Non renseigné"}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider">Commune</p>
                    <p className="font-medium truncate">{selectedAgent.commune || "Non renseignée"}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider">Arrondissement</p>
                    <p className="font-medium truncate">{selectedAgent.arrondissement || "Non renseigné"}</p>
                  </div>
                </div>

                {agentExistingAffectations.length > 0 && (
                  <div className="pt-2 border-t border-border/60 flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-muted-foreground mr-1">Affectations actuelles :</span>
                    {agentExistingAffectations.map((aff) => (
                      <button
                        key={aff.id}
                        type="button"
                        onClick={() => {
                          setCreateModalOpen(false);
                          openEditDialog(aff);
                        }}
                        className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border bg-background hover:bg-muted transition-colors"
                        title="Cliquer pour modifier cette affectation"
                      >
                        <span className="font-semibold">{aff.domaineNom || `Domaine #${aff.domaineId}`}</span>
                        <span className="text-muted-foreground">•</span>
                        <span>{NIVEAU_META[aff.niveauHierarchique]?.label || aff.niveauHierarchique}</span>
                        <span className="text-muted-foreground">•</span>
                        <span>{getZoneDisplay(aff)}</span>
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            aff.active ? "bg-emerald-500" : "bg-slate-400"
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Aperçu en clair */}
            <div className="text-xs text-muted-foreground rounded-lg border border-border/60 bg-muted/15 px-3.5 py-2.5">
              {isFormValid && selectedAgent && selectedDomaine && selectedNiveau ? (
                <div className="flex items-start sm:items-center gap-2 text-foreground">
                  <Building2 className="w-4 h-4 text-[#0b5d3f] shrink-0 mt-0.5 sm:mt-0" />
                  <span>
                    {existingForPair ? (
                      <>
                        Mise à jour de l&apos;affectation existante :{" "}
                        <strong>
                          {[selectedAgent.prenom, selectedAgent.nom].filter(Boolean).join(" ") ||
                            selectedAgent.matriculeSol}
                        </strong>{" "}
                        sur <strong>{selectedDomaine.nomDomaine}</strong> passe au niveau{" "}
                        <strong>{NIVEAU_META[selectedNiveau].label}</strong> (zone{" "}
                        <strong>{selectedZone.toUpperCase()}</strong>).
                      </>
                    ) : (
                      <>
                        <strong>
                          {[selectedAgent.prenom, selectedAgent.nom].filter(Boolean).join(" ") ||
                            selectedAgent.matriculeSol}
                        </strong>{" "}
                        aura accès au domaine <strong>{selectedDomaine.nomDomaine}</strong> au niveau{" "}
                        <strong>{NIVEAU_META[selectedNiveau].label}</strong> sur la zone{" "}
                        <strong>{selectedZone.toUpperCase()}</strong>.
                      </>
                    )}
                  </span>
                </div>
              ) : (
                <span>
                  {selectedNiveau
                    ? NIVEAU_META[selectedNiveau].help
                    : "Sélectionnez un agent, un domaine, un niveau hiérarchique et une zone pour enregistrer l'affectation."}
                </span>
              )}
            </div>
          </div>

          <DialogFooter className="px-5 py-3.5 border-t border-border bg-muted/15 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCreateModalOpen(false)}
              className="whitespace-nowrap shrink-0"
            >
              Annuler
            </Button>
            <Button
              type="button"
              onClick={() => saveAffectationMutation.mutate()}
              disabled={saveAffectationMutation.isPending || !isFormValid}
              className="bg-[#0b5d3f] hover:bg-[#094c33] text-white font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {saveAffectationMutation.isPending
                ? "Enregistrement..."
                : existingForPair
                  ? "Mettre à jour"
                  : "Enregistrer l'affectation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Journal des Affectations (plein écran, présentation épurée) */}
      <section className="scodi-table-card bg-card border border-border rounded-xl shadow-sm min-w-0">
        <div className="shrink-0 p-4 sm:p-5 border-b border-border bg-muted/20 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-foreground">Journal des Affectations</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {filtered.length} résultat(s) sur {affectations.length} affectation(s) enregistrée(s)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {hasActiveFilters && (
                <Button variant="ghost" size="sm" onClick={resetFilters} className="gap-1.5 text-xs whitespace-nowrap shrink-0">
                  <X className="w-3.5 h-3.5" />
                  Effacer les filtres
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAnalysisModalOpen(true)}
                className="gap-1.5 whitespace-nowrap shrink-0 bg-background"
              >
                <BarChart3 className="w-4 h-4 text-[#0b5d3f] shrink-0" />
                Analyse
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => setCreateModalOpen(true)}
                className="gap-1.5 bg-[#0b5d3f] hover:bg-[#094c33] text-white whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                Affectation
              </Button>
              {showExportCsv && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => guardExportCsv(handleExportCsv)}
                  disabled={!canExportCsv || filtered.length === 0}
                  title={!canExportCsv ? "Export désactivé par le Super Administrateur" : undefined}
                  className="gap-2 whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  Exporter CSV
                </Button>
              )}
            </div>
          </div>

          {/* Barre de recherche & filtres fonctionnels */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                placeholder="Rechercher (matricule, nom, domaine, zone)..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                }}
                className="h-9 pl-9 pr-8"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                  }}
                  title="Effacer la recherche"
                  aria-label="Effacer la recherche"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <Select
              value={filterDomaineId}
              onValueChange={(v) => {
                setFilterDomaineId(v);
              }}
            >
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Domaine" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Tous les domaines</SelectItem>
                {domainesList.map((d) => (
                  <SelectItem key={d.id} value={String(d.id)}>
                    {d.nomDomaine}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={filterNiveau}
              onValueChange={(v) => {
                setFilterNiveau(v);
              }}
            >
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Niveau" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Tous les niveaux</SelectItem>
                <SelectItem value="NATIONAL">National</SelectItem>
                <SelectItem value="REGIONAL">Régional</SelectItem>
                <SelectItem value="SECTEUR">Secteur</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={filterStatut}
              onValueChange={(v) => {
                setFilterStatut(v);
              }}
            >
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Statut" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Tous les statuts</SelectItem>
                <SelectItem value="ACTIVE">Actives uniquement</SelectItem>
                <SelectItem value="INACTIVE">Inactives uniquement</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {isLoading ? (
          <div className="flex-1 flex items-center justify-center p-12 text-center text-muted-foreground animate-pulse">
            Chargement des affectations...
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-12 text-center text-muted-foreground space-y-2">
            <p className="font-medium text-foreground">Aucune affectation ne correspond aux critères.</p>
            {hasActiveFilters && (
              <Button variant="outline" size="sm" onClick={resetFilters}>
                Réinitialiser les filtres
              </Button>
            )}
          </div>
        ) : (
          <>
            {/* Vue Mobile (< md) : cartes empilées avec défilement borné */}
            <div className="md:hidden divide-y divide-border scodi-table-scroll">
              {filtered.map((a) => {
                const niveauMeta = NIVEAU_META[a.niveauHierarchique];
                return (
                  <div key={a.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-full bg-teal-500/10 border border-teal-500/20 flex items-center justify-center text-teal-700 font-bold text-xs shrink-0">
                          {a.agentMatricule ? a.agentMatricule.substring(0, 2).toUpperCase() : "AG"}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-foreground truncate">{getDisplayName(a)}</div>
                          <div className="text-xs text-muted-foreground font-mono">
                            {a.agentMatricule || "Sans matricule"}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Switch
                          checked={!!a.active}
                          onCheckedChange={(next) => toggleMutation.mutate({ id: a.id, active: next })}
                          className="data-[state=checked]:bg-teal-600"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge variant="secondary">{a.domaineNom || "Domaine non défini"}</Badge>
                      <Badge variant="outline" className={niveauMeta?.badgeClass || ""}>
                        {niveauMeta?.label || a.niveauHierarchique}
                      </Badge>
                      <span className="inline-flex items-center gap-1 text-muted-foreground font-medium">
                        <MapPin className="w-3.5 h-3.5" />
                        {getZoneDisplay(a)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-xs text-muted-foreground">
                        {a.dateAffectation ? new Date(a.dateAffectation).toLocaleDateString("fr-FR") : "-"}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button variant="outline" size="sm" onClick={() => openEditDialog(a)} className="h-8 gap-1">
                          <Edit3 className="w-3.5 h-3.5" />
                          Modifier
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setDeleteTarget(a)}
                          className="h-8 text-red-600 hover:text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Vue Desktop / Tablette (>= md) */}
            <div
              ref={affectationsWindow.scrollRef}
              onScroll={affectationsWindow.onScroll}
              className="hidden md:block scodi-table-scroll"
            >
              <table className="w-full min-w-[920px] table-fixed text-sm divide-y divide-border/50">
                <colgroup>
                  <col className="w-[22%]" />
                  <col className="w-[14%]" />
                  <col className="w-[11%]" />
                  <col className="w-[18%]" />
                  <col className="w-[10%]" />
                  <col className="w-[11%]" />
                  <col className="w-[14%]" />
                </colgroup>
                <thead className="bg-muted/80 backdrop-blur sticky top-0 z-10 border-b border-border">
                  <tr>
                    <th className="py-3 px-4 text-left text-xs font-bold tracking-wider uppercase text-muted-foreground truncate">
                      Agent
                    </th>
                    <th className="py-3 px-4 text-left text-xs font-bold tracking-wider uppercase text-muted-foreground truncate">
                      Domaine
                    </th>
                    <th className="py-3 px-4 text-left text-xs font-bold tracking-wider uppercase text-muted-foreground truncate">
                      Niveau
                    </th>
                    <th className="py-3 px-4 text-left text-xs font-bold tracking-wider uppercase text-muted-foreground truncate">
                      Zone
                    </th>
                    <th className="py-3 px-4 text-left text-xs font-bold tracking-wider uppercase text-muted-foreground truncate">
                      Date
                    </th>
                    <th className="py-3 px-4 text-left text-xs font-bold tracking-wider uppercase text-muted-foreground truncate">
                      Statut
                    </th>
                    <th className="py-3 px-4 text-right text-xs font-bold tracking-wider uppercase text-muted-foreground truncate">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {affectationsWindow.topSpacerHeight > 0 && (
                    <tr aria-hidden="true" className="border-0">
                      <td colSpan={7} className="p-0 border-0" style={{ height: affectationsWindow.topSpacerHeight }} />
                    </tr>
                  )}
                  {affectationsWindow.visibleItems.map((a) => {
                    const niveauMeta = NIVEAU_META[a.niveauHierarchique];
                    return (
                      <tr key={a.id} className="h-[62px] hover:bg-muted/30 transition-colors">
                        <td className="py-2 px-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-full bg-teal-500/10 border border-teal-500/20 flex items-center justify-center text-teal-700 font-bold text-xs shrink-0">
                              {a.agentMatricule ? a.agentMatricule.substring(0, 2).toUpperCase() : "AG"}
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-foreground truncate">{a.agentMatricule || "Inconnu"}</div>
                              <div className="text-xs text-muted-foreground mt-0.5 truncate">{getDisplayName(a)}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2 px-4 font-medium text-sm truncate" title={a.domaineNom || ""}>
                          {a.domaineNom || <span className="text-muted-foreground italic">Non défini</span>}
                        </td>
                        <td className="py-2 px-4 whitespace-nowrap">
                          <Badge variant="outline" className={`text-xs ${niveauMeta?.badgeClass || ""}`}>
                            {niveauMeta?.label || a.niveauHierarchique}
                          </Badge>
                        </td>
                        <td className="py-2 px-4">
                          <div className="flex items-center text-sm font-medium min-w-0">
                            <MapPin className="w-3.5 h-3.5 mr-1.5 text-muted-foreground shrink-0" />
                            <span className="truncate" title={getZoneDisplay(a)}>{getZoneDisplay(a)}</span>
                          </div>
                        </td>
                        <td className="py-2 px-4 text-sm text-muted-foreground whitespace-nowrap tabular-nums">
                          {a.dateAffectation ? new Date(a.dateAffectation).toLocaleDateString("fr-FR") : "-"}
                        </td>
                        <td className="py-2 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={!!a.active}
                              onCheckedChange={(next) => toggleMutation.mutate({ id: a.id, active: next })}
                              className="data-[state=checked]:bg-teal-600"
                            />
                            <span
                              className={`text-xs font-medium ${
                                a.active ? "text-emerald-700" : "text-muted-foreground"
                              }`}
                            >
                              {a.active ? "Actif" : "Inactif"}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openEditDialog(a)}
                              className="h-8 gap-1.5"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Modifier
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setDeleteTarget(a)}
                              className="h-8 text-red-600 hover:text-red-700 hover:bg-red-50"
                              title="Supprimer l'affectation"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {affectationsWindow.bottomSpacerHeight > 0 && (
                    <tr aria-hidden="true" className="border-0">
                      <td colSpan={7} className="p-0 border-0" style={{ height: affectationsWindow.bottomSpacerHeight }} />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {!isLoading && filtered.length > 0 && (
          <div className="px-4 sm:px-6 py-2.5 border-t border-border bg-muted/10 flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Total : <strong className="text-foreground">{filtered.length}</strong> affectation(s)
            </span>
            <span className="text-[11px] opacity-70">Liste continue</span>
          </div>
        )}
      </section>

      {/* Dialog Modifier une affectation */}
      <Dialog open={!!editingAffectation} onOpenChange={(open) => !open && setEditingAffectation(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Modifier l&apos;affectation</DialogTitle>
            <DialogDescription>
              {editingAffectation
                ? `${getDisplayName(editingAffectation)} (${editingAffectation.agentMatricule || ""}) - ${
                    editingAffectation.domaineNom || ""
                  }`
                : ""}
            </DialogDescription>
          </DialogHeader>

          {editingAffectation && (
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label>Niveau hiérarchique</Label>
                <Select
                  value={editNiveau}
                  onValueChange={(val) => {
                    const next = val as NiveauHierarchique;
                    setEditNiveau(next);
                    const ag = agentsById.get(editingAffectation.agentId) || null;
                    setEditZone(inferZoneForNiveau(ag, next));
                  }}
                >
                  <SelectTrigger className="h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NATIONAL">National</SelectItem>
                    <SelectItem value="REGIONAL">Régional</SelectItem>
                    <SelectItem value="SECTEUR">Secteur</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Zone d&apos;affectation</Label>
                <ZoneSelector niveau={editNiveau} zone={editZone} onChange={setEditZone} />
              </div>

              <div className="flex items-center justify-between rounded-lg border p-3">
                <div>
                  <p className="text-sm font-medium">Statut de l&apos;affectation</p>
                  <p className="text-xs text-muted-foreground">
                    Désactiver suspend l&apos;accès sans supprimer l&apos;historique.
                  </p>
                </div>
                <Switch
                  checked={editActive}
                  onCheckedChange={setEditActive}
                  className="data-[state=checked]:bg-teal-600"
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditingAffectation(null)}>
              Annuler
            </Button>
            <Button
              disabled={updateAffectationMutation.isPending || !editZone.trim()}
              onClick={() => {
                if (!editingAffectation) return;
                updateAffectationMutation.mutate({
                  id: editingAffectation.id,
                  niveauHierarchique: editNiveau,
                  codeZone: editZone,
                  active: editActive,
                });
              }}
              className="bg-teal-600 hover:bg-teal-700 text-white"
            >
              {updateAffectationMutation.isPending ? "Enregistrement..." : "Enregistrer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* AlertDialog Supprimer une affectation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer cette affectation ?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget ? (
                <>
                  L&apos;affectation de <strong>{getDisplayName(deleteTarget)}</strong> ({deleteTarget.agentMatricule})
                  sur le domaine <strong>{deleteTarget.domaineNom || ""}</strong> ({getZoneDisplay(deleteTarget)}) sera
                  définitivement supprimée.
                </>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
              disabled={deleteMutation.isPending}
              className="bg-red-600 hover:bg-red-700"
            >
              {deleteMutation.isPending ? "Suppression..." : "Supprimer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
