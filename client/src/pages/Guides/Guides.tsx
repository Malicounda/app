import { HuntingGuideForm } from "@/components/guides/HuntingGuideForm";
import { HuntersIcon } from "@/components/icons/CustomIcons";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IdBadge } from "@/components/ui/id-badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { HuntingGuide } from "@shared/schema";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
    Calendar,
    CheckCircle,
    Edit,
    FileBadge,
    History,
    Loader2,
    MoreHorizontal,
    Phone,
    Plus,
    Search,
    Trash2,
    Unlink,
    UserX
} from "lucide-react";
import { useDeferredValue, useState } from "react";

type GuideWithAssociationCounts = HuntingGuide & {
  username?: string;
  zone?: string | null;
  activeHuntersCount?: number;
  totalAssociationsCount?: number;
};

interface GuideHunterAssociationItem {
  id: number;
  guideId: number;
  hunterId: number;
  associatedAt: string;
  dissociatedAt?: string | null;
  createdAt?: string;
  isActive: boolean;
  hunter: {
    id: number;
    firstName: string;
    lastName: string;
    phone?: string | null;
    region?: string | null;
    departement?: string | null;
    nationality?: string | null;
    permitNumber?: string | null;
    permitType?: string | null;
    permitStatus?: string | null;
    idNumber?: string | null;
  };
}

