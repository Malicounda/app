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
import { AlertCircle, Calendar, Check, Clock, Crosshair, FileText, MapPin, Trash2, User, X } from "lucide-react";
import { useState } from "react";
import { useLocation } from "wouter";
import AgentTopHeader from "@/components/layout/AgentTopHeader";
import CitesMobileScrollArea from "@/pages/Cites/CitesMobileScrollArea";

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
  default_photo_url?: string | null;
  photo_mime?: string;
  photo_name?: string;
  status: "pending" | "approved" | "rejected";
  created_at: string;
};

function cleanDeclarationLocation(raw?: string | null): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  return s.replace(/\s*\[[^\]]*\d{4}-\d{2}-\d{2}[^\]]*\]\s*$/g, "").trim();
}

function getRemainingValidationBadge(
  createdAt: string,
  delayHours: number
): { label: string; tone: "ok" | "warn" | "expired" } {
  const hoursLimit = Math.max(1, Math.min(168, Math.round(delayHours || 24)));
  const createdMs = new Date(createdAt).getTime();
  if (!Number.isFinite(createdMs)) {
    return { label: `${hoursLimit}h pour valider`, tone: "ok" };
  }
  const deadlineMs = createdMs + hoursLimit * 60 * 60 * 1000;
  const remainingMs = deadlineMs - Date.now();
  if (remainingMs <= 0) {
    return { label: `Délai ${hoursLimit}h dépassé`, tone: "expired" };
  }
  const hours = Math.floor(remainingMs / (60 * 60 * 1000));
  const mins = Math.floor((remainingMs % (60 * 60 * 1000)) / (60 * 1000));
  const label =
    hours >= 1
      ? `${hours}h${mins > 0 ? String(mins).padStart(2, "0") : ""} rest.`
      : `${Math.max(1, mins)} min rest.`;
  return { label, tone: hours < Math.min(6, Math.ceil(hoursLimit / 4)) ? "warn" : "ok" };
}

