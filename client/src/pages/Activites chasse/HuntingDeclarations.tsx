import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { AuthenticatedImage } from "@/components/carnet/AuthenticatedImage";
import { stripTokenQueryParam } from "../../../../shared/carnetOfflineHelpers";
import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { AlertCircle, Calendar, Check, FileText, MapPin, Trash2, User, X } from "lucide-react";
import { useState } from "react";
import { useLocation } from "wouter";
import { z } from "zod";
import AgentTopHeader from "@/components/layout/AgentTopHeader";

// Types
type Hunter = { id: number; lastName: string; firstName: string };
type Permit = { id: number; permitNumber: string; permitType: string; status: string; expiryDate: string };
type GuideDeclaration = {
  id: number;
  user_id: number;
  hunter_id: number;
  guide_id: number;
  guideName: string;
  permit_id: number;
  permit_number: string;
  category: string;
  espece_id: string;
  nom_espece: string;
  nom_scientifique?: string;
  sexe: string;
  quantity?: number;
  observations?: string;
  lat?: number;
  lon?: number;
  location: string;
  photo_data?: any;
  has_photo?: boolean;
  photo_url?: string | null;
  photo_mime?: string;
  photo_name?: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
};

// Schéma de validation pour l'approbation/rejet
const declarationReviewSchema = z.object({
  declarationId: z.number(),
  action: z.enum(['approve', 'reject']),
  notes: z.string().optional(),
});

type ReviewFormValues = z.infer<typeof declarationReviewSchema>;

