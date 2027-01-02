import { Button } from "@/components/ui/button";
import { DatePickerInput } from "@/components/ui/date-input";
import {
  Dialog,
  DialogContent,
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
import { apiRequest, queryClient } from "@/lib/queryClient";
import { zodResolver } from "@hookform/resolvers/zod";
import type { Hunter, Permit } from "@shared/schema";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Loader2, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

interface AnimalType {
  id: string;
  name: string;
  price: number;
  code?: string;
  speciesId?: number;
  quota: number | null;
  quotaUsed: number;
  quotaRemaining: number | null;
  quotaExhausted: boolean;
}

const HUNTING_TAXES_CACHE_KEY = "scodi_hunting_taxes_cache_v1";

function readCachedHuntingTaxes(): any[] {
  try {
    const raw = localStorage.getItem(HUNTING_TAXES_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.data) ? parsed.data : [];
  } catch {
    return [];
  }
}

const taxFormSchema = z.object({
  taxNumber: z.string().min(3, { message: "Numéro de taxe invalide" }),
  hunterId: z.coerce.number().min(1, { message: "Veuillez sélectionner un chasseur" }),
  permitId: z.coerce.number().min(1, { message: "Veuillez sélectionner un permis" }),
  animalTypeId: z.string().min(1, { message: "Veuillez sélectionner un type d'animal" }),
  quantity: z.coerce.number().min(1, { message: "La quantité doit être d'au moins 1" }),
  receiptNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{7}\/[0-9]{2} [A-Z]{2}$/u, { message: "Format attendu: 1234567/24 AB" })
    .refine((v) => !/PLACEDOR/i.test(v), { message: "numéro invalide" }),
  issueDate: z.string().refine((val) => !isNaN(Date.parse(val)), { message: "Date d'émission invalide" }),
  amount: z.coerce.number().min(1, { message: "Le montant doit être positif" }),
});

type TaxFormData = z.infer<typeof taxFormSchema>;

interface TaxFormProps {
  taxId?: number;
  open: boolean;
  onClose: () => void;
}

function generateTaxNumber(): string {
  const year = new Date().getFullYear();
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, "0");
  const randomLetter = String.fromCharCode(65 + Math.floor(Math.random() * 26));
  return `T-SN-${year}-${random}${randomLetter}`;
}

function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}+/gu, "")
    .replace(/[^a-z0-9]/g, "");
}

function isWaterfowlPermit(p: any | null): boolean {
  if (!p) return false;
  const t = normalizeText(String((p as any).type || ""));
  const c = normalizeText(String((p as any).categoryId || ""));
  return t === "gibierdeau" || c.includes("gibierdeau");
}

function isPetiteChassePermit(p: any | null): boolean {
  if (!p) return false;
  const t = normalizeText(String((p as any).type || ""));
  const c = normalizeText(String((p as any).categoryId || ""));
  return t === "petitechasse" || c.includes("petitechasse");
}

function filterEligiblePermits(allPermits: any[]): Permit[] {
  return (Array.isArray(allPermits) ? allPermits : []).filter((permit: any) => {
    const isExpired = permit?.expiryDate ? new Date(permit.expiryDate) < new Date() : false;
    const renewalsLen = Array.isArray(permit?.metadata?.renewals) ? permit.metadata.renewals.length : 0;
    if (isExpired && renewalsLen >= 2) return false;
    if (String(permit.status) === "suspended") return false;
    const t = String(permit.type || "").toLowerCase();
    const c = String(permit.categoryId || "").toLowerCase();
    if (t === "gibier-eau" || c.includes("gibier-eau")) return false;
    return ["active", "expired"].includes(String(permit.status));
  }) as Permit[];
}