export default function HuntingDeclarationsPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const [showRemoveAssociationConfirm, setShowRemoveAssociationConfirm] = useState(false);
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  const [rejectingDeclarationId, setRejectingDeclarationId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [pendingActionById, setPendingActionById] = useState<Record<number, "approve" | "reject">>({});
  const [resolvedIds, setResolvedIds] = useState<Record<number, true>>({});
  const [page, setPage] = useState(1);
  const pageSize = 6;

  // Chasseur connecté (cache fluide sans rechargement entre onglets)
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

  // Permis du chasseur (pré-cache)
  useQuery<Permit[]>({
    queryKey: ["/api/permits/hunter", hunter?.id],
    queryFn: () => apiRequest({ url: `/api/permits/hunter/${hunter?.id}`, method: "GET" }),
    enabled: !!hunter?.id,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // Association avec un guide de chasse
  const { data: guideAssociation, isLoading: isLoadingAssociation } = useQuery<{
    guide: any;
    associationId: number;
  } | null>({
    queryKey: ["/api/guide-hunter-associations", hunter?.id],
    queryFn: () => apiRequest({ url: `/api/guide-hunter-associations/hunter/${hunter?.id}`, method: "GET" }),
    enabled: !!hunter?.id,
    staleTime: 3 * 60_000,
    gcTime: 15 * 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // Option administrative : validation automatique et délai (défaut 24h)
  const { data: validationConfig } = useQuery<{
    autoApproveImmediate: boolean;
    autoApproveDelayHours: number;
  }>({
    queryKey: ["/api/settings/guide-declaration-validation"],
    queryFn: () =>
      apiRequest({
        url: "/api/settings/guide-declaration-validation",
        method: "GET",
      }),
    enabled: !!user,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const autoApproveImmediate = Boolean(validationConfig?.autoApproveImmediate);
  const validationDelayHours = Math.max(
    1,
    Math.min(168, Math.round(Number(validationConfig?.autoApproveDelayHours) || 24))
  );

  // Déclarations faites par le guide (mode léger sans Base64 inline)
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

  // Ne garder que les déclarations EN ATTENTE et faites par un guide
  const pendingGuideDeclarations = (Array.isArray(guideDeclarations) ? guideDeclarations : []).filter((d: any) => {
    const gid = d?.guide_id ?? d?.guideId;
    const isGuide = gid != null && !isNaN(Number(gid)) && Number(gid) > 0;
    const isCreatedByCurrentUser =
      typeof d?.user_id === "number" && typeof (user as any)?.id === "number" && d.user_id === (user as any).id;
    return d?.status === "pending" && isGuide && !isCreatedByCurrentUser && !resolvedIds[Number(d?.id)];
  });

  const sortedPending = pendingGuideDeclarations
    .slice()
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const reviewDeclarationMutation = useMutation({
    mutationFn: (data: { declarationId: number; action: "approve" | "reject"; notes?: string }) =>
      apiRequest({
        url: `/api/declaration-especes/${data.declarationId}/review`,
        method: "POST",
        data: { action: data.action, notes: data.notes },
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
                  ? { ...d, status: variables.action === "approve" ? "approved" : "rejected" }
                  : d
              )
            : old
      );
      toast({
        title: variables.action === "approve" ? "Déclaration approuvée" : "Déclaration rejetée",
        description:
          variables.action === "approve"
            ? "La déclaration du guide a été validée et ajoutée au carnet."
            : "La déclaration du guide a été rejetée.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/declaration-especes/guide-declarations"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities", user?.hunterId] });
      queryClient.invalidateQueries({ queryKey: ["hunter-active-guide"] });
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

  if (
    (isLoadingHunter && !hunter) ||
    (isLoadingDeclarations && guideDeclarations.length === 0 && !guideAssociation && isLoadingAssociation)
  ) {
    return (
      <div className="fixed inset-0 flex flex-col bg-slate-50">
        <AgentTopHeader />
        <div className="flex-1 p-8 flex items-center justify-center">
          <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-emerald-600" />
        </div>
      </div>
    );
  }

  if (!hunter) {
    return (
      <div className="container mx-auto py-8 px-4">
        <Card>
          <CardHeader>
            <CardTitle>Accès refusé</CardTitle>
            <CardDescription>Vous n&apos;êtes pas autorisé à accéder à cette page.</CardDescription>
          </CardHeader>
          <CardContent>
            <p>Cette fonctionnalité n&apos;est pas disponible pour votre compte.</p>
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

  // Association active uniquement si un objet guide valide est présent (évite crash sur cache offline / objet vide)
  const activeGuideAssociation =
    guideAssociation && typeof guideAssociation === "object" && guideAssociation.guide
      ? guideAssociation
      : null;
  const activeGuideDisplayName = activeGuideAssociation
    ? [activeGuideAssociation.guide?.firstName, activeGuideAssociation.guide?.lastName]
        .filter(Boolean)
        .join(" ")
        .trim() || "Guide de chasse"
    : "";

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-slate-50">
      <AgentTopHeader />

      {/* ═══ BLOC SUPÉRIEUR FIXE TOUJOURS VISIBLE : Titre + Guide Associé + Info 24h ═══ */}
      <div className="shrink-0 bg-white border-b border-slate-200 shadow-2xs z-10">
        <div className="max-w-6xl mx-auto px-3 sm:px-5 py-2.5 space-y-2">
          {/* Ligne 1 : Titre + compteur + bouton retour desktop */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="h-4 w-4 sm:h-5 sm:w-5 text-emerald-700 shrink-0" />
              <h1 className="text-base sm:text-xl font-bold text-slate-900 truncate">
                Déclarations des Guides
              </h1>
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
                  pendingGuideDeclarations.length > 0
                    ? "bg-amber-100 text-amber-800 border border-amber-200"
                    : "bg-emerald-100 text-emerald-800"
                }`}
              >
                {pendingGuideDeclarations.length} en attente
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLocation("/dashboard")}
              className="hidden md:inline-flex h-8 text-xs bg-white shrink-0"
            >
              Tableau de bord
            </Button>
          </div>

          {/* Ligne 2 : Carte Guide Associé (toujours visible, compacte Web et APK) */}
          {activeGuideAssociation ? (
            <div className="flex items-center justify-between gap-2.5 rounded-xl border border-blue-200/90 bg-blue-50/70 px-3 py-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <User className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-blue-700 leading-none">
                    Guide associé actif
                  </div>
                  <div className="text-sm sm:text-base font-bold text-slate-900 truncate mt-0.5">
                    {activeGuideDisplayName}
                  </div>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowRemoveAssociationConfirm(true)}
                className="h-8 px-2.5 text-xs font-semibold text-red-600 border-red-200 bg-white hover:bg-red-50 hover:text-red-700 rounded-lg shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5 sm:mr-1" />
                <span className="hidden sm:inline">Retirer</span>
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 rounded-full bg-slate-200 text-slate-600 flex items-center justify-center shrink-0">
                  <User className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-800 truncate">Aucun guide associé</div>
                  <div className="text-[11px] text-slate-500 truncate">
                    Votre guide peut vous associer depuis son compte.
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Ligne 3 : Bandeau compact délai de validation (dynamique) */}
          <div className="flex items-center gap-2 rounded-xl border border-amber-200/90 bg-amber-50/90 px-3 py-1.5 text-[11px] sm:text-xs text-amber-950">
            <Clock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
            <span className="leading-snug truncate">
              {autoApproveImmediate ? (
                <strong>Validation automatique activée</strong>
              ) : (
                <>
                  <strong>Délai de validation : {validationDelayHours}h</strong> - Validez ou rejetez
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* ═══ ZONE DÉDIÉE AU SCROLL : UNIQUEMENT LES DÉCLARATIONS DÉFILENT (EFFET ÉLASTIQUE ET FIN DE LISTE) ═══ */}
      <CitesMobileScrollArea
        itemCount={sortedPending.length}
        endLabel="Fin des déclarations"
        contentClassName="max-w-6xl mx-auto px-3 sm:px-5 pt-3 pb-28 space-y-2.5"
      >
          {/* Liste continue des déclarations */}
          {pendingGuideDeclarations.length === 0 ? (
            <div className="text-center py-8 sm:py-12 px-4 bg-white rounded-2xl border border-slate-200/80 shadow-2xs">
              <div className="inline-flex items-center justify-center w-12 h-12 bg-emerald-100 rounded-full mb-3">
                <Check className="h-6 w-6 text-emerald-700" />
              </div>
              <h3 className="text-base sm:text-lg font-semibold text-slate-900 mb-1">
                Aucune déclaration en attente
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 mb-4 max-w-md mx-auto">
                Toutes les déclarations soumises par votre guide ont été traitées. Les déclarations validées apparaissent dans votre Carnet.
              </p>
              <Alert className="max-w-md mx-auto bg-blue-50 border-blue-200 text-left">
                <AlertCircle className="h-4 w-4 text-blue-600" />
                <AlertTitle className="text-blue-800 text-xs sm:text-sm">Rappel</AlertTitle>
                <AlertDescription className="text-blue-700 text-xs">
                  {autoApproveImmediate
                    ? "Les nouvelles déclarations de votre guide sont validées et ajoutées automatiquement à votre carnet."
                    : `Dès que votre guide déclare une prise, elle s'affiche ici avec un délai de ${validationDelayHours}h.`}
                </AlertDescription>
              </Alert>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3.5">
              {sortedPending.map((declaration) => {
                const deadline = getRemainingValidationBadge(declaration.created_at, validationDelayHours);
                const deadlineClass =
                  deadline.tone === "expired"
                    ? "bg-red-50 text-red-700 border-red-200"
                    : deadline.tone === "warn"
                      ? "bg-amber-50 text-amber-800 border-amber-200"
                      : "bg-emerald-50 text-emerald-800 border-emerald-200";
                const customImgSrc = declaration.photo_data
                  ? `data:${declaration.photo_mime || "image/jpeg"};base64,${declaration.photo_data}`
                  : declaration.has_photo || declaration.photo_url
                    ? stripTokenQueryParam(
                        declaration.photo_url || `/api/hunting-reports/${declaration.id}/photo`
                      )
                    : null;
                const defaultSpeciesSrc =
                  !customImgSrc && declaration.default_photo_url
                    ? stripTokenQueryParam(declaration.default_photo_url)
                    : null;
                const imgSrc = customImgSrc || defaultSpeciesSrc || null;
                const isCatalogPhoto = !customImgSrc && Boolean(defaultSpeciesSrc);
                const cleanedLocation = cleanDeclarationLocation(declaration.location);

                // Association active uniquement si un objet guide valide est présent (évite crash sur cache offline / objet vide)
  const activeGuideAssociation =
    guideAssociation && typeof guideAssociation === "object" && guideAssociation.guide
      ? guideAssociation
      : null;
  const activeGuideDisplayName = activeGuideAssociation
    ? [activeGuideAssociation.guide?.firstName, activeGuideAssociation.guide?.lastName]
        .filter(Boolean)
        .join(" ")
        .trim() || "Guide de chasse"
    : "";

  return (
                  <article
                    key={declaration.id}
                    className="overflow-hidden border border-slate-200/90 rounded-2xl shadow-2xs bg-white transition-shadow active:shadow-none sm:hover:shadow-md"
                  >
                    <div className="p-3 space-y-2.5">
                      {/* Ligne principale : Photo nette + Titre espèce + Date + Guide + Délai */}
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => imgSrc && setExpandedImage(imgSrc)}
                          disabled={!imgSrc}
                          aria-label={imgSrc ? `Agrandir la photo de ${declaration.nom_espece}` : declaration.nom_espece}
                          className={`relative w-[68px] h-[68px] rounded-xl bg-slate-100 border border-slate-200/90 flex items-center justify-center overflow-hidden shrink-0 ${
                            imgSrc ? "cursor-zoom-in active:scale-95 transition-transform" : "cursor-default"
                          }`}
                        >
                          {imgSrc ? (
                            <>
                              <AuthenticatedImage
                                src={imgSrc}
                                alt={`Photo de ${declaration.nom_espece}`}
                                className="w-full h-full object-cover"
                                fallback={
                                  <Crosshair className="h-5 w-5 text-slate-400" />
                                }
                              />
                              {isCatalogPhoto && (
                                <span className="absolute bottom-0 inset-x-0 bg-slate-900/60 text-white text-[9px] font-medium text-center py-0.5 leading-none">
                                  Catalogue
                                </span>
                              )}
                            </>
                          ) : (
                            <Crosshair className="h-6 w-6 text-slate-400" />
                          )}
                        </button>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-[15px] font-bold text-slate-900 leading-tight line-clamp-1 min-w-0">
                              {declaration.nom_espece}
                            </h3>
                            <span className="text-[11px] text-slate-500 flex items-center gap-1 shrink-0 whitespace-nowrap pt-0.5">
                              <Calendar className="h-3 w-3" />
                              {format(new Date(declaration.created_at), "dd MMM", { locale: fr })}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs text-slate-600 inline-flex items-center gap-1 truncate max-w-[160px]">
                              <User className="h-3 w-3 text-slate-400 shrink-0" />
                              <span className="truncate">{declaration.guideName || "Guide"}</span>
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap ${deadlineClass}`}
                            >
                              <Clock className="h-2.5 w-2.5 shrink-0" />
                              {deadline.label}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1 pt-0.5 text-[11px]">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold whitespace-nowrap">
                              Qté {declaration.quantity || 1}
                            </span>
                            {declaration.sexe && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 whitespace-nowrap">
                                {declaration.sexe}
                              </span>
                            )}
                            {declaration.permit_number && (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold whitespace-nowrap truncate max-w-full">
                                {declaration.permit_number}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Localisation propre sans timestamp brut */}
                      {cleanedLocation && (
                        <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5 min-w-0">
                          <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          <span className="truncate">{cleanedLocation}</span>
                        </div>
                      )}

                      {declaration.observations && (
                        <p className="text-xs text-slate-600 line-clamp-2 px-0.5">{declaration.observations}</p>
                      )}

                      {/* Barre d'actions tactiles */}
                      {declaration.status === "pending" && (
                        <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2">
                          <Button
                            onClick={() => {
                              if (pendingActionById[declaration.id] || resolvedIds[declaration.id]) return;
                              reviewDeclarationMutation.mutate({
                                declarationId: declaration.id,
                                action: "approve",
                                notes: "",
                              });
                            }}
                            className="bg-emerald-600 hover:bg-emerald-700 h-9 rounded-xl font-semibold text-xs whitespace-nowrap"
                            size="sm"
                            disabled={Boolean(pendingActionById[declaration.id]) || Boolean(resolvedIds[declaration.id])}
                          >
                            <Check className="h-3.5 w-3.5 mr-1 shrink-0" />
                            {pendingActionById[declaration.id] === "approve" ? "Validation..." : "Approuver"}
                          </Button>
                          <Button
                            onClick={() => {
                              if (pendingActionById[declaration.id] || resolvedIds[declaration.id]) return;
                              setRejectingDeclarationId(declaration.id);
                              setRejectReason("");
                            }}
                            variant="outline"
                            className="h-9 rounded-xl font-semibold text-xs border-red-200 text-red-600 bg-red-50/60 hover:bg-red-100 hover:text-red-700 whitespace-nowrap"
                            size="sm"
                            disabled={Boolean(pendingActionById[declaration.id]) || Boolean(resolvedIds[declaration.id])}
                          >
                            <X className="h-3.5 w-3.5 mr-1 shrink-0" />
                            {pendingActionById[declaration.id] === "reject" ? "Rejet..." : "Rejeter"}
                          </Button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
      </CitesMobileScrollArea>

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
      {showRemoveAssociationConfirm && activeGuideAssociation && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[300] p-4">
          <div className="bg-white rounded-2xl p-5 sm:p-6 max-w-md w-full shadow-xl">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 bg-red-100 rounded-full">
                <AlertCircle className="h-5 w-5 text-red-600" />
              </div>
              <h3 className="text-lg font-semibold text-gray-900">Supprimer l&apos;association</h3>
            </div>
            <p className="text-sm text-gray-600 mb-4">
              Êtes-vous sûr de vouloir supprimer l&apos;association avec{" "}
              <strong>{activeGuideDisplayName}</strong> ?
            </p>
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-4">
              <p className="text-amber-800 text-xs sm:text-sm">
                <strong>Note :</strong> Les déclarations en attente seront conservées mais aucune nouvelle déclaration ne pourra être effectuée par ce guide.
              </p>
            </div>
            <div className="flex gap-2.5 justify-end">
              <Button variant="outline" className="rounded-xl" onClick={() => setShowRemoveAssociationConfirm(false)}>
                Annuler
              </Button>
              <Button
                onClick={() => {
                  removeAssociationMutation.mutate(activeGuideAssociation.associationId);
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
            <h3 className="text-lg font-semibold text-gray-900 mb-1.5">Motif du rejet</h3>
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
                    action: "reject",
                    notes: rejectReason || "Déclaration rejetée",
                  });
                  setRejectingDeclarationId(null);
                  setRejectReason("");
                }}
                variant="destructive"
                className="bg-red-600 hover:bg-red-700 rounded-xl"
                disabled={reviewDeclarationMutation.isPending}
              >
                {reviewDeclarationMutation.isPending ? "Rejet en cours..." : "Confirmer le rejet"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