function formatDateTimeFr(value?: string | null): string {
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

export default function GuidesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [showAddForm, setShowAddForm] = useState(false);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [editGuide, setEditGuide] = useState<GuideWithAssociationCounts | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [selectedGuideForHunters, setSelectedGuideForHunters] = useState<GuideWithAssociationCounts | null>(null);
  const [huntersModalTab, setHuntersModalTab] = useState<"active" | "history">("active");
  const [selectedHunterFilterId, setSelectedHunterFilterId] = useState<string>("all");
  const [confirmDissociateHunter, setConfirmDissociateHunter] = useState<{
    guideId: number;
    guideName: string;
    hunterId: number;
    hunterName: string;
    permitNumber?: string | null;
  } | null>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [processing, setProcessing] = useState<{[key: number]: boolean}>({});
  const [guideToDelete, setGuideToDelete] = useState<GuideWithAssociationCounts | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [activeTab, setActiveTab] = useState("all");

  // Récupération des guides de chasse
  const { data: guides = [], isLoading } = useQuery<GuideWithAssociationCounts[]>({
    queryKey: ["/api/guides"],
    enabled: !!user && ["admin", "agent", "sub-agent"].includes(user.role),
  });

  // Récupération des associations actives + historique pour le guide sélectionné
  const {
    data: guideHunterAssociations = [],
    isLoading: isLoadingAssociations,
  } = useQuery<GuideHunterAssociationItem[]>({
    queryKey: ["/api/guides", selectedGuideForHunters?.id, "hunters", "history"],
    queryFn: async () => {
      if (!selectedGuideForHunters) return [];
      const res = await apiRequest({
        url: `/api/guides/${selectedGuideForHunters.id}/hunters?includeHistory=true`,
        method: "GET",
      });
      return Array.isArray(res) ? res : [];
    },
    enabled: Boolean(selectedGuideForHunters?.id),
  });

  const activeAssociations = guideHunterAssociations.filter((a) => a.isActive);
  const visibleActiveAssociations =
    selectedHunterFilterId === "all"
      ? activeAssociations
      : activeAssociations.filter((a) => String(a.hunterId) === selectedHunterFilterId);

  const dissociateHunterMutation = useMutation({
    mutationFn: ({ guideId, hunterId }: { guideId: number; hunterId: number }) =>
      apiRequest({
        url: `/api/guides/${guideId}/hunters/${hunterId}`,
        method: "DELETE",
      }),
    onSuccess: (_data, variables) => {
      toast({
        title: "Chasseur dissocié",
        description: "L'association a été clôturée et conservée dans l'historique.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/guides"] });
      queryClient.invalidateQueries({
        queryKey: ["/api/guides", variables.guideId, "hunters", "history"],
      });
      setSelectedHunterFilterId("all");
      setConfirmDissociateHunter(null);
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de dissocier ce chasseur.",
        variant: "destructive",
      });
      setConfirmDissociateHunter(null);
    },
  });

  // Filtrer les guides en fonction du terme de recherche
  const filteredGuides = guides.filter((guide) => {
    const searchValue = searchTerm.toLowerCase();
    return (
      guide.firstName.toLowerCase().includes(searchValue) ||
      guide.lastName.toLowerCase().includes(searchValue) ||
      (guide.phone ?? "").includes(searchValue) ||
      (guide.departement && guide.departement.toLowerCase().includes(searchValue)) ||
      (guide.idNumber ?? "").includes(searchValue)
    );
  });

  const displayedGuides =
    activeTab === "active"
      ? filteredGuides.filter((g) => g.isActive)
      : activeTab === "inactive"
        ? filteredGuides.filter((g) => !g.isActive)
        : filteredGuides;

  const guidesWindow = useVirtualTableWindow(displayedGuides, {
    rowHeight: 54,
    viewportHeight: 520,
    overscan: 12,
    threshold: 40,
    resetKey: `${deferredSearchTerm}|${activeTab}`,
  });

  // Mutation pour supprimer définitivement un guide
  const deleteGuideMutation = useMutation({
    mutationFn: (id: number) =>
      apiRequest({
        url: `/api/guides/${id}`,
        method: "DELETE"
      }),
    onSuccess: () => {
      toast({
        title: "Guide supprimé",
        description: "Le guide de chasse a été supprimé définitivement.",
        variant: "default",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/guides"] });
      setShowDeleteDialog(false);
      setGuideToDelete(null);
    },
    onError: () => {
      toast({
        title: "Erreur",
        description: "Une erreur est survenue lors de la suppression du guide.",
        variant: "destructive",
      });
      setShowDeleteDialog(false);
    }
  });

  // Fonction pour changer le statut d'un guide
  const toggleGuideStatus = async (id: number, isActive: boolean) => {
    setProcessing(prev => ({ ...prev, [id]: true }));

    try {
      await apiRequest({
        url: `/api/guides/${id}/status`,
        method: "PATCH",
        data: { isActive: !isActive }
      });

      toast({
        title: `Guide ${!isActive ? "activé" : "désactivé"}`,
        description: `Le guide a été ${!isActive ? "activé" : "désactivé"} avec succès.`,
      });

      queryClient.invalidateQueries({ queryKey: ["/api/guides"] });
    } catch (error) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', error);
      toast({
        title: "Erreur",
        description: "Une erreur est survenue lors de la modification du statut.",
        variant: "destructive",
       });
    } finally {
      setProcessing(prev => ({ ...prev, [id]: false }));
    }
  };

  // Rendu du tableau virtualisé de guides (liste continue avec barre dédiée)
  const renderGuidesTable = (guides: GuideWithAssociationCounts[]) => {
    return (
      <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 shadow-2xs">
        <div
          ref={guidesWindow.scrollRef}
          onScroll={guidesWindow.onScroll}
          className="scodi-table-scroll"
        >
        <table className="w-full min-w-[860px] table-fixed text-sm divide-y divide-slate-200">
          <colgroup>
            <col className="w-[230px]" />
            <col className="w-[125px]" />
            <col className="w-[125px]" />
            <col className="w-[115px]" />
            <col className="w-[140px]" />
            <col className="w-[85px]" />
            <col className="w-[125px]" />
          </colgroup>
          <thead className="bg-slate-50 sticky top-0 z-10 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-3 py-3 text-left font-medium truncate">Nom</th>
              <th className="px-3 py-3 text-left font-medium truncate">Téléphone</th>
              <th className="px-3 py-3 text-left font-medium truncate">Département</th>
              <th className="px-3 py-3 text-left font-medium truncate">Région</th>
              <th className="px-3 py-3 text-left font-medium truncate">N° pièce d&apos;identité</th>
              <th className="px-3 py-3 text-left font-medium truncate">Statut</th>
              <th className="px-3 py-3 text-right font-medium truncate">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-slate-100">
            {guidesWindow.topSpacerHeight > 0 && (
              <tr aria-hidden="true" className="border-0">
                <td colSpan={7} className="p-0 border-0" style={{ height: guidesWindow.topSpacerHeight }} />
              </tr>
            )}
            {guidesWindow.visibleItems.map((guide) => {
              const activeCount = Number(guide.activeHuntersCount ?? 0);
              const totalCount = Number(guide.totalAssociationsCount ?? 0);
              const deptDisplay = guide.departement || guide.zone || "";
              return (
              <tr key={guide.id} className="h-[54px] hover:bg-slate-50/70">
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="shrink-0">
                      <IdBadge id={guide.id} type="guide" />
                    </div>
                    <span className="truncate" title={`${guide.lastName} ${guide.firstName}`}>
                      <span className="font-medium">{guide.lastName}</span> {guide.firstName}
                    </span>
                  </div>
                </td>
                <td className="px-3 py-2 truncate">{guide.phone}</td>
                <td className="px-3 py-2 truncate">{deptDisplay}</td>
                <td className="px-3 py-2 truncate">{guide.region}</td>
                <td className="px-3 py-2 truncate">{guide.idNumber}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <Badge
                    variant={guide.isActive ? "outline" : "destructive"}
                    className={guide.isActive ? "bg-green-50 text-green-700 hover:bg-green-50" : ""}
                  >
                    {guide.isActive ? "Actif" : "Inactif"}
                  </Badge>
                </td>
                <td className="px-3 py-2 text-right">
                  <div className="inline-flex items-center justify-end gap-1.5 flex-nowrap">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className={`h-8 gap-1.5 px-2.5 whitespace-nowrap shrink-0 ${
                        activeCount > 0
                          ? "bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300"
                          : totalCount > 0
                          ? "bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-300"
                          : "bg-white hover:bg-slate-50 text-slate-400 border-slate-200"
                      }`}
                      title={
                        activeCount > 0
                          ? `${activeCount} chasseur(s) associé(s) - Cliquer pour voir les détails et l'historique`
                          : totalCount > 0
                          ? `Aucun chasseur actif (${totalCount} dans l'historique) - Cliquer pour consulter`
                          : "Aucun chasseur associé"
                      }
                      onClick={() => {
                        setSelectedGuideForHunters(guide);
                        setHuntersModalTab(activeCount > 0 ? "active" : totalCount > 0 ? "history" : "active");
                        setSelectedHunterFilterId("all");
                      }}
                    >
                      <HuntersIcon
                        className={`h-4 w-4 shrink-0 ${
                          activeCount > 0 ? "text-amber-500" : "text-slate-400"
                        }`}
                      />
                      <span className="text-xs font-semibold tabular-nums">{activeCount}</span>
                    </Button>

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 w-8 p-0 text-slate-600 hover:text-slate-900"
                          aria-label="Actions du guide"
                          title="Actions"
                        >
                          {processing[guide.id] ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <MoreHorizontal className="h-4 w-4" />
                          )}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem
                          onClick={() => {
                            setEditGuide(guide);
                            setShowEditDialog(true);
                          }}
                          className="cursor-pointer"
                        >
                          <Edit className="mr-2 h-4 w-4 text-slate-600" />
                          Modifier
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => toggleGuideStatus(guide.id, guide.isActive)}
                          disabled={processing[guide.id]}
                          className="cursor-pointer"
                        >
                          {guide.isActive ? (
                            <>
                              <UserX className="mr-2 h-4 w-4 text-amber-600" />
                              Désactiver
                            </>
                          ) : (
                            <>
                              <CheckCircle className="mr-2 h-4 w-4 text-emerald-600" />
                              Activer
                            </>
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => {
                            setGuideToDelete(guide);
                            setShowDeleteDialog(true);
                          }}
                          className="cursor-pointer text-red-600 focus:text-red-600 focus:bg-red-50"
                        >
                          <Trash2 className="mr-2 h-4 w-4" />
                          Supprimer
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </td>
              </tr>
              );
            })}
            {guidesWindow.bottomSpacerHeight > 0 && (
              <tr aria-hidden="true" className="border-0">
                <td colSpan={7} className="p-0 border-0" style={{ height: guidesWindow.bottomSpacerHeight }} />
              </tr>
            )}
            {guides.length === 0 && (
              <tr>
                <td colSpan={7} className="h-24 text-center">
                  Aucun résultat trouvé
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
        {guides.length > 0 && (
          <div className="shrink-0 px-4 py-2.5 flex justify-between items-center text-xs text-muted-foreground bg-gray-50 border-t">
            <span>Total : <strong className="text-slate-900">{guides.length}</strong> guide(s)</span>
            <span className="text-[11px] text-slate-400">Liste continue</span>
          </div>
        )}
      </div>
    );
  };

  if (!user || !["admin", "agent", "sub-agent"].includes(user.role)) {
    return (
      <div className="flex-1 space-y-4 p-8 pt-6">
        <h2 className="text-3xl font-bold tracking-tight">Accès non autorisé</h2>
        <p>Vous n'avez pas les permissions nécessaires pour accéder à cette page.</p>
      </div>
    );
  }

  return (
    <div className="scodi-table-page">
      {/* Boîte de dialogue pour confirmer la suppression d'un guide */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer définitivement le guide</AlertDialogTitle>
            <AlertDialogDescription>
              Êtes-vous sûr de vouloir supprimer définitivement le guide {guideToDelete?.firstName} {guideToDelete?.lastName} ?
              Cette action est irréversible et supprimera toutes les données associées à ce guide.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => guideToDelete && deleteGuideMutation.mutate(guideToDelete.id)}
              className="bg-red-600 hover:bg-red-700 text-white"
              disabled={deleteGuideMutation.isPending}
            >
              {deleteGuideMutation.isPending ? "Suppression en cours..." : "Supprimer définitivement"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {showAddForm ? (
        <div className="flex-1 min-h-0 overflow-y-auto pb-4">
          <HuntingGuideForm onCancel={() => setShowAddForm(false)} />
        </div>
      ) : (
        <Tabs defaultValue="all" value={activeTab} onValueChange={setActiveTab} className="scodi-table-tabs gap-3">
          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="inline-flex items-center px-2 py-0.5 rounded font-medium bg-green-100 text-green-800">
                Guides de chasse
              </span>
              <span>• Résultats: {filteredGuides.length}</span>
            </div>
            <Button onClick={() => setShowAddForm(true)} className="whitespace-nowrap shrink-0 w-full sm:w-auto">
              <Plus className="mr-2 h-4 w-4 shrink-0" /> Ajouter un guide
            </Button>
          </div>

          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-lg border border-slate-200/80 shadow-2xs">
            <div className="relative w-full sm:max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input
                placeholder="Rechercher un guide (nom, téléphone, département, N° pièce)..."
                className="pl-9 bg-white h-9 text-sm w-full"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <TabsList className="w-full sm:w-auto bg-slate-100 p-1 rounded-lg">
              <TabsTrigger value="all" className="flex-1 sm:flex-initial text-xs">Tous</TabsTrigger>
              <TabsTrigger value="active" className="flex-1 sm:flex-initial text-xs">Actifs</TabsTrigger>
              <TabsTrigger value="inactive" className="flex-1 sm:flex-initial text-xs">Inactifs</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="all" className="scodi-table-tab-panel mt-0">
            {isLoading ? (
              <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 flex items-center justify-center py-10">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : filteredGuides.length > 0 ? (
              renderGuidesTable(filteredGuides)
            ) : (
              <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 flex flex-col items-center justify-center py-10 text-center">
                <p className="text-muted-foreground text-sm">Aucun guide de chasse trouvé</p>
              </div>
            )}
          </TabsContent>

          <TabsContent value="active" className="scodi-table-tab-panel mt-0">
            {isLoading ? (
              <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 flex items-center justify-center py-10">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : filteredGuides.filter(g => g.isActive).length > 0 ? (
              renderGuidesTable(filteredGuides.filter(g => g.isActive))
            ) : (
              <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 flex flex-col items-center justify-center py-10 text-center">
                <p className="text-muted-foreground text-sm">Aucun guide de chasse actif trouvé</p>
              </div>
            )}
          </TabsContent>

          <TabsContent value="inactive" className="scodi-table-tab-panel mt-0">
            {isLoading ? (
              <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 flex items-center justify-center py-10">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : filteredGuides.filter(g => !g.isActive).length > 0 ? (
              renderGuidesTable(filteredGuides.filter(g => !g.isActive))
            ) : (
              <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 flex flex-col items-center justify-center py-10 text-center">
                <p className="text-muted-foreground text-sm">Aucun guide de chasse inactif trouvé</p>
              </div>
            )}
          </TabsContent>
        </Tabs>
      )}

      {/* Dialogue des chasseurs associés et de l'historique d'association */}
      <Dialog
        open={Boolean(selectedGuideForHunters)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedGuideForHunters(null);
            setSelectedHunterFilterId("all");
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <span className="h-8 w-8 rounded-lg bg-amber-100 flex items-center justify-center shrink-0">
                <HuntersIcon className="h-4 w-4 text-amber-600" />
              </span>
              <span className="truncate">
                Chasseurs associés - {selectedGuideForHunters?.lastName} {selectedGuideForHunters?.firstName}
              </span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Consultez les chasseurs actuellement associés à ce guide, leur numéro de permis, l&apos;historique des associations ou dissociez un chasseur.
            </DialogDescription>
          </DialogHeader>

          {isLoadingAssociations ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-amber-600" />
            </div>
          ) : (
            <Tabs
              value={huntersModalTab}
              onValueChange={(v) => setHuntersModalTab(v as "active" | "history")}
              className="space-y-4"
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="active" className="gap-1.5 whitespace-nowrap">
                  <HuntersIcon className="h-4 w-4 text-amber-500 shrink-0" />
                  <span>Associés ({activeAssociations.length})</span>
                </TabsTrigger>
                <TabsTrigger value="history" className="gap-1.5 whitespace-nowrap">
                  <History className="h-4 w-4 shrink-0" />
                  <span>Historique ({guideHunterAssociations.length})</span>
                </TabsTrigger>
              </TabsList>

              <TabsContent value="active" className="space-y-3 mt-0">
                {activeAssociations.length > 1 && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-slate-600">
                      Sélectionner un chasseur associé
                    </label>
                    <Select value={selectedHunterFilterId} onValueChange={setSelectedHunterFilterId}>
                      <SelectTrigger className="w-full bg-white">
                        <SelectValue placeholder="Tous les chasseurs associés" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">
                          Tous les chasseurs associés ({activeAssociations.length})
                        </SelectItem>
                        {activeAssociations.map((assoc) => (
                          <SelectItem key={assoc.id} value={String(assoc.hunterId)}>
                            <div className="flex items-center gap-2">
                              <HuntersIcon className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                              <span>
                                {assoc.hunter.lastName} {assoc.hunter.firstName}
                                {assoc.hunter.permitNumber ? ` - Permis ${assoc.hunter.permitNumber}` : ""}
                              </span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {visibleActiveAssociations.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-sm text-slate-500">
                    Aucun chasseur actuellement associé à ce guide.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {visibleActiveAssociations.map((assoc) => {
                      const hunterFullName = `${assoc.hunter.lastName || ""} ${assoc.hunter.firstName || ""}`.trim();
                      return (
                        <div
                          key={assoc.id}
                          className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <div className="h-10 w-10 rounded-xl bg-amber-50 border border-amber-200/80 flex items-center justify-center shrink-0">
                              <HuntersIcon className="h-5 w-5 text-amber-500" />
                            </div>
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-slate-900 truncate">
                                  {hunterFullName}
                                </span>
                                <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[11px]">
                                  Actif
                                </Badge>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                                <span className="inline-flex items-center gap-1 font-medium text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200/70">
                                  <FileBadge className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                                  Permis : {assoc.hunter.permitNumber || "Non renseigné"}
                                </span>
                                {assoc.hunter.phone && (
                                  <span className="inline-flex items-center gap-1">
                                    <Phone className="h-3 w-3 text-slate-400 shrink-0" />
                                    {assoc.hunter.phone}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                                <Calendar className="h-3 w-3 text-slate-400 shrink-0" />
                                Associé le {formatDateTimeFr(assoc.associatedAt)}
                              </div>
                            </div>
                          </div>

                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 gap-1.5 whitespace-nowrap shrink-0 self-end sm:self-center"
                            onClick={() => {
                              if (!selectedGuideForHunters) return;
                              setConfirmDissociateHunter({
                                guideId: selectedGuideForHunters.id,
                                guideName: `${selectedGuideForHunters.lastName} ${selectedGuideForHunters.firstName}`.trim(),
                                hunterId: assoc.hunterId,
                                hunterName: hunterFullName,
                                permitNumber: assoc.hunter.permitNumber,
                              });
                            }}
                          >
                            <Unlink className="h-3.5 w-3.5 shrink-0" />
                            <span>Dissocier</span>
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="history" className="space-y-2.5 mt-0">
                {guideHunterAssociations.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-sm text-slate-500">
                    Aucun historique d&apos;association enregistré pour ce guide.
                  </div>
                ) : (
                  guideHunterAssociations.map((assoc) => {
                    const hunterFullName = `${assoc.hunter.lastName || ""} ${assoc.hunter.firstName || ""}`.trim();
                    return (
                      <div
                        key={assoc.id}
                        className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          assoc.isActive
                            ? "border-emerald-200 bg-emerald-50/30"
                            : "border-slate-200 bg-slate-50/60"
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div
                            className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${
                              assoc.isActive
                                ? "bg-amber-50 border border-amber-200"
                                : "bg-slate-100 border border-slate-200"
                            }`}
                          >
                            <HuntersIcon
                              className={`h-4 w-4 ${
                                assoc.isActive ? "text-amber-500" : "text-slate-400"
                              }`}
                            />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900 truncate">
                                {hunterFullName}
                              </span>
                              <Badge
                                variant="outline"
                                className={
                                  assoc.isActive
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200 text-[11px]"
                                    : "bg-slate-100 text-slate-600 border-slate-200 text-[11px]"
                                }
                              >
                                {assoc.isActive ? "En cours" : "Dissocié"}
                              </Badge>
                            </div>
                            <div className="text-xs text-slate-600">
                              Permis : <span className="font-medium text-slate-800">{assoc.hunter.permitNumber || "Non renseigné"}</span>
                            </div>
                            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                              <span>Associé le {formatDateTimeFr(assoc.associatedAt)}</span>
                              {!assoc.isActive && assoc.dissociatedAt && (
                                <span>Dissocié le {formatDateTimeFr(assoc.dissociatedAt)}</span>
                              )}
                            </div>
                          </div>
                        </div>

                        {assoc.isActive && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 gap-1.5 whitespace-nowrap shrink-0 self-end sm:self-center"
                            onClick={() => {
                              if (!selectedGuideForHunters) return;
                              setConfirmDissociateHunter({
                                guideId: selectedGuideForHunters.id,
                                guideName: `${selectedGuideForHunters.lastName} ${selectedGuideForHunters.firstName}`.trim(),
                                hunterId: assoc.hunterId,
                                hunterName: hunterFullName,
                                permitNumber: assoc.hunter.permitNumber,
                              });
                            }}
                          >
                            <Unlink className="h-3.5 w-3.5 shrink-0" />
                            <span>Dissocier</span>
                          </Button>
                        )}
                      </div>
                    );
                  })
                )}
              </TabsContent>
            </Tabs>
          )}
        </DialogContent>
      </Dialog>

      {/* Confirmation SCODI de dissociation chasseur-guide */}
      <AlertDialog
        open={Boolean(confirmDissociateHunter)}
        onOpenChange={(open) => {
          if (!open) setConfirmDissociateHunter(null);
        }}
      >
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmer la dissociation</AlertDialogTitle>
            <AlertDialogDescription>
              Voulez-vous dissocier le chasseur{" "}
              <span className="font-semibold text-slate-900">
                {confirmDissociateHunter?.hunterName}
              </span>
              {confirmDissociateHunter?.permitNumber
                ? ` (Permis ${confirmDissociateHunter.permitNumber})`
                : ""}{" "}
              du guide{" "}
              <span className="font-semibold text-slate-900">
                {confirmDissociateHunter?.guideName}
              </span>{" "}
              ? L&apos;association restera consultable dans l&apos;historique.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="whitespace-nowrap">Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmDissociateHunter) {
                  dissociateHunterMutation.mutate({
                    guideId: confirmDissociateHunter.guideId,
                    hunterId: confirmDissociateHunter.hunterId,
                  });
                }
              }}
              className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
              disabled={dissociateHunterMutation.isPending}
            >
              {dissociateHunterMutation.isPending ? "Dissociation..." : "Dissocier"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialogue d'édition d'un guide (réutilise le formulaire de création) */}
      {editGuide && (
        <Dialog open={showEditDialog} onOpenChange={setShowEditDialog}>
          <DialogContent className="sm:max-w-[720px] w-[95vw] max-h-[90vh] overflow-y-auto p-4">
            <DialogHeader>
              <DialogTitle>Modifier le guide</DialogTitle>
            </DialogHeader>
            <HuntingGuideForm
              mode="edit"
              initialValues={{
                id: editGuide.id,
                firstName: editGuide.lastName,
                lastName: editGuide.firstName,
                phone: editGuide.phone ?? "",
                // préférer 'zone' si déjà exposé par l'API, sinon 'departement'
                zone: (editGuide as any).zone || (editGuide as any).departement || "",
                departement: (editGuide as any).departement,
                region: editGuide.region ?? "",
                zoneId: (editGuide as any).zoneId ?? null,
                idNumber: editGuide.idNumber ?? undefined,
                photo: (editGuide as any).photo,
                username: (editGuide as any).username,
                isActive: editGuide.isActive,
              }}
              onSuccess={() => {
                setShowEditDialog(false);
                setEditGuide(null);
              }}
              onCancel={() => {
                setShowEditDialog(false);
                setEditGuide(null);
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
