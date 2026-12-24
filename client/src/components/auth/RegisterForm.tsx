import { resolveApiUrl } from "@/utils/environment";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { countriesList, getDialCode, getNationality } from "@/lib/countries";
import { afterLoginRefreshAll, apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { getHomePage } from "@/utils/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { debounce } from "lodash";
import { ArrowLeft, Eye, EyeOff, ShieldCheck } from "lucide-react";
import CitesMobileScrollArea from "@/pages/Cites/CitesMobileScrollArea";
import {
  PasswordMatchIndicator,
  PasswordStrengthMeter,
} from "@/components/auth/PasswordStrengthMeter";
import { hapticSaveLight } from "@/lib/haptics";
import React, { useEffect, useRef, useState } from 'react';
import { useForm } from "react-hook-form";
import { useLocation } from 'wouter';
import { z } from "zod";

interface RegisterFormProps {
  userType: string;
  embedded?: boolean; // Affichage embarqué (modal), on cache le panneau gauche et on adapte la hauteur
  initialStep?: 1 | 2; // Forcer l'étape initiale (ex: 2 quand on intègre dans l'espace chasseur)
  onCompleted?: () => void; // Callback appelé après complétion réussie du profil
  onSubmittingChange?: (submitting: boolean) => void; // Signale l'état de soumission pour désactiver certaines actions externes
}

// Créer le schéma Zod pour le formulaire
const registerSchema = z.object({
  username: z.string().min(3, "Le nom d'utilisateur doit contenir au moins 3 caractères"),
  email: z.string().email("Adresse email invalide").optional().or(z.literal("")),
  password: z.string().min(8, "Le mot de passe doit contenir au moins 8 caractères"),
  confirmPassword: z.string(),
  firstName: z.string().min(2, "Le prénom doit contenir au moins 2 caractères").regex(/^[A-Za-zÀ-ſ\s\-]+$/, { message: "Le prénom ne doit contenir que des lettres" }).transform(val => val.charAt(0).toUpperCase() + val.slice(1).toLowerCase()),
  lastName: z.string().min(2, "Le nom de famille doit contenir au moins 2 caractères").regex(/^[A-Za-zÀ-ſ\s\-]+$/, { message: "Le nom de famille ne doit contenir que des lettres" }).transform(val => val.charAt(0).toUpperCase() + val.slice(1).toLowerCase()),
  role: z.string().default("hunter")
}).refine((data) => data.password === data.confirmPassword, {
  message: "Les mots de passe ne correspondent pas",
  path: ["confirmPassword"],
});

// Schéma pour les informations du tuteur (si le chasseur est mineur)
const tutorInfoSchema = z.object({
  tutorFirstName: z.string().min(1, "Prénom du tuteur requis"),
  tutorLastName: z.string().min(1, "Nom du tuteur requis"),
  tutorIdNumber: z.string().min(1, "Numéro de pièce du tuteur requis"),
  tutorPhone: z.string().min(9, "Numéro de téléphone du tuteur invalide"),
  letterConfirmation: z.boolean().refine(val => val === true, {
    message: "Vous devez confirmer la lettre de responsabilité"
  })
});

// Schéma pour les informations spécifiques aux chasseurs
const hunterInfoSchema = z.object({
  phone: z.string(),
  idNumber: z.string().min(1, "Numéro de pièce requis").refine((val) => /^[a-zA-Z0-9]+$/.test(val), {
    message: "Le numéro de pièce ne doit contenir que des caractères alphanumériques"
  }),
  pays: z.string().min(1, "Pays requis"),
  nationality: z.string().optional(),
  address: z.string().min(1, "Adresse requise"),
  dateOfBirth: z.string()
    .min(1, "Date de naissance requise")
    .refine((value) => {
      // Validation d'âge: entre 10 et 70 ans
      const d = new Date(value);
      if (isNaN(d.getTime())) return false;
      const today = new Date();
      const age = today.getFullYear() - d.getFullYear() - ((today.getMonth() < d.getMonth() || (today.getMonth() === d.getMonth() && today.getDate() < d.getDate())) ? 1 : 0);
      return age >= 10 && age <= 70;
    }, { message: "L'âge doit être compris entre 10 et 70 ans" }),
  profession: z.string().min(1, "Profession requise")
    .refine(val => /^[A-Za-z\u00C0-\u017F\s\-]+$/.test(val), {
      message: "La profession ne doit contenir que des lettres"
    }),
  experience: z.coerce.number().nonnegative("L'expérience doit être un nombre positif"),
  category: z.string(),
  tutorFirstName: z.string().optional(),
  tutorLastName: z.string().optional(),
  tutorIdNumber: z.string().optional(),
  tutorPhone: z.string().optional(),
  letterConfirmation: z.boolean().optional()
}).superRefine((data, ctx) => {
  // Ensure category consistency based on country
  if (data.pays === "Sénégal" && data.category !== "resident") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "La catégorie doit être 'Résident' pour le Sénégal",
      path: ["category"],
    });
  }
  if (data.category === "resident" && (!data.phone || data.phone.trim() === "")) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Le numéro de téléphone est obligatoire pour les résidents",
      path: ["phone"]
    });
  }
});

// Ne pas utiliser de fonction de formatage pour les champs de téléphone
// Nous affichons uniquement le placeholder +221 XX XXX XX XX pour guider l'utilisateur

