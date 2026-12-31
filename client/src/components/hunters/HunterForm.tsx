import { useToast } from "@/hooks/use-toast";
import { compressImageFileToWebp, resolveImageMime } from "@/lib/imageCompression";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Camera, CheckCircle2, ChevronDown, ChevronUp, Pencil } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ToCompleteBadge } from "./ToCompleteBadge";
import { useForm } from "react-hook-form";
import { z } from "zod";
// removed user association feature (no DB column)
import { Button } from "@/components/ui/button";
import { DatePickerInput } from "@/components/ui/date-input";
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
    FormDescription,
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
import { Textarea } from "@/components/ui/textarea";
import { departmentsByRegion } from "@/lib/constants";

// Types d'aide pour les listes armes
type WeaponOption = { id: string; code: string; label: string; isActive?: boolean; weaponTypeId?: string };

import { countriesList, getNationality, getDialCode } from "@/lib/countries";

// Fonction de validation des fichiers
const validateFile = (file: File | string | undefined): boolean => {
  if (!file) return true; // Champ optionnel
  if (file instanceof File) {
    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    const maxSize = 5 * 1024 * 1024; // 5MB

    if (!validTypes.includes(resolveImageMime(file))) {
      return false;
    }

    if (file.size > maxSize) {
      return false;
    }
  }
  return true;
};

// Helpers dates YYYY-MM-DD (sans décalage fuseau horaire)
const getTodayIso = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const parseIsoLocal = (iso?: string): Date | null => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso.trim())) return null;
  const [y, m, d] = iso.trim().split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime()) || dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return null;
  }
  return dt;
};

const formatDisplayFr = (iso?: string): string => {
  const dt = parseIsoLocal(iso);
  if (!dt) return '';
  return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
};

const computeAnnualExpiryIso = (issueIso?: string): string => {
  const dt = parseIsoLocal(issueIso);
  if (!dt) return '';
  const exp = new Date(dt.getFullYear() + 1, dt.getMonth(), dt.getDate());
  return `${exp.getFullYear()}-${String(exp.getMonth() + 1).padStart(2, '0')}-${String(exp.getDate()).padStart(2, '0')}`;
};

// Fonction de validation des dates d'expiration (Pièce d'identité)
const validateExpiryDate = (date: string | undefined): boolean => {
  if (!date) return true; // Champ optionnel si non renseigné
  const expiryDate = parseIsoLocal(date);
  if (!expiryDate) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return expiryDate >= today;
};

// Fonction de validation des dates d'émission (<= aujourd'hui et expiration +1 an >= aujourd'hui)
const validateIssueDateNotFuture = (date: string | undefined): boolean => {
  if (!date) return true;
  const issueDate = parseIsoLocal(date);
  if (!issueDate) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return issueDate <= today;
};

const validateIssueDateStillValid = (date: string | undefined): boolean => {
  if (!date) return true;
  const expiryIso = computeAnnualExpiryIso(date);
  if (!expiryIso) return false;
  return validateExpiryDate(expiryIso);
};

// Fonction utilitaire pour convertir une URL en Blob
const urlToBlob = async (url: string): Promise<Blob> => {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Erreur lors du téléchargement du fichier: ${response.statusText}`);
    }
    return await response.blob();
  } catch (error) {
    console.error('Erreur lors de la conversion URL vers Blob:', error);
    throw error;
  }
};

// Fonction utilitaire pour ajouter un fichier au FormData
const addFileToFormData = async (
  formData: FormData,
  fieldName: string,
  file: File | string | undefined,
  expiryDate?: string | null
) => {
  if (!file) return;

  try {
    // Si c'est une URL (chaîne de caractères), on la convertit en Blob
    if (typeof file === 'string') {
      // Vérifie si c'est une URL valide ou une chaîne base64
      if (file.startsWith('http') || file.startsWith('blob:')) {
        const blob = await urlToBlob(file);
        const filename = file.split('/').pop() || `${fieldName}.${blob.type.split('/')[1] || 'bin'}`;
        formData.append(fieldName, blob, filename);
      } else if (file.startsWith('data:')) {
        // Gestion des données base64
        const base64Response = await fetch(file);
        const blob = await base64Response.blob();
        const filename = `${fieldName}.${blob.type.split('/')[1] || 'bin'}`;
        formData.append(fieldName, blob, filename);
      }
    }
    // Si c'est un objet File, on l'ajoute directement
    else if (file instanceof File) {
      formData.append(fieldName, file, file.name);
    }

    // Ajout de la date d'expiration si fournie
    if (expiryDate) {
      formData.append(`${fieldName}ExpiryDate`, expiryDate);
    }
  } catch (error: unknown) {
    console.error(`Erreur lors de l'ajout du fichier ${fieldName}:`, error);
    const errorMessage = error instanceof Error
      ? error.message
      : 'Une erreur inconnue est survenue';
    throw new Error(`Impossible de traiter le fichier ${fieldName}: ${errorMessage}`);
  }
};

// Utilitaires de normalisation pour détecter les armes "spéciales"
const normalizeStr = (s: string) => s
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-');

const SPECIAL_WEAPON_CODES = new Set([
  'arbalete', // arbalète
  'arc',
  'lance-pierre', 'lancepierre', 'lance_pierre'
]);

const isAtLeast18YearsOld = (val: string): boolean => {
  const birthDate = new Date(val);
  const today = new Date();
  const age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  const dayDiff = today.getDate() - birthDate.getDate();
  const exactAge = age - (monthDiff < 0 || (monthDiff === 0 && dayDiff < 0) ? 1 : 0);
  return exactAge >= 18;
};

function buildHunterFormSchema(simplified: boolean, requireHunterPhoto = false) {
  return z.object({
    // Informations personnelles
    lastName: z.string().min(2, { message: "Le nom est requis" })
      .regex(/^[a-zA-ZÀ-ÿ\s'-]+$/, { message: "Le nom ne peut contenir que des lettres" }),
    firstName: z.string().min(2, { message: "Le prénom est requis" })
      .regex(/^[a-zA-ZÀ-ÿ\s'-]+$/, { message: "Le prénom ne peut contenir que des lettres" }),
    dateOfBirth: simplified
      ? z.string().optional()
          .refine(val => !val || !isNaN(Date.parse(val)), { message: "Date de naissance invalide" })
          .refine(val => !val || isAtLeast18YearsOld(val), { message: "L'âge minimum est de 18 ans" })
      : z.string().min(1, { message: "La date de naissance est requise" })
          .refine(val => !isNaN(Date.parse(val)), { message: "Date de naissance invalide" })
          .refine(val => isAtLeast18YearsOld(val), { message: "L'âge minimum est de 18 ans" }),
    idNumber: simplified
      ? z.string().optional().refine(val => !val || val.trim().length >= 5, {
          message: "Le numéro de pièce d'identité doit contenir au moins 5 caractères",
        })
      : z.string().min(5, { message: "Le numéro de pièce d'identité est requis" }),
    pays: z.string().min(1, { message: "Le pays est requis" }),
    nationality: z.string().min(1, { message: "La nationalité est requise" }),
    // Téléphone obligatoire en mode simplifié Agents (>= 6 chiffres), optionnel sinon
    phone: simplified
      ? z.string().refine(val => (val || '').replace(/[^0-9]/g, '').length >= 6, {
          message: "Le numéro de téléphone est requis (minimum 6 chiffres)",
        })
      : z.string().optional(),
    username: z.string().optional(),
    address: z.string().optional(),
    experience: z.coerce.number().min(0, { message: "L'expérience ne peut pas être négative" }).default(0),
    profession: simplified
      ? z.string().optional()
      : z.string().min(2, { message: "La profession est requise" }),
    category: z.enum(["resident", "coutumier", "touristique"], { message: "Veuillez sélectionner une catégorie valide" }),
    region: z.string().optional(),
    departement: z.string().optional(),

    // Informations sur l'arme
    weaponType: simplified
      ? z.string().optional()
      : z.string().min(1, { message: "Le type d'arme est requis" }),
    weaponBrand: z.string().default(''),
    weaponReference: z.string().default(''),
    weaponCaliber: z.string().default(''),
    weaponOtherDetails: z.string().optional(),

    // Documents justificatifs avec validation
    idCardDocument: z.any()
      .refine(file => validateFile(file), {
        message: "Format de fichier non supporté ou taille supérieure à 5MB"
      }),
    idCardExpiryDate: z.string().optional()
      .refine(date => !date || validateExpiryDate(date), {
        message: "La pièce d'identité a expiré"
      }),

    weaponPermit: z.any()
      .refine(file => validateFile(file), {
        message: "Format de fichier non supporté ou taille supérieure à 5MB"
      }),
    weaponPermitIssueDate: z.string().optional()
      .refine(date => !date || validateIssueDateNotFuture(date), {
        message: "La date d'émission ne peut pas être dans le futur"
      })
      .refine(date => !date || validateIssueDateStillValid(date), {
        message: "Ce document a expiré (validité : 1 an)"
      }),

    hunterPhoto: z.any()
      .refine(file => validateFile(file), {
        message: "Format de fichier non supporté ou taille supérieure à 5MB"
      }),

    treasuryStamp: z.any()
      .refine(file => validateFile(file), {
        message: "Format de fichier non supporté ou taille supérieure à 5MB"
      }),
    treasuryStampIssueDate: z.string().optional()
      .refine(date => !date || validateIssueDateNotFuture(date), {
        message: "La date d'émission ne peut pas être dans le futur"
      })
      .refine(date => !date || validateIssueDateStillValid(date), {
        message: "Ce timbre a expiré (validité : 1 an)"
      }),

    weaponReceipt: z.any()
      .refine(file => validateFile(file), {
        message: "Format de fichier non supporté ou taille supérieure à 5MB"
      }),
    weaponReceiptIssueDate: z.string().optional()
      .refine(date => !date || validateIssueDateNotFuture(date), {
        message: "La date d'émission ne peut pas être dans le futur"
      })
      .refine(date => !date || validateIssueDateStillValid(date), {
        message: "Cette quittance a expiré (validité : 1 an)"
      }),

    insurance: z.any()
      .refine(file => validateFile(file), {
        message: "Format de fichier non supporté ou taille supérieure à 5MB"
      }),
    insuranceIssueDate: z.string().optional()
      .refine(date => !date || validateIssueDateNotFuture(date), {
        message: "La date d'émission ne peut pas être dans le futur"
      })
      .refine(date => !date || validateIssueDateStillValid(date), {
        message: "Cette assurance a expiré (validité : 1 an)"
      }),

    // Document optionnel
    moralCertificate: z.any().optional(),
    moralCertificateExpiryDate: z.string().optional()
      .refine(date => !date || validateExpiryDate(date), {
        message: "Le document a expiré"
      })
  }).superRefine((vals, ctx) => {
    if (!simplified) {
      // Rendre adresse, région et département obligatoires sauf pour la catégorie 'touristique'
      const cat = (vals.category || '').toString().trim().toLowerCase();
      const isTourist = cat === 'touristique' || cat.startsWith('tour');
      if (!isTourist) {
        const address = (vals.address || '').toString().trim();
        if (!address || address.length < 3) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['address'], message: "L'adresse est requise (minimum 3 caractères)" });
        }
        const region = (vals.region || '').toString().trim();
        if (!region) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['region'], message: "La région est requise" });
        }
        const departement = (vals.departement || '').toString().trim();
        if (!departement) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['departement'], message: "Le département est requis" });
        }
      }

      // Rendre les champs marque/calibre non obligatoires pour arbalète / arc / lance-pierre (référence toujours optionnelle)
      const code = vals.weaponType || '';
      const normalized = normalizeStr(code);
      const isSpecial = SPECIAL_WEAPON_CODES.has(normalized);
      if (!isSpecial) {
        if (!vals.weaponBrand || vals.weaponBrand.trim().length === 0) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['weaponBrand'], message: "La marque de l'arme est requise" });
        }
        if (!vals.weaponCaliber || vals.weaponCaliber.trim().length === 0) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['weaponCaliber'], message: "Le calibre de l'arme est requis" });
        }
      }
    }

    if (requireHunterPhoto) {
      const hasPhoto =
        vals.hunterPhoto instanceof File ||
        (typeof vals.hunterPhoto === 'string' && vals.hunterPhoto.trim().length > 0);
      if (!hasPhoto) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['hunterPhoto'],
          message: "La photo du chasseur est obligatoire en mode simplifié",
        });
      }
    }

    // Si un justificatif avec date est téléversé, exiger la date associée
    if (vals.idCardDocument instanceof File && !vals.idCardExpiryDate) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['idCardExpiryDate'], message: "La date d'expiration de la pièce d'identité est requise" });
    }
    if (vals.weaponPermit instanceof File && !vals.weaponPermitIssueDate) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['weaponPermitIssueDate'], message: "La date d'émission du permis de port d'arme est requise" });
    }
    if (vals.weaponReceipt instanceof File && !vals.weaponReceiptIssueDate) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['weaponReceiptIssueDate'], message: "La date d'émission de la quittance est requise" });
    }
    if (vals.insurance instanceof File && !vals.insuranceIssueDate) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['insuranceIssueDate'], message: "La date d'émission de l'assurance est requise" });
    }
  });
}

