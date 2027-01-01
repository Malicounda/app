import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { isSectorSubRole } from "@/utils/navigation";
import { HuntingGuide } from "@shared/schema";
import { useQuery } from "@tanstack/react-query";
import {
    CreditCard,
    Loader2,
    MapPin,
    Phone,
    Search,
    Settings2,
    User
} from "lucide-react";
import { useState } from "react";

export default function SectorGuidesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchTerm, setSearchTerm] = useState("");
  const [showViewDialog, setShowViewDialog] = useState(false);
  const [viewGuide, setViewGuide] = useState<HuntingGuide | null>(null);

  // Récupération explicite des guides du département via l'endpoint dédié
  const dept = (user as any)?.departement || (user as any)?.zone || "";
  const { data: guides = [], isLoading } = useQuery<HuntingGuide[]>({
    queryKey: [`/api/guides/by-departement/${encodeURIComponent(dept)}`],
    enabled: isSectorSubRole(user?.role) && !!dept,
  });

  // Filtrer les guides en fonction du terme de recherche
  const filteredGuides = guides.filter((guide) => {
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

  // Visualiser les détails d'un guide
  const viewGuideDetails = (guide: HuntingGuide) => {
    setViewGuide(guide);
    setShowViewDialog(true);
  };

  // Rendu du tableau de guides
  const renderGuidesTable = (guides: HuntingGuide[]) => {
    return (
      <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 shadow-2xs">
        <div className="scodi-table-scroll">
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-slate-50">
            <TableRow>
              <TableHead>Nom</TableHead>
              <TableHead>Téléphone</TableHead>
              <TableHead>Département</TableHead>
              <TableHead>N° pièce d'identité</TableHead>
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
                  {((guide as any).departement || (guide as any).zone) ?? ""}
                </TableCell>
                <TableCell>{guide.idNumber}</TableCell>
                <TableCell>
                  <Badge
                    variant={guide.isActive ? "outline" : "destructive"}
                    className={guide.isActive ? "bg-green-50 text-green-700 hover:bg-green-50" : ""}
                  >
                    {guide.isActive ? "Actif" : "Inactif"}
                  </Badge>
                </TableCell>
                <TableCell>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 w-8 p-0 rounded-lg border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                    onClick={() => viewGuideDetails(guide)}
                    title="Voir les détails du guide"
                    aria-label="Voir les détails du guide"
                  >
                    <Settings2 className="h-4 w-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {guides.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="h-24 text-center">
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

  if (!user || !isSectorSubRole(user.role)) {
    return (
      <div className="flex-1 space-y-4 p-8 pt-6">
        <h2 className="text-3xl font-bold tracking-tight">Accès non autorisé</h2>
        <p>Vous n'avez pas les permissions nécessaires pour accéder à cette page.</p>
      </div>
    );
  }

  return (
    <div className="scodi-table-page">
      <Tabs defaultValue="all" className="scodi-table-tabs gap-3">
        <div className="shrink-0 flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="inline-flex items-center px-2 py-0.5 rounded font-medium bg-green-100 text-green-800">
            Guides du secteur
          </span>
          <span>• Résultats: {filteredGuides.length}</span>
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
              <p className="text-muted-foreground text-sm">Aucun guide de chasse trouvé dans votre secteur</p>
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
              <p className="text-muted-foreground text-sm">Aucun guide de chasse actif trouvé dans votre secteur</p>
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
            <div className="bg-white rounded-lg border border-slate-200/80 flex flex-col items-center justify-center py-10 text-center">
              <p className="text-muted-foreground text-sm">Aucun guide de chasse inactif trouvé dans votre secteur</p>
            </div>
          )}
        </TabsContent>
      </Tabs>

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
  );
}
