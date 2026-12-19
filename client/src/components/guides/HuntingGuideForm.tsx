import { resolveApiUrl } from "@/utils/environment";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { compressImageFileToDataUrlWebp, readFileAsDataUrl } from "@/lib/imageCompression";
import { getApiBaseUrl } from "@/utils/environment";
import { zodResolver } from "@hookform/resolvers/zod";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

// Schéma local aligné sur le champ frontend `zone` (au lieu de `departement`)
const guideFormSchema = z.object({
  lastName: z.string().min(2, "Nom obligatoire"),
  firstName: z.string().min(2, "Prénom obligatoire"),
  phone: z.string().min(6, "Téléphone obligatoire"),
  zone: z.string().min(1, "Zone/Département obligatoire"),
  region: z.string().min(1, "Région obligatoire"),
  zoneId: z.string().optional(), // Zone affectée (ZIC, Amodiée, Parc, Régulation)
  idNumber: z.string().min(3, "Numéro de pièce obligatoire"),
  photo: z.string().optional(),
  username: z.string().min(3, "Le nom d'utilisateur doit contenir au moins 3 caractères"),
  password: z.string().min(6, "Le mot de passe doit contenir au moins 6 caractères"),
});

// Variante pour l'édition: mot de passe facultatif (champ vide autorisé)
const guideFormEditSchema = guideFormSchema.extend({
  password: z.string().min(6, "Le mot de passe doit contenir au moins 6 caractères").optional().or(z.literal("")),
});

type HuntingGuideFormValues = z.infer<typeof guideFormSchema>;

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
    Form,
    FormControl,
    FormDescription,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Eye, EyeOff, Loader2, Paperclip, Pencil, X } from "lucide-react";

type EditInitialValues = {
  id: number;
  firstName: string;
  lastName: string;
  phone: string;
  region: string;
  zone?: string; // département côté front
  departement?: string; // peut arriver sous ce nom depuis l'API
  zoneId?: number | null; // zone affectée
  idNumber?: string;
  photo?: string;
  username?: string;
  isActive?: boolean;
};

type HuntingGuideFormProps = {
  mode?: "create" | "edit";
  initialValues?: EditInitialValues;
  onSuccess?: () => void;
  onCancel?: () => void;
};

