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
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Award,
  BarChart3,
  Briefcase,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  Power,
  Search,
  Shield,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

type TerritorialScope = "national" | "regional" | "departemental" | "arrondissement" | null;

type RoleMetier = {
  id: number;
  code: string;
  labelFr: string;
  description?: string | null;
  isActive: boolean;
  isDefault: boolean;
  isSupervisor: boolean;
  territorialScope?: TerritorialScope;
  pilotageDomains?: string[];
  createdAt: string;
};

type AgentGrade = {
  id: number;
  code: string;
  label: string;
  isActive: boolean;
};

type RoleProfileType = "standard" | "supervisor";
type RoleFilter = "all" | "pilotage" | "supervisor" | "inactive";

type DomaineItem = {
  id: number;
  nomDomaine: string;
  codeSlug: string;
  isActive: boolean;
};

const SCOPE_OPTIONS: Array<{ value: string; label: string; shortLabel: string }> = [
  { value: "__none__", label: "Aucun pilotage KPI", shortLabel: "Aucun" },
  { value: "national", label: "National (Tout le pays)", shortLabel: "National" },
  { value: "regional", label: "Régional (Sa Région)", shortLabel: "Régional" },
  { value: "departemental", label: "Départemental (Son Secteur)", shortLabel: "Départemental" },
  { value: "arrondissement", label: "Arrondissement (Sous-Secteur)", shortLabel: "Arrondissement" },
];

function labelToCode(value: string): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
}

function getRoleProfile(r: RoleMetier): RoleProfileType {
  if (r.isSupervisor) return "supervisor";
  return "standard";
}