export default function TaxForm({ taxId, open, onClose }: TaxFormProps) {
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hunterSearch, setHunterSearch] = useState("");
  const [loadedTaxAnimalName, setLoadedTaxAnimalName] = useState<string | null>(null);
  const [loadedTaxQuantity, setLoadedTaxQuantity] = useState<number>(0);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const isEditing = !!taxId;

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const form = useForm<TaxFormData>({
    resolver: zodResolver(taxFormSchema),
    mode: "onChange",
    defaultValues: {
      taxNumber: generateTaxNumber(),
      hunterId: 0,
      permitId: 0,
      animalTypeId: "",
      quantity: 1,
      receiptNumber: "",
      issueDate: format(new Date(), "yyyy-MM-dd"),
      amount: 0,
    },
  });

  const quantity = form.watch("quantity");
  const animalTypeId = form.watch("animalTypeId");
  const hunterId = form.watch("hunterId");
  const watchedPermitId = form.watch("permitId");

  // 1. Flag override national (mis en cache 5 min - zéro re-fetch inutile)
  const { data: nationalOverride } = useQuery<{ enabled: boolean }>({
    queryKey: ["/api/settings/national-override"],
    queryFn: () => apiRequest<{ enabled: boolean }>({ url: "/api/settings/national-override", method: "GET" }),
    enabled: open,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  const useNationalList = Boolean(nationalOverride?.enabled);

  // 2. Liste des chasseurs (1 seule requête mise en cache - plus de boucle infinie)
  const {
    data: rawHunters,
    isLoading: isLoadingHunters,
    error: huntersError,
  } = useQuery<Hunter[]>({
    queryKey: [useNationalList ? "/api/hunters/all" : "/api/hunters"],
    queryFn: () =>
      apiRequest<Hunter[]>({
        url: useNationalList ? "/api/hunters/all" : "/api/hunters",
        method: "GET",
      }),
    enabled: open,
    staleTime: 2 * 60_000,
    gcTime: 15 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // 3. Liste des permis de la portée en 1 SEULE requête (élimine le N+1 qui provoquait les 429 et le blocage !)
  const { data: allScopedPermits, isLoading: isLoadingAllPermits } = useQuery<Permit[]>({
    queryKey: ["/api/permits"],
    queryFn: () => apiRequest<Permit[]>({ url: "/api/permits", method: "GET" }),
    enabled: open,
    staleTime: 2 * 60_000,
    gcTime: 15 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // 4. Tarifs des taxes d'abattage + suivi des quotas en temps réel (avec cache local hors-ligne)
  const { data: rawHuntingTaxes } = useQuery<any>({
    queryKey: ["/api/settings/hunting-taxes"],
    queryFn: async () => {
      try {
        const res = await apiRequest<any>({ url: "/api/settings/hunting-taxes", method: "GET" });
        const rows = res && typeof res === "object" && "data" in res ? res.data : res;
        if (Array.isArray(rows)) {
          try {
            localStorage.setItem(
              HUNTING_TAXES_CACHE_KEY,
              JSON.stringify({ data: rows, cachedAt: Date.now() })
            );
          } catch {
            // ignore
          }
        }
        return res;
      } catch (err) {
        const cached = readCachedHuntingTaxes();
        if (cached.length > 0) return { ok: true, data: cached };
        throw err;
      }
    },
    enabled: open,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  // 5. Campagne en cours (1 seule requête mise en cache)
  const { data: campaign } = useQuery<{ startDate: string; endDate: string; isActive?: boolean }>({
    queryKey: ["/api/settings/campaign"],
    queryFn: () => apiRequest<any>({ url: "/api/settings/campaign", method: "GET" }),
    enabled: open,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  // 6. Détails de la taxe en mode édition
  const { data: editTaxData, isLoading: isLoadingEditTax } = useQuery<any>({
    queryKey: [`/api/taxes/${taxId}`],
    queryFn: () => apiRequest<any>({ url: `/api/taxes/${taxId}`, method: "GET" }),
    enabled: open && isEditing && Boolean(taxId),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const animalTypes: AnimalType[] = useMemo(() => {
    const rawRows =
      rawHuntingTaxes && typeof rawHuntingTaxes === "object" && "data" in rawHuntingTaxes
        ? (rawHuntingTaxes as any).data
        : rawHuntingTaxes;
    const rows = Array.isArray(rawRows) && rawRows.length > 0 ? rawRows : readCachedHuntingTaxes();
    if (!Array.isArray(rows)) return [];
    return rows.map((row: any) => {
      const quota = row.quota != null && Number.isFinite(Number(row.quota)) && Number(row.quota) > 0
        ? Math.round(Number(row.quota))
        : null;
      const quotaUsed = Math.max(0, Math.round(Number(row.quota_used || 0)));
      const quotaRemaining = quota !== null ? Math.max(0, quota - quotaUsed) : null;
      const quotaExhausted = Boolean(row.quota_exhausted ?? (quota !== null && quotaUsed >= quota));
      return {
        id: String(row.espece_id),
        name: String(row.espece_nom || ""),
        price: Number(row.prix_xof || 0),
        speciesId: Number(row.espece_id),
        quota,
        quotaUsed,
        quotaRemaining,
        quotaExhausted,
      };
    });
  }, [rawHuntingTaxes]);

  // Indexation instantanée des permis par hunterId en mémoire (< 1 ms)
  const permitsByHunterId = useMemo(() => {
    const map = new Map<number, Permit[]>();
    if (!Array.isArray(allScopedPermits)) return map;
    for (const p of allScopedPermits) {
      const hid = Number((p as any)?.hunterId);
      if (!Number.isFinite(hid) || hid <= 0) continue;
      const arr = map.get(hid);
      if (arr) arr.push(p);
      else map.set(hid, [p]);
    }
    return map;
  }, [allScopedPermits]);

  // Chasseurs disposant d'au moins un permis (sans aucun appel N+1 !)
  const hunters = useMemo(() => {
    const list = Array.isArray(rawHunters) ? rawHunters : [];
    if (list.length === 0) return [];
    // Si nationalOverride est activé, on ne filtre pas les chasseurs d'autres régions hors portée de /api/permits
    if (useNationalList) return list;
    // Si /api/permits a retourné des données, on garde uniquement les chasseurs avec au moins un permis (ou le chasseur en cours d'édition)
    if (permitsByHunterId.size > 0) {
      return list.filter((h) => permitsByHunterId.has(Number(h.id)) || (isEditing && Number(h.id) === Number(hunterId)));
    }
    return list;
  }, [rawHunters, permitsByHunterId, useNationalList, isEditing, hunterId]);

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

  // Repli ciblé (1 seule requête) uniquement si le chasseur sélectionné n'a pas ses permis dans allScopedPermits (ex: override national)
  const cachedHunterPermits = useMemo(
    () => (hunterId > 0 ? permitsByHunterId.get(Number(hunterId)) : undefined),
    [hunterId, permitsByHunterId]
  );

  const { data: fetchedHunterPermits, isFetching: isFetchingSingleHunterPermits } = useQuery<Permit[]>({
    queryKey: [`/api/permits/hunter/${hunterId}`],
    queryFn: () => apiRequest<Permit[]>({ url: `/api/permits/hunter/${hunterId}`, method: "GET" }),
    enabled: open && hunterId > 0 && (!cachedHunterPermits || cachedHunterPermits.length === 0),
    staleTime: 2 * 60_000,
    refetchOnWindowFocus: false,
  });

  const permits = useMemo(() => {
    if (hunterId <= 0) return [];
    const source = cachedHunterPermits && cachedHunterPermits.length > 0 ? cachedHunterPermits : fetchedHunterPermits || [];
    return filterEligiblePermits(source);
  }, [hunterId, cachedHunterPermits, fetchedHunterPermits]);

  // Permis sélectionné (directement depuis la liste en mémoire ; /api/permits inclut déjà metadata)
  const selectedPermit = useMemo(() => {
    if (!watchedPermitId) return null;
    return permits.find((p) => Number(p.id) === Number(watchedPermitId)) || null;
  }, [watchedPermitId, permits]);

  const campaignStart = useMemo(() => {
    const s = (campaign as any)?.startDate;
    return s ? new Date(s) : null;
  }, [campaign]);
  const campaignEnd = useMemo(() => {
    const e = (campaign as any)?.endDate;
    return e ? new Date(e) : null;
  }, [campaign]);

  const isPermitBlocked = useMemo(() => {
    if (!selectedPermit) return false;
    const renewalsLen = Array.isArray((selectedPermit as any)?.metadata?.renewals)
      ? (selectedPermit as any).metadata.renewals.length
      : 0;
    const isExpired = selectedPermit.expiryDate ? new Date(selectedPermit.expiryDate) < new Date() : false;
    return renewalsLen >= 2 && isExpired;
  }, [selectedPermit]);

  const filteredAnimalTypes = useMemo(() => {
    if (isWaterfowlPermit(selectedPermit)) return [] as AnimalType[];
    if (isPetiteChassePermit(selectedPermit)) {
      return animalTypes.filter((a) => a.name.toLowerCase().includes("phacoch"));
    }
    return animalTypes;
  }, [animalTypes, selectedPermit]);

  const selectedAnimalType = useMemo(
    () => animalTypes.find((a) => a.id === animalTypeId) || null,
    [animalTypes, animalTypeId]
  );

  // Solde disponible effectif pour l'espèce sélectionnée (en édition, on réintègre la quantité initiale de cette taxe)
  const effectiveQuotaRemaining = useMemo(() => {
    if (!selectedAnimalType || selectedAnimalType.quota === null) return null;
    const isSameEditingSpecies =
      isEditing &&
      Boolean(loadedTaxAnimalName) &&
      normalizeText(selectedAnimalType.name) === normalizeText(loadedTaxAnimalName || "");
    const baseRemaining = selectedAnimalType.quotaRemaining ?? 0;
    return isSameEditingSpecies
      ? Math.min(selectedAnimalType.quota, baseRemaining + Math.max(0, loadedTaxQuantity))
      : baseRemaining;
  }, [selectedAnimalType, isEditing, loadedTaxAnimalName, loadedTaxQuantity]);

  const isSelectedQuotaExceeded = useMemo(() => {
    if (effectiveQuotaRemaining === null) return false;
    const qtyNum = Math.max(1, Number(quantity) || 1);
    return effectiveQuotaRemaining <= 0 || qtyNum > effectiveQuotaRemaining;
  }, [effectiveQuotaRemaining, quantity]);

  // Option 1 hors-ligne : connexion obligatoire uniquement pour les espèces soumises à un quota national
  const isSelectedOfflineQuotaLocked = useMemo(
    () => !isOnline && Boolean(selectedAnimalType && selectedAnimalType.quota !== null && selectedAnimalType.quota > 0),
    [isOnline, selectedAnimalType]
  );

  // Réinitialiser le permis si le chasseur change et que le permis n'appartient pas au nouveau chasseur
  useEffect(() => {
    if (hunterId <= 0) {
      if (form.getValues("permitId") !== 0) form.setValue("permitId", 0);
      return;
    }
    if (isFetchingSingleHunterPermits) return;
    const currentPermitId = form.getValues("permitId");
    if (currentPermitId && permits.length > 0 && !permits.some((p) => Number(p.id) === Number(currentPermitId))) {
      form.setValue("permitId", 0);
    } else if (!currentPermitId && permits.length === 1 && !isEditing) {
      // Auto-sélection intelligente si le chasseur n'a qu'un seul permis éligible
      form.setValue("permitId", Number(permits[0].id), { shouldValidate: true });
    }
  }, [hunterId, permits, isFetchingSingleHunterPermits, form, isEditing]);

  // Si un permis Gibier d'Eau est sélectionné, vider immédiatement le type d'animal
  useEffect(() => {
    if (isWaterfowlPermit(selectedPermit) && form.getValues("animalTypeId")) {
      form.setValue("animalTypeId", "", { shouldValidate: true });
    }
  }, [selectedPermit, form]);

  // Recalculer automatiquement le montant quand la quantité ou l'animal change
  useEffect(() => {
    if (!animalTypeId) return;
    const animalType = animalTypes.find((a) => a.id === animalTypeId);
    if (animalType) {
      form.setValue("amount", animalType.price * (Number(quantity) || 1), { shouldValidate: true });
    }
  }, [quantity, animalTypeId, animalTypes, form]);

  // Pré-remplissage en mode édition
  useEffect(() => {
    if (!isEditing || !editTaxData) return;
    const t = editTaxData && (editTaxData as any).data ? (editTaxData as any).data : editTaxData;
    if (!t || typeof t !== "object") return;
    form.setValue("taxNumber", String(t.taxNumber || ""));
    form.setValue("hunterId", Number(t.hunterId || 0));
    form.setValue("permitId", Number(t.permitId || 0));
    form.setValue("quantity", Number(t.quantity || 1));
    form.setValue("receiptNumber", String(t.receiptNumber || ""));
    const dt = t.issueDate ? new Date(t.issueDate) : new Date();
    if (!isNaN(dt.getTime())) {
      form.setValue("issueDate", format(dt, "yyyy-MM-dd"));
    }
    form.setValue("amount", Number(t.amount || 0));
    if (t.animalType) setLoadedTaxAnimalName(String(t.animalType));
    setLoadedTaxQuantity(Number(t.quantity || 1));
  }, [isEditing, editTaxData, form]);

  // Mapper le nom de l'animal chargé vers son ID en mode édition
  useEffect(() => {
    if (!loadedTaxAnimalName || animalTypes.length === 0) return;
    const target = loadedTaxAnimalName.trim().toLowerCase();
    const match = animalTypes.find((a) => a.name.trim().toLowerCase() === target);
    if (match) {
      form.setValue("animalTypeId", match.id, { shouldValidate: true });
      const qty = Number(form.getValues("quantity")) || 1;
      form.setValue("amount", (match.price || 0) * qty, { shouldValidate: true });
    }
  }, [loadedTaxAnimalName, animalTypes, form]);

  const isInitialLoading =
    (isLoadingHunters && !rawHunters) ||
    (isLoadingAllPermits && !allScopedPermits) ||
    (isEditing && isLoadingEditTax && !editTaxData);

  async function onSubmit(data: TaxFormData) {
    setIsSubmitting(true);
    try {
      if (campaignStart && campaignEnd) {
        const d = new Date(data.issueDate);
        if (isNaN(d.getTime()) || d < campaignStart || d > campaignEnd) {
          toast({
            title: "Date hors campagne",
            description: `La date d'abattage doit être comprise entre ${format(campaignStart, "dd/MM/yyyy")} et ${format(campaignEnd, "dd/MM/yyyy")}.`,
            variant: "destructive",
          });
          setIsSubmitting(false);
          return;
        }
      }

      if (selectedPermit) {
        if (isWaterfowlPermit(selectedPermit)) {
          toast({
            title: "Permis inéligible",
            description: "Les permis de Gibier d'Eau ne sont pas éligibles aux taxes d'abattage.",
            variant: "destructive",
          });
          setIsSubmitting(false);
          return;
        }
        if (isPetiteChassePermit(selectedPermit)) {
          const chosen = animalTypes.find((a) => a.id === data.animalTypeId)?.name?.toLowerCase() || "";
          if (!chosen.includes("phacoch")) {
            toast({
              title: "Règle métier",
              description: "Pour les permis de Petite Chasse, seules les taxes de Phacochère sont autorisées.",
              variant: "destructive",
            });
            setIsSubmitting(false);
            return;
          }
        }
        if (isPermitBlocked) {
          toast({
            title: "Association interdite",
            description:
              "Ce permis a atteint 2 renouvellements et est expiré. Aucune taxe d'abattage ne peut y être associée.",
            variant: "destructive",
          });
          setIsSubmitting(false);
          return;
        }
      }

      const selectedAnimal = animalTypes.find((a) => a.id === data.animalTypeId);
      if (selectedAnimal && !isOnline && selectedAnimal.quota !== null && selectedAnimal.quota > 0) {
        toast({
          title: "Connexion requise (espèce sous quota)",
          description: `L'espèce « ${selectedAnimal.name} » est soumise à un quota national. Reconnectez-vous pour délivrer cette taxe.`,
          variant: "destructive",
        });
        setIsSubmitting(false);
        return;
      }
      if (selectedAnimal && effectiveQuotaRemaining !== null) {
        if (effectiveQuotaRemaining <= 0) {
          toast({
            title: "Quota épuisé",
            description: `Le quota de l'espèce « ${selectedAnimal.name} » est épuisé pour cette campagne.`,
            variant: "destructive",
          });
          setIsSubmitting(false);
          return;
        }
        if (Number(data.quantity) > effectiveQuotaRemaining) {
          toast({
            title: "Quota insuffisant",
            description: `Il ne reste que ${effectiveQuotaRemaining} unité(s) disponible(s) pour « ${selectedAnimal.name} » sur cette campagne.`,
            variant: "destructive",
          });
          setIsSubmitting(false);
          return;
        }
      }
      const basePayload = {
        amount: data.amount,
        issueDate: new Date(data.issueDate).toISOString().split("T")[0],
        animalType: selectedAnimal?.name || data.animalTypeId,
        quantity: data.quantity,
        receiptNumber: data.receiptNumber,
      } as const;

      const taxData = isEditing
        ? basePayload
        : {
            hunterId: data.hunterId,
            permitId: data.permitId,
            ...basePayload,
          };

      await apiRequest<any>({
        url: isEditing ? `/api/taxes/${taxId}` : "/api/taxes",
        method: isEditing ? "PUT" : "POST",
        data: taxData,
      });

      queryClient.invalidateQueries({ queryKey: ["/api/taxes"] });
      queryClient.invalidateQueries({ queryKey: ["/api/settings/hunting-taxes"] });
      queryClient.invalidateQueries({ queryKey: ["/api/stats"] });

      toast({
        title: isEditing ? "Taxe mise à jour" : "Taxe créée",
        description: `La taxe ${data.taxNumber} a été ${isEditing ? "mise à jour" : "créée"} avec succès.`,
      });

      onClose();
    } catch (error) {
      console.error("Error saving tax:", error);
      toast({
        title: "Erreur",
        description: `Impossible d'enregistrer la taxe. ${error instanceof Error ? error.message : ""}`,
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
      <DialogContent className="w-[95vw] max-w-[560px] max-h-[90dvh] overflow-y-auto p-4 sm:p-6 rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-lg sm:text-xl font-bold text-slate-900">
            {isEditing ? "Modifier une Taxe d'Abattage" : "Ajouter une Taxe d'Abattage"}
          </DialogTitle>
        </DialogHeader>

        {isInitialLoading ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-700" />
            <span className="text-sm">Chargement des données...</span>
          </div>
        ) : huntersError ? (
          <div className="py-6 text-center space-y-3">
            <p className="text-sm text-red-600">
              Impossible de charger la liste des chasseurs. Veuillez réessayer.
            </p>
            <Button variant="outline" size="sm" onClick={onClose}>
              Fermer
            </Button>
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
                        Chasseur{" "}
                        <span className="text-xs font-normal text-slate-500">
                          ({filteredHunters.length} disponible{filteredHunters.length > 1 ? "s" : ""})
                        </span>
                      </FormLabel>
                      <Select
                        onValueChange={(value) => field.onChange(parseInt(value, 10))}
                        value={field.value > 0 ? field.value.toString() : ""}
                        disabled={isEditing}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Sélectionner un chasseur" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent className="max-h-60">
                          {filteredHunters.length === 0 ? (
                            <SelectItem value="__empty__" disabled>
                              Aucun chasseur avec permis trouvé
                            </SelectItem>
                          ) : (
                            filteredHunters.map((hunter) => (
                              <SelectItem key={hunter.id} value={hunter.id.toString()}>
                                {hunter.firstName} {hunter.lastName}
                                {hunter.idNumber ? ` - ${hunter.idNumber}` : ""}
                              </SelectItem>
                            ))
                          )}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField
                  control={form.control}
                  name="taxNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Numéro de Taxe</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          readOnly
                          aria-readonly
                          className="bg-slate-100 text-slate-800 cursor-not-allowed text-center font-bold text-sm sm:text-base"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="issueDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Date d&apos;émission</FormLabel>
                      <FormControl>
                        <DatePickerInput
                          name={field.name}
                          value={field.value}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          fromYear={2015}
                          toYear={new Date().getFullYear() + 5}
                          placeholder="JJ/MM/AAAA"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="permitId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Permis</FormLabel>
                    <Select
                      onValueChange={(v) => field.onChange(parseInt(v, 10))}
                      value={field.value > 0 ? field.value.toString() : ""}
                      disabled={isEditing || hunterId <= 0 || isFetchingSingleHunterPermits}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue
                            placeholder={
                              hunterId <= 0
                                ? "Choisissez d'abord un chasseur"
                                : isFetchingSingleHunterPermits
                                  ? "Chargement des permis..."
                                  : permits.length === 0
                                    ? "Aucun permis éligible"
                                    : "Sélectionner un permis"
                            }
                          />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent className="max-h-60">
                        {permits.map((permit) => {
                          const isExpired = permit.expiryDate ? new Date(permit.expiryDate) < new Date() : false;
                          const status = isExpired
                            ? "Expiré"
                            : permit.status === "active"
                              ? "Actif"
                              : String(permit.status || "");
                          return (
                            <SelectItem key={permit.id} value={permit.id.toString()}>
                              {permit.permitNumber}
                              {permit.categoryId ? ` · ${permit.categoryId}` : ""}
                              {` · ${status}`}
                              {permit.expiryDate ? ` · exp. ${format(new Date(permit.expiryDate), "dd/MM/yyyy")}` : ""}
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                    {isPermitBlocked && (
                      <div className="mt-2 rounded-lg border border-red-300 bg-red-50 p-2 text-xs text-red-700">
                        Ce permis a atteint 2 renouvellements et est expiré. Aucune taxe d&apos;abattage ne peut y être associée.
                      </div>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="animalTypeId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Type d&apos;Animal</FormLabel>
                    <Select
                      onValueChange={field.onChange}
                      value={field.value || ""}
                      disabled={isWaterfowlPermit(selectedPermit)}
                    >
                      <FormControl>
                        <SelectTrigger disabled={isWaterfowlPermit(selectedPermit)}>
                          <SelectValue placeholder="Sélectionner un type d'animal" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent className="max-h-60">
                        {filteredAnimalTypes.length === 0 ? (
                          <SelectItem value="__none__" disabled>
                            Aucun type disponible
                          </SelectItem>
                        ) : (
                          filteredAnimalTypes.map((animal) => {
                            const isSameEditingSpecies =
                              isEditing &&
                              Boolean(loadedTaxAnimalName) &&
                              normalizeText(animal.name) === normalizeText(loadedTaxAnimalName || "");
                            const isExhausted = animal.quotaExhausted && !isSameEditingSpecies;
                            const isOfflineQuotaLocked =
                              !isOnline && animal.quota !== null && animal.quota > 0 && !isSameEditingSpecies;
                            const isItemDisabled = isExhausted || isOfflineQuotaLocked;
                            return (
                              <SelectItem
                                key={animal.id}
                                value={animal.id}
                                disabled={isItemDisabled}
                                className={isItemDisabled ? "text-slate-400 line-through opacity-70" : ""}
                              >
                                <span className={isItemDisabled ? "line-through text-slate-400" : ""}>
                                  {animal.name} - {animal.price.toLocaleString("fr-FR")} FCFA
                                </span>
                                {animal.quota !== null && (
                                  <span
                                    className={`ml-1.5 text-[11px] font-semibold ${
                                      isOfflineQuotaLocked
                                        ? "text-amber-600 no-underline inline-block"
                                        : isExhausted
                                          ? "text-rose-500 no-underline inline-block"
                                          : "text-emerald-700"
                                    }`}
                                  >
                                    {isOfflineQuotaLocked
                                      ? "(Connexion requise - sous quota)"
                                      : isExhausted
                                        ? `(Quota épuisé ${animal.quotaUsed}/${animal.quota})`
                                        : `(Reste ${animal.quotaRemaining}/${animal.quota})`}
                                  </span>
                                )}
                              </SelectItem>
                            );
                          })
                        )}
                      </SelectContent>
                    </Select>
                    {!isOnline && (
                      <div className="mt-1.5 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                        Mode hors-ligne actif : les espèces sans quota restent délivrables normalement ; les espèces sous quota national nécessitent une connexion pour éviter tout dépassement.
                      </div>
                    )}
                    {isSelectedOfflineQuotaLocked && selectedAnimalType && (
                      <div className="mt-1.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 font-medium">
                        Connexion requise : « {selectedAnimalType.name} » est soumise à un quota national. Reconnectez-vous pour enregistrer cette taxe.
                      </div>
                    )}
                    {selectedAnimalType && selectedAnimalType.quota !== null && !isSelectedOfflineQuotaLocked && (
                      <div
                        className={`mt-1.5 text-xs rounded-lg px-2.5 py-1.5 border ${
                          isSelectedQuotaExceeded
                            ? "text-rose-800 bg-rose-50 border-rose-200 font-medium"
                            : "text-emerald-900 bg-emerald-50 border-emerald-200"
                        }`}
                      >
                        {effectiveQuotaRemaining !== null && effectiveQuotaRemaining <= 0
                          ? `Quota épuisé pour « ${selectedAnimalType.name} » (${selectedAnimalType.quotaUsed}/${selectedAnimalType.quota}). Aucune nouvelle taxe ne peut être délivrée.`
                          : isSelectedQuotaExceeded
                            ? `Quantité supérieure au quota restant : ${effectiveQuotaRemaining} unité(s) disponible(s) sur ${selectedAnimalType.quota} pour « ${selectedAnimalType.name} ».`
                            : `Quota campagne pour « ${selectedAnimalType.name} » : ${effectiveQuotaRemaining} restante(s) sur ${selectedAnimalType.quota} (${selectedAnimalType.quotaUsed} déjà délivrée(s)).`}
                      </div>
                    )}
                    {isWaterfowlPermit(selectedPermit) && (
                      <div className="mt-1.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                        Les permis de Gibier d&apos;Eau ne sont pas éligibles aux taxes d&apos;abattage.
                      </div>
                    )}
                    {isPetiteChassePermit(selectedPermit) && (
                      <div className="mt-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                        Pour les permis de Petite Chasse, seules les taxes de Phacochère sont autorisées.
                      </div>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-2 gap-3">
                <FormField
                  control={form.control}
                  name="quantity"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Quantité</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          min="1"
                          max={effectiveQuotaRemaining !== null && effectiveQuotaRemaining > 0 ? effectiveQuotaRemaining : undefined}
                          onWheel={(e) => e.currentTarget.blur()}
                          {...field}
                          className="text-center font-bold text-base sm:text-lg"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="amount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Montant (FCFA)</FormLabel>
                      <FormControl>
                        <Input
                          type="text"
                          readOnly
                          aria-readonly
                          value={
                            Number.isFinite(Number(field.value || 0))
                              ? new Intl.NumberFormat("fr-FR").format(Number(field.value || 0))
                              : ""
                          }
                          className="bg-emerald-50 border-emerald-200 text-emerald-900 cursor-not-allowed text-center font-bold text-base sm:text-lg"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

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
                          placeholder="Exemple: 1234567/24 AB"
                          className="bg-amber-50/70 border-amber-200 focus:border-amber-400 tracking-wider font-bold text-base sm:text-lg placeholder:font-normal placeholder:text-sm text-center"
                          {...field}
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
                  disabled={
                    isSubmitting ||
                    isPermitBlocked ||
                    isWaterfowlPermit(selectedPermit) ||
                    isSelectedQuotaExceeded ||
                    isSelectedOfflineQuotaLocked ||
                    !form.formState.isValid
                  }
                >
                  {isSubmitting ? "Enregistrement..." : isEditing ? "Mettre à jour" : "Enregistrer"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}