export function HuntingGuideForm({ mode = "create", initialValues, onSuccess, onCancel }: HuntingGuideFormProps) {
  console.log('Rendu du composant HuntingGuideForm, mode=', mode);
  const { toast } = useToast();
  const { user } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [dbRegions, setDbRegions] = useState<Array<{ id?: number; nom: string; code?: string }>>([]);
  const [dbDepartements, setDbDepartements] = useState<Array<{ id?: number; nom: string; code?: string; regionId?: number; regionNom?: string }>>([]);
  const [huntingZones, setHuntingZones] = useState<Array<{ id: number; name: string; type: string }>>([]);
  const [selectedPhoto, setSelectedPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string>("");
  const [photoRemoved, setPhotoRemoved] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isCreateMode = mode === "create";
  // Verrouillage individuel des champs en mode édition
  const [unlockedFields, setUnlockedFields] = useState<Set<string>>(new Set());
  const toggleFieldLock = (fieldName: string) => {
    setUnlockedFields(prev => {
      const next = new Set(prev);
      if (next.has(fieldName)) next.delete(fieldName);
      else next.add(fieldName);
      return next;
    });
    // Marquer le formulaire comme dirty quand un champ est déverrouillé
    if (!unlockedFields.has(fieldName)) {
      form.setValue(fieldName as any, form.getValues()[fieldName as keyof HuntingGuideFormValues] as any, { shouldDirty: true });
    }
  };
  const isFieldLocked = (fieldName: string) => mode === "edit" && !unlockedFields.has(fieldName);
  const PencilButton = ({ fieldName }: { fieldName: string }) => (
    <Button type="button" variant="ghost" size="sm" className="ml-1 h-5 w-5 p-0" onClick={() => toggleFieldLock(fieldName)}>
      <Pencil className={`h-3 w-3 ${unlockedFields.has(fieldName) ? 'text-green-600' : 'text-gray-400'}`} />
    </Button>
  );

  // Normalisation insensible aux accents, tirets et espaces pour faire correspondre avec la base
  const normalizeGeoKey = (value?: string | null) =>
    String(value || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/^secteur\s+/i, "")
      .replace(/[-_/'’]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const resolveDbRegionName = (value?: string | null) => {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const match = dbRegions.find((r) => normalizeGeoKey(r.nom) === normalizeGeoKey(raw));
    return match ? match.nom : raw;
  };

  // Charger les régions et départements directement depuis la base de données
  useEffect(() => {
    let active = true;
    fetch(resolveApiUrl("/api/zones/locations"), { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { regions: [], departements: [] }))
      .then((data) => {
        if (!active) return;
        setDbRegions(Array.isArray(data?.regions) ? data.regions : []);
        setDbDepartements(Array.isArray(data?.departements) ? data.departements : []);
      })
      .catch(() => {
        if (!active) return;
        setDbRegions([]);
        setDbDepartements([]);
      });
    return () => {
      active = false;
    };
  }, []);

  // Déterminer les valeurs par défaut en fonction du mode
  const defaults: HuntingGuideFormValues = mode === "edit" && initialValues ? {
    firstName: initialValues.firstName || "",
    lastName: initialValues.lastName || "",
    phone: initialValues.phone || "",
    zone: (initialValues.zone || initialValues.departement || "") as string,
    region: initialValues.region || "",
    zoneId: initialValues.zoneId != null ? String(initialValues.zoneId) : "",
    idNumber: initialValues.idNumber || "",
    photo: initialValues.photo || "",
    username: initialValues.username || "",
    password: "", // en édition, vide par défaut (non obligatoire)
  } : {
    firstName: "",
    lastName: "",
    phone: "",
    zone: "",
    region: user?.region || "",
    zoneId: "",
    idNumber: "",
    photo: "",
    username: "",
    password: "",
  };

  // Initialiser le formulaire avec le schéma local (adapté à `zone`)
  const form = useForm<HuntingGuideFormValues>({
    resolver: zodResolver(mode === "edit" ? guideFormEditSchema : guideFormSchema),
    defaultValues: defaults,
    mode: "onChange",
  });

  // Options de régions et départements 100 % issues de la base de données
  const watchRegion = form.watch("region");
  const watchZone = form.watch("zone");

  const regionOptions = useMemo(
    () => dbRegions.map((r) => ({ value: r.nom, label: r.nom })),
    [dbRegions]
  );

  const departments = useMemo(() => {
    if (!watchRegion) return [];
    const targetReg = normalizeGeoKey(watchRegion);
    const matched = dbDepartements.filter(
      (d) => normalizeGeoKey(d.regionNom) === targetReg
    );
    return matched.map((d) => ({ value: d.nom, label: d.nom }));
  }, [dbDepartements, watchRegion]);

  // Aligner la région initiale (agent régional ou mode édition) sur le nom canonique en base
  useEffect(() => {
    if (dbRegions.length === 0) return;
    const currentReg = form.getValues("region");
    if (!currentReg) return;
    const match = dbRegions.find((r) => normalizeGeoKey(r.nom) === normalizeGeoKey(currentReg));
    if (match && match.nom !== currentReg) {
      form.setValue("region", match.nom, { shouldDirty: false });
    }
  }, [dbRegions, form]);

  // Réinitialiser le département uniquement quand l'utilisateur change réellement de région
  const prevRegionRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevRegionRef.current === null) {
      prevRegionRef.current = watchRegion || "";
      return;
    }
    if (normalizeGeoKey(prevRegionRef.current) !== normalizeGeoKey(watchRegion)) {
      prevRegionRef.current = watchRegion || "";
      form.setValue("zone", "");
      form.setValue("zoneId", "", { shouldDirty: false });
    } else {
      prevRegionRef.current = watchRegion || "";
    }
  }, [watchRegion, form]);

  // Charger les zones de chasse depuis la base dès qu'une région (et optionnellement un département) est sélectionnée
  useEffect(() => {
    if (!watchRegion) {
      setHuntingZones([]);
      return;
    }
    let active = true;
    const fetchZones = async () => {
      try {
        const params = new URLSearchParams({ lite: "1", region: watchRegion });
        if (watchZone) params.set("departement", watchZone);
        const res = await fetch(resolveApiUrl(`/api/zones?${params.toString()}`), { credentials: "include" });
        const data = await res.json();
        if (!active) return;
        if (data.features && Array.isArray(data.features)) {
          setHuntingZones(data.features.map((f: any) => ({
            id: f.properties.id,
            name: f.properties.name,
            type: f.properties.type,
          })));
        } else {
          setHuntingZones([]);
        }
      } catch (err) {
        console.error("Erreur chargement zones:", err);
        if (active) setHuntingZones([]);
      }
    };
    fetchZones();
    return () => {
      active = false;
    };
  }, [watchRegion, watchZone]);

  // Réinitialiser zoneId quand le département change (sauf au montage initial)
  const isInitialMount = useRef(true);
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    form.setValue("zoneId", "", { shouldDirty: false });
  }, [watchZone, form]);

  // En mode édition: aligner le département venant de la base sur une option canonique DB
  useEffect(() => {
    if (mode !== "edit" || !initialValues || departments.length === 0) return;
    const incoming = (initialValues.zone || initialValues.departement || "").toString();
    if (!incoming) return;
    const inc = normalizeGeoKey(incoming);
    const match = departments.find((d) => normalizeGeoKey(d.value) === inc || normalizeGeoKey(d.label) === inc);
    if (match && form.getValues("zone") !== match.value) {
      form.setValue("zone", match.value, { shouldDirty: false });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, initialValues, departments]);

  // En mode édition: réinitialiser l'état dirty du formulaire après le chargement des valeurs initiales
  useEffect(() => {
    if (mode !== "edit") return;
    const timer = setTimeout(() => {
      form.reset(form.getValues());
    }, 100);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, initialValues]);

  // Pré-remplir l'aperçu photo en mode édition
  useEffect(() => {
    if (mode === "edit" && initialValues && initialValues.photo != null) {
      // Derive server origin from the centralized API base URL resolver
      // In dev: getApiBaseUrl() returns '/api' → serverOrigin = '' → relative URL
      // In prod APK: returns 'https://syscodi.org/api' → strips '/api'; on web: '/api' → ''
      const apiBase = getApiBaseUrl();
      const serverOrigin = apiBase.replace(/\/api(?:\/v1)?\/?$/i, '');
      const raw: any = (initialValues as any).photo;
      let vStr = "";
      if (typeof raw === "string") {
        vStr = raw;
      } else if (raw && typeof raw === "object") {
        // supporte { url: string } ou { path: string }
        if (typeof raw.url === "string") vStr = raw.url;
        else if (typeof raw.path === "string") vStr = raw.path;
      } else if (Array.isArray(raw) && typeof raw[0] === "string") {
        vStr = raw[0];
      }

      const resolveUrl = (val: string) => {
        // Pour les guides, utiliser toujours l'endpoint API qui sert les données BYTEA
        if (mode === "edit" && initialValues?.id) {
          const url = `${serverOrigin}/api/guides/${initialValues.id}/photo`;
          return url;
        }
        // Fallback pour les autres cas (même si normalement pas utilisé pour les guides)
        return val;
      };

      const finalUrl = vStr ? resolveUrl(vStr) : "";

      setPhotoPreview(finalUrl);
    }
  }, [mode, initialValues]);

  // Gérer le téléchargement de photo
  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    if (!rawFile) return;
    try {
      const { dataUrl, file } = await compressImageFileToDataUrlWebp(rawFile, {
        maxDimension: 1024,
        quality: 0.82,
      });
      setSelectedPhoto(file);
      if (dataUrl) {
        setPhotoPreview(dataUrl);
        form.setValue("photo", dataUrl, { shouldDirty: true });
        setPhotoRemoved(false);
      }
    } catch {
      try {
        const dataUrl = await readFileAsDataUrl(rawFile);
        setSelectedPhoto(rawFile);
        if (dataUrl) {
          setPhotoPreview(dataUrl);
          form.setValue("photo", dataUrl, { shouldDirty: true });
          setPhotoRemoved(false);
        }
      } catch {}
    }
  };

  // Supprimer la photo sélectionnée
  const handleRemovePhoto = () => {
    setSelectedPhoto(null);
    setPhotoPreview("");
    form.setValue("photo", "", { shouldDirty: true });
    setPhotoRemoved(true);
    // Réinitialiser l'input file
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  // Déclencheur pour l'input de fichier caché
  const triggerFileInput = () => {
    fileInputRef.current?.click();
  };

  const onSubmit = async (data: HuntingGuideFormValues) => {
    console.log("Données du formulaire soumises:", data);
    console.log("JSON.stringify(data):", JSON.stringify(data)); // Format exact envoyé au serveur
    console.log("zone et region:", { zone: data.zone, region: data.region }); // Valeurs spécifiques
    setSubmitting(true);
    try {
      if (mode === "edit" && initialValues) {
        // Construire le payload de mise à jour
        const payload: any = {
          firstName: data.firstName,
          lastName: data.lastName,
          phone: data.phone,
          region: resolveDbRegionName(user?.role === 'agent' ? user?.region : data.region),
          // le backend accepte departement ou zone
          departement: data.zone,
          idNumber: data.idNumber,
          zoneId: data.zoneId ? parseInt(data.zoneId) : null,
        };

        // Inclure username si présent
        if (data.username && data.username.trim().length > 0) {
          payload.username = data.username.trim();
        }

        // Inclure password seulement si saisi
        if (data.password && data.password.trim().length > 0) {
          payload.password = data.password;
        }

        // Gérer la photo: envoyer si une nouvelle ou si suppression demandée
        if (photoRemoved) {
          payload.photo = ""; // effacer
        } else if (selectedPhoto) {
          // Pour un nouveau fichier uploadé, envoyer les données base64
          const response = await apiRequest({
            url: `/api/guides/${initialValues.id}/photo`,
            method: "POST",
            data: { photoData: data.photo },
          });
          // Plus besoin de payload.photo car les données sont déjà stockées
        }
        // Si pas de changement, garder la valeur existante

        await apiRequest({
          url: `/api/guides/${initialValues.id}`,
          method: "PUT",
          data: payload,
        });

        toast({ title: "Guide mis à jour", description: "Les informations ont été enregistrées." });
        queryClient.invalidateQueries({ queryKey: ["/api/guides"] });
        onSuccess?.();
      } else {
        // Création: envoyer aussi `departement` pour lever toute ambiguïté côté backend
        const payload = {
          ...data,
          region: resolveDbRegionName(user?.role === 'agent' ? user?.region : data.region),
          departement: data.zone,
          zoneId: data.zoneId ? parseInt(data.zoneId) : null,
        } as any;

        const response = await apiRequest({
          url: "/api/guides",
          method: "POST",
          data: payload,
        }) as { id: number };

        console.log("Réponse API:", response);

        // Si une photo a été sélectionnée, l'uploader maintenant que le guide existe
        if (selectedPhoto && data.photo && response.id) {
          try {
            await apiRequest({
              url: `/api/guides/${response.id}/photo`,
              method: "POST",
              data: { photoData: data.photo },
            });
          } catch (photoError) {
            console.error("Erreur lors de l'upload de la photo:", photoError);
            toast({
              title: "Guide créé",
              description: "Le guide a été créé mais l'upload de la photo a échoué.",
              variant: "destructive"
            });
          }
        }

        toast({
          title: "Guide de chasse créé",
          description: "Le guide de chasse a été ajouté avec succès.",
        });

        queryClient.invalidateQueries({ queryKey: ["/api/guides"] });
        form.reset();
        setSelectedPhoto(null);
        setPhotoPreview("");
        onSuccess?.();
      }
    } catch (error: any) {
      console.error("Erreur lors de la création du guide de chasse:", error);

      // Message d'erreur plus détaillé (compatible avec apiRequest)
      let errorMessage = "Une erreur est survenue lors de la création du guide de chasse. Veuillez réessayer.";

      if (error?.body?.message) {
        errorMessage = error.body.message;
      } else if (error?.body?.error) {
        errorMessage = error.body.error;
      } else if (error?.message) {
        errorMessage = error.message;
      }

      toast({
        title: "Erreur",
        description: errorMessage,
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {isCreateMode ? (
        <Card className="w-full max-w-2xl mx-auto">
          <CardHeader className="sticky top-0 z-20 bg-background border-b">
            <CardTitle>
              Ajouter un nouveau Guide de Chasse
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Informations personnelles */}
              <FormField
                control={form.control}
                name="firstName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Prénom *</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="Prénom"
                        {...field}
                        className="font-bold"
                        disabled={isFieldLocked('firstName')}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^a-zA-ZÀ-ÿ\s'-]/g, '');
                          const capitalized = raw.charAt(0).toUpperCase() + raw.slice(1);
                          field.onChange(capitalized);
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="lastName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Nom *</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="NOM"
                        {...field}
                        className="uppercase font-bold"
                        disabled={isFieldLocked('lastName')}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^a-zA-ZÀ-ÿ\s'-]/g, '');
                          field.onChange(raw.toUpperCase());
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="phone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Téléphone</FormLabel>
                    <FormControl>
                      <Input
                        type="tel"
                        placeholder="XX XXX XX XX"
                        {...field}
                        className="font-bold"
                        disabled={isFieldLocked('phone')}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^0-9]/g, '');
                          let formatted = '';
                          for (let i = 0; i < raw.length && i < 10; i++) {
                            if (i === 2 || i === 5 || i === 7) formatted += ' ';
                            formatted += raw[i];
                          }
                          field.onChange(formatted);
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="idNumber"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>N° de pièce d'identité</FormLabel>
                    <FormControl>
                      <Input placeholder="Numéro de pièce d'identité" {...field} disabled={isFieldLocked('idNumber')} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="region"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Région</FormLabel>
                    <Select
                      onValueChange={field.onChange}
                      value={field.value}
                      disabled={isFieldLocked('region') || user?.role === 'agent'}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Sélectionnez une région" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {regionOptions.map((region) => (
                          <SelectItem key={region.value} value={region.value}>
                            {region.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {user?.role === 'agent' && (
                      <FormDescription>
                        Vous êtes agent régional: la région est verrouillée sur <strong>{regionOptions.find(r => r.value === field.value)?.label || field.value}</strong>.
                      </FormDescription>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="zone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Département</FormLabel>
                    <Select
                      onValueChange={field.onChange}
                      value={field.value}
                      disabled={isFieldLocked('zone') || departments.length === 0}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={departments.length === 0 ?
                            "Sélectionnez d'abord une région" :
                            "Sélectionnez un département"}
                          />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {departments.map((dept) => (
                          <SelectItem key={dept.value} value={dept.value}>
                            {dept.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Zone affectée (ZIC, Amodiée, Parc, Régulation) */}
              <FormField
                control={form.control}
                name="zoneId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Zone</FormLabel>
                    <Select
                      onValueChange={field.onChange}
                      value={field.value || ""}
                      disabled={huntingZones.length === 0}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={huntingZones.length === 0 ? "Aucune zone pour cette région/département" : "Sélectionnez une zone"} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {huntingZones.map((z) => (
                          <SelectItem key={z.id} value={String(z.id)}>
                            {z.name} ({z.type})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Informations de compte */}
              <FormField
                control={form.control}
                name="username"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Nom d'utilisateur</FormLabel>
                    <FormControl>
                      <Input placeholder="Nom d'utilisateur pour la connexion" {...field} autoComplete="off" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      Mot de passe
                    </FormLabel>
                      <FormControl>
                        <div className="relative">
                          <Input
                            type={showPassword ? "text" : "password"}
                            placeholder="Mot de passe"
                            {...field}
                            autoComplete="new-password"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="absolute right-0 top-0 h-full px-3"
                            onClick={() => setShowPassword(!showPassword)}
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </Button>
                        </div>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

              <FormField
                control={form.control}
                name="photo"
                render={({ field }) => (
                  <FormItem className="col-span-2">
                    <FormLabel>Photo du guide (optionnelle)</FormLabel>
                    <div className="flex items-center gap-4">
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        ref={fileInputRef}
                        onChange={handlePhotoUpload}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        onClick={triggerFileInput}
                        className="cursor-pointer h-10 w-10 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800"
                      >
                        <Paperclip className="h-5 w-5" />
                      </Button>
                      <div className="flex-1 relative">
                        <Input
                          placeholder="Aucun fichier sélectionné"
                          value={selectedPhoto ? selectedPhoto.name : ""}
                          readOnly
                          className="pr-10"
                        />
                        {selectedPhoto && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="absolute right-0 top-0 h-full"
                            onClick={handleRemovePhoto}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                    {photoPreview && (
                      <div className="mt-2">
                        <img
                          src={photoPreview}
                          alt="Aperçu de la photo"
                          className="max-h-48 max-w-full rounded-md border border-gray-200 dark:border-gray-800 object-contain"
                          onLoad={() => {}}
                          onError={(e) => {
                            const imgElement = e.currentTarget as HTMLImageElement;
                            setPhotoPreview("");
                          }}
                        />
                      </div>
                    )}
                    <FormDescription>
                      Téléchargez une photo du guide de chasse (cliquez sur le trombone)
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

                <CardFooter className="sticky bottom-0 z-20 bg-background flex justify-end border-t pt-4 px-0">
                  <Button type="button" variant="outline" onClick={onCancel || (() => {})} className="mr-2">Annuler</Button>
                  <Button
                    type="submit"
                    disabled={submitting || !form.formState.isDirty}
                    className="bg-green-600 hover:bg-green-700"
                  >
                {submitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Création en cours...
                  </>
                ) : (
                  "Créer le guide de chasse"
                )}
                  </Button>
                </CardFooter>
              </form>
            </Form>
          </CardContent>
        </Card>
      ) : (
        <div className="w-full">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Informations personnelles */}
                <FormField
                  control={form.control}
                  name="firstName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Prénom * {mode === "edit" && <PencilButton fieldName="firstName" />}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Prénom"
                          {...field}
                          className="font-bold"
                          disabled={isFieldLocked('firstName')}
                          onChange={(e) => {
                            const raw = e.target.value.replace(/[^a-zA-ZÀ-ÿ\s'-]/g, '');
                            const capitalized = raw.charAt(0).toUpperCase() + raw.slice(1);
                            field.onChange(capitalized);
                          }}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="lastName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Nom * {mode === "edit" && <PencilButton fieldName="lastName" />}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="NOM"
                          {...field}
                          className="uppercase font-bold"
                          disabled={isFieldLocked('lastName')}
                          onChange={(e) => {
                            const raw = e.target.value.replace(/[^a-zA-ZÀ-ÿ\s'-]/g, '');
                            field.onChange(raw.toUpperCase());
                          }}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="phone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Téléphone {mode === "edit" && <PencilButton fieldName="phone" />}</FormLabel>
                      <FormControl>
                        <Input
                          type="tel"
                          placeholder="XX XXX XX XX"
                          {...field}
                          className="font-bold"
                          disabled={isFieldLocked('phone')}
                          onChange={(e) => {
                            const raw = e.target.value.replace(/[^0-9]/g, '');
                            let formatted = '';
                            for (let i = 0; i < raw.length && i < 10; i++) {
                              if (i === 2 || i === 5 || i === 7) formatted += ' ';
                              formatted += raw[i];
                            }
                            field.onChange(formatted);
                          }}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="idNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>N° de pièce d'identité {mode === "edit" && <PencilButton fieldName="idNumber" />}</FormLabel>
                      <FormControl>
                        <Input placeholder="Numéro de pièce d'identité" {...field} disabled={isFieldLocked('idNumber')} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="region"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Région {mode === "edit" && <PencilButton fieldName="region" />}</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                        disabled={isFieldLocked('region') || user?.role === 'agent'}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Sélectionnez une région" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {regionOptions.map((region) => (
                            <SelectItem key={region.value} value={region.value}>
                              {region.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {user?.role === 'agent' && (
                        <FormDescription>
                          Vous êtes agent régional: la région est verrouillée sur <strong>{regionOptions.find(r => r.value === field.value)?.label || field.value}</strong>.
                        </FormDescription>
                      )}
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="zone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Département {mode === "edit" && <PencilButton fieldName="zone" />}</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                        disabled={isFieldLocked('zone') || departments.length === 0}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder={departments.length === 0 ?
                              "Sélectionnez d'abord une région" :
                              "Sélectionnez un département"}
                            />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {departments.map((dept) => (
                            <SelectItem key={dept.value} value={dept.value}>
                              {dept.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {/* Zone affectée (ZIC, Amodiée, Parc, Régulation) */}
                <FormField
                  control={form.control}
                  name="zoneId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Zone {mode === "edit" && <PencilButton fieldName="zoneId" />}</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value || ""}
                        disabled={isFieldLocked('zoneId') || huntingZones.length === 0}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder={huntingZones.length === 0 ? "Aucune zone pour cette région/département" : "Sélectionnez une zone"} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {huntingZones.map((z) => (
                            <SelectItem key={z.id} value={String(z.id)}>
                              {z.name} ({z.type})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="username"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Nom d'utilisateur {mode === "edit" && <PencilButton fieldName="username" />}</FormLabel>
                      <FormControl>
                        <Input placeholder="Nom d'utilisateur pour la connexion" {...field} disabled={isFieldLocked('username')} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        Mot de passe {mode === "edit" && <PencilButton fieldName="password" />}
                        {mode === "edit" && unlockedFields.has('password') && <span className="text-muted-foreground ml-1">(laisser vide pour ne pas changer)</span>}
                      </FormLabel>
                      <FormControl>
                        <div className="relative">
                          <Input
                            type={showPassword ? "text" : "password"}
                            placeholder="Mot de passe"
                            {...field}
                            disabled={isFieldLocked('password')}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="absolute right-0 top-0 h-full px-3"
                            onClick={() => setShowPassword(!showPassword)}
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </Button>
                        </div>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="photo"
                  render={({ field }) => (
                    <FormItem className="col-span-2">
                      <FormLabel>Photo du guide (optionnelle) {mode === "edit" && <PencilButton fieldName="photo" />}</FormLabel>
                      <div className="flex items-center gap-4">
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          ref={fileInputRef}
                          onChange={handlePhotoUpload}
                          disabled={isFieldLocked('photo')}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={triggerFileInput}
                          className="cursor-pointer h-10 w-10 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800"
                          disabled={isFieldLocked('photo')}
                        >
                          <Paperclip className="h-5 w-5" />
                        </Button>
                        <div className="flex-1 relative">
                          <Input
                            placeholder="Aucun fichier sélectionné"
                            value={selectedPhoto ? selectedPhoto.name : ""}
                            readOnly
                            className="pr-10"
                          />
                          {selectedPhoto && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="absolute right-0 top-0 h-full"
                              onClick={handleRemovePhoto}
                              disabled={isFieldLocked('photo')}
                            >
                              <X className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                      {photoPreview && (
                        <div className="mt-2">
                          <img
                            src={photoPreview}
                            alt="Aperçu de la photo"
                            className="max-h-48 max-w-full rounded-md border border-gray-200 dark:border-gray-800 object-contain"
                            onLoad={() => console.log(`✅ [FRONTEND] Image chargée avec succès: ${photoPreview}`)}
                            onError={(e) => {
                              console.error(`❌ [FRONTEND] Erreur de chargement d'image: ${photoPreview}`, e);
                              const imgElement = e.currentTarget as HTMLImageElement;
                              console.error(`❌ [FRONTEND] Code d'erreur:`, imgElement ? 'Image element error' : 'Unknown error');
                              setPhotoPreview("");
                            }}
                          />
                        </div>
                      )}
                      <FormDescription>
                        Téléchargez une photo du guide de chasse (cliquez sur le trombone)
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="flex justify-end border-t pt-4">
                <Button type="button" variant="outline" onClick={onCancel || (() => {})} className="mr-2">Annuler</Button>
                <Button
                  type="submit"
                  disabled={submitting || !form.formState.isDirty}
                  className="bg-green-600 hover:bg-green-700"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {mode === "edit" ? "Enregistrement..." : "Création en cours..."}
                    </>
                  ) : (
                    mode === "edit" ? "Enregistrer" : "Créer le guide de chasse"
                  )}
                </Button>
              </div>
            </form>
          </Form>
        </div>
      )}
    </>
  );
}
