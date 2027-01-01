import { useState, useDeferredValue } from "react";
// ResponsivePage removed: layout provides page-frame centering
import AddAgentForm from "@/components/agents/AddAgentForm";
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
    CardHeader
} from "@/components/ui/card";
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
import {
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
} from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { useToast } from "@/hooks/use-toast";
import { useAdminDivisions } from "@/hooks/useAdminDivisions";
import { apiRequest } from "@/lib/queryClient";
import { exportArrayToCsv } from "@/utils/export";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Eye, EyeOff, FileDown, FileText, MapPin, Settings2, User, UserCog, UserPlus } from "lucide-react";

// Types
interface Agent {
  id: number;
  username: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  matricule: string | null;
  grade?: string | null;
  genre?: string | null;
  serviceLocation: string | null;
  assignmentPost: string | null;
  region: string | null;
  zone?: string | null;
  departement?: string | null;
  role: 'agent' | 'sub-agent';
  isSuspended?: boolean;
  isActive?: boolean;
}

export default function AgentsPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { showExportCsv, canExportCsv, guardExportCsv } = useActionPolicy("agents");
  const queryClient = useQueryClient();
  const [selectedAgent, setSelectedAgent] = useState<Agent | null>(null);
  const { regions: regionEnum, departmentsByRegion } = useAdminDivisions();
  const [showDetails, setShowDetails] = useState(false);
  const [detailsEditMode, setDetailsEditMode] = useState(false);
  const [detailsUsername, setDetailsUsername] = useState("");
  const [detailsEmail, setDetailsEmail] = useState("");
  const [detailsPhone, setDetailsPhone] = useState("");
  const [detailsFirstName, setDetailsFirstName] = useState("");
  const [detailsLastName, setDetailsLastName] = useState("");
  const [detailsMatricule, setDetailsMatricule] = useState("");
  const [detailsRegion, setDetailsRegion] = useState("");
  const [detailsDepartement, setDetailsDepartement] = useState("");
  const [filterRegion, setFilterRegion] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [isResetPasswordDialogOpen, setIsResetPasswordDialogOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Récupérer tous les agents (régionaux et secteurs)
  const { data: agents = [], isLoading } = useQuery<Agent[]>({
    // Aligner la clé avec les invalidations utilisées plus bas
    queryKey: ["/api/users/agents"],
    queryFn: async () => {
      const response = await apiRequest<any>({
        url: "/api/users/agents?limit=1000",
        method: "GET",
      });

      // Supporte à la fois un tableau brut et une réponse paginée { data: [...] }
      const agentList: any[] = Array.isArray(response?.data)
        ? response.data
        : Array.isArray(response)
          ? response
          : [];

      // Filtrer et formater les agents
      return agentList
        .filter((agent: any) =>
          // Pour les agents régionaux : role === 'agent' avec une région
          // Pour les agents secteur : role === 'sub-agent' (même sans zone renseignée)
          (agent.role === 'agent' && agent.region) ||
          (agent.role === 'sub-agent')
        )
        .map((agent: any) => ({
          id: agent.id,
          username: agent.username,
          email: agent.email,
          firstName: agent.firstName,
          lastName: agent.lastName,
          phone: agent.phone,
          matricule: agent.matricule,
          grade: agent.grade ?? null,
          genre: agent.genre ?? null,
          serviceLocation: agent.serviceLocation,
          assignmentPost: agent.assignmentPost,
          region: agent.region && String(agent.region).trim() !== '-' ? String(agent.region).trim() : '',
          zone: agent.zone && String(agent.zone).trim() !== '-' ? String(agent.zone).trim() : '',
          departement:
            agent.role === 'agent'
              ? ''
              : (agent.departement && String(agent.departement).trim() !== '-' ? String(agent.departement).trim() : ''),
          role: agent.role,
          isSuspended: agent.isSuspended ?? false,
          isActive: agent.isActive ?? true,
        }));
    },
    refetchOnWindowFocus: false,
  });

  // Sécuriser le tableau principal pour éviter never[]
  const agentsList: Agent[] = Array.isArray(agents) ? agents : [];

  // Séparer les agents régionaux et les agents de secteur
  const regionalAgents: Agent[] = agentsList.filter((agent: Agent) =>
    agent.role === 'agent' && !!agent.region
  );

  const sectorAgents: Agent[] = agentsList.filter((agent: Agent) =>
    agent.role === 'sub-agent'
  );

  // Filtrer les agents en fonction de la région et de la recherche
  const filteredRegionalAgents = regionalAgents.filter((agent: Agent) => {
    const matchesRegion =
      filterRegion === "all" ||
      ((agent.region || "").toLowerCase().trim() === filterRegion.toLowerCase().trim());
    const matchesSearch =
      searchQuery === "" ||
      (agent.username || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (agent.firstName || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (agent.lastName || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (agent.email || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (agent.matricule || "").toLowerCase().includes(searchQuery.toLowerCase());

    return matchesRegion && matchesSearch;
  });

  const filteredSectorAgents = sectorAgents.filter((agent: Agent) => {
    const matchesRegion =
      filterRegion === "all" ||
      ((agent.region || "").toLowerCase().trim() === filterRegion.toLowerCase().trim());
    const matchesSearch =
      searchQuery === "" ||
      (agent.username || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (agent.firstName || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (agent.lastName || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (agent.email || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (agent.matricule || "").toLowerCase().includes(searchQuery.toLowerCase());

    return matchesRegion && matchesSearch;
  });

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const regionalWindow = useVirtualTableWindow(filteredRegionalAgents, {
    rowHeight: 52,
    viewportHeight: 500,
    overscan: 12,
    threshold: 40,
    resetKey: `${deferredSearchQuery}|${filterRegion}|regional`,
  });
  const sectorWindow = useVirtualTableWindow(filteredSectorAgents, {
    rowHeight: 52,
    viewportHeight: 500,
    overscan: 12,
    threshold: 40,
    resetKey: `${deferredSearchQuery}|${filterRegion}|sector`,
  });

  // Obtenir la liste des régions uniques parmi les agents
  const uniqueRegionsSet = new Set<string>();
  agentsList.forEach((agent: Agent) => {
    if (agent.region) {
      uniqueRegionsSet.add(agent.region);
    }
  });
  const uniqueRegions = Array.from(uniqueRegionsSet) as string[];

  // Mutation pour supprimer définitivement un agent
  const deleteAgentMutation = useMutation({
    mutationFn: (id: number) =>
      apiRequest({
        url: `/api/users/${id}`,
        method: "DELETE"
      }),
    onSuccess: () => {
      toast({
        title: "Agent supprimé",
        description: "Le compte de l'agent a été supprimé définitivement.",
        variant: "default",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/users/agents"] });
      setShowDetails(false);
      setIsDeleteDialogOpen(false);
    },
    onError: () => {
      toast({
        title: "Erreur",
        description: "Une erreur est survenue lors de la suppression du compte.",
        variant: "destructive",
      });
      setIsDeleteDialogOpen(false);
    }
  });

  // Mutation pour activer/désactiver un agent
  const toggleAgentStatusMutation = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      apiRequest({
        url: `/api/users/${id}/${active ? 'activate' : 'suspend'}`,
        method: "PUT"
      }),
    onMutate: async ({ id, active }) => {
      // Mise à jour optimiste pour refléter immédiatement le changement dans la modal
      setSelectedAgent((prev) => {
        if (!prev || prev.id !== id) return prev;
        return {
          ...prev,
          isActive: active,
          isSuspended: active ? false : true,
        };
      });
    },
    onSuccess: () => {
      toast({
        title: "Statut mis à jour",
        description: "Le statut de l'agent a été mis à jour avec succès.",
        variant: "default",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/users/agents"] });
    },
    onError: (_err, variables) => {
      // Rollback simple sur la modal (on inverse ce qui a été fait en optimiste)
      setSelectedAgent((prev) => {
        if (!prev || prev.id !== variables.id) return prev;
        return {
          ...prev,
          isActive: !variables.active,
          isSuspended: variables.active ? true : false,
        };
      });
      toast({
        title: "Erreur",
        description: "Une erreur est survenue lors de la mise à jour du statut.",
        variant: "destructive",
      });
    }
  });

  const resetPasswordMutation = useMutation({
    mutationFn: async ({ id, password }: { id: number; password: string }) => {
      return apiRequest({
        url: `/api/users/${id}`,
        method: "PUT",
        data: { password },
      });
    },
    onSuccess: () => {
      toast({
        title: "Mot de passe mis à jour",
        description: "Le mot de passe a été réinitialisé avec succès.",
      });
      setIsResetPasswordDialogOpen(false);
      setNewPassword("");
      setConfirmPassword("");
      queryClient.invalidateQueries({ queryKey: ["/api/users/agents"] });
    },
    onError: () => {
      toast({
        title: "Erreur",
        description: "Échec de la réinitialisation du mot de passe.",
        variant: "destructive",
      });
    },
  });

  const getAgentRegionName = (regionCode: string) => {
    const region = regionEnum.find((r: { value: string; label: string }) => r.value === regionCode);
    return region ? region.label : regionCode;
  };

  const viewAgentDetails = (agent: Agent) => {
    setSelectedAgent(agent);
    setShowDetails(true);
    setDetailsEditMode(false);
    setDetailsUsername(agent.username || "");
    setDetailsEmail(agent.email || "");
    setDetailsPhone(agent.phone || "");
    setDetailsFirstName(agent.firstName || "");
    setDetailsLastName(agent.lastName || "");
    setDetailsMatricule(agent.matricule || "");
    setDetailsRegion(agent.region && agent.region !== '-' ? agent.region : "");
    setDetailsDepartement(
      agent.role === 'agent'
        ? ""
        : (agent.departement && agent.departement !== '-' ? agent.departement : "")
    );
  };

  const updateDetailsMutation = useMutation({
    mutationFn: async (payload: { id: number; data: Record<string, any> }) => {
      return apiRequest({
        url: `/api/users/${payload.id}`,
        method: "PUT",
        data: payload.data,
      });
    },
    onSuccess: () => {
      toast({
        title: "Succès",
        description: "Les informations de l'agent ont été mises à jour.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/users/agents"] });
      setDetailsEditMode(false);
    },
    onError: (e: any) => {
      toast({
        title: "Erreur",
        description: String(e?.message || "Mise à jour impossible"),
        variant: "destructive",
      });
    },
  });

  const openResetPasswordDialog = () => {
    setNewPassword("");
    setConfirmPassword("");
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setIsResetPasswordDialogOpen(true);
  };

  const confirmResetPassword = () => {
    if (!selectedAgent) return;
    if (!newPassword || newPassword.length < 6) {
      toast({
        title: "Mot de passe invalide",
        description: "Le mot de passe doit contenir au moins 6 caractères.",
        variant: "destructive",
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({
        title: "Confirmation incorrecte",
        description: "Les deux mots de passe ne correspondent pas.",
        variant: "destructive",
      });
      return;
    }
    resetPasswordMutation.mutate({ id: selectedAgent.id, password: newPassword });
  };

  const refreshAgents = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/users/agents"] });
  };

  if (isLoading) {
    return (
      <div className="flex-1 p-8 flex items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-green-600"></div>
      </div>
    );
  }

  return (
    <div className="scodi-table-page main-content-area">
      <div className="shrink-0 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="inline-flex items-center px-2 py-0.5 rounded font-medium bg-green-100 text-green-800">
            Gestion des Agents
          </span>
          <span>• Régionaux: {filteredRegionalAgents.length}</span>
          <span>• Secteur: {filteredSectorAgents.length}</span>
        </div>
        <Button className="bg-black hover:bg-black/90 text-white whitespace-nowrap shrink-0 w-full sm:w-auto" onClick={() => setShowAddForm(true)}>
          <UserPlus className="h-4 w-4 mr-2 shrink-0" />
          Ajouter un Agent
        </Button>
      </div>

      <Tabs defaultValue="agents" className="scodi-table-tabs gap-3">
        <TabsList className="shrink-0 grid w-full sm:w-auto sm:inline-grid grid-cols-2 bg-slate-200/70 p-1 rounded-xl">
          <TabsTrigger value="agents" className="rounded-lg data-[state=active]:bg-white data-[state=active]:shadow-2xs">
            Agents Régionaux ({filteredRegionalAgents.length})
          </TabsTrigger>
          <TabsTrigger value="subagents" className="rounded-lg data-[state=active]:bg-white data-[state=active]:shadow-2xs">
            Agents Secteur ({filteredSectorAgents.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="agents" className="scodi-table-tab-panel gap-3 mt-0">
          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center gap-3 bg-white p-3 rounded-lg border border-slate-200/80 shadow-2xs">
            <div className="w-full sm:w-1/3">
              <Input
                placeholder="Rechercher (nom, email, matricule, région)"
                className="bg-white h-9 text-sm"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <div className="w-full sm:w-1/3">
              <Select value={filterRegion} onValueChange={setFilterRegion}>
                <SelectTrigger className="bg-white h-9 text-sm">
                  <SelectValue placeholder="Filtrer par région" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Toutes les régions</SelectItem>
                  {regionEnum.map((r: { value: string; label: string }) => (
                    <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-full sm:w-1/3 flex justify-end space-x-2">
              {showExportCsv && (
                <Button
                  variant="outline"
                  size="sm"
                  className="whitespace-nowrap shrink-0"
                  disabled={!canExportCsv}
                  title={!canExportCsv ? "Export désactivé par l'administrateur" : undefined}
                  onClick={() =>
                    guardExportCsv(() => {
                      const header = ["Nom d'utilisateur", "Nom", "Prénom", "Région", "Matricule", "Téléphone", "Email", "Statut"];
                      const rows = filteredRegionalAgents.map((a) => [
                        a.username || "",
                        a.lastName || "",
                        a.firstName || "",
                        a.region || "",
                        a.matricule || "",
                        a.phone || "",
                        a.email || "",
                        a.isSuspended ? "Suspendu" : "Actif",
                      ]);
                      exportArrayToCsv("agents_regionaux.csv", header, rows);
                    })
                  }
                >
                  <FileDown className="h-4 w-4 mr-2 shrink-0" />
                  Exporter
                </Button>
              )}
            </div>
          </div>

          <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 shadow-2xs">
          <div
            ref={regionalWindow.scrollRef}
            onScroll={regionalWindow.onScroll}
            className="scodi-table-scroll"
          >
                <table className="w-full min-w-[780px] table-fixed text-sm divide-y divide-gray-200">
                  <colgroup>
                    <col className="w-[21%]" />
                    <col className="w-[15%]" />
                    <col className="w-[15%] hidden sm:table-column" />
                    <col className="w-[16%]" />
                    <col className="w-[13%] hidden md:table-column" />
                    <col className="w-[10%]" />
                    <col className="w-[70px]" />
                  </colgroup>
                  <thead className="bg-slate-50 sticky top-0 z-10 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3 text-left font-medium truncate">Nom d&apos;utilisateur</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Nom</th>
                      <th className="px-4 py-3 text-left font-medium truncate hidden sm:table-cell">Prénom</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Région</th>
                      <th className="px-4 py-3 text-left font-medium truncate hidden md:table-cell">Matricule</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Statut</th>
                      <th className="px-4 py-3 text-right font-medium truncate">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {filteredRegionalAgents.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="text-center py-6 text-muted-foreground">
                          Aucun agent régional trouvé
                        </td>
                      </tr>
                    ) : (
                      <>
                        {regionalWindow.topSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={7} className="p-0 border-0" style={{ height: regionalWindow.topSpacerHeight }} />
                          </tr>
                        )}
                        {regionalWindow.visibleItems.map((agent) => (
                          <tr key={agent.id} className="h-[52px] hover:bg-slate-50/70">
                            <td className="px-4 py-2 font-medium">
                              <div className="flex items-center gap-2 min-w-0">
                                <Avatar className="h-8 w-8 shrink-0">
                                  <AvatarFallback className="bg-green-600 text-white">
                                    <User className="h-4 w-4" />
                                  </AvatarFallback>
                                </Avatar>
                                <span className="truncate" title={agent.username}>{agent.username}</span>
                              </div>
                            </td>
                            <td className="px-4 py-2 truncate">{agent.lastName || "Non défini"}</td>
                            <td className="px-4 py-2 truncate hidden sm:table-cell">{agent.firstName || "Non défini"}</td>
                            <td className="px-4 py-2">
                              <div className="flex items-center min-w-0">
                                <MapPin className="mr-1 h-4 w-4 text-muted-foreground shrink-0" />
                                <span className="truncate">{agent.region ? agent.region.toUpperCase() : "NON DÉFINI"}</span>
                              </div>
                            </td>
                            <td className="px-4 py-2 truncate hidden md:table-cell">{agent.matricule || "Non défini"}</td>
                            <td className="px-4 py-2 whitespace-nowrap">
                              <Badge variant={agent.isActive ? "default" : "destructive"}>
                                {agent.isActive ? "Actif" : "Inactif"}
                              </Badge>
                            </td>
                            <td className="px-4 py-2 text-right">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 w-8 p-0 rounded-lg border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                                onClick={() => viewAgentDetails(agent)}
                                title="Gérer cet agent"
                                aria-label="Gérer cet agent"
                              >
                                <Settings2 className="h-4 w-4" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                        {regionalWindow.bottomSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={7} className="p-0 border-0" style={{ height: regionalWindow.bottomSpacerHeight }} />
                          </tr>
                        )}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="shrink-0 px-4 py-2 flex items-center justify-between gap-2 text-xs text-muted-foreground bg-slate-50 border-t border-slate-200/80">
                <span>Total : <strong className="text-slate-900">{filteredRegionalAgents.length}</strong> agent(s) régional(aux)</span>
                <span className="text-[11px] text-slate-400">Liste continue</span>
              </div>
          </div>
        </TabsContent>

        <TabsContent value="subagents" className="scodi-table-tab-panel gap-3 mt-0">
          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center gap-3 bg-white p-3 rounded-lg border border-slate-200/80 shadow-2xs">
            <div className="w-full sm:w-1/3">
              <Input
                placeholder="Rechercher un agent de secteur..."
                className="bg-white h-9 text-sm"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <div className="w-full sm:w-1/3">
              <Select value={filterRegion} onValueChange={setFilterRegion}>
                <SelectTrigger className="bg-white h-9 text-sm">
                  <SelectValue placeholder="Filtrer par région" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Toutes les régions</SelectItem>
                  {regionEnum.map((r: { value: string; label: string }) => (
                    <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-full sm:w-1/3 flex justify-end space-x-2">
              {showExportCsv && (
                <Button
                  variant="outline"
                  size="sm"
                  className="whitespace-nowrap shrink-0"
                  disabled={!canExportCsv}
                  title={!canExportCsv ? "Export désactivé par l'administrateur" : undefined}
                  onClick={() =>
                    guardExportCsv(() => {
                      const header = ["Nom d'utilisateur", "Nom", "Prénom", "Région", "Secteur", "Matricule", "Téléphone", "Email", "Statut"];
                      const rows = filteredSectorAgents.map((a) => [
                        a.username || "",
                        a.lastName || "",
                        a.firstName || "",
                        a.region || "",
                        a.departement || a.zone || "",
                        a.matricule || "",
                        a.phone || "",
                        a.email || "",
                        a.isSuspended ? "Suspendu" : "Actif",
                      ]);
                      exportArrayToCsv("agents_secteur.csv", header, rows);
                    })
                  }
                >
                  <FileDown className="h-4 w-4 mr-2 shrink-0" />
                  Exporter
                </Button>
              )}
            </div>
          </div>

          <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 shadow-2xs">
          <div
            ref={sectorWindow.scrollRef}
            onScroll={sectorWindow.onScroll}
            className="scodi-table-scroll"
          >
                <table className="w-full min-w-[820px] table-fixed text-sm divide-y divide-gray-200">
                  <colgroup>
                    <col className="w-[19%]" />
                    <col className="w-[13%]" />
                    <col className="w-[13%] hidden sm:table-column" />
                    <col className="w-[14%]" />
                    <col className="w-[14%]" />
                    <col className="w-[11%] hidden md:table-column" />
                    <col className="w-[9%]" />
                    <col className="w-[68px]" />
                  </colgroup>
                  <thead className="bg-slate-50 sticky top-0 z-10 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3 text-left font-medium truncate">Nom d&apos;utilisateur</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Nom</th>
                      <th className="px-4 py-3 text-left font-medium truncate hidden sm:table-cell">Prénom</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Région</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Secteur</th>
                      <th className="px-4 py-3 text-left font-medium truncate hidden md:table-cell">Matricule</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Statut</th>
                      <th className="px-4 py-3 text-right font-medium truncate">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {filteredSectorAgents.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="text-center py-6 text-muted-foreground">
                          Aucun agent de secteur trouvé
                        </td>
                      </tr>
                    ) : (
                      <>
                        {sectorWindow.topSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={8} className="p-0 border-0" style={{ height: sectorWindow.topSpacerHeight }} />
                          </tr>
                        )}
                        {sectorWindow.visibleItems.map((agent) => (
                          <tr key={agent.id} className="h-[52px] hover:bg-slate-50/70">
                            <td className="px-4 py-2 font-medium">
                              <div className="flex items-center gap-2 min-w-0">
                                <Avatar className="h-8 w-8 shrink-0">
                                  <AvatarFallback className="bg-green-600 text-white">
                                    <User className="h-4 w-4" />
                                  </AvatarFallback>
                                </Avatar>
                                <span className="truncate" title={agent.username}>{agent.username}</span>
                              </div>
                            </td>
                            <td className="px-4 py-2 truncate">{agent.lastName || "Non défini"}</td>
                            <td className="px-4 py-2 truncate hidden sm:table-cell">{agent.firstName || "Non défini"}</td>
                            <td className="px-4 py-2">
                              <div className="flex items-center min-w-0">
                                <MapPin className="mr-1 h-4 w-4 text-muted-foreground shrink-0" />
                                <span className="truncate">{agent.region ? agent.region.toUpperCase() : "NON DÉFINI"}</span>
                              </div>
                            </td>
                            <td className="px-4 py-2 truncate">{agent.departement || "Non défini"}</td>
                            <td className="px-4 py-2 truncate hidden md:table-cell">{agent.matricule || "Non défini"}</td>
                            <td className="px-4 py-2 whitespace-nowrap">
                              <Badge variant={agent.isActive ? "default" : "destructive"}>
                                {agent.isActive ? "Actif" : "Inactif"}
                              </Badge>
                            </td>
                            <td className="px-4 py-2 text-right">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 w-8 p-0 rounded-lg border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                                onClick={() => viewAgentDetails(agent)}
                                title="Gérer cet agent"
                                aria-label="Gérer cet agent"
                              >
                                <Settings2 className="h-4 w-4" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                        {sectorWindow.bottomSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={8} className="p-0 border-0" style={{ height: sectorWindow.bottomSpacerHeight }} />
                          </tr>
                        )}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="shrink-0 px-4 py-2 flex items-center justify-between gap-2 text-xs text-muted-foreground bg-slate-50 border-t border-slate-200/80">
                <span>Total : <strong className="text-slate-900">{filteredSectorAgents.length}</strong> agent(s) de secteur</span>
                <span className="text-[11px] text-slate-400">Liste continue</span>
              </div>
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={showDetails} onOpenChange={setShowDetails}>
        <DialogContent className="w-[95vw] sm:max-w-xl max-h-[88dvh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>Détails de l'agent</DialogTitle>
            <DialogDescription>
              Informations complètes et gestion de l'agent
            </DialogDescription>
          </DialogHeader>

          {selectedAgent && (
            <Tabs defaultValue="info">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="info">Informations</TabsTrigger>
                <TabsTrigger value="activity">Activité</TabsTrigger>
                <TabsTrigger value="settings">Gestion</TabsTrigger>
              </TabsList>

              <TabsContent value="info" className="space-y-4">
                <div className="flex items-center justify-end gap-2">
                  <Button
                    variant={detailsEditMode ? "outline" : "default"}
                    onClick={() => setDetailsEditMode((v) => !v)}
                  >
                    {detailsEditMode ? "Annuler" : "Modifier"}
                  </Button>
                  {detailsEditMode && (
                    <Button
                      onClick={() => {
                        if (!selectedAgent) return;
                        const cleanRegion = detailsRegion.trim();
                        const cleanDept = detailsDepartement.trim();
                        updateDetailsMutation.mutate({
                          id: selectedAgent.id,
                          data: {
                            username: detailsUsername.trim(),
                            email: detailsEmail.trim(),
                            phone: detailsPhone.trim(),
                            firstName: detailsFirstName.trim(),
                            lastName: detailsLastName.trim(),
                            matricule: detailsMatricule.trim(),
                            region: cleanRegion && cleanRegion !== '-' ? cleanRegion : undefined,
                            ...(selectedAgent.role === 'sub-agent'
                              ? { departement: cleanDept && cleanDept !== '-' ? cleanDept : null }
                              : {}),
                          },
                        });
                      }}
                      disabled={updateDetailsMutation.isPending}
                    >
                      {updateDetailsMutation.isPending ? "En cours..." : "Enregistrer"}
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Nom d'utilisateur</h3>
                    {detailsEditMode ? (
                      <Input value={detailsUsername} onChange={(e) => setDetailsUsername(e.target.value)} />
                    ) : (
                      <p className="mt-1">{selectedAgent.username}</p>
                    )}
                  </div>

                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Email</h3>
                    {detailsEditMode ? (
                      <Input value={detailsEmail} onChange={(e) => setDetailsEmail(e.target.value)} />
                    ) : (
                      <p className="mt-1">{selectedAgent.email}</p>
                    )}
                  </div>

                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Nom</h3>
                    {detailsEditMode ? (
                      <Input value={detailsLastName} onChange={(e) => setDetailsLastName(e.target.value)} />
                    ) : (
                      <p className="mt-1">{selectedAgent.lastName || "Non défini"}</p>
                    )}
                  </div>

                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Prénom</h3>
                    {detailsEditMode ? (
                      <Input value={detailsFirstName} onChange={(e) => setDetailsFirstName(e.target.value)} />
                    ) : (
                      <p className="mt-1">{selectedAgent.firstName || "Non défini"}</p>
                    )}
                  </div>

                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Téléphone</h3>
                    {detailsEditMode ? (
                      <Input value={detailsPhone} onChange={(e) => setDetailsPhone(e.target.value)} />
                    ) : (
                      <p className="mt-1">{selectedAgent.phone || "Non défini"}</p>
                    )}
                  </div>

                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Matricule</h3>
                    {detailsEditMode ? (
                      <Input value={detailsMatricule} onChange={(e) => setDetailsMatricule(e.target.value)} />
                    ) : (
                      <p className="mt-1">{selectedAgent.matricule || "Non défini"}</p>
                    )}
                  </div>

                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Grade</h3>
                    <p className="mt-1">{selectedAgent.grade || "Non défini"}</p>
                  </div>

                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Genre</h3>
                    <p className="mt-1">{selectedAgent.genre || "Non défini"}</p>
                  </div>

                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Région / Niveau</h3>
                    {detailsEditMode ? (
                      <Select value={detailsRegion} onValueChange={(val) => { setDetailsRegion(val); setDetailsDepartement(""); }}>
                        <SelectTrigger className="mt-1">
                          <SelectValue placeholder="Sélectionner une région" />
                        </SelectTrigger>
                        <SelectContent>
                          {regionEnum.map((r) => (
                            <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <p className="mt-1">{selectedAgent.region ? selectedAgent.region.toUpperCase() : "NON DÉFINI"}</p>
                    )}
                  </div>

                  {selectedAgent.role === 'sub-agent' && (
                    <div>
                      <h3 className="text-sm font-medium text-gray-500">Département / Secteur</h3>
                      {detailsEditMode ? (
                        <Select value={detailsDepartement} onValueChange={setDetailsDepartement} disabled={!detailsRegion}>
                          <SelectTrigger className="mt-1">
                            <SelectValue placeholder={!detailsRegion ? "Sélectionnez d'abord une région" : "Sélectionner un département"} />
                          </SelectTrigger>
                          <SelectContent>
                            {(departmentsByRegion[detailsRegion as keyof typeof departmentsByRegion] || []).map((d) => (
                              <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <p className="mt-1">{selectedAgent.departement || "Non défini"}</p>
                      )}
                    </div>
                  )}

                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Lieu de service</h3>
                    <p className="mt-1">
                      {selectedAgent.role === 'agent'
                        ? (() => {
                          const label = getAgentRegionName(selectedAgent.region || "");
                          return label ? `IREF/${label}` : 'IREF';
                        })()
                        : (selectedAgent.serviceLocation || "Non défini")}
                    </p>
                  </div>

                  <div>
                    <h3 className="text-sm font-medium text-gray-500">Statut</h3>
                    <p className="mt-1">
                      <Badge variant={selectedAgent.isActive ? "default" : "destructive"}>
                        {selectedAgent.isActive ? "Actif" : "Inactif"}
                      </Badge>
                    </p>
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="activity">
                <div className="space-y-4">
                  <div className="rounded-md bg-muted p-4">
                    <div className="flex items-center">
                      <UserCog className="h-6 w-6 mr-2 text-muted-foreground" />
                      <div>
                        <h3 className="font-medium">Statistiques d'activité</h3>
                        <p className="text-sm text-muted-foreground mt-1">
                          Cette fonctionnalité sera disponible prochainement
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="settings">
                <div className="space-y-4">
                  <div className="flex items-center justify-between rounded-md bg-muted p-4">
                    <div className="flex items-center">
                      {selectedAgent.isActive ? (
                        <AlertTriangle className="h-6 w-6 mr-2 text-amber-500" />
                      ) : (
                        <Check className="h-6 w-6 mr-2 text-green-500" />
                      )}
                      <div>
                        <h3 className="font-medium">
                          {selectedAgent.isActive ? "Désactiver" : "Activer"} le compte
                        </h3>
                        <p className="text-sm text-muted-foreground mt-1">
                          {selectedAgent.isActive
                            ? "L'agent ne pourra plus se connecter à la plateforme"
                            : "L'agent pourra à nouveau se connecter à la plateforme"}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant={selectedAgent.isActive ? "destructive" : "outline"}
                      onClick={() => toggleAgentStatusMutation.mutate({
                        id: selectedAgent.id,
                        active: !selectedAgent.isActive
                      })}
                      disabled={toggleAgentStatusMutation.isPending}
                    >
                      {toggleAgentStatusMutation.isPending
                        ? "En cours..."
                        : selectedAgent.isActive ? "Désactiver" : "Activer"}
                    </Button>
                  </div>

                  <div className="rounded-md bg-muted p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="font-medium">Réinitialiser le mot de passe</h3>
                        <p className="text-sm text-muted-foreground mt-1">
                          Définir un nouveau mot de passe
                        </p>
                      </div>
                      <Button variant="outline" onClick={openResetPasswordDialog}>
                        Réinitialiser
                      </Button>
                    </div>
                  </div>

                  <div className="rounded-md bg-red-50 p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="font-medium text-red-600">Supprimer définitivement</h3>
                        <p className="text-sm text-red-500 mt-1">
                          Cette action est irréversible et supprimera toutes les données de l'agent
                        </p>
                      </div>
                      <Button
                        variant="destructive"
                        onClick={() => setIsDeleteDialogOpen(true)}
                      >
                        Supprimer
                      </Button>
                    </div>
                  </div>
                </div>
              </TabsContent>
            </Tabs>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDetails(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer définitivement l'agent</AlertDialogTitle>
            <AlertDialogDescription>
              Êtes-vous sûr de vouloir supprimer définitivement le compte de {selectedAgent?.firstName} {selectedAgent?.lastName} ({selectedAgent?.username}) ? Cette action est irréversible et supprimera toutes les données associées à cet agent.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => selectedAgent && deleteAgentMutation.mutate(selectedAgent.id)}
              className="bg-red-600 hover:bg-red-700 text-white"
              disabled={deleteAgentMutation.isPending}
            >
              {deleteAgentMutation.isPending ? "Suppression en cours..." : "Supprimer définitivement"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={isResetPasswordDialogOpen} onOpenChange={setIsResetPasswordDialogOpen}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>Réinitialiser le mot de passe</DialogTitle>
            <DialogDescription>
              Définir un nouveau mot de passe pour {selectedAgent?.firstName} {selectedAgent?.lastName} ({selectedAgent?.username}).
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
            <Button onClick={confirmResetPassword} disabled={resetPasswordMutation.isPending}>
              {resetPasswordMutation.isPending ? "En cours..." : "Mettre à jour"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AddAgentForm open={showAddForm} onClose={() => setShowAddForm(false)} />

      </div>
  );
}