const hunterFormSchema = buildHunterFormSchema(false);

type HunterFormData = z.infer<typeof hunterFormSchema>;

interface HunterFormProps {
  hunterId?: number;
  open: boolean;
  onClose: () => void;
}

const SIMPLIFIED_ESSENTIAL_FIELDS = new Set([
  "firstName",
  "lastName",
  "pays",
  "nationality",
  "phone",
  "username",
  "hunterPhoto",
]);

export default function HunterForm({ hunterId, open, onClose }: HunterFormProps) {
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successCredentials, setSuccessCredentials] = useState<{username: string, password: string} | null>(null);
  const isEditing = !!hunterId;
  const initialWeaponTypeRef = useRef<string>("");
  const initialWeaponBrandRef = useRef<string>("");
  const initialWeaponCaliberRef = useRef<string>("");
  const initialDepartementRef = useRef<string>("");
  // Verrouillage individuel des champs (en édition et pour les champs complémentaires en mode simplifié)
  const [unlockedFields, setUnlockedFields] = useState<Set<string>>(new Set());
  const [showOptionalSections, setShowOptionalSections] = useState(false);
  const toggleFieldLock = useCallback((fieldName: string) => {
    setUnlockedFields(prev => {
      const next = new Set(prev);
      if (next.has(fieldName)) next.delete(fieldName);
      else next.add(fieldName);
      return next;
    });
  }, []);
  const [isSimplifiedExistingHunter, setIsSimplifiedExistingHunter] = useState(false);

  // Paramètre administratif : enregistrement simplifié des chasseurs pour les agents
  const { data: simplifiedSettingData } = useQuery<{ enabled: boolean }>({
    queryKey: ["/api/settings/hunter-simplified-creation"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ enabled?: boolean }>({
          url: "/api/settings/hunter-simplified-creation",
          method: "GET",
          silent: true,
        });
        return { enabled: Boolean((res as any)?.enabled) };
      } catch {
        return { enabled: false };
      }
    },
    enabled: open,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  // Mot de passe par défaut dynamique attribué aux nouveaux comptes chasseurs
  const { data: defaultPasswordData } = useQuery<{ password: string }>({
    queryKey: ["/api/settings/hunter-default-password"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ password?: string }>({
          url: "/api/settings/hunter-default-password",
          method: "GET",
          silent: true,
        });
        const pwd = typeof (res as any)?.password === "string" ? (res as any).password.trim() : "";
        return { password: pwd || "chasse000" };
      } catch {
        return { password: "chasse000" };
      }
    },
    enabled: open && !isEditing,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const defaultHunterPassword = defaultPasswordData?.password || "chasse000";

  const isSimplifiedActive =
    (!isEditing && Boolean(simplifiedSettingData?.enabled)) ||
    (isEditing && (Boolean(simplifiedSettingData?.enabled) || isSimplifiedExistingHunter));
  const isSimplifiedCreate = !isEditing && Boolean(simplifiedSettingData?.enabled);

  const isFieldLocked = useCallback(
    (fieldName: string) => {
      if (isEditing) return !unlockedFields.has(fieldName);
      if (isSimplifiedCreate && !SIMPLIFIED_ESSENTIAL_FIELDS.has(fieldName)) {
        return !unlockedFields.has(fieldName);
      }
      return false;
    },
    [isEditing, isSimplifiedCreate, unlockedFields]
  );

  const canShowPencilForField = useCallback(
    (fieldName: string) =>
      isEditing || (isSimplifiedCreate && !SIMPLIFIED_ESSENTIAL_FIELDS.has(fieldName)),
    [isEditing, isSimplifiedCreate]
  );

  const renderFieldActionTag = useCallback(
    (fieldName: string, currentValue?: unknown) => {
      const showPencil = canShowPencilForField(fieldName);
      const isOptional = !SIMPLIFIED_ESSENTIAL_FIELDS.has(fieldName);
      const isEmpty =
        currentValue === undefined ||
        currentValue === null ||
        String(currentValue).trim() === "";
      const showToComplete =
        isOptional &&
        (isSimplifiedCreate || (isEditing && isSimplifiedExistingHunter)) &&
        isEmpty;
      if (!showPencil && !showToComplete) return null;
      return (
        <span className="inline-flex items-center gap-1 ml-1 align-middle">
          {showPencil && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title={unlockedFields.has(fieldName) ? "Verrouiller ce champ" : "Activer pour remplir ce champ"}
              className="h-5 w-5 p-0"
              onClick={() => toggleFieldLock(fieldName)}
            >
              <Pencil
                className={`h-3 w-3 ${
                  unlockedFields.has(fieldName) ? "text-green-600" : "text-gray-400 hover:text-gray-700"
                }`}
              />
            </Button>
          )}
          {showToComplete && <ToCompleteBadge compact />}
        </span>
      );
    },
    [canShowPencilForField, isSimplifiedCreate, isEditing, isSimplifiedExistingHunter, unlockedFields, toggleFieldLock]
  );

  const activeSchema = useMemo(
    () => buildHunterFormSchema(isSimplifiedActive, isSimplifiedCreate),
    [isSimplifiedActive, isSimplifiedCreate]
  );
  const activeSchemaRef = useRef(activeSchema);
  activeSchemaRef.current = activeSchema;

  const form = useForm<z.infer<typeof hunterFormSchema>>({
    resolver: (values, context, options) =>
      zodResolver(activeSchemaRef.current as any)(values, context, options),
    mode: "onChange",
    defaultValues: {
      lastName: "",
      firstName: "",
      dateOfBirth: "",
      pays: "Sénégal",
      nationality: "sénégalaise",
      idNumber: "",
      phone: "",
      username: "",
      address: "",
      experience: 0,
      profession: "",
      category: "resident",
      region: "",
      departement: "",
      weaponType: "fusil",
      weaponBrand: "",
      weaponReference: "",
      weaponCaliber: "",
      weaponOtherDetails: "",
      // Documents manquants initialisés pour rester contrôlés
      idCardDocument: "",
      weaponPermit: "",
      hunterPhoto: "",
      idCardExpiryDate: "",
      weaponPermitIssueDate: "",
      treasuryStamp: "",
      treasuryStampIssueDate: "",
      weaponReceipt: "",
      weaponReceiptIssueDate: "",
      insurance: "",
      insuranceIssueDate: "",
      moralCertificate: "",
      moralCertificateExpiryDate: "",
    },
  });

  // If hunterId is provided, fetch hunter data for editing
  const [isLoading, setIsLoading] = useState(isEditing);
  const [departements, setDepartements] = useState<string[]>([]);
  const watchedRegion = form.watch('region');
  const watchedPays = form.watch('pays');
  const watchedWeaponType = form.watch('weaponType');
  const isSpecialWeapon = SPECIAL_WEAPON_CODES.has(normalizeStr(watchedWeaponType || ''));
  // Etats pour les listes d'armes
  const [weaponTypes, setWeaponTypes] = useState<WeaponOption[]>([]);
  const [weaponBrands, setWeaponBrands] = useState<WeaponOption[]>([]);
  const [weaponCalibers, setWeaponCalibers] = useState<WeaponOption[]>([]);
  // Mapping code -> id pour le type sélectionné
  const [typeCodeToId, setTypeCodeToId] = useState<Record<string, string>>({});

  // Load departements data once, and initialize based on current region
  useEffect(() => {
    (async () => {
      try {
        const currentRegion = form.getValues('region');
        const map = departmentsByRegion as Record<string, { value: string; label: string }[]>;
        // Normalize the key to match departmentsByRegion keys (accents/case-insensitive)
        const keys = Object.keys(map);
        const rk = keys.find(k => normalizeStr(k) === normalizeStr(String(currentRegion || ''))) || String(currentRegion || '');
        const regionDeps = map[rk] || [];
        setDepartements(regionDeps.map((d) => d.value));
      } catch (e) {
        console.error('Failed to load departements', e);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Helper: find weapon typeId by code with normalization fallback
  const findWeaponTypeId = (code?: string): string | undefined => {
    if (!code) return undefined;
    // 1) direct map
    if (typeCodeToId[code]) return typeCodeToId[code];
    // 2) try normalized comparison against available codes
    const wanted = normalizeStr(code);
    const entry = Object.keys(typeCodeToId).find(k => normalizeStr(k) === wanted);
    return entry ? typeCodeToId[entry] : undefined;
  };

  // Update departements when region changes
  useEffect(() => {
    (async () => {
      try {
        const map = departmentsByRegion as Record<string, { value: string; label: string }[]>;
        const wr = watchedRegion || "";
        const wrNorm = normalizeStr(String(wr));
        const key = Object.keys(map).find(k => normalizeStr(k) === wrNorm) || (watchedRegion || "");
        const regionDeps = map[key] || [];
        const depValues = regionDeps.map((d) => d.value);
        setDepartements(depValues);
        // Reset departement when region changes only if user actually modified region (not during initial load)
        const regionState = form.getFieldState('region');
        if (regionState.isDirty) {
          form.setValue('departement', '');
        } else if (isEditing) {
          // En mode édition, réconcilier la valeur du département avec les options disponibles
          const currentDept = form.getValues('departement');
          if (currentDept && depValues.length > 0) {
            const exactMatch = depValues.includes(currentDept);
            if (!exactMatch) {
              const wanted = normalizeStr(currentDept);
              const matched = depValues.find(d => normalizeStr(d) === wanted || normalizeStr(d).includes(wanted) || wanted.includes(normalizeStr(d)));
              if (matched) {
                form.setValue('departement', matched, { shouldValidate: true, shouldDirty: false });
              }
            }
          }
        }
      } catch (e) {
        console.error('Failed to update departements on region change', e);
      }
    })();
  }, [watchedRegion, form, isEditing]);

  // Mettre à jour automatiquement la nationalité quand le pays change
  useEffect(() => {
    if (watchedPays) {
      // Ne pas écraser la nationalité lors du chargement initial en mode édition
      const paysState = form.getFieldState('pays');
      if (paysState.isDirty) {
        const nat = getNationality(watchedPays) || watchedPays;
        form.setValue('nationality', nat, { shouldDirty: false, shouldValidate: true });
      }
    }
  }, [watchedPays, form]);

  // Charger les types d'armes au montage
  useEffect(() => {
    (async () => {
      try {
        const data = await apiRequest<WeaponOption[]>({ url: '/api/weapons/types', method: 'GET' });
        setWeaponTypes(data);
        const map: Record<string, string> = {};
        data.forEach(d => { if (d.code) map[d.code] = d.id; });
        setTypeCodeToId(map);

        // Si un type est déjà sélectionné (édition ou valeur par défaut), réconcilier puis charger marques/calibres
        const currentTypeCode = form.getValues('weaponType');
        let resolvedCode = currentTypeCode;
        let typeId = currentTypeCode ? map[currentTypeCode] : undefined;
        if (!typeId && Array.isArray(data) && data.length > 0) {
          const wanted = normalizeStr(currentTypeCode || '');
          const matched = data.find(
            (d) => normalizeStr(d.code || '') === wanted || normalizeStr(d.label || '') === wanted
          ) || data[0];
          if (matched?.code) {
            resolvedCode = matched.code;
            typeId = matched.id;
            if (!isEditing) {
              form.setValue('weaponType', resolvedCode, { shouldDirty: false });
            }
          }
        }
        if (typeId) {
          const [brands, calibers] = await Promise.all([
            apiRequest<WeaponOption[]>({ url: `/api/weapons/brands?typeId=${encodeURIComponent(typeId)}`, method: 'GET' }),
            apiRequest<WeaponOption[]>({ url: `/api/weapons/calibers?typeId=${encodeURIComponent(typeId)}`, method: 'GET' }),
          ]);
          setWeaponBrands(brands || []);
          setWeaponCalibers(calibers || []);
        }
      } catch (e) {
        console.error(e);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lorsque le type d'arme change, recharger marques et calibres dépendants
  useEffect(() => {
    const subscription = form.watch(async (value, { name }) => {
      if (name === 'weaponType') {
        const selectedCode = value?.weaponType as string | undefined;
        const typeId = selectedCode ? typeCodeToId[selectedCode] : undefined;
        // Ne pas réinitialiser marque/calibre si on est en train de charger les données d'édition
        // (le form.reset déclenche ce watch, mais les valeurs seront réconciliées après)
        const isInitialLoad = isEditing && !form.getFieldState('weaponType').isDirty;
        if (!isInitialLoad) {
          form.setValue('weaponBrand', '');
          form.setValue('weaponCaliber', '');
        }
        setWeaponBrands([]);
        setWeaponCalibers([]);
        if (typeId) {
          try {
            const [brands, calibers] = await Promise.all([
              apiRequest<WeaponOption[]>({ url: `/api/weapons/brands?typeId=${encodeURIComponent(typeId)}`, method: 'GET' }),
              apiRequest<WeaponOption[]>({ url: `/api/weapons/calibers?typeId=${encodeURIComponent(typeId)}`, method: 'GET' }),
            ]);
            setWeaponBrands(brands || []);
            setWeaponCalibers(calibers || []);
          } catch (err) {
            console.error('Erreur chargement marques/calibres', err);
          }
        }
      }
    });
    return () => subscription.unsubscribe();
  }, [form, typeCodeToId, isEditing]);

  // Charger les données du chasseur pour l'édition
  useEffect(() => {
    if (isEditing && hunterId) {
      setIsLoading(true);
      // user association removed
      (async () => {
        try {
          const hunterData = await apiRequest<any>({ url: `/api/hunters/${hunterId}?includeDocuments=true`, method: 'GET' });
          // Format de la date pour l'input date (masquer la date sentinelle 1900-01-01 issue du mode simplifié)
          const rawFormattedDate = hunterData.dateOfBirth
            ? format(new Date(hunterData.dateOfBirth), "yyyy-MM-dd")
            : "";
          const isPlaceholderDob = rawFormattedDate === "1900-01-01";
          const rawIdNumberStr = String(hunterData.idNumber || "");
          const isPlaceholderIdNumber = rawIdNumberStr.startsWith("TEMP-");
          setIsSimplifiedExistingHunter(isPlaceholderDob || isPlaceholderIdNumber);
          const formattedDate = isPlaceholderDob ? "" : rawFormattedDate;

          // Préparer les données des documents
          const documentFields: Record<string, any> = {};

          // Si des documents existent, les ajouter au formulaire
          if (hunterData.documents) {
            hunterData.documents.forEach((doc: any) => {
              if (doc.documentType) {
                documentFields[doc.documentType] = doc.fileUrl || "";
                if (doc.documentType === 'idCardDocument' && doc.expiryDate) {
                  documentFields.idCardExpiryDate = format(new Date(doc.expiryDate), "yyyy-MM-dd");
                } else if (doc.issueDate) {
                  documentFields[`${doc.documentType}IssueDate`] = format(new Date(doc.issueDate), "yyyy-MM-dd");
                }
              }
            });
          }

          // Normaliser la région reçue pour correspondre aux clés de departmentsByRegion (sans accents, insensible à la casse)
          const incomingRegion = String(hunterData.region || "");
          const inNorm = normalizeStr(incomingRegion);
          const regionKey = Object.keys(departmentsByRegion).find(k => normalizeStr(k) === inNorm) || incomingRegion;

          // Normaliser la catégorie reçue vers les valeurs du Select
          const normalizeCategory = (c?: string) => {
            const v = (c || '').toString().trim().toLowerCase();
            if (['resident', 'résident'].includes(v)) return 'resident';
            if (['coutumier', 'coutumie', 'coutum'].includes(v)) return 'coutumier';
            if (['touristique', 'touriste'].includes(v)) return 'touristique';
            return v || 'resident';
          };

          // Conserver les valeurs brutes pour les réconcilier après chargement des options
          initialWeaponTypeRef.current = String(hunterData.weaponType || "");
          initialWeaponBrandRef.current = String(hunterData.weaponBrand || "");
          initialWeaponCaliberRef.current = String(hunterData.weaponCaliber || "");

          // weaponType peut être une valeur non-code tant que weaponTypes n'est pas chargé :
          // on l'écrit tel quel, puis on corrigera dès que weaponTypes sera disponible.
          const weaponTypeCodeForForm = initialWeaponTypeRef.current;

          // Trouver une valeur de département qui correspond aux options de la région sélectionnée
          let deptValueForForm = String(hunterData.departement || "");
          initialDepartementRef.current = deptValueForForm;
          try {
            const map = departmentsByRegion as Record<string, { value: string; label: string }[]>;
            // Utiliser une clé de région normalisée pour récupérer les départements
            const allKeys = Object.keys(map);
            const normalizedRegionKey = allKeys.find(k => normalizeStr(k) === normalizeStr(String(regionKey || ''))) || String(regionKey || '');
            const regionDeps = map[normalizedRegionKey] || [];
            if (deptValueForForm && regionDeps.length > 0) {
              const wantedDep = normalizeStr(deptValueForForm);
              const found = regionDeps.find(d => normalizeStr(d.value) === wantedDep || normalizeStr(d.label) === wantedDep);
              if (found) {
                deptValueForForm = found.value;
              } else {
                // Fallback: essayer de trouver par correspondance partielle
                const partial = regionDeps.find(d =>
                  normalizeStr(d.value).includes(wantedDep) ||
                  wantedDep.includes(normalizeStr(d.value)) ||
                  normalizeStr(d.label).includes(wantedDep) ||
                  wantedDep.includes(normalizeStr(d.label))
                );
                if (partial) deptValueForForm = partial.value;
              }
            }
          } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }

          form.reset({
            lastName: hunterData.lastName || "",
            firstName: hunterData.firstName || "",
            dateOfBirth: formattedDate,
            pays: hunterData.pays || "Sénégal",
            nationality: hunterData.nationality || getNationality(hunterData.pays) || "sénégalaise",
            idNumber: isPlaceholderIdNumber ? "" : rawIdNumberStr,
            phone: hunterData.phone || "",
            address: hunterData.address || "",
            experience: hunterData.experience || 0,
            profession: hunterData.profession || "",
            category: normalizeCategory(hunterData.category) as any,
            // Écrire la région avec la clé normalisée utilisée pour trouver les départements
            region: (Object.keys(departmentsByRegion).find(k => normalizeStr(k) === normalizeStr(String(regionKey || ''))) || String(regionKey || "")) as any,
            // L'API renvoie 'departement'
            departement: deptValueForForm,
            // Données d'armes
            weaponType: weaponTypeCodeForForm,
            weaponBrand: hunterData.weaponBrand || "",
            weaponReference: hunterData.weaponReference || "",
            weaponCaliber: hunterData.weaponCaliber || "",
            weaponOtherDetails: hunterData.weaponOtherDetails || "",
            // Données des documents
            ...documentFields
          });
          // Préparer immédiatement la liste des départements pour afficher la valeur existante
          try {
            const map = departmentsByRegion as Record<string, { value: string; label: string }[]>;
            const keys2 = Object.keys(map);
            const rk2 = keys2.find(k => normalizeStr(k) === normalizeStr(String(regionKey || ''))) || String(regionKey || '');
            const regionDeps = map[rk2] || [];
            setDepartements(regionDeps.map((d) => d.value));
          } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
          // Pré-charger marques/calibres si un type est présent
          const typeId = findWeaponTypeId(hunterData.weaponType);
          if (typeId) {
            try {
              const [brands, calibers] = await Promise.all([
                apiRequest<WeaponOption[]>({ url: `/api/weapons/brands?typeId=${encodeURIComponent(typeId)}`, method: 'GET' }),
                apiRequest<WeaponOption[]>({ url: `/api/weapons/calibers?typeId=${encodeURIComponent(typeId)}`, method: 'GET' }),
              ]);
              setWeaponBrands(brands || []);
              setWeaponCalibers(calibers || []);

              // Corriger les valeurs de marque/calibre pour correspondre aux codes de la liste chargée
              const incomingBrand = String(hunterData.weaponBrand || '');
              if (incomingBrand && Array.isArray(brands) && brands.length > 0) {
                const wanted = normalizeStr(incomingBrand);
                const matchedBrand = brands.find(b =>
                  normalizeStr(b.code || '') === wanted ||
                  normalizeStr(b.label || '') === wanted
                );
                if (matchedBrand?.code) {
                  form.setValue('weaponBrand', matchedBrand.code, { shouldValidate: true, shouldDirty: false });
                }
              }
              const incomingCaliber = String(hunterData.weaponCaliber || '');
              if (incomingCaliber && Array.isArray(calibers) && calibers.length > 0) {
                const wanted = normalizeStr(incomingCaliber);
                const matchedCaliber = calibers.find(c =>
                  normalizeStr(c.code || '') === wanted ||
                  normalizeStr(c.label || '') === wanted
                );
                if (matchedCaliber?.code) {
                  form.setValue('weaponCaliber', matchedCaliber.code, { shouldValidate: true, shouldDirty: false });
                }
              }
            } catch (e) {
              console.error('Erreur de préchargement marques/calibres', e);
            }
          }
        } catch (error) {
          console.error("Erreur lors du chargement des données du chasseur:", error);
          toast({
            title: "Erreur",
            description: "Impossible de charger les informations du chasseur",
            variant: "destructive",
          });
        } finally {
          setIsLoading(false);
        }
      })();
    }
  }, [hunterId, isEditing, form, toast]);

  // Réconcilier le type d'arme une fois que la liste des types est chargée
  useEffect(() => {
    if (!isEditing) return;
    const raw = (initialWeaponTypeRef.current || '').toString().trim();
    if (!raw) return;

    const current = (form.getValues('weaponType') || '').toString().trim();
    const hasOption = weaponTypes.some((t) => (t.code || '').toString().trim() === current);
    if (hasOption) return;

    const wanted = normalizeStr(raw);
    const matched = weaponTypes.find((t) => normalizeStr(t.code || '') === wanted || normalizeStr(t.label || '') === wanted);
    if (matched?.code) {
      form.setValue('weaponType', matched.code, { shouldValidate: true, shouldDirty: false });
    }
  }, [isEditing, weaponTypes, form]);

  // Réconcilier le département une fois que la liste des départements est chargée
  useEffect(() => {
    if (!isEditing) return;
    const raw = (initialDepartementRef.current || '').toString().trim();
    if (!raw) return;

    const current = (form.getValues('departement') || '').toString().trim();
    const hasOption = current && departements.includes(current);
    if (hasOption) return;

    const wanted = normalizeStr(raw);
    const matched = departements.find((d) => normalizeStr(d) === wanted || normalizeStr(d).includes(wanted) || wanted.includes(normalizeStr(d)));
    if (matched) {
      form.setValue('departement', matched, { shouldValidate: true, shouldDirty: false });
    }
  }, [isEditing, departements, form]);

  // Réconcilier la marque de l'arme une fois que la liste des marques est chargée
  useEffect(() => {
    if (!isEditing) return;
    const raw = (initialWeaponBrandRef.current || '').toString().trim();
    if (!raw || weaponBrands.length === 0) return;

    const current = (form.getValues('weaponBrand') || '').toString().trim();
    const hasOption = current && weaponBrands.some(b => (b.code || '').toString().trim() === current);
    if (hasOption) return;

    const wanted = normalizeStr(raw);
    const matched = weaponBrands.find(b => normalizeStr(b.code || '') === wanted || normalizeStr(b.label || '') === wanted);
    if (matched?.code) {
      form.setValue('weaponBrand', matched.code, { shouldValidate: true, shouldDirty: false });
    }
  }, [isEditing, weaponBrands, form]);

  // Réconcilier le calibre de l'arme une fois que la liste des calibres est chargée
  useEffect(() => {
    if (!isEditing) return;
    const raw = (initialWeaponCaliberRef.current || '').toString().trim();
    if (!raw || weaponCalibers.length === 0) return;

    const current = (form.getValues('weaponCaliber') || '').toString().trim();
    const hasOption = current && weaponCalibers.some(c => (c.code || '').toString().trim() === current);
    if (hasOption) return;

    const wanted = normalizeStr(raw);
    const matched = weaponCalibers.find(c => normalizeStr(c.code || '') === wanted || normalizeStr(c.label || '') === wanted);
    if (matched?.code) {
      form.setValue('weaponCaliber', matched.code, { shouldValidate: true, shouldDirty: false });
    }
  }, [isEditing, weaponCalibers, form]);

  // Réinitialiser les erreurs de validation si le mode simplifié bascule après ouverture
  useEffect(() => {
    form.clearErrors();
  }, [isSimplifiedActive, form]);

  // Fonction pour calculer l'âge et déterminer si le chasseur est mineur
  const calculateAge = (dateOfBirth?: string): { age: number; isMinor: boolean } => {
    if (!dateOfBirth || isNaN(Date.parse(dateOfBirth))) {
      return { age: 18, isMinor: false };
    }
    const birthDate = new Date(dateOfBirth);
    const today = new Date();
    const age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    const dayDiff = today.getDate() - birthDate.getDate();

    // Calcul précis de l'âge
    const exactAge = age - (monthDiff < 0 || (monthDiff === 0 && dayDiff < 0) ? 1 : 0);

    return {
      age: exactAge,
      isMinor: exactAge < 18
    };
  };

  async function onSubmit(data: HunterFormData) {
    try {
      setIsSubmitting(true);
      const url = isEditing ? `/api/hunters/${hunterId}` : "/api/hunters";
      const method = isEditing ? "PUT" : "POST";

      // Extraire les champs de fichiers et de dates
      const {
        idCardDocument,
        weaponPermit,
        hunterPhoto,
        treasuryStamp,
        weaponReceipt,
        insurance,
        moralCertificate,
        idCardExpiryDate,
        weaponPermitIssueDate,
        treasuryStampIssueDate,
        weaponReceiptIssueDate,
        insuranceIssueDate,
        moralCertificateExpiryDate,
        ...hunterSpecificData
      } = data;

      const todayIso = getTodayIso();

      // Préparer la liste des documents (fichiers sélectionnés côté client)
      // - Pièce d'identité : date d'expiration explicite
      // - Photo d'identité : date d'enregistrement automatique par l'agent (date du jour)
      // - Autres justificatifs : date d'émission saisie -> expiration calculée automatiquement (+1 an)
      const documents: Array<{
        name: string;
        file: File | undefined;
        issueDate?: string;
        expiryDate?: string;
      }> = [
        { name: 'idCardDocument', file: idCardDocument as File | undefined, issueDate: todayIso, expiryDate: idCardExpiryDate },
        {
          name: 'weaponPermit',
          file: weaponPermit as File | undefined,
          issueDate: weaponPermitIssueDate,
          expiryDate: computeAnnualExpiryIso(weaponPermitIssueDate),
        },
        { name: 'hunterPhoto', file: hunterPhoto as File | undefined, issueDate: todayIso },
        {
          name: 'treasuryStamp',
          file: treasuryStamp as File | undefined,
          issueDate: treasuryStampIssueDate || todayIso,
          expiryDate: computeAnnualExpiryIso(treasuryStampIssueDate || todayIso),
        },
        {
          name: 'weaponReceipt',
          file: weaponReceipt as File | undefined,
          issueDate: weaponReceiptIssueDate,
          expiryDate: computeAnnualExpiryIso(weaponReceiptIssueDate),
        },
        {
          name: 'insurance',
          file: insurance as File | undefined,
          issueDate: insuranceIssueDate,
          expiryDate: computeAnnualExpiryIso(insuranceIssueDate),
        },
        { name: 'moralCertificate', file: moralCertificate as File | undefined, expiryDate: moralCertificateExpiryDate },
      ];

      // Calculer automatiquement le statut mineur basé sur l'âge
      const { isMinor } = calculateAge(hunterSpecificData.dateOfBirth);

      // Construire le payload JSON pour la création/mise à jour du chasseur (sans fichiers)
      const { departement, ...rest } = hunterSpecificData as any;
      const payload: any = {
        ...rest,
        departement: departement || null,
        experience: Number(rest.experience || 0),
        isMinor,
      };

      // En mode simplifié création, ne pas enregistrer un type d'arme par défaut si aucune info arme n'a été saisie
      if (
        isSimplifiedActive &&
        !isEditing &&
        !form.getFieldState('weaponType').isDirty &&
        !String(payload.weaponBrand || '').trim() &&
        !String(payload.weaponCaliber || '').trim() &&
        !String(payload.weaponReference || '').trim() &&
        !String(payload.weaponOtherDetails || '').trim()
      ) {
        payload.weaponType = null;
      }

      // Coercions pour garantir la persistance des modifications
      const wtCode = String(payload.weaponType || '').trim();
      const wtNorm = normalizeStr(wtCode);
      const isSpecial = SPECIAL_WEAPON_CODES.has(wtNorm);
      // Armes spéciales: rendre marque/calibre nuls (optionnels)
      if (isSpecial) {
        payload.weaponBrand = null;
        payload.weaponCaliber = null;
        if (typeof payload.weaponReference === 'string' && payload.weaponReference.trim() === '') {
          payload.weaponReference = null;
        }
      } else {
        // Non spécial: vider explicitement -> null pour forcer la mise à jour côté backend
        if (typeof payload.weaponBrand === 'string' && payload.weaponBrand.trim() === '') {
          payload.weaponBrand = null;
        }
        if (typeof payload.weaponCaliber === 'string' && payload.weaponCaliber.trim() === '') {
          payload.weaponCaliber = null;
        }
        if (typeof payload.weaponReference === 'string' && payload.weaponReference.trim() === '') {
          payload.weaponReference = null;
        }
      }

      // Appel JSON pour créer/mettre à jour le chasseur
      const createdOrUpdated = await apiRequest<any>({ url, method, data: payload });
      const targetHunterId = isEditing ? Number(hunterId) : Number(createdOrUpdated?.id);

      // Étape 2: uploader chaque document sélectionné (stockage S3/BYTEA) vers /api/attachments/:hunterId
      let uploadErrors = 0;
      const uploads = documents
        .filter(d => d.file instanceof File)
        .map(async (d) => {
          const fd = new FormData();
          fd.append('file', d.file as File);
          fd.append('documentType', d.name);
          if (d.issueDate && String(d.issueDate).trim() !== '') {
            fd.append('issueDate', String(d.issueDate));
          }
          if (d.expiryDate && String(d.expiryDate).trim() !== '') {
            fd.append('expiryDate', String(d.expiryDate));
          }
          try {
            await apiRequest<void>({ url: `/api/attachments/${targetHunterId}`, method: 'POST', data: fd });
          } catch (err: any) {
            if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', err);
            uploadErrors++;
            console.error(`Échec upload ${d.name}`);
          }
        });

      // Lancer tous les uploads en parallèle
      if (uploads.length) {
        await Promise.all(uploads);
      }

      // Invalider les caches des requêtes
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/hunters"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/hunters/all"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/hunters/region"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/hunters/zone"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/stats"] }),
        // Invalider les clés utilisées par les hooks et composants: ['hunter', id] et ['/api/hunters', id]
        queryClient.invalidateQueries({ queryKey: ["hunter", targetHunterId] }),
        queryClient.invalidateQueries({ queryKey: ["/api/hunters", targetHunterId] }),
        queryClient.invalidateQueries({ queryKey: [`/api/attachments/${targetHunterId}`] }),
      ]);

      let successDesc = uploadErrors > 0
        ? `Le chasseur a été enregistré, mais ${uploadErrors} document(s) n'ont pas pu être importé(s) (date d'expiration manquante ou erreur réseau).`
        : `${data.lastName} ${data.firstName} a été ${isEditing ? "mis à jour" : "ajouté"} avec succès.`;

      toast({
        title: isEditing ? "Chasseur mis à jour" : "Chasseur créé",
        description: successDesc,
        variant: uploadErrors > 0 ? "destructive" : "default",
      });

      if (createdOrUpdated?.generatedCredentials) {
        setSuccessCredentials(createdOrUpdated.generatedCredentials);
      } else {
        onClose();
      }
    } catch (error) {
      console.error("Erreur lors de l'enregistrement du chasseur:", error);
      toast({
        title: "Erreur",
        description: error instanceof Error ? error.message : "Une erreur inconnue est survenue",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  const FIELD_LABELS: Record<string, string> = {
    firstName: "Prénom",
    lastName: "Nom",
    dateOfBirth: "Date de naissance",
    pays: "Pays",
    nationality: "Nationalité",
    phone: "Téléphone",
    idNumber: "N° Pièce d'identité",
    address: "Adresse",
    experience: "Expérience",
    profession: "Profession",
    category: "Catégorie",
    region: "Région",
    departement: "Département",
    weaponType: "Type d'arme",
    weaponBrand: "Marque de l'arme",
    weaponCaliber: "Calibre",
    hunterPhoto: "Photo du chasseur",
    idCardExpiryDate: "Expiration Pièce d'identité",
    weaponPermitIssueDate: "Émission Permis de Port d'Arme",
    treasuryStampIssueDate: "Émission Timbre Impôt",
    weaponReceiptIssueDate: "Émission Quittance Arme",
    insuranceIssueDate: "Émission Assurance",
  };

  const onFormError = (errors: any) => {
    const keys = Object.keys(errors || {});
    const labels = keys
      .slice(0, 4)
      .map((k) => FIELD_LABELS[k] || k)
      .join(", ");
    const firstMsg = keys.length > 0 ? errors[keys[0]]?.message : null;
    toast({
      title: `Formulaire incomplet (${keys.length} champ${keys.length > 1 ? "s" : ""})`,
      description: firstMsg
        ? `${labels}${keys.length > 4 ? "..." : ""} - ${firstMsg}`
        : `Veuillez vérifier : ${labels}`,
      variant: "destructive",
    });
    if (keys.length > 0) {
      const firstEl = document.querySelector(`[name="${keys[0]}"]`) as HTMLElement | null;
      firstEl?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }
  };

  const watchedHunterPhoto = form.watch("hunterPhoto");
  const [hunterPhotoPreviewUrl, setHunterPhotoPreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    if (watchedHunterPhoto instanceof File) {
      const url = URL.createObjectURL(watchedHunterPhoto);
      setHunterPhotoPreviewUrl(url);
      return () => {
        try { URL.revokeObjectURL(url); } catch {}
      };
    }
    setHunterPhotoPreviewUrl(null);
    return undefined;
  }, [watchedHunterPhoto]);

  const handleCompressedDocumentPick = async (
    file: File | undefined,
    onChange: (value: File) => void,
    maxDimension = 1600
  ) => {
    if (!file) return;
    const processed = await compressImageFileToWebp(file, { maxDimension, quality: 0.82 });
    onChange(processed);
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent
        className={
          successCredentials
            ? "w-[calc(100vw-1.5rem)] max-w-[380px] p-5 gap-3 max-h-[calc(100dvh-1.5rem)] overflow-y-auto"
            : "w-[calc(100vw-1.5rem)] max-w-[740px] max-h-[calc(100dvh-1.5rem)] overflow-y-auto p-4 sm:p-6"
        }
      >
        <DialogHeader className={successCredentials ? "space-y-1 text-left" : undefined}>
          <DialogTitle className={successCredentials ? "text-base font-bold flex items-center" : "text-xl font-bold flex items-center"}>
            {successCredentials ? "Compte créé avec succès" : (isEditing ? "Modifier un Chasseur" : "Ajouter un Chasseur")}
          </DialogTitle>
          <DialogDescription className={successCredentials ? "text-xs" : undefined}>
            {successCredentials ? "Les identifiants de connexion ont été générés." : (isEditing ? "Modifiez les informations du chasseur ci-dessous." : "Remplissez les informations ci-dessous pour ajouter un nouveau chasseur.")}
          </DialogDescription>
        </DialogHeader>

        {successCredentials ? (
          <div className="space-y-3 pt-1">
            <div className="bg-green-50 text-green-800 p-3.5 rounded-lg border border-green-200 space-y-2.5">
              <h3 className="font-bold text-sm">Identifiants du chasseur</h3>
              <div className="space-y-2">
                <div>
                  <p className="text-xs text-green-700 mb-0.5">Nom d'utilisateur (Identifiant) :</p>
                  <p className="font-mono bg-white px-2.5 py-1.5 rounded text-sm font-bold border break-all">{successCredentials.username}</p>
                </div>
                <div>
                  <p className="text-xs text-green-700 mb-0.5">Mot de passe :</p>
                  <p className="font-mono bg-white px-2.5 py-1.5 rounded text-sm font-bold border break-all">{successCredentials.password}</p>
                </div>
              </div>
              <p className="text-xs text-green-700 bg-white/70 px-2.5 py-1.5 rounded leading-snug">
                ⚠️ Veuillez prendre une capture d'écran ou communiquer ces identifiants au chasseur immédiatement.
              </p>
            </div>
            <div className="flex justify-end">
              <Button onClick={onClose} size="sm" className="h-9 px-5 w-full sm:w-auto whitespace-nowrap shrink-0">
                Fermer
              </Button>
            </div>
          </div>
        ) : (
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit, onFormError)} className="space-y-4">
            {isSimplifiedActive && (
              <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-950">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                <p className="leading-snug">
                  <strong>Enregistrement simplifié actif :</strong> seuls <strong>Prénom</strong>, <strong>Nom</strong>, <strong>Pays / Nationalité</strong>, <strong>Téléphone</strong> et <strong>Photo du chasseur</strong> sont obligatoires. Les autres champs sont marqués <strong className="text-red-600">À compléter</strong> et activables au crayon.
                </p>
              </div>
            )}

            {/* BLOC ESSENTIEL (toujours visible) : Prénom, Nom */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="firstName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Prénom * {isEditing && <Button type="button" variant="ghost" size="sm" className="ml-1 h-5 w-5 p-0" onClick={() => toggleFieldLock('firstName')}><Pencil className={`h-3 w-3 ${unlockedFields.has('firstName') ? 'text-green-600' : 'text-gray-400'}`} /></Button>}</FormLabel>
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
                    <FormLabel>Nom * {isEditing && <Button type="button" variant="ghost" size="sm" className="ml-1 h-5 w-5 p-0" onClick={() => toggleFieldLock('lastName')}><Pencil className={`h-3 w-3 ${unlockedFields.has('lastName') ? 'text-green-600' : 'text-gray-400'}`} /></Button>}</FormLabel>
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
            </div>

            {/* En mode création simplifié : Pays, Nationalité, Téléphone, Identifiant et Photo du chasseur (*) directement regroupés */}
            {isSimplifiedCreate && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="pays"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Pays *</FormLabel>
                        <Select
                          onValueChange={(val) => {
                            field.onChange(val);
                            const nationality = getNationality(val) || '';
                            form.setValue('nationality', nationality, { shouldValidate: true });
                          }}
                          value={field.value}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Sélectionner un pays" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {countriesList.map((c) => (
                              <SelectItem key={c} value={c}>{c}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="nationality"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Nationalité *</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="Nationalité"
                            {...field}
                            readOnly
                            className="bg-gray-100 text-center font-bold capitalize"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="phone"
                    render={({ field }) => {
                      const selectedCountry = form.watch('pays');
                      const dialCode = selectedCountry ? getDialCode(selectedCountry) : '';
                      return (
                        <FormItem>
                          <FormLabel>Téléphone *</FormLabel>
                          <FormControl>
                            <div className="flex items-center">
                              {dialCode && (
                                <div className="flex items-center justify-center bg-gray-200 h-10 px-3 border border-input rounded-l-md text-sm whitespace-nowrap">
                                  <span>{dialCode}</span>
                                </div>
                              )}
                              <Input
                                type="tel"
                                placeholder={dialCode ? "XX XXX XX XX" : "Téléphone"}
                                {...field}
                                className={`text-center font-bold ${dialCode ? "rounded-l-none" : ""}`}
                                onChange={(e) => {
                                  const raw = e.target.value.replace(/[^0-9]/g, '');
                                  let formatted = '';
                                  for (let i = 0; i < raw.length && i < 15; i++) {
                                    if (i === 2 || i === 5 || i === 7) formatted += ' ';
                                    formatted += raw[i];
                                  }
                                  field.onChange(formatted);
                                  form.setValue('username', raw, { shouldDirty: false });
                                }}
                              />
                            </div>
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      );
                    }}
                  />

                  <FormField
                    control={form.control}
                    name="username"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Identifiant (pour connexion)</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="Ex. : 771234567"
                            {...field}
                            readOnly
                            tabIndex={-1}
                            className="bg-slate-100 text-slate-700 font-semibold cursor-not-allowed select-all"
                          />
                        </FormControl>
                        <FormDescription className="text-[11px]">
                          Mot de passe par défaut : <strong>{defaultHunterPassword}</strong>
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                {/* Photo du chasseur obligatoire en mode simplifié */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                    <div className="h-16 w-16 rounded-xl border border-emerald-200 bg-white overflow-hidden flex items-center justify-center shrink-0">
                      {hunterPhotoPreviewUrl ? (
                        <img
                          src={hunterPhotoPreviewUrl}
                          alt="Aperçu photo chasseur"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Camera className="h-6 w-6 text-emerald-700/60" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 w-full">
                      <FormField
                        control={form.control}
                        name="hunterPhoto"
                        render={({ field: { onChange, value, ...field } }) => (
                          <FormItem>
                            <FormLabel className="text-sm font-semibold text-emerald-950">
                              Photo du chasseur *
                            </FormLabel>
                            <FormControl>
                              <Input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                className="w-full max-w-full min-w-0 overflow-hidden text-ellipsis bg-white"
                                onChange={(e) => {
                                  void handleCompressedDocumentPick(e.target.files?.[0], onChange, 1024);
                                }}
                                {...field}
                              />
                            </FormControl>
                            <FormDescription className="text-[11px]">
                              Photo portrait obligatoire (compressée automatiquement en WebP)
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                  </div>
                </div>

                {/* Barre repliable des champs complémentaires (tous verrouillés au crayon par défaut) */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <span className="text-xs font-semibold text-slate-800">
                      Autres champs (auto-remplis)
                    </span>
                    <ToCompleteBadge compact />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowOptionalSections((prev) => !prev)}
                    className="h-7 px-2.5 text-xs gap-1.5 bg-white whitespace-nowrap shrink-0"
                  >
                    <Pencil className="h-3 w-3 text-emerald-700" />
                    <span>{showOptionalSections ? "Masquer" : "Compléter"}</span>
                    {showOptionalSections ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              </div>
            )}

            {/* Champs complémentaires (affichés directement en mode complet/édition, ou au clic sur Compléter en mode simplifié) */}
            {(!isSimplifiedCreate || showOptionalSections) && (
            <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="dateOfBirth"
                render={({ field }) => {
                  const maxBirthDate = new Date();
                  maxBirthDate.setFullYear(maxBirthDate.getFullYear() - 18);
                  return (
                    <FormItem>
                      <FormLabel>{isSimplifiedActive ? "Date de Naissance" : "Date de Naissance *"} {renderFieldActionTag('dateOfBirth', field.value)}</FormLabel>
                      <FormControl>
                        <DatePickerInput
                          name={field.name}
                          value={field.value}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          disabled={isFieldLocked('dateOfBirth')}
                          maxDate={maxBirthDate}
                          fromYear={1925}
                          toYear={maxBirthDate.getFullYear()}
                          showTodayShortcut={false}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />
              {!isSimplifiedCreate && (
              <FormField
                control={form.control}
                name="pays"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Pays * {isEditing && <Button type="button" variant="ghost" size="sm" className="ml-1 h-5 w-5 p-0" onClick={() => toggleFieldLock('pays')}><Pencil className={`h-3 w-3 ${unlockedFields.has('pays') ? 'text-green-600' : 'text-gray-400'}`} /></Button>}</FormLabel>
                    <Select
                      onValueChange={(val) => {
                        field.onChange(val);
                        // Mettre à jour automatiquement la nationalité quand le pays change
                        const nationality = getNationality(val) || '';
                        form.setValue('nationality', nationality, { shouldValidate: true });
                      }}
                      defaultValue={field.value}
                      disabled={isFieldLocked('pays')}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Sélectionner un pays" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {countriesList.map((c) => (
                          <SelectItem key={c} value={c}>{c}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription className="text-xs">La nationalité sera déduite automatiquement.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              )}
            </div>

            <FormField
              control={form.control}
              name="idNumber"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{isSimplifiedActive ? "Numéro de Pièce d'Identité ou de passeport" : "Numéro de Pièce d'Identité ou de passeport *"} {renderFieldActionTag('idNumber', field.value)}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="Numéro de Pièce d'Identité ou de passeport"
                      {...field}
                      className="text-center font-bold"
                      disabled={isFieldLocked('idNumber')}
                      onChange={(e) => {
                        // Filtrer pour n'accepter que des caractères alphanumériques
                        const value = e.target.value.replace(/[^a-zA-Z0-9]/g, '');
                        field.onChange(value);
                        if (!isEditing) {
                          const phoneDigits = String(form.getValues('phone') || '').replace(/[^0-9]/g, '');
                          if (!phoneDigits) {
                            form.setValue('username', value, { shouldDirty: false });
                          }
                        }
                      }}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {!isSimplifiedCreate && (
            <FormField
              control={form.control}
              name="nationality"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Nationalité * {isEditing && <Button type="button" variant="ghost" size="sm" className="ml-1 h-5 w-5 p-0" onClick={() => toggleFieldLock('nationality')}><Pencil className={`h-3 w-3 ${unlockedFields.has('nationality') ? 'text-green-600' : 'text-gray-400'}`} /></Button>}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="Nationalité"
                      {...field}
                      readOnly
                      className="bg-gray-100 text-center font-bold capitalize max-w-[250px] mx-auto"
                      disabled={isFieldLocked('nationality')}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            )}

            {!isSimplifiedCreate && (
            <FormField
              control={form.control}
              name="phone"
              render={({ field }) => {
                const selectedCountry = form.watch('pays');
                const dialCode = selectedCountry ? getDialCode(selectedCountry) : '';

                return (
                  <FormItem>
                    <FormLabel>{isSimplifiedActive ? "Téléphone *" : "Téléphone"} {isEditing && <Button type="button" variant="ghost" size="sm" className="ml-1 h-5 w-5 p-0" onClick={() => toggleFieldLock('phone')}><Pencil className={`h-3 w-3 ${unlockedFields.has('phone') ? 'text-green-600' : 'text-gray-400'}`} /></Button>}</FormLabel>
                    <FormControl>
                      <div className="flex items-center max-w-[250px] mx-auto">
                        {dialCode && (
                          <div className="flex items-center justify-center bg-gray-200 h-10 px-3 border border-input rounded-l-md text-sm whitespace-nowrap">
                            <span>{dialCode}</span>
                          </div>
                        )}
                        <Input
                          type="tel"
                          placeholder={dialCode ? "XX XXX XX XX" : "Téléphone"}
                          {...field}
                          className={`text-center font-bold ${dialCode ? "rounded-l-none" : ""}`}
                          disabled={isFieldLocked('phone')}
                          onChange={(e) => {
                            const raw = e.target.value.replace(/[^0-9]/g, '');
                            // Format: XX XXX XX XX (groupes de 2, 3, 2, 2)
                            let formatted = '';
                            for (let i = 0; i < raw.length && i < 15; i++) {
                              if (i === 2 || i === 5 || i === 7) formatted += ' ';
                              formatted += raw[i];
                            }
                            field.onChange(formatted);
                            if (!isEditing) {
                              const fallbackId = String(form.getValues('idNumber') || '').trim();
                              form.setValue('username', raw || fallbackId, { shouldDirty: false });
                            }
                          }}
                        />
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                );
              }}
            />
            )}

            {!isEditing && !isSimplifiedCreate && (
              <FormField
                control={form.control}
                name="username"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Identifiant (pour connexion)</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="Ex. : 771234567"
                        {...field}
                        readOnly
                        tabIndex={-1}
                        className="bg-slate-100 text-slate-700 font-semibold cursor-not-allowed select-all"
                      />
                    </FormControl>
                    <FormDescription className="text-xs">
                      Pré-rempli automatiquement avec le numéro de téléphone. Le chasseur se connectera avec cet identifiant et le mot de passe par défaut <strong>{defaultHunterPassword}</strong>.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="address"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{isSimplifiedActive ? "Adresse" : "Adresse *"} {renderFieldActionTag('address', field.value)}</FormLabel>
                  <FormControl>
                    <Textarea placeholder="Adresse" disabled={isFieldLocked('address')} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="experience"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{isSimplifiedActive ? "Années d'expérience de chasse" : "Années d'expérience de chasse *"} {renderFieldActionTag('experience', field.value || '')}</FormLabel>
                  <FormControl>
                    <Input type="number" min="0" {...field} className="text-center font-bold max-w-[140px] mx-auto" disabled={isFieldLocked('experience')} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="profession"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{isSimplifiedActive ? "Profession" : "Profession *"} {renderFieldActionTag('profession', field.value)}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="Profession"
                      {...field}
                      className="capitalize text-center font-bold max-w-[250px] mx-auto"
                      disabled={isFieldLocked('profession')}
                      onChange={(e) => {
                        // Filtrer pour n'accepter que des lettres, espaces et tirets
                        let value = e.target.value.replace(/[^A-Za-z\u00C0-\u017F\s\-]/g, '');
                        // Première lettre en majuscule
                        if (value.length > 0) {
                          value = value.charAt(0).toUpperCase() + value.slice(1);
                        }
                        // Correction orthographique courante
                        const corrections: Record<string, string> = {
                          'fonctionnaire': 'Fonctionnaire',
                          'fonctionaire': 'Fonctionnaire',
                          'comercant': 'Commerçant',
                          'commercant': 'Commerçant',
                          'agriculteur': 'Agriculteur',
                          'enseignant': 'Enseignant',
                          'ensignant': 'Enseignant',
                          'etudiant': 'Étudiant',
                          'medecin': 'Médecin',
                          'infirmier': 'Infirmier',
                          'infirmiere': 'Infirmière',
                          'infirmièr': 'Infirmière',
                          'chauffeur': 'Chauffeur',
                          'chaufeur': 'Chauffeur',
                          'menuisier': 'Menuisier',
                          'pecheur': 'Pêcheur',
                          'eleveur': 'Éleveur',
                          'militaire': 'Militaire',
                          'retraite': 'Retraité',
                          'sans emploi': 'Sans emploi',
                          'sans-emploi': 'Sans emploi',
                          'comptable': 'Comptable',
                          'comptabl': 'Comptable',
                          'artisan': 'Artisan',
                          'artisant': 'Artisan',
                          'boutiquier': 'Boutiquier',
                          'boulanger': 'Boulanger',
                          'boulange': 'Boulanger',
                          'macon': 'Maçon',
                          'tailleur': 'Tailleur',
                          'coiffeur': 'Coiffeur',
                          'coifeur': 'Coiffeur',
                          'electricien': 'Électricien',
                          'plombier': 'Plombier',
                          'plomier': 'Plombier',
                        };
                        const lower = value.toLowerCase();
                        if (corrections[lower]) {
                          value = corrections[lower];
                        }
                        field.onChange(value);
                      }}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="category"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{isSimplifiedActive ? "Catégorie" : "Catégorie *"} {renderFieldActionTag('category', field.value)}</FormLabel>
                  <Select
                    onValueChange={field.onChange}
                    value={field.value}
                    disabled={isFieldLocked('category')}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Sélectionner une catégorie" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="resident">Résident</SelectItem>
                      <SelectItem value="coutumier">Coutumier</SelectItem>
                      <SelectItem value="touristique">Touriste</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {form.watch('category') !== 'touristique' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="region"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{isSimplifiedActive ? "Région de résidence" : "Région de résidence *"} {renderFieldActionTag('region', field.value)}</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                        disabled={isFieldLocked('region')}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Sélectionner une région" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="dakar">DAKAR</SelectItem>
                          <SelectItem value="thies">THIÈS</SelectItem>
                          <SelectItem value="saint-louis">SAINT-LOUIS</SelectItem>
                          <SelectItem value="louga">LOUGA</SelectItem>
                          <SelectItem value="fatick">FATICK</SelectItem>
                          <SelectItem value="kaolack">KAOLACK</SelectItem>
                          <SelectItem value="kaffrine">KAFFRINE</SelectItem>
                          <SelectItem value="matam">MATAM</SelectItem>
                          <SelectItem value="tambacounda">TAMBACOUNDA</SelectItem>
                          <SelectItem value="kedougou">KÉDOUGOU</SelectItem>
                          <SelectItem value="kolda">KOLDA</SelectItem>
                          <SelectItem value="sedhiou">SÉDHIOU</SelectItem>
                          <SelectItem value="ziguinchor">ZIGUINCHOR</SelectItem>
                          <SelectItem value="diourbel">DIOURBEL</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="departement"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{isSimplifiedActive ? "Département" : "Département *"} {renderFieldActionTag('departement', field.value)}</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                        disabled={isFieldLocked('departement') || !watchedRegion}
                      >
                        <FormControl>
                          <SelectTrigger disabled={isFieldLocked('departement') || !watchedRegion}>
                            <SelectValue placeholder={departements.length ? "Sélectionner un département" : (watchedRegion ? "Aucun département disponible" : "Sélectionner une région d'abord")} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {departements.map((dep) => (
                            <SelectItem key={dep} value={dep}>{dep.toUpperCase()}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            )}

            {/* Section Informations sur l'Arme */}
            <div className="border-t pt-4 mt-6">
              <h3 className="text-lg font-semibold mb-4 text-green-700">Informations sur l'Arme</h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="weaponType"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{isSimplifiedActive ? "Type d'arme" : "Type d'arme *"} {renderFieldActionTag('weaponType', field.value)}</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value} disabled={isFieldLocked('weaponType')}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Sélectionner le type d'arme" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {weaponTypes.length === 0 && (
                            <SelectItem value="_loading_" disabled>Chargement...</SelectItem>
                          )}
                          {weaponTypes.filter((t) => t.code && t.code.trim().length > 0).map((t) => (
                            <SelectItem key={t.id} value={t.code}>{t.label || t.code}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="weaponBrand"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{isSpecialWeapon || isSimplifiedActive ? "Marque de l'arme" : "Marque de l'arme *"} {renderFieldActionTag('weaponBrand', field.value)}</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                        disabled={isFieldLocked('weaponBrand') || isSpecialWeapon || !form.getValues('weaponType') || weaponBrands.length === 0}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder={isSpecialWeapon ? 'Optionnel pour ce type' : (form.getValues('weaponType') ? (weaponBrands.length ? 'Sélectionner une marque' : 'Aucune marque disponible') : 'Sélectionner le type d\'arme d\'abord')} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {weaponBrands
                            .filter((b) => b.code && b.code.trim().length > 0)
                            .map((b) => (
                              <SelectItem key={b.id} value={b.code}>{b.label || b.code}</SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                <FormField
                  control={form.control}
                  name="weaponCaliber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{isSpecialWeapon || isSimplifiedActive ? "Calibre" : "Calibre *"} {renderFieldActionTag('weaponCaliber', field.value)}</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                        disabled={isFieldLocked('weaponCaliber') || isSpecialWeapon || !form.getValues('weaponType') || weaponCalibers.length === 0}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder={isSpecialWeapon ? 'Optionnel pour ce type' : (form.getValues('weaponType') ? (weaponCalibers.length ? 'Sélectionner un calibre' : 'Aucun calibre disponible') : 'Sélectionner le type d\'arme d\'abord')} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {weaponCalibers
                            .filter((c) => c.code && c.code.trim().length > 0)
                            .map((c) => (
                              <SelectItem key={c.id} value={c.code}>{c.label || c.code}</SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="weaponReference"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{isSpecialWeapon ? "Référence/Modèle" : "Référence/Modèle"} {renderFieldActionTag('weaponReference', field.value)}</FormLabel>
                      <FormControl>
                        <Input placeholder={isSpecialWeapon ? 'Optionnel pour ce type' : "Référence ou modèle de l'arme"} disabled={isSpecialWeapon || isFieldLocked('weaponReference')} {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="weaponOtherDetails"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Autres détails sur l'arme {renderFieldActionTag('weaponOtherDetails', field.value)}</FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder="Détails supplémentaires sur l'arme"
                        className="resize-none"
                        disabled={isFieldLocked('weaponOtherDetails')}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* Section Documents Justificatifs */}
            {!isEditing && (() => {
              const todayDate = new Date();
              todayDate.setHours(0, 0, 0, 0);
              const todayDisplayFr = formatDisplayFr(getTodayIso());
              const currentYear = todayDate.getFullYear();

              const renderComputedExpiryHint = (issueIso?: string) => {
                if (!issueIso) return null;
                const expIso = computeAnnualExpiryIso(issueIso);
                if (!expIso) return null;
                const expFr = formatDisplayFr(expIso);
                const stillValid = validateExpiryDate(expIso);
                return (
                  <p className={`text-xs font-medium mt-1 ${stillValid ? 'text-emerald-700' : 'text-red-600'}`}>
                    {stillValid
                      ? `Expiration calculée automatiquement : ${expFr} (validité 1 an)`
                      : `Document expiré depuis le ${expFr} (validité 1 an)`}
                  </p>
                );
              };

              return (
            <div className="space-y-4">
              <h3 className="text-lg font-medium">Documents Justificatifs</h3>
              <p className="text-sm text-muted-foreground">
                Téléversez les documents du chasseur. Saisissez la date d&apos;expiration uniquement pour la pièce d&apos;identité ; pour les autres justificatifs, saisissez la date d&apos;émission (l&apos;expiration est calculée automatiquement).
              </p>

              {/* Carte d'identité (seul document à date d'expiration manuelle) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 border rounded-lg bg-slate-50/40">
                <div className="space-y-2 min-w-0">
                  <FormField
                    control={form.control}
                    name="idCardDocument"
                    render={({ field: { onChange, value, ...field } }) => (
                      <FormItem>
                        <FormLabel>Carte d&apos;identité / Passeport</FormLabel>
                        <FormControl>
                          <Input
                            type="file"
                            accept=".pdf,.jpg,.jpeg,.png,.webp"
                            className="w-full max-w-full min-w-0 overflow-hidden text-ellipsis bg-white"
                            onChange={(e) => {
                              void handleCompressedDocumentPick(e.target.files?.[0], onChange);
                            }}
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          Recto-verso en un seul document (PDF, JPG ou PNG)
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {form.watch('idCardDocument') && (
                    <div className="text-xs font-medium text-emerald-700 break-all [overflow-wrap:anywhere]">
                      Fichier sélectionné : {form.watch('idCardDocument').name || 'Document existant'}
                    </div>
                  )}
                </div>
                <FormField
                  control={form.control}
                  name="idCardExpiryDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Date d&apos;expiration {form.watch('idCardDocument') instanceof File ? '*' : ''}</FormLabel>
                      <FormControl>
                        <DatePickerInput
                          name={field.name}
                          value={field.value}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          minDate={todayDate}
                          fromYear={currentYear}
                          toYear={currentYear + 20}
                          showTodayShortcut={false}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Permis de port d'arme -> Date d'émission */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 border rounded-lg bg-slate-50/40">
                <div className="space-y-2 min-w-0">
                  <FormField
                    control={form.control}
                    name="weaponPermit"
                    render={({ field: { onChange, value, ...field } }) => (
                      <FormItem>
                        <FormLabel>Permis de Port d&apos;Arme</FormLabel>
                        <FormControl>
                          <Input
                            type="file"
                            accept=".pdf,.jpg,.jpeg,.png,.webp"
                            className="w-full max-w-full min-w-0 overflow-hidden text-ellipsis bg-white"
                            onChange={(e) => {
                              void handleCompressedDocumentPick(e.target.files?.[0], onChange);
                            }}
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {form.watch('weaponPermit') && (
                    <div className="text-xs font-medium text-emerald-700 break-all [overflow-wrap:anywhere]">
                      Fichier sélectionné : {form.watch('weaponPermit').name || 'Document existant'}
                    </div>
                  )}
                </div>
                <FormField
                  control={form.control}
                  name="weaponPermitIssueDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Date d&apos;émission {form.watch('weaponPermit') instanceof File ? '*' : ''}</FormLabel>
                      <FormControl>
                        <DatePickerInput
                          name={field.name}
                          value={field.value}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          maxDate={todayDate}
                          fromYear={currentYear - 5}
                          toYear={currentYear}
                        />
                      </FormControl>
                      {renderComputedExpiryHint(field.value)}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Photo d'identité -> déjà placée dans le bloc obligatoire en mode création simplifié */}
              {!isSimplifiedCreate && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 border rounded-lg bg-slate-50/40 items-start">
                <div className="space-y-2 min-w-0">
                  <FormField
                    control={form.control}
                    name="hunterPhoto"
                    render={({ field: { onChange, value, ...field } }) => (
                      <FormItem>
                        <FormLabel>Photo d&apos;identité</FormLabel>
                        <FormControl>
                          <Input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className="w-full max-w-full min-w-0 overflow-hidden text-ellipsis bg-white"
                            onChange={(e) => {
                              void handleCompressedDocumentPick(e.target.files?.[0], onChange, 1024);
                            }}
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          Photo récente, format portrait, fond neutre
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {form.watch('hunterPhoto') && (
                    <div className="text-xs font-medium text-emerald-700 break-all [overflow-wrap:anywhere]">
                      Fichier sélectionné : {form.watch('hunterPhoto').name || 'Photo existante'}
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="text-sm font-medium text-slate-700">Date d&apos;enregistrement</div>
                  <div className="min-h-[40px] px-3 py-2 rounded-md border border-emerald-200 bg-emerald-50/70 text-xs text-emerald-900 flex items-center">
                    {form.watch('hunterPhoto') ? (
                      <span>
                        Enregistrée automatiquement le <strong>{todayDisplayFr}</strong> (date de saisie par l&apos;agent).
                      </span>
                    ) : (
                      <span className="text-slate-600">
                        Prise automatiquement à la date du jour ({todayDisplayFr}) dès le téléversement.
                      </span>
                    )}
                  </div>
                </div>
              </div>
              )}

              {/* Timbre Impôt -> Date d'émission */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 border rounded-lg bg-slate-50/40">
                <div className="space-y-2 min-w-0">
                  <FormField
                    control={form.control}
                    name="treasuryStamp"
                    render={({ field: { onChange, value, ...field } }) => (
                      <FormItem>
                        <FormLabel>Timbre Impôt</FormLabel>
                        <FormControl>
                          <Input
                            type="file"
                            accept=".pdf,.jpg,.jpeg,.png,.webp"
                            className="w-full max-w-full min-w-0 overflow-hidden text-ellipsis bg-white"
                            onChange={(e) => {
                              void handleCompressedDocumentPick(e.target.files?.[0], onChange);
                            }}
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {form.watch('treasuryStamp') && (
                    <div className="text-xs font-medium text-emerald-700 break-all [overflow-wrap:anywhere]">
                      Fichier sélectionné : {form.watch('treasuryStamp').name || 'Document existant'}
                    </div>
                  )}
                </div>
                <FormField
                  control={form.control}
                  name="treasuryStampIssueDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Date d&apos;émission</FormLabel>
                      <FormControl>
                        <DatePickerInput
                          name={field.name}
                          value={field.value}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          maxDate={todayDate}
                          fromYear={currentYear - 5}
                          toYear={currentYear}
                        />
                      </FormControl>
                      {renderComputedExpiryHint(field.value)}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Quittance de l'arme par le Trésor -> Date d'émission */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 border rounded-lg bg-slate-50/40">
                <div className="space-y-2 min-w-0">
                  <FormField
                    control={form.control}
                    name="weaponReceipt"
                    render={({ field: { onChange, value, ...field } }) => (
                      <FormItem>
                        <FormLabel>Quittance de l&apos;Arme par le Trésor</FormLabel>
                        <FormControl>
                          <Input
                            type="file"
                            accept=".pdf,.jpg,.jpeg,.png,.webp"
                            className="w-full max-w-full min-w-0 overflow-hidden text-ellipsis bg-white"
                            onChange={(e) => {
                              void handleCompressedDocumentPick(e.target.files?.[0], onChange);
                            }}
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {form.watch('weaponReceipt') && (
                    <div className="text-xs font-medium text-emerald-700 break-all [overflow-wrap:anywhere]">
                      Fichier sélectionné : {form.watch('weaponReceipt').name || 'Document existant'}
                    </div>
                  )}
                </div>
                <FormField
                  control={form.control}
                  name="weaponReceiptIssueDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Date d&apos;émission {form.watch('weaponReceipt') instanceof File ? '*' : ''}</FormLabel>
                      <FormControl>
                        <DatePickerInput
                          name={field.name}
                          value={field.value}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          maxDate={todayDate}
                          fromYear={currentYear - 5}
                          toYear={currentYear}
                        />
                      </FormControl>
                      {renderComputedExpiryHint(field.value)}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Assurance -> Date d'émission */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 border rounded-lg bg-slate-50/40">
                <div className="space-y-2 min-w-0">
                  <FormField
                    control={form.control}
                    name="insurance"
                    render={({ field: { onChange, value, ...field } }) => (
                      <FormItem>
                        <FormLabel>Assurance</FormLabel>
                        <FormControl>
                          <Input
                            type="file"
                            accept=".pdf,.jpg,.jpeg,.png,.webp"
                            className="w-full max-w-full min-w-0 overflow-hidden text-ellipsis bg-white"
                            onChange={(e) => {
                              void handleCompressedDocumentPick(e.target.files?.[0], onChange);
                            }}
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {form.watch('insurance') && (
                    <div className="text-xs font-medium text-emerald-700 break-all [overflow-wrap:anywhere]">
                      Fichier sélectionné : {form.watch('insurance').name || 'Document existant'}
                    </div>
                  )}
                </div>
                <FormField
                  control={form.control}
                  name="insuranceIssueDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Date d&apos;émission {form.watch('insurance') instanceof File ? '*' : ''}</FormLabel>
                      <FormControl>
                        <DatePickerInput
                          name={field.name}
                          value={field.value}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          maxDate={todayDate}
                          fromYear={currentYear - 5}
                          toYear={currentYear}
                        />
                      </FormControl>
                      {renderComputedExpiryHint(field.value)}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </div>
              );
            })()}
            </>
            )}

            {/* user association field removed */}

            <DialogFooter className="mt-4 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                disabled={isSubmitting}
                className="whitespace-nowrap shrink-0"
              >
                Annuler
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting}
                className="bg-neutral-900 hover:bg-neutral-800 text-white whitespace-nowrap shrink-0"
              >
                {isSubmitting ? "Enregistrement..." : (isEditing ? "Enregistrer" : "Ajouter")}
              </Button>
            </DialogFooter>
          </form>
        </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}