export default function HuntingDeclarationsPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [_, setLocation] = useLocation();
  const [showRemoveAssociationConfirm, setShowRemoveAssociationConfirm] = useState(false);
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  const [rejectingDeclarationId, setRejectingDeclarationId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [pendingActionById, setPendingActionById] = useState<Record<number, 'approve' | 'reject'>>({});
  const [resolvedIds, setResolvedIds] = useState<Record<number, true>>({});
  // Pagination (5 éléments/page) pour les déclarations du guide
  const [page, setPage] = useState(1);
  const pageSize = 5;

  // Récupérer les informations du chasseur connecté (cache fluide sans rechargement entre onglets)
  const { data: hunter, isLoading: isLoadingHunter } = useQuery<Hunter>({
    queryKey: ["/api/hunters/me"],
    queryFn: () => apiRequest({ url: "/api/hunters/me", method: "GET" }),
    enabled: !!user && user.role === "hunter",
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // Récupérer les permis du chasseur connecté
  const { data: hunterPermits = [], isLoading: isLoadingPermits } = useQuery<Permit[]>({
    queryKey: ["/api/permits/hunter", hunter?.id],
    queryFn: () => apiRequest({ url: `/api/permits/hunter/${hunter?.id}`, method: "GET" }),
    enabled: !!hunter?.id,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // Récupérer l'association avec un guide de chasse depuis guide_hunter_associations
  const { data: guideAssociation, isLoading: isLoadingAssociation } = useQuery<{guide: any, associationId: number} | null>({
    queryKey: ["/api/guide-hunter-associations", hunter?.id],
    queryFn: () => apiRequest({ url: `/api/guide-hunter-associations/hunter/${hunter?.id}`, method: "GET" }),
    enabled: !!hunter?.id,
    staleTime: 3 * 60_000,
    gcTime: 15 * 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // Récupérer les déclarations d'espèces faites par le guide pour ce chasseur (mode léger sans Base64 inline)
  const { data: guideDeclarations = [], isLoading: isLoadingDeclarations } = useQuery<GuideDeclaration[]>({
    queryKey: ["/api/declaration-especes/guide-declarations", hunter?.id],
    queryFn: () =>
      apiRequest({
        url: `/api/declaration-especes/guide-declarations/${hunter?.id}?includePhotos=false`,
        method: "GET",
      }),
    enabled: !!hunter?.id,
    staleTime: 60_000,
    gcTime: 15 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // Ne garder que les déclarations EN ATTENTE ET FAITES PAR UN GUIDE (guide_id défini)
  const pendingGuideDeclarations = (Array.isArray(guideDeclarations) ? guideDeclarations : []).filter(
    (d: any) => {
      const gid = d?.guide_id ?? d?.guideId;
      const isGuide = gid != null && !isNaN(Number(gid)) && Number(gid) > 0;
      // Exclure toute déclaration créée par l'utilisateur connecté (le chasseur lui-même)
      const isCreatedByCurrentUser = typeof d?.user_id === 'number' && typeof (user as any)?.id === 'number' && d.user_id === (user as any).id;
      return d?.status === 'pending' && isGuide && !isCreatedByCurrentUser && !resolvedIds[Number(d?.id)];
    }
  );

  // Tri et pagination des déclarations en attente (plus récentes d'abord)
  const sortedPending = pendingGuideDeclarations
    .slice()
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const totalItems = sortedPending.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);
  const paginatedPending = sortedPending.slice(startIndex, endIndex);

  // Réinitialiser la page quand la source change
  // eslint-disable-next-line react-hooks/exhaustive-deps
  // (pas de dépendances de date pour éviter des boucles)


  // Mutation pour approuver/rejeter une déclaration du guide
  const reviewDeclarationMutation = useMutation({
    mutationFn: (data: { declarationId: number; action: 'approve' | 'reject'; notes?: string }) =>
      apiRequest({
        url: `/api/declaration-especes/${data.declarationId}/review`,
        method: "POST",
        data: {
          action: data.action,
          notes: data.notes,
        },
      }),
    onMutate: (variables) => {
      setPendingActionById((prev) => ({ ...prev, [variables.declarationId]: variables.action }));
    },
    onSuccess: (_, variables) => {
      setResolvedIds((prev) => ({ ...prev, [variables.declarationId]: true }));
      setPendingActionById((prev) => {
        const next = { ...prev };
        delete next[variables.declarationId];
        return next;
      });
      queryClient.setQueryData<GuideDeclaration[]>(
        ["/api/declaration-especes/guide-declarations", hunter?.id],
        (old) =>
          Array.isArray(old)
            ? old.map((d) =>
                d.id === variables.declarationId
                  ? { ...d, status: variables.action === 'approve' ? 'approved' : 'rejected' }
                  : d
              )
            : old
      );
      toast({
        title: variables.action === 'approve' ? "Déclaration approuvée" : "Déclaration rejetée",
        description: variables.action === 'approve'
          ? "La déclaration du guide a été approuvée avec succès."
          : "La déclaration du guide a été rejetée.",
        variant: "default",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/declaration-especes/guide-declarations"] });
      // Invalider aussi le cache des activités pour qu'elles apparaissent immédiatement
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities"] });
      // Invalidation ciblée sur la clé exacte utilisée par HuntingActivities.tsx
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities", user?.hunterId] });
    },
    onError: (error, variables) => {
      setPendingActionById((prev) => {
        const next = { ...prev };
        delete next[variables.declarationId];
        return next;
      });
      toast({
        title: "Erreur",
        description: "Une erreur est survenue lors du traitement de la déclaration.",
        variant: "destructive",
      });
      console.error("Erreur lors de la révision de la déclaration:", error);
    },
  });

  // Mutation pour supprimer l'association avec le guide
  const removeAssociationMutation = useMutation({
    mutationFn: (associationId: number) =>
      apiRequest({
        url: `/api/guide-hunter-associations/${associationId}`,
        method: "DELETE",
      }),
    onSuccess: () => {
      toast({
        title: "Association supprimée",
        description: "L'association avec le guide de chasse a été supprimée avec succès.",
        variant: "default",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/guide-hunter-associations"] });
      queryClient.invalidateQueries({ queryKey: ["/api/declaration-especes/guide-declarations"] });
    },
    onError: (error) => {
      toast({
        title: "Erreur",
        description: "Une erreur est survenue lors de la suppression de l'association.",
        variant: "destructive",
      });
      console.error("Erreur lors de la suppression de l'association:", error);
    },
  });

  // Formater le statut de la déclaration
  const formatDeclarationStatus = (status: string) => {
    switch (status) {
      case "pending": return "En attente";
      case "approved": return "Validée";
      case "rejected": return "Rejetée";
      default: return status;
    }
  };

  // Obtenir la couleur du badge selon le statut
  const getStatusBadgeVariant = (status: string) => {
    switch (status) {
      case "approved": return "default";
      case "pending": return "outline";
      case "rejected": return "destructive";
      default: return "outline";
    }
  };

  if (
    (isLoadingHunter && !hunter) ||
    (isLoadingDeclarations && guideDeclarations.length === 0 && !guideAssociation && isLoadingAssociation)
  ) {
    return (
      <div className="fixed inset-0 flex flex-col bg-slate-50">
        <AgentTopHeader />
        <div className="flex-1 p-8 flex items-center justify-center">
          <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-emerald-600"></div>
        </div>
      </div>
    );
  }

  // Vérifier si l'utilisateur est bien un chasseur
  if (!hunter) {
    return (
      <div className="container mx-auto py-8">
        <Card>
          <CardHeader>
            <CardTitle>Accès refusé</CardTitle>
            <CardDescription>
              Vous n'êtes pas autorisé à accéder à cette page.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p>Cette fonctionnalité n'est pas disponible pour votre compte.</p>
          </CardContent>
          <CardFooter>
            <Button variant="outline" onClick={() => setLocation("/dashboard")}>
              Retour au tableau de bord
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-gradient-to-b from-slate-50 to-slate-100">
      <AgentTopHeader />

      {/* Conteneur unique scrollable fluide (mobile / APK / web) — corrige le blocage de scroll sur téléphone */}
      <div
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden subtle-scrollbar overscroll-contain touch-pan-y"
        style={{ WebkitOverflowScrolling: "touch" }}
      >
        <div className="container mx-auto px-3 sm:px-4 pt-3 sm:pt-5 pb-24 space-y-4 max-w-6xl">
          {/* En-tête compact adaptatif mobile */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-lg sm:text-2xl md:text-3xl font-bold text-slate-900 flex items-center gap-2">
                <FileText className="h-5 w-5 sm:h-7 sm:w-7 text-emerald-600 shrink-0" />
                <span className="truncate">Déclarations des Guides</span>
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                Gérez votre guide associé et validez ses déclarations de chasse.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLocation("/dashboard")}
              className="hidden md:inline-flex bg-white shadow-sm shrink-0"
            >
              Retour au tableau de bord
            </Button>
          </div>

          {/* Bannière de Statut d'Association (compacte sur mobile) */}
          {guideAssociation ? (
            <div className="bg-white border border-blue-200/80 rounded-2xl p-3.5 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-10 w-10 sm:h-12 sm:w-12 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 shrink-0">
                  <User className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] sm:text-xs text-blue-600 font-semibold uppercase tracking-wide">
                    Guide Associé Actif
                  </p>
                  <p className="text-base sm:text-lg text-slate-900 font-bold truncate">
                    {guideAssociation.guide.firstName} {guideAssociation.guide.lastName}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ses déclarations nécessitent votre validation avant ajout au carnet.
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowRemoveAssociationConfirm(true)}
                className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 w-full sm:w-auto h-10 rounded-xl shadow-xs shrink-0"
              >
                <Trash2 className="h-4 w-4 mr-1.5" />
                Retirer le guide
              </Button>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-10 w-10 sm:h-12 sm:w-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 shrink-0">
                  <User className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <div className="min-w-0">
                  <p className="text-slate-900 font-bold text-base sm:text-lg">Aucun guide associé</p>
                  <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                    Associez-vous à un guide pour qu&apos;il puisse déclarer des prises en votre nom.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                onClick={() => setLocation("/guides")}
                className="bg-emerald-600 hover:bg-emerald-700 shadow-xs w-full sm:w-auto h-10 rounded-xl shrink-0"
              >
                Trouver un guide
              </Button>
            </div>
          )}

          {/* Barre de titre Déclarations en attente + pagination tactile */}
          <div className="pt-1">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
              <div>
                <h2 className="text-base sm:text-xl font-bold text-slate-900 flex items-center gap-2">
                  Déclarations en attente
                  {pendingGuideDeclarations.length > 0 && (
                    <span className="bg-amber-100 text-amber-800 text-xs font-semibold px-2.5 py-0.5 rounded-full">
                      {pendingGuideDeclarations.length}
                    </span>
                  )}
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  Validez ou rejetez les déclarations soumises par votre guide.
                </p>
              </div>

              {totalItems > pageSize && (
                <div className="flex items-center justify-between sm:justify-end gap-2 bg-white p-1 rounded-xl border border-slate-200 shadow-xs">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="h-8 text-xs sm:text-sm text-slate-600"
                  >
                    Précédent
                  </Button>
                  <span className="px-2 text-xs sm:text-sm font-semibold text-slate-700">
                    {currentPage} / {totalPages}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={currentPage >= totalPages}
                    className="h-8 text-xs sm:text-sm text-slate-600"
                  >
                    Suivant
                  </Button>
                </div>
              )}
            </div>

            {/* Liste des déclarations */}
            {pendingGuideDeclarations.length === 0 ? (
              <div className="text-center py-8 sm:py-12 px-4 bg-white rounded-2xl border border-slate-200/80 shadow-xs">
                <div className="inline-flex items-center justify-center w-14 h-14 bg-emerald-100 rounded-full mb-3">
                  <Check className="h-7 w-7 text-emerald-600" />
                </div>
                <h3 className="text-base sm:text-lg font-semibold text-slate-900 mb-1.5">
                  Aucune déclaration en attente
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 mb-4 max-w-md mx-auto">
                  Aucune déclaration de guide en attente de validation sur vos permis. Les déclarations validées ou rejetées apparaissent dans votre Carnet.
                </p>
                <Alert className="max-w-md mx-auto bg-blue-50 border-blue-200 text-left">
                  <AlertCircle className="h-4 w-4 text-blue-600" />
                  <AlertTitle className="text-blue-800 text-xs sm:text-sm">Information</AlertTitle>
                  <AlertDescription className="text-blue-700 text-xs">
                    Les déclarations effectuées par les guides de chasse sur vos permis apparaîtront ici pour validation.
                  </AlertDescription>
                </Alert>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                {paginatedPending.map((declaration) => (
                  <Card key={declaration.id} className="overflow-hidden border border-slate-200 rounded-2xl shadow-xs hover:shadow-md transition-shadow bg-white">
                    <CardHeader className="p-3.5 border-b border-slate-100 bg-white">
                      <div className="flex items-start gap-3">
                        {/* Vignette */}
                        <div className="w-14 h-14 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                          {(() => {
                            const imgSrc = declaration.photo_data
                              ? `data:${declaration.photo_mime || "image/jpeg"};base64,${declaration.photo_data}`
                              : declaration.has_photo || declaration.photo_url
                                ? stripTokenQueryParam(
                                    declaration.photo_url || `/api/hunting-reports/${declaration.id}/photo`
                                  )
                                : null;
                            return imgSrc ? (
                              <AuthenticatedImage
                                src={imgSrc}
                                alt={`Photo de ${declaration.nom_espece}`}
                                className="w-full h-full object-cover cursor-zoom-in"
                                onClick={() => setExpandedImage(imgSrc)}
                              />
                            ) : (
                              <span className="text-xl">🦌</span>
                            );
                          })()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <CardTitle className="text-sm sm:text-base font-bold text-slate-900 truncate">
                              {declaration.nom_espece}
                            </CardTitle>
                            <span className="text-[10px] sm:text-xs text-slate-500 flex items-center gap-1 shrink-0">
                              <Calendar className="h-3 w-3" />
                              {format(new Date(declaration.created_at), "dd MMM yyyy", { locale: fr })}
                            </span>
                          </div>
                          <CardDescription className="mt-1 text-xs flex items-center gap-1 truncate text-slate-600">
                            <User className="h-3 w-3 shrink-0" /> Par {declaration.guideName}
                          </CardDescription>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="p-3.5">
                      {/* Ligne d'infos condensées */}
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-medium">{declaration.category || 'N/A'}</span>
                        <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">Sexe: {declaration.sexe}</span>
                        <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-semibold">Qté: {declaration.quantity || 1}</span>
                        <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold truncate max-w-full">{declaration.permit_number}</span>
                      </div>
                      {declaration.location && (
                        <div className="mt-2 text-xs text-slate-600 flex items-center gap-1.5 truncate">
                          <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          <span className="truncate">{declaration.location}</span>
                        </div>
                      )}

                      {declaration.observations && (
                        <div className="mt-2 text-xs text-slate-600 line-clamp-2">{declaration.observations}</div>
                      )}

                      {declaration.status === 'pending' && (
                        <div className="mt-3.5 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2">
                          <Button
                            onClick={() => {
                              if (pendingActionById[declaration.id] || resolvedIds[declaration.id]) return;
                              reviewDeclarationMutation.mutate({
                                declarationId: declaration.id,
                                action: 'approve',
                                notes: ''
                              });
                            }}
                            className="bg-emerald-600 hover:bg-emerald-700 h-10 rounded-xl font-semibold text-xs sm:text-sm"
                            size="sm"
                            disabled={Boolean(pendingActionById[declaration.id]) || Boolean(resolvedIds[declaration.id])}
                          >
                            <Check className="h-4 w-4 mr-1" />
                            {pendingActionById[declaration.id] === 'approve' ? 'Validation...' : 'Approuver'}
                          </Button>
                          <Button
                            onClick={() => {
                              if (pendingActionById[declaration.id] || resolvedIds[declaration.id]) return;
                              setRejectingDeclarationId(declaration.id);
                              setRejectReason("");
                            }}
                            variant="destructive"
                            className="h-10 rounded-xl font-semibold text-xs sm:text-sm"
                            size="sm"
                            disabled={Boolean(pendingActionById[declaration.id]) || Boolean(resolvedIds[declaration.id])}
                          >
                            <X className="h-4 w-4 mr-1" />
                            {pendingActionById[declaration.id] === 'reject' ? 'Rejet...' : 'Rejeter'}
                          </Button>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal d'image agrandie */}
      {expandedImage && (
        <div
          className="fixed inset-0 bg-black/90 flex items-center justify-center z-[300] p-4 cursor-pointer"
          onClick={() => setExpandedImage(null)}
        >
          <div className="relative max-w-4xl max-h-full">
            <AuthenticatedImage
              src={expandedImage}
              alt="Photo agrandie"
              className="max-w-full max-h-[85dvh] object-contain rounded-xl"
            />
            <button
              className="absolute top-3 right-3 bg-white text-black rounded-full w-10 h-10 flex items-center justify-center font-bold hover:bg-gray-200 shadow-lg"
              onClick={(e) => {
                e.stopPropagation();
                setExpandedImage(null);
              }}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* Modal de confirmation de suppression d'association */}
      {showRemoveAssociationConfirm && guideAssociation && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[300] p-4">
          <div className="bg-white rounded-2xl p-5 sm:p-6 max-w-md w-full shadow-xl">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 bg-red-100 rounded-full">
                <AlertCircle className="h-5 w-5 text-red-600" />
              </div>
              <h3 className="text-lg font-semibold text-gray-900">
                Supprimer l&apos;association
              </h3>
            </div>
            <p className="text-sm text-gray-600 mb-4">
              Êtes-vous sûr de vouloir supprimer l&apos;association avec <strong>{guideAssociation.guide.firstName} {guideAssociation.guide.lastName}</strong> ?
            </p>
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-4">
              <p className="text-amber-800 text-xs sm:text-sm">
                <strong>Note :</strong> Les déclarations en attente seront conservées mais aucune nouvelle déclaration ne pourra être effectuée par ce guide.
              </p>
            </div>

            <div className="flex gap-2.5 justify-end">
              <Button
                variant="outline"
                className="rounded-xl"
                onClick={() => setShowRemoveAssociationConfirm(false)}
              >
                Annuler
              </Button>
              <Button
                onClick={() => {
                  removeAssociationMutation.mutate(guideAssociation.associationId);
                  setShowRemoveAssociationConfirm(false);
                }}
                variant="destructive"
                className="bg-red-600 hover:bg-red-700 rounded-xl"
              >
                Supprimer
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de motif de rejet */}
      {rejectingDeclarationId !== null && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[300] p-4">
          <div className="bg-white rounded-2xl p-5 sm:p-6 max-w-md w-full shadow-xl">
            <h3 className="text-lg font-semibold text-gray-900 mb-1.5">
              Motif du rejet
            </h3>
            <p className="text-xs sm:text-sm text-gray-500 mb-3">
              Indiquez la raison du rejet de cette déclaration (optionnel).
            </p>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="w-full border border-gray-300 rounded-xl p-2.5 text-sm focus:ring-red-500 focus:border-red-500 mb-4 h-24 resize-none"
              placeholder="Ex: Espèce non autorisée, date incorrecte..."
            />
            <div className="flex gap-2.5 justify-end">
              <Button
                variant="outline"
                className="rounded-xl"
                onClick={() => {
                  setRejectingDeclarationId(null);
                  setRejectReason("");
                }}
              >
                Annuler
              </Button>
              <Button
                onClick={() => {
                  reviewDeclarationMutation.mutate({
                    declarationId: rejectingDeclarationId,
                    action: 'reject',
                    notes: rejectReason || 'Déclaration rejetée'
                  });
                  setRejectingDeclarationId(null);
                  setRejectReason("");
                }}
                variant="destructive"
                className="bg-red-600 hover:bg-red-700 rounded-xl"
                disabled={reviewDeclarationMutation.isPending}
              >
                {reviewDeclarationMutation.isPending ? 'Rejet en cours...' : 'Confirmer le rejet'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
