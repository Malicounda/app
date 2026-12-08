import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useHunters } from "@/lib/hooks/useHunters";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { zodResolver } from "@hookform/resolvers/zod";
import type { Hunter } from "@shared/schema";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, Loader2, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

type AttachmentItem = {
  type: string;
  present: boolean;
  status?: "expired" | "dueSoon" | "valid" | "missing";
  expiryDate?: string | null;
  daysLeft?: number;
  mime?: string;
  name?: string;
};

type AttachmentsStatusResponse = {
  updatedAt: string | null;
  items: AttachmentItem[];
};

interface PermitCategory {
  id: string;
  name: string;
  price: number;
  durationYears: number;
}

const permitFormSchema = z.object({
  permitNumber: z.string().min(3, { message: "Numéro de permis invalide" }),
  hunterId: z.coerce.number().min(1, { message: "Veuillez sélectionner un chasseur" }),
  categoryId: z.string().min(1, { message: "Veuillez sélectionner une catégorie" }),
  issueDate: z.string().refine((val) => !isNaN(Date.parse(val)), { message: "Date d'émission invalide" }),
  price: z.coerce.number().min(1, { message: "Le prix doit être défini (> 0 FCFA) dans les paramètres" }),
  receiptNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{7}\/[0-9]{2} [A-Z]{2}$/u, {
      message: "Format attendu: 1234567/24 AB",
    })
    .refine((v) => !/PLACEDOR/i.test(v), { message: "numéro invalide" }),
});

type PermitFormData = z.infer<typeof permitFormSchema>;

interface PermitFormProps {
  permitId?: number;
  open: boolean;
  onClose: () => void;
}

const ATTACHMENT_LABELS: Record<string, string> = {
  idCardDocument: "Pièce d'identité",
  weaponPermit: "Permis de Port d'Arme",
  hunterPhoto: "Photo du Chasseur",
  treasuryStamp: "Timbre Impôt",
  weaponReceipt: "Quittance Trésor (Arme)",
  insurance: "Assurance",
  moralCertificate: "Club de Tir / Justificatif",
};

function getCategoryGroup(categoryId: string): "resident" | "coutumier" | "touriste" | "autre" {
  const c = (categoryId || "").toLowerCase();
  if (c.includes("resident")) return "resident";
  if (c.includes("coutumier")) return "coutumier";
  if (c.includes("touriste") || c.includes("touristique")) return "touriste";
  return "autre";
}

function filterCategoriesForHunter(all: PermitCategory[], hunterCategory: string): PermitCategory[] {
  switch (hunterCategory.toLowerCase()) {
    case "resident":
      return all.filter(
        (c) =>
          c.id.includes("resident") &&
          !c.id.includes("coutumier") &&
          !c.id.includes("touriste")
      );
    case "coutumier":
      return all.filter((c) => c.id.includes("coutumier"));
    case "touristique":
    case "touriste":
      return all.filter((c) => c.id.includes("touriste"));
    default:
      return all;
  }
}