export default function RolesMetierPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<"roles" | "grades">("roles");

  // ── Queries ──────────────────────────────────────────────────────────────────
  const { data: rolesData, isLoading: rolesLoading } = useQuery({
    queryKey: ["/api/roles-metier"],
    queryFn: () => apiRequest<RoleMetier[]>({ url: "/api/roles-metier", method: "GET" }),
  });

  const { data: gradesData, isLoading: gradesLoading } = useQuery({
    queryKey: ["/api/agent-grades"],
    queryFn: () => apiRequest<AgentGrade[]>({ url: "/api/agent-grades", method: "GET" }),
  });

  const { data: domainesData } = useQuery({
    queryKey: ["/api/domaines"],
    queryFn: () => apiRequest<DomaineItem[]>({ url: "/api/domaines", method: "GET" }),
  });

  // Domaines chargés STRICTEMENT depuis la page Domaines (un domaine non ajouté n'apparaît jamais)
  const domainChoices = useMemo(() => {
    const map = new Map<string, string>();
    const activeDomaines = (Array.isArray(domainesData) ? domainesData : []).filter(
      (d) => d && d.isActive !== false && (d.codeSlug || d.nomDomaine)
    );
    for (const d of activeDomaines) {
      const slug = String(d.codeSlug || d.nomDomaine).trim().toUpperCase();
      if (slug) {
        map.set(slug, String(d.nomDomaine || slug).trim());
      }
    }
    return [
      { key: "ALL", label: "Tous" },
      ...Array.from(map.entries()).map(([key, label]) => ({ key, label })),
    ];
  }, [domainesData]);

  const roles = useMemo(
    () =>
      (Array.isArray(rolesData) ? rolesData : [])
        .map((r: any) => ({
          ...r,
          isDefault: !!r.isDefault,
          isSupervisor: !!r.isSupervisor,
          territorialScope: (r.territorialScope || r.territorial_scope || null) as TerritorialScope,
          pilotageDomains: Array.isArray(r.pilotageDomains || r.pilotage_domains)
            ? (r.pilotageDomains || r.pilotage_domains)
            : [],
        }))
        .sort((a, b) => a.labelFr.localeCompare(b.labelFr, "fr")),
    [rolesData]
  );

  const grades = useMemo(
    () =>
      (Array.isArray(gradesData) ? gradesData : [])
        .filter((g) => g.isActive)
        .sort((a, b) => a.label.localeCompare(b.label, "fr")),
    [gradesData]
  );

  // ── Role states ──────────────────────────────────────────────────────────────
  const [newRoleLabel, setNewRoleLabel] = useState("");
  const [roleSearch, setRoleSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [switchingRoleId, setSwitchingRoleId] = useState<number | null>(null);

  const [createRoleDialogOpen, setCreateRoleDialogOpen] = useState(false);
  const [newRoleScope, setNewRoleScope] = useState<TerritorialScope>(null);
  const [newRoleDomains, setNewRoleDomains] = useState<string[]>(["ALL"]);
  const [newRoleProfile, setNewRoleProfile] = useState<RoleProfileType>("standard");
  const [editingRole, setEditingRole] = useState<RoleMetier | null>(null);
  const [editRoleLabel, setEditRoleLabel] = useState("");
  const [editRoleCode, setEditRoleCode] = useState("");
  const [editRoleCodeTouched, setEditRoleCodeTouched] = useState(false);
  const [roleToDelete, setRoleToDelete] = useState<RoleMetier | null>(null);

  // ── Grade states ─────────────────────────────────────────────────────────────
  const [createGradeDialogOpen, setCreateGradeDialogOpen] = useState(false);
  const [newGradeLabel, setNewGradeLabel] = useState("");
  const [gradeSearch, setGradeSearch] = useState("");
  const [editingGrade, setEditingGrade] = useState<AgentGrade | null>(null);
  const [editGradeLabel, setEditGradeLabel] = useState("");
  const [editGradeCode, setEditGradeCode] = useState("");
  const [editGradeCodeTouched, setEditGradeCodeTouched] = useState(false);
  const [gradeToDelete, setGradeToDelete] = useState<AgentGrade | null>(null);

  // ── Role Mutations ───────────────────────────────────────────────────────────
  const createRoleMutation = useMutation({
    mutationFn: async () => {
      const labelFr = newRoleLabel.trim().replace(/\s+/g, " ");
      const code = labelToCode(labelFr);
      if (!labelFr || !code) throw new Error("Veuillez saisir un nom de rôle valide.");
      const created = await apiRequest<RoleMetier>({
        url: "/api/roles-metier",
        method: "POST",
        data: { code, labelFr, isActive: true },
      });
      if (created?.id) {
        if (newRoleScope) {
          await apiRequest({
            url: `/api/roles-metier/${created.id}/pilotage`,
            method: "PATCH",
            data: {
              territorialScope: newRoleScope,
              pilotageDomains: newRoleDomains.length > 0 ? newRoleDomains : ["ALL"],
            },
          });
        }
        if (newRoleProfile === "supervisor") {
          await apiRequest({
            url: `/api/roles-metier/${created.id}/supervisor`,
            method: "PATCH",
            data: { isSupervisor: true },
          });
        }
      }
      return created;
    },
    onSuccess: async () => {
      setNewRoleLabel("");
      setNewRoleScope(null);
      setNewRoleDomains(["ALL"]);
      setNewRoleProfile("standard");
      setCreateRoleDialogOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/roles-metier"] }),
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
      ]);
      toast({ title: "Rôle métier ajouté", description: "Il est immédiatement disponible dans la liste." });
    },
    onError: (e: any) => {
      toast({ title: "Création impossible", description: e?.body?.message || e?.message || "Erreur serveur", variant: "destructive" });
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: async (vars: { id: number; code: string; labelFr: string }) => {
      return apiRequest<RoleMetier>({
        url: `/api/roles-metier/${vars.id}`,
        method: "PUT",
        data: { code: vars.code, labelFr: vars.labelFr },
      });
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/roles-metier"] }),
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
      ]);
      toast({ title: "Rôle métier modifié" });
      setEditingRole(null);
    },
    onError: (e: any) => {
      toast({ title: "Modification impossible", description: e?.body?.message || e?.message || "Erreur serveur", variant: "destructive" });
    },
  });

  const deleteRoleMutation = useMutation({
    mutationFn: async (id: number) =>
      apiRequest<RoleMetier>({ url: `/api/roles-metier/${id}/hard`, method: "DELETE" }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/roles-metier"] }),
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
      ]);
      toast({ title: "Rôle métier supprimé" });
    },
    onError: (e: any) => {
      toast({ title: "Suppression impossible", description: e?.body?.message || e?.message || "Ce rôle est peut-être utilisé.", variant: "destructive" });
    },
  });

  const setActiveMutation = useMutation({
    mutationFn: async (payload: { id: number; isActive: boolean }) =>
      apiRequest<RoleMetier>({
        url: `/api/roles-metier/${payload.id}/active`,
        method: "PATCH",
        data: { isActive: payload.isActive },
      }),
    onSuccess: async (_data, vars) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/roles-metier"] }),
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
      ]);
      toast({ title: vars.isActive ? "Rôle réactivé" : "Rôle désactivé" });
    },
    onError: (e: any) => {
      toast({ title: "Action impossible", description: e?.body?.message || e?.message || "Erreur serveur", variant: "destructive" });
    },
  });

  /** Bascule en 1 clic entre Standard / Superviseur Alerte */
  const handleSwitchProfile = async (role: RoleMetier, next: RoleProfileType) => {
    const current = getRoleProfile(role);
    if (current === next || switchingRoleId === role.id) return;
    setSwitchingRoleId(role.id);
    try {
      if (next === "standard") {
        if (role.isSupervisor) {
          await apiRequest({ url: `/api/roles-metier/${role.id}/supervisor`, method: "PATCH", data: { isSupervisor: false } });
        }
        if (role.isDefault) {
          await apiRequest({ url: `/api/roles-metier/${role.id}/default`, method: "PATCH", data: { isDefault: false } });
        }
      } else if (next === "supervisor") {
        await apiRequest({ url: `/api/roles-metier/${role.id}/supervisor`, method: "PATCH", data: { isSupervisor: true } });
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/roles-metier"] }),
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
      ]);
    } catch (e: any) {
      toast({
        title: "Changement impossible",
        description: e?.body?.message || e?.message || "Erreur lors de la mise à jour du profil.",
        variant: "destructive",
      });
    } finally {
      setSwitchingRoleId(null);
    }
  };

  const handleUpdatePilotage = async (
    role: RoleMetier,
    nextScope: TerritorialScope,
    nextDomains?: string[]
  ) => {
    if (switchingRoleId === role.id) return;
    setSwitchingRoleId(role.id);
    try {
      await apiRequest({
        url: `/api/roles-metier/${role.id}/pilotage`,
        method: "PATCH",
        data: {
          territorialScope: nextScope,
          pilotageDomains: nextScope ? (nextDomains ?? (role.pilotageDomains?.length ? role.pilotageDomains : ["ALL"])) : [],
        },
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/roles-metier"] }),
        qc.invalidateQueries({ queryKey: ["/api/agents"] }),
        qc.invalidateQueries({ queryKey: ["/api/affectations"] }),
      ]);
    } catch (e: any) {
      toast({
        title: "Mise à jour impossible",
        description: e?.body?.message || e?.message || "Erreur lors de la mise à jour de la portée KPI.",
        variant: "destructive",
      });
    } finally {
      setSwitchingRoleId(null);
    }
  };

  const handleTogglePilotageDomain = (role: RoleMetier, domainKey: string) => {
    if (!role.territorialScope) return;
    const allSpecificKeys = domainChoices.filter((d) => d.key !== "ALL").map((d) => d.key);
    const current = Array.isArray(role.pilotageDomains) ? role.pilotageDomains : [];
    let next: string[];
    if (domainKey === "ALL") {
      next = ["ALL"];
    } else {
      const base = current.includes("ALL") ? allSpecificKeys : current.filter((d) => d !== "ALL");
      const toggled = base.includes(domainKey) ? base.filter((d) => d !== domainKey) : [...base, domainKey];
      if (toggled.length === 0) {
        // Décocher le dernier domaine KPI désactive proprement la portée KPI (évite un état fantôme 0 domaine)
        void handleUpdatePilotage(role, null, []);
        return;
      }
      if (allSpecificKeys.length > 0 && toggled.length >= allSpecificKeys.length) {
        next = ["ALL"];
      } else {
        next = toggled;
      }
    }
    void handleUpdatePilotage(role, role.territorialScope, next);
  };

  // ── Grade Mutations ──────────────────────────────────────────────────────────
  const createGradeMutation = useMutation({
    mutationFn: async () => {
      const label = newGradeLabel.trim().replace(/\s+/g, " ");
      const code = labelToCode(label);
      if (!label || !code) throw new Error("Veuillez saisir un nom de grade valide.");
      return apiRequest<AgentGrade>({
        url: "/api/agent-grades",
        method: "POST",
        data: { code, label },
      });
    },
    onSuccess: async () => {
      setNewGradeLabel("");
      setCreateGradeDialogOpen(false);
      await qc.invalidateQueries({ queryKey: ["/api/agent-grades"] });
      toast({ title: "Grade ajouté" });
    },
    onError: (e: any) => {
      toast({ title: "Ajout impossible", description: e?.body?.message || e?.message || "Erreur serveur", variant: "destructive" });
    },
  });

  const updateGradeMutation = useMutation({
    mutationFn: async (vars: { id: number; code: string; label: string }) =>
      apiRequest<AgentGrade>({
        url: `/api/agent-grades/${vars.id}`,
        method: "PUT",
        data: { code: vars.code, label: vars.label },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/agent-grades"] });
      toast({ title: "Grade modifié" });
      setEditingGrade(null);
    },
    onError: (e: any) => {
      toast({ title: "Modification impossible", description: e?.body?.message || e?.message || "Erreur serveur", variant: "destructive" });
    },
  });

  const deleteGradeMutation = useMutation({
    mutationFn: async (id: number) => apiRequest({ url: `/api/agent-grades/${id}`, method: "DELETE" }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/agent-grades"] });
      toast({ title: "Grade supprimé" });
    },
    onError: (e: any) => {
      toast({ title: "Suppression impossible", description: e?.body?.message || e?.message || "Erreur serveur", variant: "destructive" });
    },
  });

  // ── Derived metrics & filtered lists ─────────────────────────────────────────
  const stats = useMemo(() => {
    const active = roles.filter((r) => r.isActive).length;
    const pilotage = roles.filter((r) => r.isActive && Boolean(r.territorialScope)).length;
    const supervisors = roles.filter((r) => r.isActive && r.isSupervisor).length;
    const inactive = roles.filter((r) => !r.isActive).length;
    return { total: roles.length, active, pilotage, supervisors, inactive };
  }, [roles]);

  const filteredRoles = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    return roles.filter((r) => {
      if (roleFilter === "pilotage" && !(r.isActive && Boolean(r.territorialScope))) return false;
      if (roleFilter === "supervisor" && !(r.isActive && r.isSupervisor)) return false;
      if (roleFilter === "inactive" && r.isActive) return false;
      if (!q) return true;
      return r.labelFr.toLowerCase().includes(q) || r.code.toLowerCase().includes(q);
    });
  }, [roles, roleFilter, roleSearch]);

  const filteredGrades = useMemo(() => {
    const q = gradeSearch.trim().toLowerCase();
    if (!q) return grades;
    return grades.filter((g) => g.label.toLowerCase().includes(q) || g.code.toLowerCase().includes(q));
  }, [grades, gradeSearch]);

  const openEditRole = (r: RoleMetier) => {
    setEditingRole(r);
    setEditRoleLabel(r.labelFr || "");
    setEditRoleCode(r.code || "");
    setEditRoleCodeTouched(true); // Par défaut, préserver le code existant sauf si l'admin le modifie explicitement
  };

  const openEditGrade = (g: AgentGrade) => {
    setEditingGrade(g);
    setEditGradeLabel(g.label || "");
    setEditGradeCode(g.code || "");
    setEditGradeCodeTouched(true);
  };

  const previewRoleCode = labelToCode(newRoleLabel);
  const previewGradeCode = labelToCode(newGradeLabel);

  return (
    <div className="scodi-table-page max-w-6xl mx-auto">
      {/* En-tête + Onglets principaux */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Rôles métier et Grades</h2>
          <p className="text-sm text-muted-foreground">
            Gérez les fonctions des agents, le mode superviseur Alerte, la portée KPI et les grades en un seul endroit.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSummaryModalOpen(true)}
            className="h-10 gap-1.5 text-xs sm:text-sm"
            title="Voir la synthèse des rôles métier et grades"
          >
            <BarChart3 className="h-4 w-4 text-teal-600" />
            Synthèse
          </Button>
          <div className="inline-flex items-center gap-1 rounded-xl bg-muted/70 p-1 border">
            <button
              type="button"
              onClick={() => setActiveTab("roles")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all ${
                activeTab === "roles"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Briefcase className="h-4 w-4" />
              <span>Rôles métier</span>
              <Badge variant="secondary" className="text-xs px-1.5 py-0">
                {stats.total}
              </Badge>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("grades")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all ${
                activeTab === "grades"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Award className="h-4 w-4" />
              <span>Grades</span>
              <Badge variant="secondary" className="text-xs px-1.5 py-0">
                {grades.length}
              </Badge>
            </button>
          </div>
        </div>
      </div>

      {/* ══════════════════ ONGLET 1 : RÔLES MÉTIER ══════════════════ */}
      {activeTab === "roles" && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Tableau unifié des Rôles métier */}
          <Card className="scodi-table-card min-w-0">
            <CardContent className="p-4 flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
              {/* Barre outils : filtres + bouton Ajouter un rôle + recherche */}
              <div className="shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: "all", label: `Tous (${stats.total})` },
                      { key: "pilotage", label: `Pilotage KPI (${stats.pilotage})` },
                      { key: "supervisor", label: `Superviseurs (${stats.supervisors})` },
                      ...(stats.inactive > 0 ? [{ key: "inactive" as const, label: `Inactifs (${stats.inactive})` }] : []),
                    ] as Array<{ key: RoleFilter; label: string }>
                  ).map((f) => (
                    <Button
                      key={f.key}
                      type="button"
                      size="sm"
                      variant={roleFilter === f.key ? "default" : "outline"}
                      onClick={() => setRoleFilter(f.key)}
                      className="h-8 text-xs"
                    >
                      {f.label}
                    </Button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setNewRoleLabel("");
                      setNewRoleScope(null);
                      setNewRoleDomains(["ALL"]);
                      setNewRoleProfile("standard");
                      setCreateRoleDialogOpen(true);
                    }}
                    className="h-8 px-3 gap-1.5 text-xs font-medium bg-[#0b5d3f] hover:bg-[#094a32] text-white whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Ajouter un rôle
                  </Button>
                  <div className="relative flex-1 sm:flex-none sm:w-64">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      value={roleSearch}
                      onChange={(e) => setRoleSearch(e.target.value)}
                      placeholder="Rechercher un rôle..."
                      className="h-8 pl-8 pr-7 text-sm"
                    />
                    {roleSearch && (
                      <button
                        type="button"
                        onClick={() => setRoleSearch("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        aria-label="Effacer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Légende claire */}
              <p className="shrink-0 text-xs text-muted-foreground">
                <strong className="text-teal-700">Portée KPI (Pilotage Web)</strong> définit uniquement les statistiques et alertes consultables sur le tableau de bord Web (<code>/pilotage</code>) selon le niveau territorial - cocher <strong>ALERTE</strong> ici ne donne jamais accès à l&apos;APK Alerte.{" "}
                <strong className="text-foreground">Mode Alerte</strong> définit l&apos;écran (<em>Standard</em> ou <em>Superviseur</em>) uniquement pour les agents explicitement habilités à <strong>ALERTE</strong> dans <strong>Affectations</strong>.
              </p>

              {/* Table */}
              {rolesLoading ? (
                <div className="flex-1 py-10 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Chargement des rôles métier...
                </div>
              ) : filteredRoles.length === 0 ? (
                <div className="flex-1 flex items-center justify-center py-10 text-center text-sm text-muted-foreground border rounded-lg">
                  Aucun rôle métier ne correspond à ce filtre.
                </div>
              ) : (
                <div className="scodi-table-scroll rounded-lg border">
                  <Table>
                    <TableHeader className="sticky top-0 z-10 bg-muted/60 backdrop-blur-xs">
                      <TableRow>
                        <TableHead>Rôle métier</TableHead>
                        <TableHead className="w-[260px]">Portée KPI et Domaines</TableHead>
                        <TableHead className="w-[210px]">Mode Alerte</TableHead>
                        <TableHead className="text-right w-[150px]">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredRoles.map((r) => {
                        const profile = getRoleProfile(r);
                        const isBusy = switchingRoleId === r.id;
                        const activeDomains = Array.isArray(r.pilotageDomains) ? r.pilotageDomains : [];
                        return (
                          <TableRow key={r.id} className={!r.isActive ? "opacity-60 bg-muted/20" : ""}>
                            <TableCell className="min-w-[180px]">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-medium text-sm text-foreground">{r.labelFr}</span>
                                {!r.isActive && (
                                  <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300 bg-amber-50">
                                    Inactif
                                  </Badge>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-muted-foreground mt-0.5 break-all">
                                {r.code}
                              </div>
                            </TableCell>

                            <TableCell>
                              <div className="space-y-1.5">
                                <Select
                                  value={r.territorialScope || "__none__"}
                                  disabled={!r.isActive || isBusy}
                                  onValueChange={(val) => {
                                    const nextScope = val === "__none__" ? null : (val as TerritorialScope);
                                    void handleUpdatePilotage(r, nextScope);
                                  }}
                                >
                                  <SelectTrigger className="h-8 text-xs bg-white w-full">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent className="w-[var(--radix-select-trigger-width)]">
                                    {SCOPE_OPTIONS.map((opt) => (
                                      <SelectItem key={opt.value} value={opt.value} className="text-xs">
                                        {opt.label}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>

                                {r.territorialScope && (
                                  <div className="flex flex-wrap gap-1">
                                    {domainChoices.map((d) => {
                                      const selected =
                                        d.key === "ALL"
                                          ? activeDomains.includes("ALL")
                                          : activeDomains.includes("ALL") || activeDomains.includes(d.key);
                                      return (
                                        <button
                                          key={d.key}
                                          type="button"
                                          disabled={!r.isActive || isBusy}
                                          onClick={() => handleTogglePilotageDomain(r, d.key)}
                                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium border transition-colors ${
                                            selected
                                              ? "bg-teal-600 border-teal-600 text-white"
                                              : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                                          }`}
                                        >
                                          {d.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </TableCell>

                            <TableCell>
                              <div
                                className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5 gap-0.5"
                                title={!r.isActive ? "Réactivez ce rôle pour changer son mode Alerte" : undefined}
                              >
                                <button
                                  type="button"
                                  disabled={!r.isActive || isBusy}
                                  onClick={() => void handleSwitchProfile(r, "standard")}
                                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-all disabled:opacity-50 ${
                                    profile === "standard"
                                      ? "bg-white text-slate-900 shadow-xs ring-1 ring-slate-200"
                                      : "text-muted-foreground hover:text-foreground"
                                  }`}
                                >
                                  Standard
                                </button>
                                <button
                                  type="button"
                                  disabled={!r.isActive || isBusy}
                                  onClick={() => void handleSwitchProfile(r, "supervisor")}
                                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-all disabled:opacity-50 ${
                                    profile === "supervisor"
                                      ? "bg-blue-600 text-white shadow-xs"
                                      : "text-muted-foreground hover:text-blue-700"
                                  }`}
                                >
                                  Superviseur
                                </button>
                              </div>
                            </TableCell>

                            <TableCell className="text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-8 px-2.5 gap-1 text-xs"
                                  onClick={() => openEditRole(r)}
                                  title="Modifier le nom ou le code"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  <span className="hidden sm:inline">Modifier</span>
                                </Button>

                                {r.isActive ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    className="h-8 w-8 text-amber-600 hover:bg-amber-50 hover:text-amber-700"
                                    onClick={() => setActiveMutation.mutate({ id: r.id, isActive: false })}
                                    disabled={setActiveMutation.isPending}
                                    title="Désactiver ce rôle"
                                  >
                                    <Power className="h-3.5 w-3.5" />
                                  </Button>
                                ) : (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    className="h-8 w-8 text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700"
                                    onClick={() => setActiveMutation.mutate({ id: r.id, isActive: true })}
                                    disabled={setActiveMutation.isPending}
                                    title="Réactiver ce rôle"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  </Button>
                                )}

                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon"
                                  className="h-8 w-8 text-red-600 hover:bg-red-50 hover:text-red-700"
                                  onClick={() => setRoleToDelete(r)}
                                  disabled={deleteRoleMutation.isPending}
                                  title="Supprimer ce rôle"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ══════════════════ ONGLET 2 : GRADES ══════════════════ */}
      {activeTab === "grades" && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Liste des grades avec recherche, ajout modal, modification et suppression confirmée */}
          <Card className="scodi-table-card min-w-0">
            <CardContent className="p-4 flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
              <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-sm font-medium text-muted-foreground">
                  {grades.length} grade{grades.length > 1 ? "s" : ""} disponible{grades.length > 1 ? "s" : ""} dans les listes déroulantes agents
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setNewGradeLabel("");
                      setCreateGradeDialogOpen(true);
                    }}
                    className="h-8 px-3 gap-1.5 text-xs font-medium bg-[#0b5d3f] hover:bg-[#094a32] text-white whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Ajouter un grade
                  </Button>
                  <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    value={gradeSearch}
                    onChange={(e) => setGradeSearch(e.target.value)}
                    placeholder="Rechercher un grade..."
                    className="h-8 pl-8 pr-7 text-sm"
                  />
                    {gradeSearch && (
                      <button
                        type="button"
                        onClick={() => setGradeSearch("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        aria-label="Effacer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {gradesLoading ? (
                <div className="flex-1 py-10 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Chargement des grades...
                </div>
              ) : filteredGrades.length === 0 ? (
                <div className="flex-1 flex items-center justify-center py-10 text-center text-sm text-muted-foreground border rounded-lg">
                  Aucun grade trouvé.
                </div>
              ) : (
                <div className="scodi-table-scroll rounded-lg border">
                  <Table>
                    <TableHeader className="sticky top-0 z-10 bg-muted/60 backdrop-blur-xs">
                      <TableRow>
                        <TableHead>Libellé du grade</TableHead>
                        <TableHead>Code</TableHead>
                        <TableHead className="text-right w-[160px]">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredGrades.map((g) => (
                        <TableRow key={g.id}>
                          <TableCell className="font-medium text-sm">{g.label}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{g.code}</TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 px-2.5 gap-1 text-xs"
                                onClick={() => openEditGrade(g)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Modifier
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-8 w-8 text-red-600 hover:bg-red-50 hover:text-red-700"
                                onClick={() => setGradeToDelete(g)}
                                disabled={deleteGradeMutation.isPending}
                                title="Supprimer ce grade"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ── Dialog Modifier Rôle Métier ───────────────────────────────────────── */}
      <Dialog open={!!editingRole} onOpenChange={(open) => !open && setEditingRole(null)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md">
          <DialogHeader>
            <DialogTitle>Modifier le rôle métier</DialogTitle>
            <DialogDescription>
              Modifiez l&apos;intitulé affiché (ou le code technique) sans perdre les affectations existantes.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="edit-role-label">Nom du rôle</Label>
              <Input
                id="edit-role-label"
                value={editRoleLabel}
                onChange={(e) => {
                  const val = e.target.value;
                  setEditRoleLabel(val);
                  if (!editRoleCodeTouched) {
                    setEditRoleCode(labelToCode(val));
                  }
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-role-code" className="text-xs text-muted-foreground">
                Code technique
              </Label>
              <Input
                id="edit-role-code"
                value={editRoleCode}
                onChange={(e) => {
                  setEditRoleCodeTouched(true);
                  setEditRoleCode(labelToCode(e.target.value));
                }}
                className="font-mono text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditingRole(null)} disabled={updateRoleMutation.isPending}>
              Annuler
            </Button>
            <Button
              onClick={() =>
                editingRole &&
                updateRoleMutation.mutate({
                  id: editingRole.id,
                  code: editRoleCode.trim(),
                  labelFr: editRoleLabel.trim().replace(/\s+/g, " "),
                })
              }
              disabled={updateRoleMutation.isPending || !editRoleLabel.trim() || !editRoleCode.trim()}
            >
              {updateRoleMutation.isPending ? "Enregistrement…" : "Enregistrer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Dialog Modifier Grade ─────────────────────────────────────────────── */}
      <Dialog open={!!editingGrade} onOpenChange={(open) => !open && setEditingGrade(null)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md">
          <DialogHeader>
            <DialogTitle>Modifier le grade</DialogTitle>
            <DialogDescription>
              Mettez à jour le libellé ou le code de ce grade.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="edit-grade-label">Libellé du grade</Label>
              <Input
                id="edit-grade-label"
                value={editGradeLabel}
                onChange={(e) => {
                  const val = e.target.value;
                  setEditGradeLabel(val);
                  if (!editGradeCodeTouched) {
                    setEditGradeCode(labelToCode(val));
                  }
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-grade-code" className="text-xs text-muted-foreground">
                Code technique
              </Label>
              <Input
                id="edit-grade-code"
                value={editGradeCode}
                onChange={(e) => {
                  setEditGradeCodeTouched(true);
                  setEditGradeCode(labelToCode(e.target.value));
                }}
                className="font-mono text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditingGrade(null)} disabled={updateGradeMutation.isPending}>
              Annuler
            </Button>
            <Button
              onClick={() =>
                editingGrade &&
                updateGradeMutation.mutate({
                  id: editingGrade.id,
                  code: editGradeCode.trim(),
                  label: editGradeLabel.trim().replace(/\s+/g, " "),
                })
              }
              disabled={updateGradeMutation.isPending || !editGradeLabel.trim() || !editGradeCode.trim()}
            >
              {updateGradeMutation.isPending ? "Enregistrement…" : "Enregistrer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Confirmation suppression Rôle Métier ──────────────────────────────── */}
      <AlertDialog open={!!roleToDelete} onOpenChange={(open) => !open && setRoleToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce rôle métier ?</AlertDialogTitle>
            <AlertDialogDescription>
              Voulez-vous vraiment supprimer le rôle{" "}
              <strong className="text-foreground">{roleToDelete?.labelFr}</strong> ({roleToDelete?.code}) ?
              Cette action est irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteRoleMutation.isPending}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700 text-white"
              disabled={deleteRoleMutation.isPending}
              onClick={() => {
                if (!roleToDelete) return;
                deleteRoleMutation.mutate(roleToDelete.id);
                setRoleToDelete(null);
              }}
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Confirmation suppression Grade ────────────────────────────────────── */}
      <AlertDialog open={!!gradeToDelete} onOpenChange={(open) => !open && setGradeToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce grade ?</AlertDialogTitle>
            <AlertDialogDescription>
              Voulez-vous vraiment supprimer le grade{" "}
              <strong className="text-foreground">{gradeToDelete?.label}</strong> ({gradeToDelete?.code}) ?
              Il n&apos;apparaîtra plus dans les formulaires des agents.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteGradeMutation.isPending}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700 text-white"
              disabled={deleteGradeMutation.isPending}
              onClick={() => {
                if (!gradeToDelete) return;
                deleteGradeMutation.mutate(gradeToDelete.id);
                setGradeToDelete(null);
              }}
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Modale Synthèse Rôles métier & Grades (4 cartes KPI structurées sans débordement) */}
      <Dialog open={summaryModalOpen} onOpenChange={setSummaryModalOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-teal-600" />
              Synthèse Rôles métier et Grades
            </DialogTitle>
            <DialogDescription className="text-xs">
              Répartition globale des rôles métier, portées KPI, accès Alerte et grades configurés ({grades.length} grade(s)).
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-1">
            <Card className="border-slate-200/80 shadow-none">
              <CardContent className="p-4 flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                  <Users className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-muted-foreground">Total rôles</div>
                  <div className="text-xl font-bold leading-tight mt-0.5">
                    {stats.total}{" "}
                    <span className="text-xs font-normal text-muted-foreground">({stats.active} actifs)</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-teal-200/80 bg-teal-50/30 shadow-none">
              <CardContent className="p-4 flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
                  <BarChart3 className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-teal-800/80">Pilotage KPI</div>
                  <div className="text-xl font-bold text-teal-900 leading-tight mt-0.5">
                    {stats.pilotage}{" "}
                    <span className="text-xs font-normal text-teal-800/75">cadres</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-blue-200/80 bg-blue-50/30 shadow-none">
              <CardContent className="p-4 flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                  <Shield className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-blue-800/80">Superviseurs Alerte</div>
                  <div className="text-xl font-bold text-blue-900 leading-tight mt-0.5">
                    {stats.supervisors}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setSummaryModalOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de création d'un nouveau rôle métier */}
      <Dialog open={createRoleDialogOpen} onOpenChange={setCreateRoleDialogOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-lg p-0 overflow-hidden">
          <div className="bg-slate-50 border-b px-6 py-4">
            <DialogHeader className="text-left space-y-1">
              <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#0b5d3f]/10 text-[#0b5d3f] shrink-0">
                  <Briefcase className="h-4 w-4" />
                </span>
                Ajouter un nouveau rôle métier
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Définissez l&apos;intitulé de la fonction, sa portée KPI éventuelle et son mode d&apos;affichage Alerte.
              </DialogDescription>
            </DialogHeader>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newRoleLabel.trim() && previewRoleCode && !createRoleMutation.isPending) {
                createRoleMutation.mutate();
              }
            }}
            className="px-6 py-5 space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="modal-new-role-label" className="text-xs font-semibold text-slate-700">
                Intitulé du rôle métier <span className="text-red-500">*</span>
              </Label>
              <Input
                id="modal-new-role-label"
                value={newRoleLabel}
                onChange={(e) => setNewRoleLabel(e.target.value)}
                placeholder="Ex. : Chef de division, Garde forestier, Adjoint secteur..."
                autoFocus
              />
              {previewRoleCode && (
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground pt-0.5">
                  <span>Code généré automatiquement :</span>
                  <span className="inline-flex items-center rounded bg-slate-100 border border-slate-200 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                    {previewRoleCode}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700">
                  Portée KPI (Pilotage Web)
                </Label>
                <Select
                  value={newRoleScope ?? "none"}
                  onValueChange={(v) => {
                    const nextScope = v === "none" ? null : (v as TerritorialScope);
                    setNewRoleScope(nextScope);
                    if (nextScope && newRoleDomains.length === 0) {
                      setNewRoleDomains(["ALL"]);
                    }
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Aucun pilotage KPI" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Aucun pilotage KPI</SelectItem>
                    <SelectItem value="national">National (Tout le pays)</SelectItem>
                    <SelectItem value="regional">Régional (Sa Région)</SelectItem>
                    <SelectItem value="departemental">Départemental (Son Secteur)</SelectItem>
                    <SelectItem value="arrondissement">Arrondissement (Sous-Secteur)</SelectItem>
                    <SelectItem value="communal">Communal (Sa Commune)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700">Mode Alerte</Label>
                <div className="inline-flex w-full items-center rounded-lg border bg-slate-50 p-0.5 h-9">
                  <button
                    type="button"
                    onClick={() => setNewRoleProfile("standard")}
                    className={`flex-1 h-full rounded-md text-xs font-medium transition-all ${
                      newRoleProfile === "standard"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    Standard
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewRoleProfile("supervisor")}
                    className={`flex-1 h-full rounded-md text-xs font-medium transition-all ${
                      newRoleProfile === "supervisor"
                        ? "bg-blue-600 text-white shadow-xs"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    Superviseur
                  </button>
                </div>
              </div>
            </div>

            {newRoleScope && (
              <div className="space-y-1.5 rounded-xl border border-teal-100 bg-teal-50/40 p-3">
                <Label className="text-xs font-semibold text-teal-900">
                  Domaines consultables en Pilotage KPI
                </Label>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {domainChoices.map((d) => {
                    const isAll = newRoleDomains.includes("ALL");
                    const selected = d.key === "ALL" ? isAll : isAll || newRoleDomains.includes(d.key);
                    return (
                      <button
                        key={d.key}
                        type="button"
                        onClick={() => {
                          const specificKeys = domainChoices.filter((x) => x.key !== "ALL").map((x) => x.key);
                          if (d.key === "ALL") {
                            setNewRoleDomains(["ALL"]);
                            return;
                          }
                          const base = isAll ? specificKeys : newRoleDomains.filter((k) => k !== "ALL");
                          const toggled = base.includes(d.key) ? base.filter((k) => k !== d.key) : [...base, d.key];
                          if (toggled.length === 0 || toggled.length >= specificKeys.length) {
                            setNewRoleDomains(["ALL"]);
                          } else {
                            setNewRoleDomains(toggled);
                          }
                        }}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors border ${
                          selected
                            ? "bg-teal-700 text-white border-teal-700"
                            : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <DialogFooter className="pt-2 border-t gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateRoleDialogOpen(false)}
                disabled={createRoleMutation.isPending}
              >
                Annuler
              </Button>
              <Button
                type="submit"
                disabled={createRoleMutation.isPending || !newRoleLabel.trim() || !previewRoleCode}
                className="gap-1.5 bg-[#0b5d3f] hover:bg-[#094a32] text-white"
              >
                {createRoleMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Ajouter le rôle
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal de création d'un nouveau grade */}
      <Dialog open={createGradeDialogOpen} onOpenChange={setCreateGradeDialogOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-md p-0 overflow-hidden">
          <div className="bg-slate-50 border-b px-6 py-4">
            <DialogHeader className="text-left space-y-1">
              <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#0b5d3f]/10 text-[#0b5d3f] shrink-0">
                  <Award className="h-4 w-4" />
                </span>
                Ajouter un grade
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Ce grade sera immédiatement disponible dans les fiches et formulaires agents.
              </DialogDescription>
            </DialogHeader>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newGradeLabel.trim() && previewGradeCode && !createGradeMutation.isPending) {
                createGradeMutation.mutate();
              }
            }}
            className="px-6 py-5 space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="modal-new-grade-label" className="text-xs font-semibold text-slate-700">
                Intitulé du grade <span className="text-red-500">*</span>
              </Label>
              <Input
                id="modal-new-grade-label"
                value={newGradeLabel}
                onChange={(e) => setNewGradeLabel(e.target.value)}
                placeholder="Ex. : Sous-lieutenant, Capitaine, FRG..."
                autoFocus
              />
              {previewGradeCode && (
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground pt-0.5">
                  <span>Code généré :</span>
                  <span className="inline-flex items-center rounded bg-slate-100 border border-slate-200 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                    {previewGradeCode}
                  </span>
                </div>
              )}
            </div>

            <DialogFooter className="pt-2 border-t gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateGradeDialogOpen(false)}
                disabled={createGradeMutation.isPending}
              >
                Annuler
              </Button>
              <Button
                type="submit"
                disabled={createGradeMutation.isPending || !newGradeLabel.trim() || !previewGradeCode}
                className="gap-1.5 bg-[#0b5d3f] hover:bg-[#094a32] text-white"
              >
                {createGradeMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Ajouter le grade
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
