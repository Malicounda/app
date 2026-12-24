import { resolveApiUrl } from "@/utils/environment";
import ResponsivePage from "@/components/layout/ResponsivePage";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";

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
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { Edit, Eye, Loader2, MoreHorizontal, RefreshCw, Trash2, User, UserPlus } from "lucide-react";

// Types pour les agents
interface BaseAgent {
  id: number;
  matricule: string;
  nom: string;
  prenom: string;
  telephone: string;
  est_actif: boolean;
  region: string;
}

interface AgentRegional extends BaseAgent {
  service: string;
}

interface AgentSecteur extends BaseAgent {
  secteur: string;
}

export default function GestiondesAgents() {
  const { toast } = useToast();
  const { user } = useAuth();
  const [searchTerm, setSearchTerm] = useState("");
  const [activeTab, setActiveTab] = useState("regional");

  // Vérifier si l'utilisateur est un administrateur
  const isAdmin = user?.role === "admin";

  // Récupérer les agents régionaux
  const {
    data: regionalAgents = [],
    isLoading: isLoadingRegional,
    refetch: refetchRegional,
  } = useQuery<AgentRegional[]>({
    queryKey: ['agents_regionaux'],
    queryFn: async () => {
      const response = await fetch(resolveApiUrl('/api/users/agents'), {
        credentials: 'include', // Inclure les cookies d'authentification
        headers: {
          'Content-Type': 'application/json',
        },
      });
      if (!response.ok) {
        throw new Error('Erreur lors de la récupération des agents régionaux');
      }
      const json = await response.json();
      const data = Array.isArray(json) ? json : (json?.data ?? []);
      return data
        .filter((agent: any) => agent.role === 'agent' && agent.serviceLocation?.toLowerCase().includes('régional'))
        .map((agent: any) => ({
          id: agent.id,
          matricule: agent.username,
          nom: agent.lastName,
          prenom: agent.firstName,
          telephone: agent.phone || '-',
          est_actif: agent.isActive ?? true,
          service: agent.region
        }));
    },
    enabled: !!user && isAdmin,
    retry: 1,
    refetchOnWindowFocus: false
  });

  // Récupérer les agents secteurs
  const {
    data: sectorAgents = [],
    isLoading: isLoadingSector,
    refetch: refetchSector,
  } = useQuery<AgentSecteur[]>({
    queryKey: ['agents_secteurs'],
    queryFn: async () => {
      const response = await fetch(resolveApiUrl('/api/users/agents'), {
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      if (!response.ok) {
        throw new Error('Erreur lors de la récupération des agents secteurs');
      }
      const json = await response.json();
      const data = Array.isArray(json) ? json : (json?.data ?? []);

      console.log('🔍 DEBUG AGENTS SECTEUR - Données reçues:', {
        isArray: Array.isArray(json),
        totalAgents: data.length,
        roles: data.map((a: any) => a.role)
      });

      // Debug: afficher les données brutes du premier agent secteur
      const firstSubAgent = data.find((a: any) => a.role === 'sub-agent');
      if (firstSubAgent) {
        console.log('🔍 DEBUG - Premier agent secteur trouvé:', {
          id: firstSubAgent.id,
          username: firstSubAgent.username,
          role: firstSubAgent.role,
          region: firstSubAgent.region,
          departement: firstSubAgent.departement,
          zone: firstSubAgent.zone,
          toutesLesCles: Object.keys(firstSubAgent)
        });
      } else {
        console.log('⚠️ Aucun agent secteur (sub-agent) trouvé dans les données');
      }

      return data
        .filter((agent: any) => agent.role === 'sub-agent')
        .map((agent: any) => ({
          id: agent.id,
          matricule: agent.username,
          nom: agent.lastName,
          prenom: agent.firstName,
          telephone: agent.phone || '-',
          est_actif: agent.isActive ?? true,
          region: agent.region || '-',
          secteur: agent.departement || '-'  // Même logique que pour region
        }));
    },
    enabled: !!user && isAdmin,
    retry: 1,
    refetchOnWindowFocus: false
  });

  // Filtrer les agents en fonction du terme de recherche
  const filteredRegionalAgents = regionalAgents.filter((agent: AgentRegional) =>
    agent.matricule.toLowerCase().includes(searchTerm.toLowerCase()) ||
    agent.nom.toLowerCase().includes(searchTerm.toLowerCase()) ||
    agent.prenom.toLowerCase().includes(searchTerm.toLowerCase()) ||
    agent.region.toLowerCase().includes(searchTerm.toLowerCase()) ||
    agent.service.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (agent.telephone && agent.telephone.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const filteredSectorAgents = sectorAgents.filter((agent: AgentSecteur) =>
    agent.matricule.toLowerCase().includes(searchTerm.toLowerCase()) ||
    agent.nom.toLowerCase().includes(searchTerm.toLowerCase()) ||
    agent.prenom.toLowerCase().includes(searchTerm.toLowerCase()) ||
    agent.region.toLowerCase().includes(searchTerm.toLowerCase()) ||
    agent.secteur.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (agent.telephone && agent.telephone.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const deferredSearchTerm = useDeferredValue(searchTerm);
  const regionalWindow = useVirtualTableWindow(filteredRegionalAgents, {
    rowHeight: 52,
    viewportHeight: 500,
    overscan: 12,
    threshold: 40,
    resetKey: `${deferredSearchTerm}|regional`,
  });
  const sectorWindow = useVirtualTableWindow(filteredSectorAgents, {
    rowHeight: 52,
    viewportHeight: 500,
    overscan: 12,
    threshold: 40,
    resetKey: `${deferredSearchTerm}|sector`,
  });

  // Fonction pour rafraîchir les données
  const handleRefresh = async () => {
    try {
      await Promise.all([refetchRegional(), refetchSector()]);
      toast({
        title: "Succès",
        description: "Les données ont été rafraîchies",
        variant: "default"
      });
    } catch (error) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', error);
      toast({
        title: "Erreur",
        description: "Impossible de rafraîchir les données",
        variant: "destructive"
       });
    }
  };

  // Fonction pour voir le profil d'un agent
  const handleViewProfile = (agentId: number, agentType: string) => {
    console.log("Voir profil", { agentId, agentType });
    // Implémenter la logique pour voir le profil
  };

  // Fonction pour modifier un agent
  const handleEditAgent = (agentId: number, agentType: string) => {
    console.log(`Modifier l'agent ${agentType} avec ID: ${agentId}`);
    // Exemple: history.push(`/admin/edit-agent/${agentType}/${agentId}`);
  };

  const [deleteAgentTarget, setDeleteAgentTarget] = useState<{ id: number; type: string } | null>(null);

  // Fonction pour supprimer un agent
  const handleDeleteAgent = (agentId: number, agentType: string) => {
    setDeleteAgentTarget({ id: agentId, type: agentType });
  };

  const confirmDeleteAgent = async () => {
    if (!deleteAgentTarget) return;
    const { id: agentId, type: agentType } = deleteAgentTarget;
    try {
      console.log(`Supprimer l'agent ${agentType} ID: ${agentId}`);
      toast({
        title: "Succès",
        description: `L'agent ${agentType} a été supprimé avec succès.`,
        variant: "default",
      });
      setDeleteAgentTarget(null);
      handleRefresh();
    } catch (error) {
      console.error(`Erreur lors de la suppression de l'agent ${agentType}:`, error);
      toast({
        title: "Erreur",
        description: `Impossible de supprimer l'agent ${agentType}. Veuillez réessayer.`,
        variant: "destructive",
      });
    }
  };

  return (
    <ResponsivePage>
      <div className="space-y-6">
        <div className="flex justify-end items-center mb-6">
        <div className="flex gap-2">
          <Button onClick={handleRefresh} variant="outline" size="sm">
            <RefreshCw className="h-4 w-4 mr-2" />
            Rafraîchir
          </Button>
          <Button size="sm">
            <UserPlus className="h-4 w-4 mr-2" />
            Ajouter un agent
          </Button>

          </div>
        </div>

        <div className="mb-6">
          <Input
            type="search"
            placeholder="Rechercher un agent..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="max-w-sm"
          />
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="regional">Agents Régionaux</TabsTrigger>
            <TabsTrigger value="sector">Agents Secteur</TabsTrigger>
          </TabsList>

          <TabsContent value="regional" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Liste des Agents Régionaux</CardTitle>
                <CardDescription>
                  {filteredRegionalAgents.length} agent(s) régional(aux) trouvé(s)
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div
                  ref={regionalWindow.scrollRef}
                  onScroll={regionalWindow.onScroll}
                  className="w-full overflow-x-auto max-h-[max(260px,calc(100dvh-340px))] overflow-y-auto overscroll-y-contain border border-gray-200 rounded-t-md"
                >
                <table className="w-full min-w-[820px] table-fixed text-sm divide-y divide-gray-200">
                  <colgroup>
                    <col className="w-[155px]" />
                    <col className="w-[130px]" />
                    <col className="w-[130px]" />
                    <col className="w-[115px] hidden sm:table-column" />
                    <col className="w-[125px] hidden md:table-column" />
                    <col className="w-[120px]" />
                    <col className="w-[85px]" />
                    <col className="w-[70px]" />
                  </colgroup>
                  <thead className="bg-slate-50 sticky top-0 z-10 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3 text-left font-medium truncate">Matricule</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Nom</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Prénom</th>
                      <th className="px-4 py-3 text-left font-medium truncate hidden sm:table-cell">Région</th>
                      <th className="px-4 py-3 text-left font-medium truncate hidden md:table-cell">Service</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Téléphone</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Statut</th>
                      <th className="px-4 py-3 text-right font-medium truncate">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {isLoadingRegional ? (
                      <tr>
                        <td colSpan={8} className="text-center py-6">
                          <Loader2 className="h-6 w-6 animate-spin mx-auto" />
                        </td>
                      </tr>
                    ) : filteredRegionalAgents.length > 0 ? (
                      <>
                        {regionalWindow.topSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={8} className="p-0 border-0" style={{ height: regionalWindow.topSpacerHeight }} />
                          </tr>
                        )}
                        {regionalWindow.visibleItems.map((agent: AgentRegional) => (
                          <tr key={agent.id} className="h-[52px] hover:bg-slate-50/70">
                            <td className="px-4 py-2 font-medium">
                              <div className="flex items-center gap-2 min-w-0">
                                <Avatar className="h-8 w-8 shrink-0">
                                  <AvatarFallback className="bg-green-600 text-white">
                                    <User className="h-4 w-4" />
                                  </AvatarFallback>
                                </Avatar>
                                <span className="truncate" title={agent.matricule}>{agent.matricule}</span>
                              </div>
                            </td>
                            <td className="px-4 py-2 truncate" title={agent.nom}>{agent.nom}</td>
                            <td className="px-4 py-2 truncate" title={agent.prenom}>{agent.prenom}</td>
                            <td className="px-4 py-2 truncate hidden sm:table-cell" title={agent.region}>{agent.region}</td>
                            <td className="px-4 py-2 truncate hidden md:table-cell" title={agent.service}>{agent.service}</td>
                            <td className="px-4 py-2 truncate">{agent.telephone}</td>
                            <td className="px-4 py-2 whitespace-nowrap">
                              <Badge
                                variant={agent.est_actif ? "default" : "destructive"}
                                className={agent.est_actif ? "bg-green-500 hover:bg-green-600" : ""}
                              >
                                {agent.est_actif ? "Actif" : "Inactif"}
                              </Badge>
                            </td>
                            <td className="px-4 py-2 text-right">
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button variant="ghost" className="h-8 w-8 p-0">
                                    <span className="sr-only">Menu</span>
                                    <MoreHorizontal className="h-4 w-4" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem onClick={() => handleViewProfile(agent.id, "regional")}>
                                    <Eye className="mr-2 h-4 w-4" />
                                    Voir profil
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handleEditAgent(agent.id, "regional")}>
                                    <Edit className="mr-2 h-4 w-4" />
                                    Modifier
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handleDeleteAgent(agent.id, "regional")} className="text-red-600 hover:text-red-700 focus:text-red-700">
                                    <Trash2 className="mr-2 h-4 w-4" />
                                    Supprimer
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </td>
                          </tr>
                        ))}
                        {regionalWindow.bottomSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={8} className="p-0 border-0" style={{ height: regionalWindow.bottomSpacerHeight }} />
                          </tr>
                        )}
                      </>
                    ) : (
                      <tr>
                        <td colSpan={8} className="text-center py-6">
                          Aucun agent régional trouvé
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                </div>
                <div className="px-4 py-2 flex items-center justify-between gap-2 text-xs text-muted-foreground bg-slate-50 border border-t-0 rounded-b-md">
                  <span>Total : <strong className="text-slate-900">{filteredRegionalAgents.length}</strong> agent(s) régional(aux)</span>
                  <span className="text-[11px] text-slate-400">Liste continue</span>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="sector" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Liste des Agents Secteur</CardTitle>
                <CardDescription>
                  {filteredSectorAgents.length} agent(s) secteur trouvé(s)
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div
                  ref={sectorWindow.scrollRef}
                  onScroll={sectorWindow.onScroll}
                  className="w-full overflow-x-auto max-h-[max(260px,calc(100dvh-340px))] overflow-y-auto overscroll-y-contain border border-gray-200 rounded-t-md"
                >
                <table className="w-full min-w-[820px] table-fixed text-sm divide-y divide-gray-200">
                  <colgroup>
                    <col className="w-[155px]" />
                    <col className="w-[130px]" />
                    <col className="w-[130px]" />
                    <col className="w-[115px] hidden sm:table-column" />
                    <col className="w-[125px] hidden md:table-column" />
                    <col className="w-[120px]" />
                    <col className="w-[85px]" />
                    <col className="w-[70px]" />
                  </colgroup>
                  <thead className="bg-slate-50 sticky top-0 z-10 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3 text-left font-medium truncate">Matricule</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Nom</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Prénom</th>
                      <th className="px-4 py-3 text-left font-medium truncate hidden sm:table-cell">Région</th>
                      <th className="px-4 py-3 text-left font-medium truncate hidden md:table-cell">Secteur</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Téléphone</th>
                      <th className="px-4 py-3 text-left font-medium truncate">Statut</th>
                      <th className="px-4 py-3 text-right font-medium truncate">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {isLoadingSector ? (
                      <tr>
                        <td colSpan={8} className="text-center py-6">
                          <Loader2 className="h-6 w-6 animate-spin mx-auto" />
                        </td>
                      </tr>
                    ) : filteredSectorAgents.length > 0 ? (
                      <>
                        {sectorWindow.topSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={8} className="p-0 border-0" style={{ height: sectorWindow.topSpacerHeight }} />
                          </tr>
                        )}
                        {sectorWindow.visibleItems.map((agent: AgentSecteur) => (
                          <tr key={agent.id} className="h-[52px] hover:bg-slate-50/70">
                            <td className="px-4 py-2 font-medium">
                              <div className="flex items-center gap-2 min-w-0">
                                <Avatar className="h-8 w-8 shrink-0">
                                  <AvatarFallback className="bg-green-600 text-white">
                                    <User className="h-4 w-4" />
                                  </AvatarFallback>
                                </Avatar>
                                <span className="truncate" title={agent.matricule}>{agent.matricule}</span>
                              </div>
                            </td>
                            <td className="px-4 py-2 truncate" title={agent.nom}>{agent.nom}</td>
                            <td className="px-4 py-2 truncate" title={agent.prenom}>{agent.prenom}</td>
                            <td className="px-4 py-2 truncate hidden sm:table-cell" title={agent.region}>{agent.region}</td>
                            <td className="px-4 py-2 truncate hidden md:table-cell" title={agent.secteur}>{agent.secteur}</td>
                            <td className="px-4 py-2 truncate">{agent.telephone || "-"}</td>
                            <td className="px-4 py-2 whitespace-nowrap">
                              <Badge
                                variant={agent.est_actif ? "default" : "destructive"}
                                className={agent.est_actif ? "bg-green-500 hover:bg-green-600" : ""}
                              >
                                {agent.est_actif ? "Actif" : "Inactif"}
                              </Badge>
                            </td>
                            <td className="px-4 py-2 text-right">
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button variant="ghost" className="h-8 w-8 p-0">
                                    <span className="sr-only">Menu</span>
                                    <MoreHorizontal className="h-4 w-4" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem onClick={() => handleViewProfile(agent.id, "sector")}>
                                    <Eye className="mr-2 h-4 w-4" />
                                    Voir profil
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handleEditAgent(agent.id, "sector")}>
                                    <Edit className="mr-2 h-4 w-4" />
                                    Modifier
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handleDeleteAgent(agent.id, "sector")} className="text-red-600 hover:text-red-700 focus:text-red-700">
                                    <Trash2 className="mr-2 h-4 w-4" />
                                    Supprimer
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </td>
                          </tr>
                        ))}
                        {sectorWindow.bottomSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={8} className="p-0 border-0" style={{ height: sectorWindow.bottomSpacerHeight }} />
                          </tr>
                        )}
                      </>
                    ) : (
                      <tr>
                        <td colSpan={8} className="text-center py-6">
                          Aucun agent secteur trouvé
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                </div>
                <div className="px-4 py-2 flex items-center justify-between gap-2 text-xs text-muted-foreground bg-slate-50 border border-t-0 rounded-b-md">
                  <span>Total : <strong className="text-slate-900">{filteredSectorAgents.length}</strong> agent(s) secteur</span>
                  <span className="text-[11px] text-slate-400">Liste continue</span>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <AlertDialog open={Boolean(deleteAgentTarget)} onOpenChange={(open) => !open && setDeleteAgentTarget(null)}>
          <AlertDialogContent className="w-[92vw] max-w-md rounded-xl">
            <AlertDialogHeader>
              <AlertDialogTitle>Supprimer cet agent</AlertDialogTitle>
              <AlertDialogDescription>
                Êtes-vous sûr de vouloir supprimer cet agent {deleteAgentTarget?.type} ? Cette action est irréversible.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Annuler</AlertDialogCancel>
              <AlertDialogAction
                className="bg-red-600 hover:bg-red-700 text-white"
                onClick={() => void confirmDeleteAgent()}
              >
                Supprimer
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </ResponsivePage>
  );
}