export default function PermitForm({ permitId, open, onClose }: PermitFormProps) {
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hunterSearch, setHunterSearch] = useState("");
  const [errorModal, setErrorModal] = useState<{ open: boolean; title: string; description: string }>({
    open: false,
    title: "",
    description: "",
  });

  const isEditing = !!permitId;
  const { allHunters, huntersLoading, error: huntersError } = useHunters();

  const form = useForm<PermitFormData>({
    resolver: zodResolver(permitFormSchema),
    mode: "onChange",
    defaultValues: {
      permitNumber: "",
      hunterId: 0,
      categoryId: "",
      issueDate: format(new Date(), "yyyy-MM-dd"),
      price: 0,
      receiptNumber: "",
    },
  });

  const watchedHunterId = form.watch("hunterId");
  const watchedCategoryId = form.watch("categoryId");
  const watchedPrice = form.watch("price");

  // 1. Flag override national
  const { data: nationalOverride } = useQuery<{ enabled: boolean }>({
    queryKey: ["/api/settings/national-override"],
    queryFn: () => apiRequest<{ enabled: boolean }>({ url: "/api/settings/national-override", method: "GET" }),
    enabled: open,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  // 2. Liste nationale si override activé
  const { data: nationalHunters = [], isLoading: nationalHuntersLoading } = useQuery<Hunter[]>({
    queryKey: ["/api/hunters/all", nationalOverride?.enabled],
    enabled: open && Boolean(nationalOverride?.enabled),
    queryFn: () => apiRequest<Hunter[]>({ url: "/api/hunters/all", method: "GET" }),
    staleTime: 2 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // 3. Chasseurs éligibles (demandes approuvées)
  const { data: eligibleHunters = [], isLoading: eligibleHuntersLoading } = useQuery<Hunter[]>({
    queryKey: ["/api/hunters/eligible-for-permit"],
    queryFn: () => apiRequest<Hunter[]>({ url: "/api/hunters/eligible-for-permit", method: "GET" }),
    enabled: open && !nationalOverride?.enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // 4. Campagne active (source de vérité pour la saison)
  const { data: campaign, isLoading: campaignLoading } = useQuery<any>({
    queryKey: ["/api/settings/campaign"],
    queryFn: () => apiRequest<any>({ url: "/api/settings/campaign", method: "GET" }),
    enabled: open,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const seasonYear = useMemo(() => {
    if (campaign?.year && String(campaign.year).trim()) return String(campaign.year).trim();
    const startYear = campaign?.startDate ? new Date(campaign.startDate).getFullYear() : new Date().getFullYear();
    const endYear = campaign?.endDate ? new Date(campaign.endDate).getFullYear() : startYear;
    return `${startYear}-${endYear}`;
  }, [campaign]);

  // 5. Catégories et tarifs dynamiques pour la saison (avec repli SQL sur le dernier tarif actif > 0)
  const { data: rawCategories = [], isLoading: categoriesLoading } = useQuery<any[]>({
    queryKey: ["/api/permit-categories", "active", seasonYear],
    queryFn: () =>
      apiRequest<any[]>({
        url: `/api/permit-categories?activeOnly=true&season=${encodeURIComponent(seasonYear)}&fallbackLatest=true`,
        method: "GET",
      }),
    enabled: open && Boolean(seasonYear),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  const permitCategories: PermitCategory[] = useMemo(
    () =>
      (Array.isArray(rawCategories) ? rawCategories : []).map((c: any) => ({
        id: String(c.key),
        name: String(c.labelFr + (c.sousCategorie ? ` (${c.sousCategorie})` : "")),
        price: Number(c.priceXof || 0),
        durationYears: c.defaultValidityDays ? Number(c.defaultValidityDays) / 365 : 0,
      })),
    [rawCategories]
  );

  // 6. Liste des chasseurs selon contexte
  const hunters = useMemo(() => {
    if (nationalOverride?.enabled) return Array.isArray(nationalHunters) ? nationalHunters : [];
    if (Array.isArray(eligibleHunters) && eligibleHunters.length > 0) return eligibleHunters;
    return Array.isArray(allHunters) ? allHunters : [];
  }, [nationalOverride?.enabled, nationalHunters, eligibleHunters, allHunters]);

  const filteredHunters = useMemo(() => {
    const q = hunterSearch.trim().toLowerCase();
    if (!q) return hunters;
    return hunters.filter((h) => {
      const full = `${h.firstName || ""} ${h.lastName || ""}`.toLowerCase();
      const idNum = String(h.idNumber || "").toLowerCase();
      const phone = String((h as any).phone || "").toLowerCase();
      return full.includes(q) || idNum.includes(q) || phone.includes(q);
    });
  }, [hunters, hunterSearch]);

  const selectedHunter = useMemo(
    () => hunters.find((h) => Number(h.id) === Number(watchedHunterId)) || null,
    [hunters, watchedHunterId]
  );

  const filteredCategories = useMemo(
    () => filterCategoriesForHunter(permitCategories, String(selectedHunter?.category || "")),
    [permitCategories, selectedHunter?.category]
  );

  // 7. Pièces jointes du chasseur sélectionné (1 seule requête mise en cache — plus de double appel)
  const { data: attachmentsStatus = null, isFetching: attachmentsLoading } = useQuery<AttachmentsStatusResponse | null>({
    queryKey: [`/api/attachments/${watchedHunterId}`],
    queryFn: () =>
      apiRequest<AttachmentsStatusResponse>({
        url: `/api/attachments/${watchedHunterId}`,
        method: "GET",
      }),
    enabled: open && watchedHunterId > 0,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  // Synchroniser la catégorie sélectionnée et son prix dès que les catégories ou le chasseur changent
  useEffect(() => {
    if (filteredCategories.length === 0) return;
    const currentCatId = form.getValues("categoryId");
    const match = filteredCategories.find((c) => c.id === currentCatId);
    if (match) {
      if (Number(form.getValues("price")) !== match.price) {
        form.setValue("price", match.price, { shouldValidate: true });
      }
    } else {
      form.setValue("categoryId", filteredCategories[0].id, { shouldValidate: true });
      form.setValue("price", filteredCategories[0].price, { shouldValidate: true });
    }
  }, [filteredCategories, form]);

  // Signaler erreur de chargement chasseurs si besoin
  useEffect(() => {
    if (huntersError) {
      toast({
        title: "Erreur",
        description: "Impossible de charger la liste des chasseurs",
        variant: "destructive",
      });
    }
  }, [huntersError, toast]);

  const generatePermitNumber = async (): Promise<string> => {
    try {
      const data = await apiRequest<{ permitNumber: string }>({
        url: "/api/permits/generate-number",
        method: "POST",
      });
      if (data?.permitNumber) return data.permitNumber;
      throw new Error("Numéro de permis vide");
    } catch {
      const currentYear = new Date().getFullYear();
      const timestamp = Date.now().toString().slice(-6);
      return `P-SN-${currentYear}-FB${timestamp.slice(-3)}`;
    }
  };

  const renderStatusBadge = (item: AttachmentItem) => {
    const status = item.status ?? (item.present ? "valid" : "missing");
    const cls =
      status === "expired" || status === "dueSoon"
        ? "bg-amber-50 text-amber-800 border-amber-200"
        : status === "valid"
          ? "bg-emerald-50 text-emerald-800 border-emerald-200"
          : "bg-slate-100 text-slate-600 border-slate-200";
    const statusText =
      status === "expired"
        ? "Expiré"
        : status === "dueSoon"
          ? "À mettre à jour"
          : status === "valid"
            ? "Fourni"
            : "Manquant";
    const tooltip =
      item.type === "treasuryStamp" && item.expiryDate
        ? `${statusText} — Expire le ${item.expiryDate}${status === "dueSoon" && item.daysLeft !== undefined ? ` (${item.daysLeft} j)` : ""}`
        : statusText;

    return (
      <span
        key={item.type}
        className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${cls}`}
        title={tooltip}
      >
        {ATTACHMENT_LABELS[item.type] || item.type} : {statusText}
      </span>
    );
  };

  async function onSubmit(data: PermitFormData) {
    setIsSubmitting(true);
    try {
      if (!data.hunterId || !data.categoryId) {
        throw new Error("Veuillez remplir tous les champs obligatoires");
      }

      if (!data.permitNumber || data.permitNumber.trim() === "") {
        const generatedNumber = await generatePermitNumber();
        form.setValue("permitNumber", generatedNumber);
        data.permitNumber = generatedNumber;
      }

      const category = permitCategories.find((c) => c.id === data.categoryId);
      if (!category) throw new Error("Catégorie de permis invalide");

      const currentHunter = hunters.find((h) => Number(h.id) === Number(data.hunterId));
      if (!currentHunter) throw new Error("Chasseur non trouvé dans la liste");

      // Vérifier les documents obligatoires du chasseur avant création
      const requiredTypes = [
        "idCardDocument",
        "weaponPermit",
        "hunterPhoto",
        "treasuryStamp",
        "weaponReceipt",
        "insurance",
      ];
      const items = attachmentsStatus?.items || [];
      const missingOrInvalid = items.filter((it) => {
        if (!it || !requiredTypes.includes(it.type)) return false;
        const st = it.status ?? (it.present ? "valid" : "missing");
        return !it.present || st === "missing" || st === "expired";
      });
      const missingRequired = requiredTypes.filter(
        (rt) => !items.some((it) => it?.type === rt && it.present && (it.status ?? "valid") === "valid")
      );
      if (!attachmentsStatus || missingOrInvalid.length > 0 || missingRequired.length > 0) {
        const details = (missingRequired.length > 0 ? missingRequired : missingOrInvalid.map((it) => it.type))
          .map((t) => ATTACHMENT_LABELS[t] || t)
          .join(", ");
        setErrorModal({
          open: true,
          title: "Création du permis refusée",
          description: `Documents obligatoires manquants ou expirés${details ? ` : ${details}` : ""}`,
        });
        return;
      }

      // Vérifier l'état de la campagne pour les permis cynégétiques
      const targetGroup = getCategoryGroup(data.categoryId);
      if (["resident", "coutumier", "touriste"].includes(targetGroup) && campaign) {
        if (!campaign.isActive) {
          setErrorModal({
            open: true,
            title: "Campagne inactive",
            description:
              campaign.inactiveNotes ||
              "La campagne cynégétique est actuellement fermée. Vous ne pouvez pas délivrer de permis pour le moment.",
          });
          return;
        }
        if (campaign.endDate) {
          const end = new Date(campaign.endDate);
          const now = new Date();
          now.setHours(0, 0, 0, 0);
          end.setHours(23, 59, 59, 999);
          if (now > end) {
            setErrorModal({
              open: true,
              title: "Campagne terminée",
              description: "Impossible de délivrer ce permis : la campagne de chasse est terminée.",
            });
            return;
          }
        }
      }

      // Unicité par catégorie / gibier d'eau
      try {
        const existingPermits = await apiRequest<any[]>({
          url: `/api/permits/hunter/${data.hunterId}`,
          method: "GET",
        });
        const nowIso = new Date().toISOString().slice(0, 10);
        const isGibierEau = data.categoryId.toLowerCase().includes("gibier-eau");

        if (isGibierEau) {
          const waterfowlConflict = (existingPermits || []).some((p: any) => {
            const status = String(p.status || "").toLowerCase();
            const expiry = String(p.expiryDate || p.expiry_date || "");
            const catId = String(p.categoryId || p.category_id || "").toLowerCase();
            return status === "active" && expiry >= nowIso && catId.includes("gibier-eau");
          });
          if (waterfowlConflict) {
            setErrorModal({
              open: true,
              title: "Gibier d'Eau déjà actif",
              description:
                "Ce chasseur détient déjà un permis de Gibier d'Eau actif non épuisé. Attendez son expiration ou suspendez-le avant d'en créer un autre.",
            });
            return;
          }
        }

        const conflict = (existingPermits || []).some((p: any) => {
          const status = String(p.status || "").toLowerCase();
          const expiry = String(p.expiryDate || p.expiry_date || "");
          const catId = String(p.categoryId || p.category_id || "");
          const sameGroup = getCategoryGroup(catId) === targetGroup && targetGroup !== "autre";
          const isExistingWaterfowl = catId.toLowerCase().includes("gibier-eau");
          return status === "active" && expiry >= nowIso && sameGroup && !isExistingWaterfowl && !isGibierEau;
        });
        if (conflict) {
          setErrorModal({
            open: true,
            title: "Conflit de catégorie",
            description:
              "Ce chasseur a déjà un permis actif dans cette grande catégorie (résident / coutumier / touriste). Attendez l'expiration ou suspendez le permis existant.",
          });
          return;
        }
      } catch (e) {
        console.warn("[PermitForm] Vérification d'unicité échouée:", e);
      }

      const issueDate = new Date();
      form.setValue("issueDate", format(issueDate, "yyyy-MM-dd"));

      let permitType = "petite-chasse";
      if (category.id.includes("grande")) permitType = "grande-chasse";
      else if (category.id.includes("gibier-eau")) permitType = "gibier-eau";

      const permitData = {
        permitNumber: data.permitNumber,
        hunterId: parseInt(data.hunterId.toString(), 10),
        issueDate: format(issueDate, "yyyy-MM-dd"),
        status: "active",
        price: parseFloat(data.price.toString()),
        type: permitType,
        categoryId: category.id,
        area: "Sénégal",
        receiptNumber: data.receiptNumber,
        weapons: category.id.includes("grande-chasse") ? "Carabine" : "Fusil",
      };

      try {
        await apiRequest<any>({
          url: isEditing ? `/api/permits/${permitId}` : "/api/permits",
          method: isEditing ? "PUT" : "POST",
          data: permitData,
        });

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["/api/permits"] }),
          queryClient.invalidateQueries({ queryKey: ["/api/stats"] }),
        ]);

        toast({
          title: isEditing ? "Permis mis à jour" : "Permis créé",
          description: `Le permis ${data.permitNumber} a été ${isEditing ? "mis à jour" : "créé"} avec succès.`,
        });
        onClose();
      } catch (error: any) {
        const serverMessage = error?.response?.data?.message || error?.message || "Une erreur est survenue";
        setErrorModal({
          open: true,
          title: "Création du permis refusée",
          description: serverMessage,
        });
      }
    } catch (error) {
      toast({
        title: "Erreur",
        description: error instanceof Error ? error.message : "Erreur lors de l'enregistrement du permis",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  const isInitialLoading =
    (huntersLoading && hunters.length === 0) ||
    (eligibleHuntersLoading && eligibleHunters.length === 0 && !nationalOverride?.enabled) ||
    (nationalHuntersLoading && nationalHunters.length === 0 && Boolean(nationalOverride?.enabled)) ||
    (campaignLoading && !campaign) ||
    (categoriesLoading && permitCategories.length === 0);

  return (
    <>
      <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
        <DialogContent className="w-[95vw] max-w-[560px] max-h-[90dvh] overflow-y-auto p-4 sm:p-6 rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg sm:text-xl font-bold text-slate-900">
              {isEditing ? "Modifier un Permis" : "Ajouter un Permis"}
            </DialogTitle>
            <DialogDescription className="text-xs sm:text-sm text-slate-500">
              {isEditing
                ? "Modifiez les informations du permis de chasse"
                : "Créez un nouveau permis de chasse pour un chasseur"}
              {seasonYear ? ` — Saison ${seasonYear}` : ""}
            </DialogDescription>
          </DialogHeader>

          {isInitialLoading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 className="h-6 w-6 animate-spin text-emerald-700" />
              <span className="text-sm">Chargement des données...</span>
            </div>
          ) : (
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                {/* Recherche rapide + Sélection du chasseur */}
                <div className="space-y-2">
                  {!isEditing && hunters.length > 6 && (
                    <div className="relative">
                      <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <Input
                        type="text"
                        value={hunterSearch}
                        onChange={(e) => setHunterSearch(e.target.value)}
                        placeholder="Filtrer un chasseur (nom, N° pièce)..."
                        className="h-9 pl-8 pr-8 text-xs sm:text-sm bg-slate-50"
                      />
                      {hunterSearch && (
                        <button
                          type="button"
                          onClick={() => setHunterSearch("")}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          aria-label="Effacer le filtre"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  <FormField
                    control={form.control}
                    name="hunterId"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          Sélection du chasseur{" "}
                          <span className="text-xs font-normal text-slate-500">
                            ({filteredHunters.length} disponible{filteredHunters.length > 1 ? "s" : ""})
                          </span>
                        </FormLabel>
                        <Select
                          onValueChange={async (value) => {
                            const id = parseInt(value, 10);
                            field.onChange(id);
                            if (id && !isEditing) {
                              const num = await generatePermitNumber();
                              form.setValue("permitNumber", num, { shouldValidate: true });
                            }
                          }}
                          value={field.value > 0 ? field.value.toString() : ""}
                          disabled={isEditing}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Sélectionner un chasseur" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent className="max-h-60">
                            {filteredHunters.length > 0 ? (
                              filteredHunters.map((hunter) => (
                                <SelectItem key={hunter.id} value={hunter.id.toString()}>
                                  {hunter.firstName} {hunter.lastName}
                                  {hunter.idNumber ? ` — ${hunter.idNumber}` : ""}
                                </SelectItem>
                              ))
                            ) : (
                              <div className="px-3 py-2 text-xs text-slate-500">
                                Aucun chasseur éligible. Validez une demande dans « Réception des Demandes de Permis ».
                              </div>
                            )}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                {/* Numéro de permis */}
                <FormField
                  control={form.control}
                  name="permitNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Numéro de Permis</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          readOnly={!isEditing}
                          aria-readonly={!isEditing}
                          placeholder="Auto-généré après sélection du chasseur"
                          className={`${!isEditing ? "bg-slate-100 text-slate-800 cursor-not-allowed" : ""} text-center font-bold text-base sm:text-lg`}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {/* Documents du chasseur */}
                {watchedHunterId > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <div className="text-xs font-semibold text-slate-700">Documents du chasseur</div>
                    {attachmentsLoading ? (
                      <div className="text-xs text-slate-500 flex items-center gap-1.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Vérification des documents...
                      </div>
                    ) : attachmentsStatus && attachmentsStatus.items?.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {attachmentsStatus.items.filter(Boolean).map((it) => renderStatusBadge(it))}
                      </div>
                    ) : (
                      <div className="text-xs text-slate-500">Aucun document trouvé.</div>
                    )}
                  </div>
                )}

                {/* Type de permis (affiche le tarif dynamique directement dans la liste) */}
                <FormField
                  control={form.control}
                  name="categoryId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Type de Permis</FormLabel>
                      <Select
                        onValueChange={(value) => {
                          field.onChange(value);
                          const cat = permitCategories.find((c) => c.id === value);
                          form.setValue("price", cat ? cat.price : 0, { shouldValidate: true });
                        }}
                        value={field.value || ""}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Sélectionner un type de permis" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent className="max-h-60">
                          {filteredCategories.map((category) => (
                            <SelectItem key={category.id} value={category.id}>
                              {category.name} —{" "}
                              {category.price > 0
                                ? `${category.price.toLocaleString("fr-FR")} FCFA`
                                : "Tarif non défini"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {/* Prix dynamique issu de Configuration du Système > Tarifs des Permis */}
                <FormField
                  control={form.control}
                  name="price"
                  render={({ field }) => {
                    const n = Number(field.value || 0);
                    const formatted = Number.isFinite(n) ? new Intl.NumberFormat("fr-FR").format(n) : "0";
                    return (
                      <FormItem>
                        <FormLabel>Prix (FCFA)</FormLabel>
                        <FormControl>
                          <Input
                            type="text"
                            readOnly
                            aria-readonly
                            value={formatted}
                            className={`cursor-not-allowed text-center font-bold text-base sm:text-lg ${
                              n > 0
                                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                                : "bg-amber-50 border-amber-300 text-amber-900"
                            }`}
                          />
                        </FormControl>
                        {watchedCategoryId && n <= 0 && (
                          <div className="mt-1.5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                            <span>
                              Tarif non configuré (0 FCFA) pour cette catégorie sur la saison {seasonYear}. Renseignez son prix dans <strong>Configuration du Système → Tarifs des Permis</strong>.
                            </span>
                          </div>
                        )}
                        <FormMessage />
                      </FormItem>
                    );
                  }}
                />

                {/* Numéro de quittance */}
                <FormField
                  control={form.control}
                  name="receiptNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Numéro de quittance</FormLabel>
                      <FormControl>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-600 select-none">N°</span>
                          <Input
                            type="text"
                            {...field}
                            placeholder="Exemple: 1234567/24 AB"
                            required
                            className="bg-amber-50/70 border-amber-200 focus:border-amber-400 tracking-wider font-bold text-base sm:text-lg placeholder:font-normal placeholder:text-sm text-center"
                            onPaste={(e) => e.preventDefault()}
                            onChange={(e) => {
                              let raw = e.target.value.toUpperCase();
                              raw = raw.replace(/[^0-9A-Z/. ]/g, "");
                              raw = raw.replace(/[.]/g, "").replace(/\s+/g, " ");
                              const only = raw.replace(/[^0-9A-Z]/g, "");
                              const digits = only.replace(/[^0-9]/g, "").slice(0, 9);
                              const letters = only.replace(/[^A-Z]/g, "").slice(0, 2);
                              let formatted = digits.slice(0, 7);
                              if (digits.length >= 7) {
                                formatted += "/";
                                const next2 = digits.slice(7, 9);
                                formatted += next2;
                                if (next2.length === 2) {
                                  formatted += ` ${letters}`;
                                }
                              }
                              field.onChange(formatted);
                            }}
                            autoComplete="off"
                          />
                        </div>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <DialogFooter className="pt-2 gap-2 sm:gap-0">
                  <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
                    Annuler
                  </Button>
                  <Button
                    type="submit"
                    className="bg-emerald-700 hover:bg-emerald-800"
                    disabled={isSubmitting || watchedPrice <= 0 || !form.formState.isValid}
                  >
                    {isSubmitting ? "Enregistrement..." : isEditing ? "Mettre à jour" : "Enregistrer"}
                  </Button>
                </DialogFooter>
              </form>
            </Form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={errorModal.open} onOpenChange={(val) => setErrorModal((prev) => ({ ...prev, open: val }))}>
        <DialogContent className="w-[92vw] max-w-[500px] rounded-2xl">
          <DialogHeader>
            <DialogTitle>{errorModal.title || "Information"}</DialogTitle>
            <DialogDescription>{errorModal.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setErrorModal({ open: false, title: "", description: "" })}>Fermer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
