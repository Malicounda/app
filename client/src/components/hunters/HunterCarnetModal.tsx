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
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { apiRequestBlob } from "@/lib/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Calendar, ChevronLeft, ChevronRight, Download, FileText, Image as ImageIcon, MapPin, Target, Trash2 } from "lucide-react";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import AuthenticatedImage from "@/components/hunters/AuthenticatedImage";
import { useEffect, useState } from "react";
import { useResolvedCarnetDesign } from "@/hooks/useCarnetDesign";
import { getCarnetCoverPatternCss } from "@shared/carnetDesign";

interface HunterCarnetModalProps {
  hunterId: number;
  hunterName: string;
  open: boolean;
  onClose: () => void;
}

export default function HunterCarnetModal({ hunterId, hunterName, open, onClose }: HunterCarnetModalProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedPhoto, setSelectedPhoto] = useState<string | null>(null);
  const [hunterPhotoError, setHunterPhotoError] = useState(false);
  const [hunterPhotoUrl, setHunterPhotoUrl] = useState<string | null>(null);
  const [confirmDeleteActivity, setConfirmDeleteActivity] = useState<any | null>(null);
  const itemsPerPage = 5;

  // Charger la photo du chasseur avec authentification Bearer + resolveApiUrl (Web, Desktop scodi://app et APK)
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setHunterPhotoError(false);
    setHunterPhotoUrl(null);
    if (!open || !hunterId) return;

    (async () => {
      const res = await apiRequestBlob(`/attachments/${hunterId}/hunter_photo?inline=1`, "GET");
      if (!active) return;
      if (res.ok && res.blob && res.blob.size > 0) {
        objectUrl = URL.createObjectURL(res.blob);
        setHunterPhotoUrl(objectUrl);
      } else {
        setHunterPhotoError(true);
      }
    })();

    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [open, hunterId]);

  // Récupérer les activités de chasse
  const { data: activities, isLoading: activitiesLoading } = useQuery<any[]>({
    queryKey: [`/api/hunting-activities/hunter/${hunterId}`],
    queryFn: () => apiRequest({ url: `/api/hunting-activities/hunter/${hunterId}`, method: "GET" }),
    enabled: open && !!hunterId,
  });

  // Récupérer les infos du chasseur pour connaître sa catégorie
  const { data: hunterInfo } = useQuery<any>({
    queryKey: ["/api/hunters", hunterId],
    queryFn: async () => apiRequest({ url: `/api/hunters/${hunterId}`, method: "GET" }),
    enabled: open && !!hunterId,
    staleTime: 60_000,
  });

  const totalPages = activities ? Math.ceil(activities.length / itemsPerPage) : 0;
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedActivities = activities ? activities.slice(startIndex, endIndex) : [];

  // Catégorie du chasseur (normalisée sur les catégories principales)
  const normalizeCategory = (raw?: string | null): string | null => {
    if (!raw) return null;
    const s = String(raw).toLowerCase();
    if (s.includes('touris')) return 'Touriste'; // ex: Touristique
    if (s.includes('résiden') || s.includes('residen')) return 'Résident';
    if (s.includes('coutum')) return 'Coutumier';
    if (s.includes('oisel') || s.includes('oiseau')) return 'Oisellerie';
    if (s.includes('scienti') || s.includes('recherche')) return 'Scientifique';
    if (s.includes('commer') || s.includes('capture')) return 'Capture commerciale';
    // Par défaut, capitaliser la première lettre
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  };

  const computedPermitCategory: string | null = normalizeCategory((hunterInfo as any)?.category ?? null);

  const carnetDesign = useResolvedCarnetDesign(
    {
      userId: (hunterInfo as any)?.userId ?? (hunterInfo as any)?.user_id ?? null,
      isGuide: false,
      permitCategoryKeys: [
        (hunterInfo as any)?.activePermitCategoryId,
        (hunterInfo as any)?.permitCategoryId,
        (hunterInfo as any)?.category,
      ],
      permitGenres: [(hunterInfo as any)?.category, computedPermitCategory],
    },
    open
  );
  const coverPatternCss = getCarnetCoverPatternCss(carnetDesign.coverPattern);

  // Nom à afficher: utilise la prop puis retombe sur les champs de hunterInfo
  const displayName = (() => {
    if (hunterName && hunterName.trim()) return hunterName;
    const hi: any = hunterInfo || {};
    const first = hi.firstName || hi.first_name || hi.prenom || "";
    const last = hi.lastName || hi.last_name || hi.nom || "";
    const combined = `${first} ${last}`.trim();
    return combined || hi.name || "";
  })();

  // Mutation pour supprimer une activité
  const deleteActivityMutation = useMutation({
    mutationFn: async (activity: any) => {
      // Supprimer selon le statut de validation
      if (activity.is_validated_activity) {
        // Supprimer de hunting_activities
        return apiRequest({
          url: `/api/hunting-activities/${activity.id}`,
          method: "DELETE",
        });
      } else {
        // Supprimer de declaration_especes
        return apiRequest({
          url: `/api/declaration-especes/${activity.id}`,
          method: "DELETE",
        });
      }
    },
    onSuccess: () => {
      setConfirmDeleteActivity(null);
      toast({
        title: "Activité supprimée",
        description: "L'activité a été supprimée avec succès.",
      });
      // Rafraîchir la liste
      queryClient.invalidateQueries({ queryKey: [`/api/hunting-activities/hunter/${hunterId}`] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities/admin/prelevements"] });
    },
    onError: (error: any) => {
      setConfirmDeleteActivity(null);
      toast({
        title: "Erreur",
        description: error?.message || error?.response?.data?.message || "Impossible de supprimer l'activité.",
        variant: "destructive",
      });
    },
  });

  const handleDeleteClick = (activity: any) => {
    if (String(activity?.status || "").toLowerCase() === "rejected") {
      return;
    }
    setConfirmDeleteActivity(activity);
  };

  const activeActivitiesCount = Array.isArray(activities)
    ? activities.filter((a: any) => String(a?.status || "").toLowerCase() !== "rejected").length
    : 0;
  const rejectedActivitiesCount = Array.isArray(activities)
    ? activities.filter((a: any) => String(a?.status || "").toLowerCase() === "rejected").length
    : 0;

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent
        className="max-w-[620px] h-[86vh] overflow-hidden p-0 flex flex-col gap-0 border-black/20 [&>button]:text-white/90 [&>button]:hover:text-white"
        style={{ backgroundColor: carnetDesign.innerPageBg }}
      >
        <DialogTitle className="sr-only">Carnet de chasse</DialogTitle>
        {/* En-tête du carnet - Style couverture harmonisé */}
        <div
          className="text-white p-5 sm:p-6 relative overflow-hidden font-serif shrink-0 shadow-lg"
          style={{
            background: `linear-gradient(135deg, ${carnetDesign.coverFrom}, ${carnetDesign.coverTo})`,
          }}
        >
          {/* Texture subtile de couverture */}
          {coverPatternCss && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                backgroundImage: coverPatternCss,
                backgroundSize: carnetDesign.coverPattern === 'dots' ? '14px 14px' : undefined,
              }}
            />
          )}

          {/* Reliure latérale gauche avec points */}
          <div
            className="absolute left-0 top-0 bottom-0 w-5 sm:w-7 shadow-inner"
            style={{
              background: `linear-gradient(90deg, ${carnetDesign.spineFrom}, ${carnetDesign.spineTo})`,
            }}
          >
            <div className="flex flex-col justify-evenly h-full px-0.5 sm:px-1">
              {[...Array(8)].map((_, i) => (
                <div
                  key={i}
                  className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shadow-inner mx-auto"
                  style={{ backgroundColor: carnetDesign.rivetColor }}
                />
              ))}
            </div>
          </div>

          {/* Contenu de la couverture */}
          <div className="ml-5 sm:ml-7 relative z-10 text-center">
            <h1
              className="text-2xl sm:text-3xl font-bold mb-4 font-serif tracking-wide"
              style={{
                color: carnetDesign.titleColor,
                textShadow: '2px 2px 4px rgba(0, 0, 0, 0.25)',
              }}
            >
              {carnetDesign.titleText || 'CARNET DE CHASSE'}
            </h1>

            {/* Photo du chasseur (fallback icône) */}
            <div className="flex justify-center mb-4">
              <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-white/95 ring-2 ring-white/80 flex items-center justify-center shadow-lg overflow-hidden">
                {!hunterPhotoError && hunterPhotoUrl ? (
                  <img
                    src={hunterPhotoUrl}
                    alt={`Photo du chasseur ${hunterName}`}
                    className="w-full h-full object-cover"
                    onError={() => setHunterPhotoError(true)}
                  />
                ) : (
                  <svg className="w-16 h-16 text-slate-700" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 3c1.93 0 3.5 1.57 3.5 3.5S13.93 13 12 13s-3.5-1.57-3.5-3.5S10.07 6 12 6zm7 13H5v-.23c0-.62.28-1.2.76-1.58C7.47 15.82 9.64 15 12 15s4.53.82 6.24 2.19c.48.38.76.97.76 1.58V19z"/>
                  </svg>
                )}
              </div>
            </div>

            <div className="text-base sm:text-lg font-serif" style={{ color: carnetDesign.subtitleColor }}>
              <p>
                Chasseur:{' '}
                <span className="font-bold text-lg sm:text-xl" style={{ color: carnetDesign.titleColor }}>
                  {displayName || "-"}
                </span>
              </p>
            </div>
          </div>

          {/* Catégorie du permis (badge bas-droite) */}
          {(carnetDesign.categoryBadgeLabel || computedPermitCategory) && (
            <div className="absolute bottom-3 right-3 z-10">
              <span
                className="inline-block px-3 py-1 rounded-md border border-white/30 bg-black/30 text-xs sm:text-sm font-sans font-medium shadow-sm"
                style={{ color: carnetDesign.titleColor }}
              >
                {carnetDesign.categoryBadgeLabel || computedPermitCategory}
              </span>
            </div>
          )}
        </div>

        {/* Section des activités de chasse - Page intérieure harmonisée */}
        <div
          className="relative flex-1 min-h-0 flex flex-col overflow-hidden"
          style={{ backgroundColor: carnetDesign.innerPageBg }}
        >
          {/* Reliure latérale gauche sur la page intérieure */}
          <div
            className="absolute left-0 top-0 bottom-0 w-5 sm:w-7 shadow-inner z-10"
            style={{
              background: `linear-gradient(90deg, ${carnetDesign.spineFrom}, ${carnetDesign.spineTo})`,
            }}
          >
            <div className="flex flex-col justify-evenly h-full px-0.5 sm:px-1">
              {[...Array(8)].map((_, i) => (
                <div
                  key={i}
                  className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shadow-inner mx-auto"
                  style={{ backgroundColor: carnetDesign.rivetColor }}
                />
              ))}
            </div>
          </div>

          <div className={`ml-5 sm:ml-7 flex-1 min-h-0 overflow-y-auto subtle-scrollbar p-3 sm:p-5 ${activities && activities.length > 0 && totalPages > 1 ? 'pb-12' : 'pb-6'}`}>
            <div className="bg-white rounded-lg shadow-md p-4 sm:p-5">
              {/* En-tête avec titre et pagination */}
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-2.5 border-b border-emerald-100">
                <h2 className="text-lg sm:text-xl font-bold text-amber-900 flex flex-wrap items-center gap-2">
                  <FileText className="h-5 w-5 text-emerald-800 shrink-0" />
                  <span>Activités de Chasse</span>
                  {Array.isArray(activities) && (
                    <span className="text-xs sm:text-sm font-medium px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 whitespace-nowrap">
                      {activeActivitiesCount} au total
                    </span>
                  )}
                  {rejectedActivitiesCount > 0 && (
                    <span className="text-xs sm:text-sm font-semibold px-2.5 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-200 whitespace-nowrap">
                      {rejectedActivitiesCount} rejet(s)
                    </span>
                  )}
                </h2>

                {/* Pagination compacte */}
                {activities && activities.length > 0 && totalPages > 1 && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-600">
                      {currentPage}/{totalPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                      disabled={currentPage === 1}
                      className="h-7 w-7 p-0"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                      disabled={currentPage === totalPages}
                      className="h-7 w-7 p-0"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>

              {activitiesLoading ? (
                <div className="text-center py-12 text-gray-500">
                  <div className="animate-spin mx-auto mb-3 h-10 w-10 border-4 border-emerald-700 border-t-transparent rounded-full"></div>
                  <p className="text-base">Chargement des activités...</p>
                </div>
              ) : !activities || activities.length === 0 ? (
                <div className="text-center py-12 text-gray-500 bg-emerald-50/40 rounded-lg border-2 border-dashed border-emerald-200">
                  <Calendar className="h-16 w-16 mx-auto mb-3 text-emerald-300" />
                  <p className="text-lg font-medium text-gray-700">Aucune activité de chasse enregistrée</p>
                  <p className="text-sm mt-1 text-gray-500">Ce chasseur n&apos;a pas encore d&apos;activités dans son carnet</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {paginatedActivities.map((activity: any, index: number) => {
                    const isRejected = String(activity.status || '').toLowerCase() === 'rejected';
                    const photoUrl = `/api/hunting-activities/${activity.id}/photo?source_type=${activity.source_type || ''}&status=${activity.status || ''}&is_validated=${activity.is_validated_activity ? 'true' : 'false'}`;
                    const hasPhotoCandidate = Boolean(activity.photo_data || activity.has_photo || activity.species_id || activity.species_name);
                    return (
                    <div
                      key={`${activity.source_type || 'act'}-${activity.id || index}`}
                      className={`rounded-xl p-4 shadow-sm hover:shadow-md transition-shadow border border-l-4 ${
                        isRejected
                          ? 'bg-red-50/25 border-red-200 border-l-red-500'
                          : 'bg-white border-emerald-100 border-l-emerald-700'
                      }`}
                    >
                      {/* En-tête : Espèce + Quantité & Sexe à gauche, Date + Statut à droite */}
                      <div className="flex flex-wrap items-start justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                            {activity.species_name || "Espèce non définie"}
                          </h3>
                          <p className="text-xs sm:text-sm text-slate-600 mt-1">
                            Quantité prélevée :{" "}
                            <span className="font-semibold text-slate-900">{activity.quantity || 0}</span>
                            {activity.sex ? (
                              <>
                                {" "}· Sexe : <span className="text-slate-700">{activity.sex}</span>
                              </>
                            ) : null}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center gap-1.5 text-slate-600">
                            <Calendar className="h-4 w-4 text-slate-500 shrink-0" />
                            <span className="text-xs sm:text-sm font-medium whitespace-nowrap">
                              {activity.hunting_date
                                ? format(new Date(activity.hunting_date), "dd MMM yyyy", { locale: fr })
                                : "Date non définie"}
                            </span>
                          </div>
                          {activity.status && (
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-xs font-medium whitespace-nowrap ${
                                activity.status === 'approved'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                                  : activity.status === 'rejected'
                                  ? 'bg-red-100 text-red-800 border border-red-200 font-semibold'
                                  : activity.status === 'pending'
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200/70'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {activity.status === 'approved'
                                ? 'Validé'
                                : activity.status === 'rejected'
                                ? 'Rejeté'
                                : activity.status === 'pending'
                                ? 'En attente'
                                : activity.status}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Corps central : Infos empilées à gauche, Photo à droite */}
                      <div className="flex items-start justify-between gap-4">
                        <div className="space-y-2.5 min-w-0 flex-1">
                          {activity.guide_name ? (
                            <span
                              className="inline-block max-w-full truncate px-2.5 py-0.5 rounded-md text-xs font-medium bg-blue-50 text-blue-800 border border-blue-200/70"
                              title={`Déclaré par Guide : ${activity.guide_name}`}
                            >
                              Déclaré par Guide : {activity.guide_name}
                            </span>
                          ) : activity.activity_number ? (
                            <span className="inline-block px-2.5 py-0.5 rounded-md text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200/70 whitespace-nowrap">
                              N° Activité: {activity.activity_number}
                            </span>
                          ) : null}

                          {activity.permit_number && (
                            <div>
                              <p className="text-xs text-slate-500 font-medium">N° Permis</p>
                              <p className="text-sm font-medium text-slate-800">{activity.permit_number}</p>
                            </div>
                          )}

                          {(activity.region_name || activity.departement_name || activity.location || (activity.lat && activity.lon)) && (
                            <div className="flex items-start gap-1.5">
                              <MapPin className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs text-slate-500 font-medium">Localisation</p>
                                {activity.region_name || activity.departement_name ? (
                                  <p className="text-sm text-slate-800">
                                    {(activity.region_name || '')}
                                    {activity.departement_name ? ` / ${activity.departement_name}` : ''}
                                  </p>
                                ) : activity.location ? (
                                  <p className="text-sm text-slate-800 break-words">{activity.location}</p>
                                ) : (
                                  <p className="text-sm text-slate-800 font-mono">
                                    {Number(activity.lat).toFixed(6)}, {Number(activity.lon).toFixed(6)}
                                  </p>
                                )}
                              </div>
                            </div>
                          )}

                          {activity.scientific_name && (
                            <p className="text-xs italic text-slate-500">{activity.scientific_name}</p>
                          )}

                          {isRejected && (
                            <div className="rounded-lg border border-red-200 bg-red-50/80 px-2.5 py-1.5 text-xs text-red-800">
                              <span className="font-semibold">Motif du rejet : </span>
                              <span>{activity.review_notes || 'Aucun motif précisé'}</span>
                            </div>
                          )}
                        </div>

                        {hasPhotoCandidate && (
                          <div
                            data-activity-photo-box="true"
                            className="relative w-32 sm:w-40 h-24 sm:h-28 rounded-xl border border-emerald-200/80 overflow-hidden cursor-pointer hover:border-emerald-400 transition-colors shadow-xs bg-slate-50 shrink-0"
                            onClick={() => setSelectedPhoto(photoUrl)}
                            title="Cliquer pour agrandir la photo"
                          >
                            <AuthenticatedImage
                              src={photoUrl}
                              alt={`Photo de ${activity.species_name || 'espèce'}`}
                              loading="lazy"
                              className="w-full h-full object-cover hover:opacity-95 transition-opacity"
                              onError={() => {
                                /* géré proprement via AuthenticatedImage */
                              }}
                              fallback={
                                <div className="w-full h-full flex items-center justify-center bg-slate-50 text-slate-300">
                                  <ImageIcon className="h-6 w-6" />
                                </div>
                              }
                            />
                            <div className="absolute inset-0 flex items-center justify-center bg-black/0 hover:bg-black/15 transition-colors">
                              <ImageIcon className="h-5 w-5 text-white opacity-0 hover:opacity-100 transition-opacity" />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Pied de carte : Coordonnées à gauche, Corbeille à droite */}
                      <div className="mt-3 pt-2 flex items-end justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          {(activity.lat && activity.lon) ? (
                            <div>
                              <p className="text-xs text-slate-500 font-medium mb-1">Coordonnées</p>
                              <div className="inline-block max-w-full bg-amber-50/90 text-slate-800 px-3 py-1.5 rounded-lg font-mono text-xs truncate">
                                {Number(activity.lat).toFixed(6)}, {Number(activity.lon).toFixed(6)}
                              </div>
                            </div>
                          ) : null}
                        </div>

                        <Button
                          variant="outline"
                          size="icon"
                          className={`h-9 w-9 rounded-xl shrink-0 ${
                            isRejected
                              ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed opacity-65'
                              : 'border-slate-200 hover:bg-red-50 hover:border-red-200'
                          }`}
                          onClick={() => handleDeleteClick(activity)}
                          disabled={isRejected || deleteActivityMutation.isPending}
                          title={
                            isRejected
                              ? 'Prélèvement rejeté : suppression verrouillée ici (à traiter dans Prélèvements des Chasseurs)'
                              : 'Supprimer ce prélèvement'
                          }
                        >
                          <Trash2 className={`h-4 w-4 ${isRejected ? 'text-slate-400' : 'text-red-600'}`} />
                        </Button>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </DialogContent>

      {/* Modale de confirmation SCODI avant suppression d'un prélèvement */}
      <AlertDialog
        open={Boolean(confirmDeleteActivity)}
        onOpenChange={(o) => {
          if (!o && !deleteActivityMutation.isPending) setConfirmDeleteActivity(null);
        }}
      >
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce prélèvement ?</AlertDialogTitle>
            <AlertDialogDescription>
              Voulez-vous vraiment supprimer{" "}
              <span className="font-semibold text-slate-900">
                {confirmDeleteActivity?.quantity || 1} × {confirmDeleteActivity?.species_name || "cette espèce"}
              </span>{" "}
              du carnet de chasse ? Cette action est irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteActivityMutation.isPending} className="whitespace-nowrap">
              Annuler
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmDeleteActivity) {
                  deleteActivityMutation.mutate(confirmDeleteActivity);
                }
              }}
              disabled={deleteActivityMutation.isPending}
              className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
            >
              {deleteActivityMutation.isPending ? "Suppression..." : "Supprimer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Modal d'agrandissement de photo (cadre strictement adapté à la photo) */}
      {selectedPhoto && (
        <Dialog open={!!selectedPhoto} onOpenChange={() => setSelectedPhoto(null)}>
          <DialogContent
            hideClose
            className="p-2.5 w-fit max-w-[calc(100vw-2rem)] max-h-[90vh] bg-white rounded-2xl border shadow-xl"
          >
            <DialogTitle className="sr-only">Photo agrandie</DialogTitle>
            <div className="relative inline-flex flex-col items-center justify-center">
              <AuthenticatedImage
                src={selectedPhoto}
                alt="Photo agrandie"
                loading="eager"
                className="block w-auto h-auto max-w-[calc(100vw-3.5rem)] max-h-[78vh] object-contain rounded-xl"
                fallback={
                  <div className="w-60 h-44 flex items-center justify-center bg-slate-50 rounded-xl text-slate-400">
                    <ImageIcon className="h-8 w-8" />
                  </div>
                }
              />
              <div className="mt-2.5 flex items-center justify-end gap-2 w-full">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 px-3 text-xs gap-1.5 whitespace-nowrap shrink-0"
                  onClick={async () => {
                    try {
                      const resp = await authenticatedFetch(selectedPhoto);
                      if (!resp.ok) throw new Error("Téléchargement impossible");
                      const blob = await resp.blob();
                      const ext = blob.type.includes("png") ? "png" : blob.type.includes("webp") ? "webp" : "jpg";
                      const objectUrl = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = objectUrl;
                      a.download = `photo-prelevement-${hunterId}.${ext}`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      URL.revokeObjectURL(objectUrl);
                    } catch {
                      toast({
                        title: "Erreur",
                        description: "Impossible de télécharger cette photo.",
                        variant: "destructive",
                      });
                    }
                  }}
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  <span>Télécharger</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-8 px-3 text-xs whitespace-nowrap shrink-0"
                  onClick={() => setSelectedPhoto(null)}
                >
                  Fermer
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Suppression directe: plus de boîte de confirmation */}
    </Dialog>
  );
}