export default function RegisterForm({ userType, embedded = false, initialStep, onCompleted, onSubmittingChange }: RegisterFormProps) {
  const [location, navigate] = useLocation();
  // step: 1 = hunter form (now), 2 = account creation
  const [step, setStep] = useState(initialStep ?? 1);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isSubmittingBasicInfo, setIsSubmittingBasicInfo] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user, isAuthenticated } = useAuth();

  const isHunterProfileIncomplete = React.useCallback(() => {
    if (!user || user.role !== 'hunter') return false;
    let profileCompleted = false;
    try {
      profileCompleted = localStorage.getItem('profileCompleted') === 'true';
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    return !user.hunterId || !profileCompleted;
  }, [user]);

  // Nouveau flux: ne plus lire ?step=2 depuis l'URL.
  // On respecte uniquement la prop initialStep quand elle est fournie.
  useEffect(() => {
    // Ne respecter initialStep que pour le mode embarqué (dashboard)
    if (embedded && initialStep) {
      setStep(initialStep);
    } else if (!embedded) {
      // En mode page standalone, toujours démarrer à l'étape 1
      setStep(1);
    }
  }, [initialStep, embedded]);

  // Configurer le formulaire pour les informations de base
  const form = useForm<z.infer<typeof registerSchema>>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      username: "",
      email: "",
      password: "",
      confirmPassword: "",
      firstName: "",
      lastName: "",
      role: userType || "hunter"
    },
  });

  // États d'affichage de disponibilité (public uniquement)
  const [usernameAvailability, setUsernameAvailability] = useState<null | boolean>(null);

  // En mode public, forcer un formulaire vierge à l'ouverture (éviter tout préremplissage)
  useEffect(() => {
    if (embedded) return;
    form.reset({
      username: "",
      email: "",
      password: "",
      confirmPassword: "",
      firstName: "",
      lastName: "",
      role: userType || "hunter",
    });
    setUsernameAvailability(null);
  }, [embedded, form, userType]);

  // Vérifications asynchrones de disponibilité (username/email) avec debounce - seulement en mode public
  const usernameCheckRef = useRef(
    debounce(async (value: string) => {
      try {
        if (!value || value.trim().length < 3) return;
        const res = await apiRequest<{ available: boolean }>({ url: `/api/auth/check-username?u=${encodeURIComponent(value)}`, method: 'GET' });
        setUsernameAvailability(res.available);
        if (!res.available) {
          form.setError('username' as any, { type: 'server', message: `Ce nom d'utilisateur est déjà utilisé. Veuillez en choisir un autre.` });
        } else {
          // Ne pas effacer d'autres erreurs éventuelles sur ce champ (ex: longueur)
          if (form.getFieldState('username').error?.type === 'server') form.clearErrors('username');
        }
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
        // silencieux: ne pas bloquer la saisie si le check échoue
       }
    }, 500)
  );

  useEffect(() => {
    if (embedded) return; // uniquement pour la page publique
    const sub = form.watch((values, info) => {
      if (info.name === 'username') {
        const v = values.username || '';
        if (!v) setUsernameAvailability(null);
        usernameCheckRef.current(v);
      }
    });
    return () => {
      sub.unsubscribe();
      try { usernameCheckRef.current.cancel(); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    };
  }, [form, embedded]);

  // Mise à jour des valeurs par défaut lorsque le userType changes
  useEffect(() => {
    form.setValue('role', userType);
  }, [userType, form]);

  // Configurer le formulaire pour les informations de chasseur
  const hunterForm = useForm<z.infer<typeof hunterInfoSchema>>({
    resolver: zodResolver(hunterInfoSchema),
    defaultValues: {
      idNumber: "",
      pays: "",
      address: "Adresse par défaut",
      phone: "",
      dateOfBirth: "",
      profession: "",
      experience: 0,
      category: "resident", // Valeur par défaut définie sur "resident"
      tutorFirstName: "",
      tutorLastName: "",
      tutorIdNumber: "",
      tutorPhone: "",
      letterConfirmation: false
    },
    mode: "all"
  });

  // État pour suivre si le chasseur est mineur
  const [isMinor, setIsMinor] = useState(false);
  const [currentAge, setCurrentAge] = useState<number | null>(null);

  // Contraintes pour la date de naissance: âge entre 10 et 70 ans
  const dobBounds = React.useMemo(() => {
    const today = new Date();
    const min = new Date(today);
    min.setFullYear(min.getFullYear() - 70);
    const max = new Date(today);
    max.setFullYear(max.getFullYear() - 10);
    const fmt = (d: Date) => d.toISOString().split('T')[0];
    return { minStr: fmt(min), maxStr: fmt(max) };
  }, []);

  // Ajouter des logs pour suivre les changements de catégorie
  useEffect(() => {
    const subscription = hunterForm.watch((value, { name }) => {
      if (name === "category") {
        console.log(' Catégorie changée:', value.category);
      }
      if (name === "pays" && value.pays === "Sénégal") {
        hunterForm.setValue("category", "resident");
        const categorySelect = document.querySelector('#category-select') as HTMLElement | null;
        if (categorySelect) {
          const touristOption = categorySelect.querySelector('option[value="touristique"]') as HTMLElement | null;
          if (touristOption) {
            touristOption.style.display = 'none';
          }
        }
      } else {
        const categorySelect = document.querySelector('#category-select') as HTMLElement | null;
        if (categorySelect) {
          const touristOption = categorySelect.querySelector('option[value="touristique"]') as HTMLElement | null;
          if (touristOption) {
            touristOption.style.display = 'block';
          }
        }
      }
    });

    return () => subscription.unsubscribe();
  }, [hunterForm]);

  // Synchroniser la nationalité automatiquement à partir du pays sélectionné
  useEffect(() => {
    // initial set
    const initialPays = hunterForm.getValues().pays;
    if (initialPays) {
      hunterForm.setValue('nationality', getNationality(initialPays) || initialPays, { shouldValidate: true, shouldDirty: true });
    }

    const sub = hunterForm.watch((v, { name }) => {
      if (name === 'pays') {
        const nat = getNationality(v.pays) || v.pays;
        hunterForm.setValue('nationality', nat, { shouldValidate: true, shouldDirty: true });
      }
    });

    return () => sub.unsubscribe();
  }, [hunterForm]);

  // Vérifier l'âge lorsque la date de naissance change
  const checkAge = (birthDateStr: string) => {
    try {
      const birthDate = new Date(birthDateStr);

      // Vérifier si la date est valide
      if (isNaN(birthDate.getTime())) {
        setCurrentAge(null);
        setIsMinor(false);
        return;
      }

      const today = new Date();

      // Calcul d'âge précis
      let age = today.getFullYear() - birthDate.getFullYear();
      const monthDiff = today.getMonth() - birthDate.getMonth();

      if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
        age--;
      }

      // Mise à jour des états
      setIsMinor(age >= 10 && age < 18);
      setCurrentAge(age);
    } catch (error) {
      console.error("Erreur dans le calcul de l'âge:", error);
      setCurrentAge(null);
      setIsMinor(false);
    }
  };

  // État pour le masquage/affichage des mots de passe
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Gérer la soumission du formulaire d'inscription de base (étape 1)
  const onSubmitBasicInfo = async (data: z.infer<typeof registerSchema>) => {
    try {
      setIsSubmittingBasicInfo(true);
      console.log(' DEBUG: Début de la création du compte utilisateur');
      
      // Générer un email fictif basé sur le nom d'utilisateur
      const fakeEmail = `${data.username.toLowerCase().replace(/[^a-z0-9]/g, '')}@scodi.sn`;
      
      console.log(' DEBUG: Données du formulaire de base:', { ...data, email: fakeEmail });

      // Créer l'utilisateur
      const response = await apiRequest({
        url: "/api/auth/register",
        method: "POST",
        data: {
          username: data.username,
          email: fakeEmail,
          password: data.password,
          firstName: data.firstName,
          lastName: data.lastName,
          role: data.role || "hunter",
          domain: "CHASSE"
        }
      });

      console.log(' DEBUG: Utilisateur créé avec succès:', response);

      // Stocker temporairement les identifiants pour pré-remplir la page de connexion
      // On stocke le username comme identifiant car c'est ce que l'utilisateur va utiliser
      try {
        sessionStorage.setItem('scodi_temp_creds', JSON.stringify({ identifier: data.username, password: data.password }));
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }

      // Afficher l'écran de succès
      setIsSuccess(true);
      setTimeout(() => {
        navigate('/login');
      }, 3000);
    } catch (error: any) {
      console.error("Erreur lors de l'inscription:", error);
      // Si le backend a renvoyé des erreurs de validation structurées (Zod)
      const body = error?.body;
      const issues = body?.errors;
      const message = body?.message || (error instanceof Error ? error.message : undefined);
      const status = error?.status;
      const enteredUsername = form.getValues().username;
      const enteredEmail = form.getValues().email;

      if (Array.isArray(issues)) {
        // Mapper les erreurs connues vers les champs du formulaire
        issues.forEach((issue: any) => {
          const path = Array.isArray(issue.path) ? issue.path[0] : issue.path;
          const msg = issue.message || 'Champ invalide';
          if (path && typeof path === 'string' && ['username', 'email', 'password', 'firstName', 'lastName', 'confirmPassword', 'role'].includes(path)) {
            form.setError(path as any, { type: 'server', message: msg });
          }
        });
      }

      // Détection spécifique doublons (username)
      const lowerMsg = String(message || '').toLowerCase();
      const dupKeywords = ['existe', 'already', 'duplicate', 'pris', 'taken', 'utilisé', 'used'];
      const hasDupKeyword = dupKeywords.some(k => lowerMsg.includes(k));
      const mentionsUsername = lowerMsg.includes('username') || lowerMsg.includes("nom d'utilisateur");

      // Priorité: utiliser la réponse normalisée du backend si disponible
      const fieldFromBackend = body?.field as string | undefined;
      const codeFromBackend = body?.code as string | undefined;
      if (status === 403 && (codeFromBackend === 'SELF_REGISTRATION_DISABLED' || codeFromBackend === 'DOMAIN_INACTIVE')) {
        toast({
          variant: "destructive",
          title: "Auto-inscription désactivée",
          description: message || "L'auto-inscription publique est actuellement désactivée pour ce domaine.",
        });
        return;
      }
      if (status === 409 && (fieldFromBackend === 'username' || codeFromBackend === 'USERNAME_DUPLICATE')) {
        form.setError('username' as any, { type: 'server', message: `Ce nom d'utilisateur est déjà utilisé. Veuillez en choisir un autre.` });
      } else if (status === 409 || hasDupKeyword) {
        // Fallback sur mots-clés si pas de field/code
        if (mentionsUsername) {
          form.setError('username' as any, { type: 'server', message: `Ce nom d'utilisateur est déjà utilisé. Veuillez en choisir un autre.` });
        }
      }

      // Gestion des messages global
      const friendly =
        (status === 409 && (fieldFromBackend === 'username' || codeFromBackend === 'USERNAME_DUPLICATE' || mentionsUsername || hasDupKeyword)) ? `Ce nom d'utilisateur est déjà utilisé. Veuillez en choisir un autre.` :
        message || "Une erreur est survenue lors de l'inscription";
      toast({
        variant: "destructive",
        title: "Erreur d'inscription",
        description: friendly,
      });
    } finally {
      setIsSubmittingBasicInfo(false);
    }
  };

  // Gérer la soumission du formulaire d'informations de chasseur
  const onSubmitHunterInfo = async (data: z.infer<typeof hunterInfoSchema>) => {
    try { onSubmittingChange && onSubmittingChange(true); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    try {
      console.log(' DEBUG: Début de la création du compte chasseur');
      console.log(' DEBUG: Données de base du formulaire:', JSON.stringify(form.getValues(), null, 2));
      console.log(' DEBUG: Données du formulaire chasseur:', JSON.stringify(data, null, 2));

      // Préparation des données du chasseur alignées avec Hunters
      console.log(' DEBUG catégorie avant envoi:', data.category);
      console.log(' DEBUG État complet du formulaire:', hunterForm.getValues());
      console.log(' DEBUG Erreurs potentielles:', hunterForm.formState.errors);

      // S'assurer que la catégorie est bien définie
      if (!data.category) {
        console.error("ERREUR: La catégorie de chasseur n'est pas spécifiée dans les données soumises");
        // Utiliser une valeur par défaut ou la valeur actuelle de l'état du formulaire
        const formCategory = hunterForm.getValues().category;
        console.log(' Tentative de récupération de la catégorie depuis l\'état du formulaire:', formCategory);

        if (formCategory) {
          data.category = formCategory;
          console.log(' Catégorie récupérée avec succès:', data.category);
        } else {
          throw new Error("La catégorie de chasseur n'est pas spécifiée et ne peut pas être récupérée");
        }
      }

      // Déterminer la nationalité à partir du pays d'émission de la pièce d'identité
      const nationality = getNationality(data.pays) || "Non spécifié";

      // L'utilisateur connecté utilise ses propres données pour compléter son profil chasseur
      console.log(' DEBUG: Utilisateur connecté complet:', JSON.stringify(user, null, 2));

      const hunterData = {
        firstName: user?.firstName || 'Prénom',
        lastName: user?.lastName || 'Nom',
        idNumber: data.idNumber,
        phone: data.phone ? String(data.phone).replace(/\s/g, '') : null,
        category: data.category, // Vérifier cette valeur dans la console
        pays: data.pays,
        nationality: nationality, // Utiliser le pays d'émission comme nationalité
        address: data.address || "Adresse par défaut",
        dateOfBirth: data.dateOfBirth,
        profession: data.profession,
        experience: Number(data.experience),
        tutorInfo: isMinor ? {
          firstName: data.tutorFirstName || '',
          lastName: data.tutorLastName || '',
          idNumber: data.tutorIdNumber || '',
          phone: data.tutorPhone ? data.tutorPhone.replace(/\s/g, '') : '',
          letterConfirmation: data.letterConfirmation || false
        } : null
      };

      console.log(' DEBUG: Données du chasseur à créer (JSON):', JSON.stringify(hunterData, null, 2));
      console.log(' DEBUG: Types des données du chasseur:', Object.entries(hunterData).map(([key, value]) => `${key}: ${typeof value}`));

      // Vérifier l'utilisateur courant pour associer le profil chasseur au compte utilisateur
      const me = await apiRequest<{ id: number; username: string; email: string; role: string }>({ url: "/api/auth/me", method: "GET" });
      const userId = me?.id as number | undefined;
      if (!userId) {
        throw new Error("Impossible de récupérer l'identifiant utilisateur pour l'association du profil chasseur");
      }

      // Vérification du numéro d'identification - Modifié pour contourner l'erreur JSON
      try {
        const response = await fetch(resolveApiUrl(`/api/hunters/check-id/${data.idNumber}`), {
          method: "GET",
          headers: {
            'Accept': 'application/json'
          }
        });

        let checkIdResponse;
        try {
          checkIdResponse = await response.json();
        } catch (jsonError) {
          // Si le JSON ne peut pas être parsé, supposons qu'il n'existe pas
          console.log("Erreur JSON lors de la vérification de l'ID, continuons l'inscription");
          checkIdResponse = { exists: false };
        }

        if (checkIdResponse?.exists) {
          toast({
            variant: "destructive",
            title: "Erreur",
            description: "Ce numéro d'identification est déjà utilisé."
          });
          return;
        }
      } catch (idCheckError) {
        // Ignorer les erreurs de vérification et continuer
        console.log("Erreur lors de la vérification de l'ID, continuons l'inscription");
      }

      // Création du chasseur
      console.log(' DEBUG: Complétion du profil chasseur pour l\'utilisateur connecté');
      console.log(' DEBUG: URL:', "/api/users/me/hunter-profile");
      console.log(' DEBUG: Méthode:', "PUT");
      console.log(' DEBUG: Token présent:', !!localStorage.getItem('token'));
      console.log(' DEBUG: Noms finaux utilisés:', hunterData.firstName, hunterData.lastName);
      console.log(' DEBUG: Données chasseur à envoyer:', JSON.stringify(hunterData, null, 2));

      let hunterResponse: { id?: number; message?: string; hunter?: any } | undefined;
      try {
        // Compléter le profil chasseur de l'utilisateur existant (continuation d'inscription)
        console.log(' DEBUG: Appel apiRequest vers /api/users/me/hunter-profile');
        hunterResponse = await apiRequest<{ id: number; message?: string; hunter?: any }>({
          url: '/api/users/me/hunter-profile',
          method: 'PUT',
          data: hunterData,
        });
        console.log(' DEBUG: Réponse du serveur:', JSON.stringify(hunterResponse, null, 2));
      } catch (apiError: any) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', apiError);
        const body = apiError?.body;
        const message = body?.message || (apiError instanceof Error ? apiError.message : undefined) || 'Erreur lors de la complétion du profil chasseur';
        // Mapper les erreurs Zod si présentes
        const issues = body?.errors;
        if (Array.isArray(issues)) {
          issues.forEach((issue: any) => {
            const path = Array.isArray(issue.path) ? issue.path[0] : issue.path;
            const msg = issue.message || 'Champ invalide';
            if (path && typeof path === 'string') {
              // tenter de rattacher aux champs hunterForm lorsque possible
              if ([
                'idNumber', 'phone', 'pays', 'nationality', 'address', 'dateOfBirth',
                'profession', 'experience', 'category', 'tutorFirstName', 'tutorLastName',
                'tutorIdNumber', 'tutorPhone', 'letterConfirmation'
              ].includes(path)) {
                hunterForm.setError(path as any, { type: 'server', message: msg  });
              }
            }
          });
        }
        // 409 duplicat idNumber - Message clair pour l'utilisateur
        const status = apiError?.status;
        if (status === 409) {
          const errorMsg = body?.message || '';
          if (errorMsg.includes('idNumber') || errorMsg.includes('identité') || errorMsg.includes('HUNTER_ID_NUMBER_DUPLICATE')) {
            hunterForm.setError('idNumber' as any, {
              type: 'server',
              message: 'Ce numéro de pièce d\'identité est déjà utilisé par un autre chasseur. Un chasseur ne peut avoir qu\'un seul compte.'
            });
          } else {
            hunterForm.setError('idNumber' as any, {
              type: 'server',
              message: 'Ce numéro de pièce d\'identité est déjà utilisé par un autre chasseur.'
            });
          }
        }
        throw new Error(message);
      }

      if (!hunterResponse?.id) {
        throw new Error("Échec de la création du profil chasseur");
      }

      // À ce stade, l'utilisateur a déjà été créé (étape 1) et connecté.
      // L'association du chasseur à l'utilisateur est faite via userId transmis au backend.
      // Nous invalidons les listes et l'utilisateur courant puis redirigeons.

      // Invalidate all hunters-related queries (keys used in hooks)
      await queryClient.invalidateQueries({ queryKey: ['/api/hunters'] });
      await queryClient.invalidateQueries({ queryKey: ['/api/hunters/all'] });
      await queryClient.invalidateQueries({ queryKey: ['/api/hunters/region'] });
      await queryClient.invalidateQueries({ queryKey: ['/api/hunters/zone'] });
      await queryClient.invalidateQueries({ queryKey: ['currentUser'] });

      // Nettoyer les anciennes valeurs de redirection
      localStorage.removeItem('just_registered');
      localStorage.removeItem('profileType');

      // Marquer le profil comme complété côté client pour lever le guard
      try {
        localStorage.setItem('profileCompleted', 'true');
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }

      hapticSaveLight();
      toast({
        title: "Succès",
        description: "Votre compte a été créé avec succès. Vous pouvez maintenant vous connecter."
      });

      // Rafraîchir l'état d'auth puis soit fermer le modal (embedded), soit rediriger
      try { await afterLoginRefreshAll(); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
      try {
        const me = await apiRequest<{ role: string; type?: string }>({ url: "/api/auth/me", method: "GET" });
        const home = getHomePage(me?.role, me?.type);
        if (embedded && typeof onCompleted === 'function') {
          onCompleted();
        } else {
          navigate(home);
        }
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
        navigate("/");
       }

    } catch (error: any) {
      console.error("Erreur lors de l'inscription:", error);
      toast({
        variant: "destructive",
        title: "Erreur",
        description: error.message || "Une erreur s'est produite lors de l'inscription. Veuillez vérifier vos informations et réessayer."
      });
    } finally {
      try { onSubmittingChange && onSubmittingChange(false); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    }
  };

  // Création du chasseur côté serveur (utilisée après création du compte)
  const createHunterOnServer = async (userId: number, data: z.infer<typeof hunterInfoSchema>) => {
    const nationality = getNationality(data.pays) || data.pays;
    const hunterData = {
      firstName: form.getValues().firstName,
      lastName: form.getValues().lastName,
      idNumber: data.idNumber,
      phone: data.phone ? data.phone.replace(/\s/g, '') : null,
      category: data.category,
      pays: data.pays,
      nationality,
      address: data.address || "Adresse par défaut",
      dateOfBirth: data.dateOfBirth,
      profession: data.profession,
      experience: Number(data.experience),
      tutorInfo: isMinor ? {
        firstName: data.tutorFirstName || '',
        lastName: data.tutorLastName || '',
        idNumber: data.tutorIdNumber || '',
        phone: data.tutorPhone ? data.tutorPhone.replace(/\s/g, '') : '',
        letterConfirmation: data.letterConfirmation || false
      } : null,
      userId
    };

    const res = await fetch(resolveApiUrl('/api/hunters'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': `Bearer ${localStorage.getItem('token') || ''}`
      },
      body: JSON.stringify(hunterData)
    });
    if (!res.ok) {
      let backendMsg = '';
      try { const errBody = await res.json(); backendMsg = errBody?.message || errBody?.error || ''; } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
      throw new Error(`Erreur création chasseur: ${res.status}${backendMsg ? ` - ${backendMsg}` : ''}`);
    }
    return res.json();
  };

  const checkIdDebounced = debounce(async (idNumber: string) => {
    try {
      // Utiliser fetch directement plutôt que apiRequest pour éviter les erreurs JSON
      const response = await fetch(resolveApiUrl(`/api/hunters/check-id/${idNumber}`), {
        method: "GET",
        headers: {
          'Accept': 'application/json'
        }
      });

      let responseData;
      try {
        responseData = await response.json();
      } catch (LunchError) {
        // Si le JSON ne peut pas être parsé, considérons que l'ID n'existe pas
        console.log("Erreur JSON lors de la vérification de l'ID");
        return;
      }

      if (responseData?.exists) {
        hunterForm.setError("idNumber", {
          type: "manual",
          message: "Ce numéro d'identification est déjà utilisé"
        });
      } else {
        // Clear any previous error explicitly to avoid rendering 'undefined'
        hunterForm.clearErrors("idNumber");
      }
    } catch (error) {
      console.error("Erreur lors de la vérification de l'ID:", error);
      // Ne pas afficher d'erreur en cas d'échec de la vérification
    }
  }, 500);

  // Écouter les changements sur le champ idNumber
  useEffect(() => {
    const subscription = hunterForm.watch((value, { name }) => {
      if (name === "idNumber" && value.idNumber && value.idNumber.length >= 5) {
        checkIdDebounced(value.idNumber);
      }
      if (name === "dateOfBirth" && value.dateOfBirth) {
        checkAge(value.dateOfBirth);
      }
    });

    return () => {
      subscription.unsubscribe();
      checkIdDebounced.cancel();
    };
  }, [hunterForm, checkIdDebounced]);

  // Écouter les changements de catégorie pour valider le formulaire
  useEffect(() => {
    // Utiliser un nom de champ spécifique pour éviter une récursion infinie
    const subscription = hunterForm.watch((value, { name }) => {
      // Ne déclencher que sur les changements de catégorie ou de téléphone
      if (name !== "category" && name !== "phone") return;

      // Si la catégorie est résident, vérifier le numéro de téléphone
      if (value.phone && value.phone.trim() !== "") {
        // Si la catégorie est 'Résident', vérifier le format du numéro
        if (value.category === 'resident') {
          const digits = value.phone.replace(/\D/g, '');
        }
      } else {
        hunterForm.clearErrors("phone");
      }
    });

    return () => subscription.unsubscribe();
  }, [hunterForm]);

  const mobileInputClass =
    "h-11 rounded-xl border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:border-[#0b5d3f] focus:ring-2 focus:ring-[#0b5d3f]/15";

  return (
    <div
      data-status-bar-color={embedded ? undefined : "#064E3B"}
      className={cn(
        embedded
          ? "w-full h-full flex flex-col min-h-0"
          : "h-[100dvh] w-full max-w-full overflow-hidden flex flex-col bg-slate-50 md:bg-gradient-to-br md:from-emerald-950 md:via-[#0b5d3f] md:to-green-950"
      )}
    >
      {/* En-tête mobile natif fixe (safe-area-top + filet tricolore Sénégal + bouton retour) */}
      {!embedded && (
        <div
          className="shrink-0 bg-[#064E3B] text-white shadow-sm md:hidden"
          style={{ paddingTop: "var(--app-safe-top, env(safe-area-inset-top, 0px))" }}
        >
          <div className="h-1.5 w-full flex">
            <div className="flex-1 bg-[#00853F]" />
            <div className="flex-1 bg-[#FDEF42]" />
            <div className="flex-1 bg-[#E31B23]" />
          </div>
          <div
            className="flex items-center justify-between gap-2 px-3 py-2.5"
            style={{
              paddingLeft: "max(0.75rem, var(--app-safe-left, env(safe-area-inset-left, 0px)))",
              paddingRight: "max(0.75rem, var(--app-safe-right, env(safe-area-inset-right, 0px)))",
            }}
          >
            {!isSuccess ? (
              <button
                type="button"
                onClick={() => navigate("/login")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-2.5 py-1.5 text-xs font-semibold text-white active:scale-95 transition-all whitespace-nowrap shrink-0"
                aria-label="Retour à la connexion"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Connexion</span>
              </button>
            ) : (
              <span className="w-16" />
            )}
            <div className="min-w-0 text-center">
              <div className="text-sm font-bold leading-tight truncate">Créer un compte</div>
              <div className="text-[10px] text-emerald-200 truncate">Portail Chasse Sénégal</div>
            </div>
            <span className="inline-flex items-center rounded-full bg-white/15 border border-white/20 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-100 whitespace-nowrap shrink-0">
              Étape 1/2
            </span>
          </div>
        </div>
      )}

      <div
        className={cn(
          "flex-1 min-h-0 w-full flex flex-col",
          embedded
            ? "h-full"
            : "md:items-center md:justify-center md:p-6 overflow-hidden"
        )}
      >
      <div
        className={cn(
          "w-full flex flex-col min-h-0 flex-1",
          embedded
            ? "h-full"
            : "bg-slate-50 md:bg-white md:rounded-2xl md:overflow-hidden md:shadow-2xl md:max-w-5xl md:max-h-[88dvh]"
        )}
      >
        <div className={cn("md:flex flex-1 min-h-0 h-full overflow-hidden")}>
          {/* Panneau d'information sur la gauche (Desktop uniquement) */}
          {!embedded && (
          <div className="relative md:w-[40%] shrink-0 bg-gradient-to-br from-[#064E3B] via-[#0b5d3f] to-[#0c311e] text-white hidden md:flex flex-col justify-center overflow-y-auto">
            <div className="absolute top-0 inset-x-0 h-1.5 flex">
              <div className="flex-1 bg-[#00853F]" />
              <div className="flex-1 bg-[#FDEF42]" />
              <div className="flex-1 bg-[#E31B23]" />
            </div>
            <div className="px-7 py-6">
              <div className="w-14 h-14 mx-auto mb-3 rounded-2xl overflow-hidden border-2 border-white/25 bg-white shadow-md">
                <img src="/login_icon_chasse.webp" alt="Chasse" className="w-full h-full object-cover" />
              </div>
              <p className="text-[10px] uppercase tracking-widest text-emerald-200 font-semibold text-center mb-1">
                République du Sénégal - DEFCCS
              </p>
              <h1 className="text-2xl lg:text-3xl font-extrabold tracking-tight mb-3 text-center text-white">Permis de Chasse</h1>
              <p className="mb-6 text-sm text-emerald-100/90 leading-relaxed text-center">Bienvenue sur la plateforme de demande de permis de chasse au Sénégal.</p>

              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="bg-white/15 border border-white/20 p-2 rounded-full text-emerald-200 shrink-0 mt-0.5">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-sm text-white">Processus simplifié</h3>
                    <p className="text-xs text-emerald-100/80 leading-relaxed mt-0.5">Création rapide de compte et demande de permis en quelques étapes.</p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="bg-white/15 border border-white/20 p-2 rounded-full text-emerald-200 shrink-0 mt-0.5">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-sm text-white">Suivi en temps réel</h3>
                    <p className="text-xs text-emerald-100/80 leading-relaxed mt-0.5">Suivez l'état de vos demandes de permis à tout moment.</p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="bg-white/15 border border-white/20 p-2 rounded-full text-emerald-200 shrink-0 mt-0.5">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-sm text-white">Déclarations d'abattage et captures</h3>
                    <p className="text-xs text-emerald-100/80 leading-relaxed mt-0.5">Déclarez vos abattages ou captures pour une meilleure gestion de la faune sauvage.</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
          )}

          {/* Zone formulaire scrollable élastique 100% mobile natif */}
          <CitesMobileScrollArea
            itemCount={0}
            className={cn(embedded ? "flex-1 min-w-0" : "flex-1 min-w-0 md:w-[60%]")}
            contentClassName={cn(
              embedded
                ? "p-4 sm:p-6 pb-[calc(1.75rem+var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))]"
                : "p-4 sm:p-6 md:p-8 pb-[calc(2rem+var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))]"
            )}
          >
            {/* Retour connexion sur Desktop uniquement (sur mobile il est dans la barre fixe supérieure) */}
            {!embedded && step === 1 && !isSuccess && (
              <div className="hidden md:flex items-center justify-between mb-4">
                <button
                  type="button"
                  onClick={() => navigate("/login")}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0b5d3f] transition-colors"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Retour à la connexion</span>
                </button>
                <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                  Étape 1 / 2
                </span>
              </div>
            )}

            {embedded ? (
              // Mode embarqué (complétion du profil chasseur dans le dashboard): Étape 2
              <Form {...hunterForm}>
                <form onSubmit={hunterForm.handleSubmit(onSubmitHunterInfo)} className="space-y-4">
                  {/* Champs Étape 2 */}
                  <FormField control={hunterForm.control} name="idNumber" render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-semibold text-slate-700">Numéro de Pièce d'Identité ou de passeport</FormLabel>
                      <FormControl>
                        <Input placeholder="Numéro de Pièce d'Identité" {...field} className={cn(mobileInputClass, "text-center font-medium tracking-wide")} onChange={(e) => { const v = e.target.value.replace(/[^a-zA-Z0-9]/g, ''); field.onChange(v); }} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={hunterForm.control} name="pays" render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-semibold text-slate-700">Pays d'émission de la pièce d'identité</FormLabel>
                      <Select onValueChange={(val) => {
                        field.onChange(val);
                        if (val === 'Sénégal') {
                          hunterForm.setValue('category', 'resident');
                        }
                      }} defaultValue={field.value}>
                        <FormControl>
                          <SelectTrigger className={mobileInputClass}><SelectValue placeholder="Sélectionner un pays" /></SelectTrigger>
                        </FormControl>
                        <SelectContent className="max-h-64 max-w-[calc(100vw-2rem)]">
                          <SelectGroup>
                            <SelectLabel>Sénégal</SelectLabel>
                            <SelectItem value="Sénégal">Sénégal</SelectItem>
                          </SelectGroup>
                          <SelectGroup>
                            <SelectLabel>Autres</SelectLabel>
                            {countriesList.filter(c => c !== 'Sénégal').map(c => (<SelectItem key={c} value={c}>{c}</SelectItem>))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={hunterForm.control} name="category" render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-semibold text-slate-700">Catégorie de chasseur</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value} disabled={hunterForm.watch('pays') === 'Sénégal'}>
                        <FormControl>
                          <SelectTrigger className={mobileInputClass}><SelectValue placeholder="Sélectionner une catégorie" /></SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="resident">Résident</SelectItem>
                          <SelectItem value="touristique">Touriste</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={hunterForm.control} name="phone" render={({ field }) => {
                    const isResident = hunterForm.watch('category') === 'resident';
                    const selectedCountry = hunterForm.watch('pays');
                    const dialCode = selectedCountry ? getDialCode(selectedCountry) : '';
                    
                    return (
                      <FormItem>
                        <FormLabel className="text-xs font-semibold text-slate-700">
                          Numéro de téléphone
                          {!isResident && <span className="text-slate-500 font-normal ml-2">(Optionnel)</span>}
                        </FormLabel>
                        <FormControl>
                          {isResident ? (
                            <div className="flex items-center">
                              <div className="flex items-center justify-center bg-slate-100 text-slate-700 font-semibold text-sm h-11 px-3 border border-r-0 border-slate-200 rounded-l-xl"><span>+221</span></div>
                              <Input inputMode="tel" placeholder="77 123 45 67" {...field} className={cn(mobileInputClass, "rounded-l-none")} onChange={(e) => { const n = e.target.value.replace(/[^0-9]/g, ''); const l = n.substring(0, 9); let f = ''; if (l.length > 0) f += l.substring(0, Math.min(2, l.length)); if (l.length > 2) f += ' ' + l.substring(2, Math.min(5, l.length)); if (l.length > 5) f += ' ' + l.substring(5, Math.min(7, l.length)); if (l.length > 7) f += ' ' + l.substring(7, 9); field.onChange(f); }} />
                            </div>
                          ) : (
                            <div className="flex items-center">
                              {dialCode && (
                                <div className="flex items-center justify-center bg-slate-100 text-slate-700 font-semibold text-sm h-11 px-3 border border-r-0 border-slate-200 rounded-l-xl whitespace-nowrap">
                                  <span>{dialCode}</span>
                                </div>
                              )}
                              <Input 
                                inputMode="tel"
                                placeholder={dialCode ? "Numéro de téléphone" : "Ex: +33 6 XX XX XX XX (indicatif du pays inclus)"} 
                                {...field} 
                                className={cn(mobileInputClass, dialCode ? "rounded-l-none" : "")} 
                              />
                            </div>
                          )}
                        </FormControl>
                        {!isResident && (
                          <FormDescription className="text-xs">Recommandé pour récupérer votre compte en cas d'oubli de mot de passe.</FormDescription>
                        )}
                        <FormMessage />
                      </FormItem>
                    );
                  }} />

                  <FormField control={hunterForm.control} name="dateOfBirth" render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-semibold text-slate-700">Date de naissance</FormLabel>
                      <FormControl>
                        <Input
                          type="date"
                          placeholder="Date de naissance"
                          {...field}
                          min={dobBounds.minStr}
                          max={dobBounds.maxStr}
                          onChange={(e) => {
                            const v = e.target.value;
                            field.onChange(v);
                            try {
                              const d = new Date(v);
                              if (!isNaN(d.getTime())) {
                                const today = new Date();
                                const age = today.getFullYear() - d.getFullYear() - ((today.getMonth() < d.getMonth() || (today.getMonth() === d.getMonth() && today.getDate() < d.getDate())) ? 1 : 0);
                                if (age < 10 || age > 70) {
                                  hunterForm.setError('dateOfBirth' as any, { type: 'validate', message: "L'âge doit être compris entre 10 et 70 ans" });
                                } else {
                                  const err = hunterForm.getFieldState('dateOfBirth').error;
                                  if (err?.type === 'validate') hunterForm.clearErrors('dateOfBirth');
                                }
                              }
                            } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
                            checkAge(v);
                          }}
                          className={cn(mobileInputClass, "text-center [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-datetime-edit]:flex [&::-webkit-datetime-edit]:justify-center")}
                        />
                      </FormControl>
                      <FormDescription className="text-xs">
                        {currentAge !== null && `Âge calculé : ${currentAge} ans`}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={hunterForm.control} name="profession" render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-semibold text-slate-700">Profession</FormLabel>
                      <FormControl><Input placeholder="Votre profession" {...field} className={cn(mobileInputClass, "capitalize")} onChange={(e) => { const v = e.target.value.replace(/[^A-Za-z\u00C0-\u017F\s\-]/g, ''); const cap = v && v.length > 0 ? v.charAt(0).toUpperCase() + v.slice(1) : v; field.onChange(cap); }} /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={hunterForm.control} name="experience" render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-semibold text-slate-700">Années d'expérience en chasse</FormLabel>
                      <FormControl><Input type="number" inputMode="numeric" min="0" placeholder="0" {...field} className={mobileInputClass} onKeyDown={(e) => { if (!/[0-9]/.test(e.key) && e.key !== 'Backspace' && e.key !== 'Delete' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Tab') { e.preventDefault(); } }} onChange={(e) => { const n = e.target.value.replace(/[^0-9]/g, ''); const v = n ? parseInt(n) : 0; field.onChange(v); }} /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />

                  {isMinor && (
                    <div className="space-y-4 border border-amber-200 bg-amber-50/70 p-4 rounded-2xl">
                      <div>
                        <h3 className="text-sm font-bold text-amber-950">Informations du tuteur légal</h3>
                        <p className="text-xs text-amber-800 mt-0.5">Pour les chasseurs mineurs (moins de 18 ans), un tuteur légal doit être déclaré.</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <FormField control={hunterForm.control} name="tutorFirstName" render={({ field }) => (<FormItem><FormLabel className="text-xs font-semibold text-slate-700">Prénom du tuteur</FormLabel><FormControl><Input placeholder="Prénom du tuteur" {...field} className={mobileInputClass} /></FormControl><FormMessage /></FormItem>)} />
                        <FormField control={hunterForm.control} name="tutorLastName" render={({ field }) => (<FormItem><FormLabel className="text-xs font-semibold text-slate-700">Nom du tuteur</FormLabel><FormControl><Input placeholder="Nom du tuteur" {...field} className={mobileInputClass} /></FormControl><FormMessage /></FormItem>)} />
                      </div>
                      <FormField control={hunterForm.control} name="tutorIdNumber" render={({ field }) => (<FormItem><FormLabel className="text-xs font-semibold text-slate-700">Numéro de pièce d'identité du tuteur</FormLabel><FormControl><Input placeholder="Numéro de pièce du tuteur" {...field} className={cn(mobileInputClass, "text-center")} onChange={(e) => { const v = e.target.value.replace(/[^a-zA-Z0-9]/g, ''); field.onChange(v); }} /></FormControl><FormMessage /></FormItem>)} />
                      <FormField control={hunterForm.control} name="tutorPhone" render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs font-semibold text-slate-700">Numéro de téléphone du tuteur</FormLabel>
                          <FormControl>
                            <div className="flex items-center">
                              <div className="flex items-center justify-center bg-slate-100 text-slate-700 font-semibold text-sm h-11 px-3 border border-r-0 border-slate-200 rounded-l-xl"><span>+221</span></div>
                              <Input inputMode="tel" placeholder="77 123 45 67" {...field} className={cn(mobileInputClass, "rounded-l-none")} onChange={(e) => { const n = e.target.value.replace(/[^0-9]/g, ''); const l = n.substring(0, 9); let f = ''; if (l.length > 0) f += l.substring(0, Math.min(2, l.length)); if (l.length > 2) f += ' ' + l.substring(2, Math.min(5, l.length)); if (l.length > 5) f += ' ' + l.substring(5, Math.min(7, l.length)); if (l.length > 7) f += ' ' + l.substring(7, 9); field.onChange(f); }} />
                            </div>
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )} />
                      <FormField control={hunterForm.control} name="letterConfirmation" render={({ field }) => (
                        <FormItem className="flex flex-row items-start space-x-3 space-y-0">
                          <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} /></FormControl>
                          <div className="space-y-1 leading-snug"><FormLabel className="text-xs font-semibold text-slate-800">Je confirme avoir fourni une lettre de responsabilité du tuteur</FormLabel><FormDescription className="text-[11px]">Cette lettre sera vérifiée lors de la validation de votre demande de permis</FormDescription></div>
                          <FormMessage />
                        </FormItem>
                      )} />
                    </div>
                  )}

                  <div className="pt-2">
                    <Button type="submit" className="w-full h-12 rounded-xl bg-[#0b5d3f] hover:bg-[#094b33] text-white font-semibold whitespace-nowrap">
                      Finaliser l'inscription
                    </Button>
                  </div>
                </form>
              </Form>
            ) : isSuccess ? (
              <div className="flex flex-col items-center justify-center min-h-[55dvh] space-y-5 animate-in fade-in zoom-in duration-500 py-12 px-4">
                <div className="w-20 h-20 bg-emerald-100 rounded-full flex items-center justify-center shadow-sm border-2 border-emerald-200">
                  <svg className="w-10 h-10 text-emerald-700" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3.5} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <h2 className="text-2xl font-bold text-slate-900 text-center">Inscription réussie</h2>
                <p className="text-slate-600 text-center text-sm max-w-xs">
                  Votre compte est prêt. Redirection vers la connexion dans quelques instants...
                </p>
              </div>
            ) : (
              // Mode public: Étape 1 (création de compte 100% mobile natif)
              <div className="w-full max-w-md mx-auto bg-white rounded-2xl border border-slate-200/80 md:border-0 shadow-xs md:shadow-none p-4 sm:p-5 md:p-0">
                <Form {...form}>
                  <form onSubmit={form.handleSubmit(onSubmitBasicInfo)} className="space-y-3.5" autoComplete="off">
                    <div className="text-center md:text-left mb-1">
                      <h2 className="text-lg sm:text-xl font-bold text-slate-900">Informations du compte</h2>
                      <p className="text-xs text-slate-500 mt-0.5">Créez vos identifiants d'accès au portail Chasse.</p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <FormField control={form.control} name="firstName" render={({ field }) => (<FormItem><FormLabel className="text-xs font-semibold text-slate-700">Prénom *</FormLabel><FormControl><Input placeholder="Votre prénom" {...field} autoComplete="given-name" className={mobileInputClass} /></FormControl><FormMessage /></FormItem>)} />
                      <FormField control={form.control} name="lastName" render={({ field }) => (<FormItem><FormLabel className="text-xs font-semibold text-slate-700">Nom *</FormLabel><FormControl><Input placeholder="Votre nom" {...field} autoComplete="family-name" className={mobileInputClass} /></FormControl><FormMessage /></FormItem>)} />
                    </div>
                    <FormField
                      control={form.control}
                      name="username"
                      render={({ field }) => (
                        <FormItem>
                          <div className="flex items-center justify-between gap-2">
                            <FormLabel className="text-xs font-semibold text-slate-700">Nom d'utilisateur *</FormLabel>
                            {!embedded && usernameAvailability !== null && (
                              <span
                                className={cn(
                                  "px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap",
                                  usernameAvailability
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : "bg-red-50 text-red-700 border-red-200"
                                )}
                              >
                                {usernameAvailability ? "Disponible" : "Déjà pris"}
                              </span>
                            )}
                          </div>
                          <FormControl>
                            <Input placeholder="Choisissez un identifiant" {...field} autoComplete="off" className={mobileInputClass} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField control={form.control} name="password" render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-xs font-semibold text-slate-700">Mot de passe *</FormLabel>
                        <FormControl>
                          <div className="relative">
                            <Input type={showPassword ? 'text' : 'password'} placeholder="Minimum 8 caractères" {...field} autoComplete="new-password" className={cn(mobileInputClass, "pr-10")} />
                            <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Masquer" : "Afficher"}>
                              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          </div>
                        </FormControl>
                        <PasswordStrengthMeter password={field.value || ""} />
                        <FormMessage />
                      </FormItem>
                    )} />
                    <FormField control={form.control} name="confirmPassword" render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-xs font-semibold text-slate-700">Confirmer le mot de passe *</FormLabel>
                        <FormControl>
                          <div className="relative">
                            <Input type={showConfirmPassword ? 'text' : 'password'} placeholder="Répétez le mot de passe" {...field} autoComplete="new-password" className={cn(mobileInputClass, "pr-10")} />
                            <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1" onClick={() => setShowConfirmPassword(!showConfirmPassword)} aria-label={showConfirmPassword ? "Masquer" : "Afficher"}>
                              {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          </div>
                        </FormControl>
                        <PasswordMatchIndicator password={form.watch("password") || ""} confirmPassword={field.value || ""} />
                        <FormMessage />
                      </FormItem>
                    )} />
                    <Button type="submit" disabled={isSubmittingBasicInfo} className="w-full h-12 rounded-xl bg-[#0b5d3f] hover:bg-[#094b33] text-white font-semibold whitespace-nowrap mt-2">
                      {isSubmittingBasicInfo ? <><Spinner className="mr-2 h-4 w-4 text-white" /> Création en cours...</> : "Créer mon compte"}
                    </Button>
                  </form>
                </Form>
              </div>
            )}
          </CitesMobileScrollArea>
        </div>
      </div>
      </div>
    </div>
  );
}
