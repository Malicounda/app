import { HuntingGuideForm } from "@/components/guides/HuntingGuideForm";
import ResponsivePage from "@/components/layout/ResponsivePage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { HuntingGuide } from "@shared/schema";
import { useQuery } from "@tanstack/react-query";
import {
    CheckCircle,
    CreditCard,
    Edit,
    Eye,
    Loader2,
    MapPin,
    MoreHorizontal,
    Phone,
    Plus,
    Search,
    User,
    UserX
} from "lucide-react";
import { useState } from "react";
// import MainLayout from "@/components/layout/MainLayout"; // Removed to prevent double layout

export default function RegionalGuidesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchTerm, setSearchTerm] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [editGuide, setEditGuide] = useState<(HuntingGuide & { username?: string }) | null>(null);
  const [processing, setProcessing] = useState<{[key: number]: boolean}>({});
  const [showViewDialog, setShowViewDialog] = useState(false);
  const [viewGuide, setViewGuide] = useState<HuntingGuide | null>(null);

  // Récupération des guides de chasse de la région de l'agent
  const { data: guides = [], isLoading } = useQuery<HuntingGuide[]>({
    queryKey: ["/api/guides"],
    enabled: user?.role === "agent" || user?.role === "sub-agent",
  });

  // Filtrer les guides en fonction du terme de recherche
  const filteredGuides = guides.filter((guide) => {
    // Afficher uniquement les guides de la même région que l'agent régional
    if (user?.region && guide.region !== user.region) {
      return false;
    }
    const searchValue = searchTerm.toLowerCase();
    return (
      guide.firstName.toLowerCase().includes(searchValue) ||
      guide.lastName.toLowerCase().includes(searchValue) ||
      (guide.phone ?? "").includes(searchValue) ||
      ((guide as any).departement && String((guide as any).departement).toLowerCase().includes(searchValue)) ||
      ((guide as any).zone && String((guide as any).zone).toLowerCase().includes(searchValue)) ||
      (guide.idNumber ?? "").includes(searchValue)
    );
  });

  // Visualiser les détails d'un guide (différé d'une frame après fermeture du DropdownMenu)
  const viewGuideDetails = (guide: HuntingGuide) => {
    setViewGuide(guide);
    requestAnimationFrame(() => {
      setShowViewDialog(true);
    });
  };

  const toggleGuideStatus = async (id: number, isActive: boolean) => {
    setProcessing(prev => ({ ...prev, [id]: true }));
    try {
      await apiRequest({ url: `/api/guides/${id}/status`, method: "PATCH", data: { isActive: !isActive } });
      toast({ title: `Guide ${!isActive ? "activé" : "désactivé"}`, description: `Le guide a été ${!isActive ? "activé" : "désactivé"} avec succès.` });
      queryClient.invalidateQueries({ queryKey: ["/api/guides"] });
    } catch (e:any) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      toast({ title: "Erreur", description: e?.body?.message || e?.message || "Impossible de modifier le statut", variant: "destructive"  });
    } finally {
      setProcessing(prev => ({ ...prev, [id]: false }));
    }
  };

  // Rendu du tableau de guides
  const renderGuidesTable = (guides: HuntingGuide[]) => {
    return (
      <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 shadow-2xs">
        <div className="scodi-table-scroll">
        <Table className="min-w-full text-sm">
          <TableHeader className="sticky top-0 z-10 bg-slate-50">
            <TableRow>
              <TableHead>Nom</TableHead>
              <TableHead>Téléphone</TableHead>
              <TableHead>Département</TableHead>
              <TableHead className="hidden md:table-cell">N° pièce d'identité</TableHead>
              <TableHead>Statut</TableHead>
              <TableHead>Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {guides.map((guide) => (
              <TableRow key={guide.id}>
                <TableCell>
                  <span className="font-medium">{guide.lastName}</span> {guide.firstName}
                </TableCell>
                <TableCell>
                  <div className="flex items-center">
                    <Phone className="h-4 w-4 mr-1 text-muted-foreground" />
                    {guide.phone}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center">
                    <MapPin className="h-4 w-4 mr-1 text-muted-foreground" />
                    {((guide as any).departement || (guide as any).zone) ?? ""}
                  </div>
                </TableCell>
                <TableCell className="hidden md:table-cell">{guide.idNumber}</TableCell>
                <TableCell>
                  <Badge
                    variant={guide.isActive ? "outline" : "destructive"}
                    className={guide.isActive ? "bg-green-50 text-green-700 hover:bg-green-50" : ""}
                  >
                    {guide.isActive ? "Actif" : "Inactif"}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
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
                      <DropdownMenuItem onClick={() => viewGuideDetails(guide)} className="cursor-pointer">
                        <Eye className="mr-2 h-4 w-4 text-slate-600" />
                        Détails
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => { setEditGuide(guide); setShowEditDialog(true); }}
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
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            ))}
            {guides.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center">
                  Aucun résultat trouvé
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        </div>
      </div>
    );
  };

  if (!user || (user.role !== "agent" && user.role !== "sub-agent")) {
    return (
      <div className="flex-1 space-y-4 p-8 pt-6">
        <h2 className="text-3xl font-bold tracking-tight">Accès non autorisé</h2>
        <p>Vous n'avez pas les permissions nécessaires pour accéder à cette page.</p>
      </div>
    );
  }

  return (
    <ResponsivePage fullHeight>
        <div className="scodi-table-page">
          {showAddForm && (
            <Dialog open={showAddForm} onOpenChange={setShowAddForm}>
              <DialogContent className="max-w-2xl w-[90vw] sm:w-full max-h-[90vh] overflow-y-auto p-0">
                <DialogHeader>
                  <DialogTitle>Ajouter un guide</DialogTitle>
                </DialogHeader>
                <HuntingGuideForm onSuccess={() => { setShowAddForm(false); }} onCancel={() => setShowAddForm(false)} />
              </DialogContent>
            </Dialog>
          )}

          <Tabs defaultValue="all" className="scodi-table-tabs gap-3">
            <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span className="inline-flex items-center px-2 py-0.5 rounded font-medium bg-green-100 text-green-800">
                  Guides de la région
                </span>
                <span>• Résultats: {filteredGuides.length}</span>
              </div>
              {!showAddForm && (
                <Button onClick={() => setShowAddForm(true)} className="whitespace-nowrap shrink-0 w-full sm:w-auto">
                  <Plus className="mr-2 h-4 w-4 shrink-0" /> Ajouter un guide
                </Button>
              )}
            </div>

            <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-lg border border-slate-200/80 shadow-2xs">
              <div className="relative w-full sm:max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  placeholder="Rechercher un guide..."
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
                  <p className="text-muted-foreground text-sm">Aucun guide de chasse trouvé dans votre région</p>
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
                  <p className="text-muted-foreground text-sm">Aucun guide de chasse actif trouvé dans votre région</p>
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
                  <p className="text-muted-foreground text-sm">Aucun guide de chasse inactif trouvé dans votre région</p>
                </div>
              )}
            </TabsContent>
          </Tabs>

      {editGuide && (
        <Dialog open={showEditDialog} onOpenChange={setShowEditDialog}>
          <DialogContent className="max-w-2xl w-[90vw] sm:w-full max-h-[90vh] overflow-y-auto p-0">
            <DialogHeader>
              <DialogTitle>Modifier le guide #{editGuide.id}</DialogTitle>
            </DialogHeader>
            <HuntingGuideForm
              mode="edit"
              initialValues={{
                id: editGuide.id,
                firstName: editGuide.firstName,
                lastName: editGuide.lastName,
                phone: editGuide.phone ?? "",
                zone: (editGuide as any).zone || (editGuide as any).departement || "",
                departement: (editGuide as any).departement,
                region: editGuide.region ?? "",
                zoneId: (editGuide as any).zoneId ?? null,
                idNumber: editGuide.idNumber ?? undefined,
                photo: (editGuide as any).photo,
                username: (editGuide as any).username,
                isActive: editGuide.isActive,
              }}
              onSuccess={() => { setShowEditDialog(false); setEditGuide(null); }}
              onCancel={() => { setShowEditDialog(false); setEditGuide(null); }}
            />
          </DialogContent>
        </Dialog>
      )}

      <Dialog
        open={showViewDialog}
        onOpenChange={(open) => {
          setShowViewDialog(open);
          if (!open) setViewGuide(null);
        }}
      >
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[min(88dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl">
          <DialogHeader className="shrink-0 px-5 py-4 border-b border-slate-200 bg-slate-50/80 text-left pr-5">
            <div className="flex items-start justify-between gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <User className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Détails du Guide
                  </p>
                  <DialogTitle className="text-base font-bold text-slate-900 leading-snug truncate">
                    {viewGuide ? `${viewGuide.lastName} ${viewGuide.firstName}` : "Guide de chasse"}
                  </DialogTitle>
                </div>
              </div>
              {viewGuide && (
                <Badge
                  variant={viewGuide.isActive ? "outline" : "destructive"}
                  className={`shrink-0 ${viewGuide.isActive ? "bg-emerald-50 text-emerald-700 border-emerald-200" : ""}`}
                >
                  {viewGuide.isActive ? "Actif" : "Inactif"}
                </Badge>
              )}
            </div>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
            {viewGuide ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-lg border border-slate-200/80 bg-slate-50/60 px-3 py-2.5 min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span>Téléphone</span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 break-words tabular-nums">
                    {viewGuide.phone || "-"}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200/80 bg-slate-50/60 px-3 py-2.5 min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    <CreditCard className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span>N° pièce d&apos;identité</span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 font-mono break-all">
                    {viewGuide.idNumber || "-"}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200/80 bg-slate-50/60 px-3 py-2.5 min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span>Région</span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 capitalize break-words">
                    {viewGuide.region || "-"}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200/80 bg-slate-50/60 px-3 py-2.5 min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span>Département</span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 capitalize break-words">
                    {((viewGuide as any).departement || (viewGuide as any).zone) || "-"}
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-6 text-center text-muted-foreground text-sm">Chargement...</div>
            )}
          </div>

          <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="whitespace-nowrap shrink-0"
              onClick={() => {
                setShowViewDialog(false);
                setViewGuide(null);
              }}
            >
              Fermer
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  </ResponsivePage>
);
}
