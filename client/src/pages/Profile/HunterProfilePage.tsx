import { useEffect, useState } from "react";
import {
  PasswordMatchIndicator,
  PasswordStrengthMeter,
} from "@/components/auth/PasswordStrengthMeter";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Save, Edit, Check, X, Briefcase, Target, LogOut,
  UserRound, Calendar, BadgeCheck, Mail, Phone, MapPin, Clock, Eye, EyeOff, Pencil, Trash2, Users
} from "lucide-react";
import { DatePickerInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { apiRequestBlob } from "@/lib/api";
import {
  blobToDataUrl,
  readOfflineSnapshot,
  removeOfflineSnapshot,
  writeOfflineSnapshot,
} from "@/lib/offlineSnapshotCache";
import { isNetworkLikelyOffline } from "@/lib/pwaUtils";
import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import DeleteMyAccountSection from "@/components/profile/DeleteMyAccountSection";

// Cache mémoire de session pour la photo de profil chasseur (0 rechargement au changement d'onglet)
const hunterProfileAvatarCache = new Map<string, string>();
// import { regionEnum } from "@/lib/constants";

// Données retournées par /api/hunters/me (tous champs optionnels par sécurité)
interface HunterProfileData {
  id?: number;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string | null;
  address?: string | null;
  dateOfBirth?: string | null;
  idNumber?: string | null;
  pays?: string | null;
  nationality?: string | null;
  profession?: string | null;
  experience?: number | null;
  category?: string | null;
  region?: string | null;
  zone?: string | null;
  weaponType?: string | null;
  weaponBrand?: string | null;
  customWeaponBrand?: string | null;
  weaponReference?: string | null;
  weaponCaliber?: string | null;
  weaponOtherDetails?: string | null;
}

export default function HunterProfilePage() {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [editMode, setEditMode] = useState(false); // Mode d'édition désactivé pour les chasseurs

  // Récupérer les informations détaillées du chasseur (snapshot instantané + cache persistant sans rechargement entre onglets)
  const { data: hunterData, isLoading } = useQuery<HunterProfileData | null>({
    queryKey: ['/api/hunters/me'],
    initialData: () =>
      readOfflineSnapshot<HunterProfileData>(user?.id, 'hunter_me')?.data ??
      readOfflineSnapshot<HunterProfileData>(user?.id, 'hunter_detail')?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing =
        readOfflineSnapshot<HunterProfileData>(user?.id, 'hunter_me')?.data ??
        readOfflineSnapshot<HunterProfileData>(user?.id, 'hunter_detail')?.data ??
        null;
      try {
        const res = await apiRequest<HunterProfileData>({
          url: '/api/hunters/me',
          method: 'GET',
        });
        if (
          res &&
          typeof res === 'object' &&
          !Array.isArray(res) &&
          (res.id || res.firstName || res.lastName || res.email)
        ) {
          if (!isNetworkLikelyOffline()) {
            writeOfflineSnapshot(user?.id, 'hunter_me', res);
          }
          return res;
        }
        return existing;
      } catch (err: any) {
        if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', err);
        const msg = String(err?.message || '').toLowerCase();
        if (msg.includes('chasseur non trouvé') || msg.includes('aucun profil chasseur') || err?.status === 404) {
          return null;
        }
        if (isNetworkLikelyOffline() || existing) {
          return existing;
        }
        throw err;
      }
    },
    enabled: Boolean(user?.id),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
  });

  // Statut des pièces jointes pour déterminer l'avatar (Photo du Chasseur)
  const hunterId = (user as any)?.hunterId ?? (hunterData as any)?.id;
  const avatarCacheKey = hunterId ? String(hunterId) : "";

  // URL de l'avatar initialisée immédiatement depuis le cache mémoire de session ou le snapshot local persistant
  const [avatarUrl, setAvatarUrl] = useState<string>(() => {
    const mem = avatarCacheKey ? hunterProfileAvatarCache.get(avatarCacheKey) : "";
    if (mem) return mem;
    return readOfflineSnapshot<string>(user?.id, 'hunter_avatar')?.data || "";
  });
  const [photoVersion, setPhotoVersion] = useState(0);

  const { data: attachmentsStatus } = useQuery<{ updatedAt: string | null; items: Array<{ type: string; present: boolean }> }, Error>({
    queryKey: ['/api/attachments', hunterId],
    initialData: () =>
      readOfflineSnapshot<{ updatedAt: string | null; items: Array<{ type: string; present: boolean }> }>(
        user?.id,
        'hunter_attachments'
      )?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<{ updatedAt: string | null; items: Array<{ type: string; present: boolean }> }>(
        user?.id,
        'hunter_attachments'
      )?.data;
      try {
        const res = await apiRequest<{ updatedAt: string | null; items: Array<{ type: string; present: boolean }> }>({
          url: `/api/attachments/${hunterId}`,
          method: 'GET',
        });
        if (res && typeof res === 'object' && !Array.isArray(res) && Array.isArray(res.items)) {
          if (!isNetworkLikelyOffline()) {
            writeOfflineSnapshot(user?.id, 'hunter_attachments', res);
          }
          return res;
        }
        return existing ?? { updatedAt: null, items: [] };
      } catch (err) {
        if (existing) return existing;
        if (isNetworkLikelyOffline()) return { updatedAt: null, items: [] };
        throw err;
      }
    },
    enabled: Boolean(hunterId),
    staleTime: 30_000,
    gcTime: 30 * 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
  });

  // Écouter les mises à jour de photo effectuées par un agent
  useEffect(() => {
    const onPhotoUpdated = () => {
      if (avatarCacheKey) {
        hunterProfileAvatarCache.delete(avatarCacheKey);
      }
      if (!isNetworkLikelyOffline()) {
        removeOfflineSnapshot(user?.id, 'hunter_avatar');
      }
      setPhotoVersion((v) => v + 1);
      if (hunterId) {
        queryClient.invalidateQueries({ queryKey: ['/api/attachments', hunterId] });
      }
    };
    window.addEventListener('hunter:photo-updated', onPhotoUpdated);
    return () => window.removeEventListener('hunter:photo-updated', onPhotoUpdated);
  }, [hunterId, avatarCacheKey, user?.id, queryClient]);

  // Charger la photo du chasseur (lecture instantanée depuis cache/snapshot + revalidation en ligne)
  useEffect(() => {
    const targetId = hunterId ?? user?.id;
    const effectiveKey = targetId ? String(targetId) : "";
    if (!effectiveKey) return;

    if (photoVersion === 0) {
      const cached = hunterProfileAvatarCache.get(effectiveKey);
      if (cached) {
        setAvatarUrl(cached);
        if (isNetworkLikelyOffline()) return;
      } else {
        const persisted = readOfflineSnapshot<string>(user?.id, 'hunter_avatar')?.data;
        if (persisted) {
          hunterProfileAvatarCache.set(effectiveKey, persisted);
          setAvatarUrl(persisted);
          if (isNetworkLikelyOffline()) return;
        }
      }
    }
    if (isNetworkLikelyOffline()) return;

    let cancelled = false;
    (async () => {
      const endpoints = [
        `/attachments/${targetId}/hunterPhoto?inline=1`,
        `/api/hunters/${targetId}/photo`,
      ];
      for (const ep of endpoints) {
        try {
          const res = await apiRequestBlob(ep, 'GET');
          if (res.ok && res.blob && res.blob.size > 0) {
            const url = URL.createObjectURL(res.blob);
            hunterProfileAvatarCache.set(effectiveKey, url);
            if (!cancelled) setAvatarUrl(url);
            if (res.blob.size <= 160_000) {
              blobToDataUrl(res.blob)
                .then((dataUrl) => {
                  if (dataUrl) writeOfflineSnapshot(user?.id, 'hunter_avatar', dataUrl);
                })
                .catch(() => {});
            }
            return;
          }
        } catch (_) {
          // Essayer l'endpoint suivant
        }
      }

      // Aucune photo disponible côté serveur : nettoyer un éventuel cache obsolète
      const explicitlyMissing =
        attachmentsStatus &&
        Array.isArray(attachmentsStatus.items) &&
        attachmentsStatus.items.some((i) => i.type === 'hunterPhoto') &&
        !attachmentsStatus.items.some((i) => i.type === 'hunterPhoto' && i.present);
      if (!cancelled && explicitlyMissing && !isNetworkLikelyOffline()) {
        hunterProfileAvatarCache.delete(effectiveKey);
        removeOfflineSnapshot(user?.id, 'hunter_avatar');
        setAvatarUrl("");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hunterId, user?.id, attachmentsStatus?.updatedAt, photoVersion]);

  // État du formulaire
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    address: "",
    dateOfBirth: "",
    idNumber: "",
    nationality: "",
    profession: "",
    // region: "",
    experience: 0,
    category: "",
    // Informations sur les armes
    weaponType: "",
    weaponBrand: "",
    customWeaponBrand: "", // Marque personnalisée pour l'option "Autre"
    weaponReference: "",
    weaponCaliber: "",
    weaponOtherDetails: ""
  });

  // Mise à jour des données du formulaire lorsque l'utilisateur et les données du chasseur changent
  useEffect(() => {
    if (user) {
      const hd = (hunterData || {}) as HunterProfileData;
      const safeIsoDate = (raw?: string | null) => {
        if (!raw) return "";
        const parsed = new Date(raw);
        if (Number.isNaN(parsed.getTime())) return "";
        const iso = parsed.toISOString().split('T')[0];
        return iso === "1900-01-01" ? "" : iso;
      };
      const cleanIdNum = String(hd.idNumber || "").startsWith("TEMP-") ? "" : (hd.idNumber || "");
      setFormData({
        firstName: user.firstName || "",
        lastName: user.lastName || "",
        email: user.email || "",
        phone: (hd.phone || user.phone || "") as string,
        address: (hd.address || "") as string,
        dateOfBirth: safeIsoDate(hd.dateOfBirth),
        idNumber: cleanIdNum as string,
        nationality: (hd.nationality || hd.pays || "") as string,
        profession: (hd.profession || "") as string,
        // region: hd.region || "",
        experience: (hd.experience ?? 0) || 0,
        category: (hd.category || "") as string,
        // Informations sur les armes
        weaponType: (hd.weaponType || "") as string,
        weaponBrand: (hd.weaponBrand || "") as string,
        customWeaponBrand: (hd.customWeaponBrand || "") as string,
        weaponReference: (hd.weaponReference || "") as string,
        weaponCaliber: (hd.weaponCaliber || "") as string,
        weaponOtherDetails: (hd.weaponOtherDetails || "") as string
      });
    }
  }, [user, hunterData]);

  const [credentialsForm, setCredentialsForm] = useState({
    username: "",
    currentPassword: "",
    password: "",
    confirmPassword: ""
  });
  const [showPassword, setShowPassword] = useState(false);
  const [unlockUsername, setUnlockUsername] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState(false);
  const [confirmUnlinkGuideOpen, setConfirmUnlinkGuideOpen] = useState(false);

  // Association active avec un guide de chasse (permet de se dissocier même si Validation directe est activée)
  const { data: guideAssociation } = useQuery<{
    associationId: number;
    guide: { firstName?: string; lastName?: string; phone?: string; region?: string };
  } | null>({
    queryKey: ["/api/guide-hunter-associations", hunterId],
    queryFn: async () => {
      if (!hunterId) return null;
      try {
        return await apiRequest({
          url: `/api/guide-hunter-associations/hunter/${hunterId}`,
          method: "GET",
          silent: true,
        });
      } catch {
        return null;
      }
    },
    enabled: Boolean(hunterId),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const activeGuideAssoc =
    guideAssociation && typeof guideAssociation === "object" && guideAssociation.guide
      ? guideAssociation
      : null;
  const activeGuideName = activeGuideAssoc
    ? [activeGuideAssoc.guide?.firstName, activeGuideAssoc.guide?.lastName]
        .filter(Boolean)
        .join(" ")
        .trim() || "Guide de chasse"
    : "";

  const unlinkGuideMutation = useMutation({
    mutationFn: (associationId: number) =>
      apiRequest({
        url: `/api/guide-hunter-associations/${associationId}`,
        method: "DELETE",
      }),
    onSuccess: () => {
      toast({
        title: "Guide retiré",
        description: "Votre association avec ce guide de chasse a été supprimée.",
      });
      setConfirmUnlinkGuideOpen(false);
      queryClient.invalidateQueries({ queryKey: ["/api/guide-hunter-associations"] });
      queryClient.invalidateQueries({ queryKey: ["hunter-active-guide"] });
    },
    onError: () => {
      toast({
        title: "Erreur",
        description: "Impossible de retirer l'association avec ce guide.",
        variant: "destructive",
      });
    },
  });

  useEffect(() => {
    if (user?.username) {
      setCredentialsForm(prev => ({ ...prev, username: user.username }));
    }
  }, [user?.username]);

  const updateCredentialsMutation = useMutation({
    mutationFn: (userData: any) =>
      apiRequest({
        url: `/api/users/${user?.id}`,
        method: 'PUT',
        data: userData
      }),
    onSuccess: () => {
      toast({
        title: "Identifiants mis à jour",
        description: "Données mises à jour avec succès.",
        variant: "default",
      });
      setCredentialsForm(prev => ({ ...prev, currentPassword: "", password: "", confirmPassword: "" }));
      setUnlockUsername(false);
      setUnlockPassword(false);
    },
    onError: (error: any) => {
      console.error('Erreur lors de la mise à jour des identifiants:', error);
      toast({
        title: "Erreur",
        description: error.message || "Une erreur est survenue lors de la mise à jour de vos identifiants.",
        variant: "destructive",
      });
    }
  });

  const updateHunterMutation = useMutation({
    mutationFn: (hunterData: any) =>
      apiRequest({
        url: `/api/hunters/${hunterId}/equipment`,
        method: 'PATCH',
        data: hunterData
      }),
    onSuccess: () => {
      toast({
        title: "Profil mis à jour",
        description: "Vos informations ont été enregistrées avec succès.",
        variant: "default",
      });
      setEditMode(false);
      // Invalider le cache pour recharger les données
      queryClient.invalidateQueries({ queryKey: ['/api/hunters/me'] });
    },
    onError: (error) => {
      console.error('Erreur lors de la mise à jour du profil:', error);
      toast({
        title: "Erreur",
        description: "Une erreur est survenue lors de la mise à jour de votre profil.",
        variant: "destructive",
      });
    }
  });

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleSelectChange = (name: string, value: string) => {
    // Si on change le type d'arme vers arbalète, arc ou lance-pierre, on vide les champs marque, référence et calibre
    if (name === 'weaponType') {
      if (value === 'arbalete' || value === 'arc' || value === 'lance-pierre') {
        setFormData(prev => ({
          ...prev,
          [name]: value,
          weaponBrand: '',
          customWeaponBrand: '',
          weaponReference: '',
          weaponCaliber: ''
        }));
      } else {
        setFormData(prev => ({ ...prev, [name]: value }));
      }
    } else {
      setFormData(prev => ({ ...prev, [name]: value }));
    }
  };

  const handleNumericChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: parseInt(value) || 0 }));
  };

  const saveProfile = () => {
    const hunterUpdateData = {
      // Les informations personnelles ne peuvent pas être modifiées
      // Seules les informations d'équipement de chasse peuvent être modifiées
      weaponType: formData.weaponType,
      weaponBrand: formData.weaponBrand,
      customWeaponBrand: formData.customWeaponBrand,
      weaponReference: formData.weaponReference,
      weaponCaliber: formData.weaponCaliber,
      weaponOtherDetails: formData.weaponOtherDetails
    };

    updateHunterMutation.mutate(hunterUpdateData);
  };

  const weaponTypes = [
    { value: "fusil", label: "Fusil" },
    { value: "carabine", label: "Carabine" },
    { value: "arbalete", label: "Arbalète" },
    { value: "arc", label: "Arc" },
    { value: "lance-pierre", label: "Lance-pierre" },
    { value: "autre", label: "Autre" }
  ];

  // Liste des marques de fusils
  const fusils = [
    { value: "ARMED", label: "ARMED" },
    { value: "BAIKAL", label: "BAIKAL" },
    { value: "BERETTA", label: "BERETTA" },
    { value: "BROWNING", label: "BROWNING" },
    { value: "CROMATA", label: "CROMATA" },
    { value: "ESCORT", label: "ESCORT" },
    { value: "HUGLU", label: "HUGLU" },
    { value: "IDEAL", label: "IDEAL" },
    { value: "MANUFRANCE", label: "MANUFRANCE" },
    { value: "OPTIMA", label: "OPTIMA" },
    { value: "PRANDELLI", label: "PRANDELLI" },
    { value: "ROBUST", label: "ROBUST" },
    { value: "ROSSI", label: "ROSSI" },
    { value: "SKB", label: "SKB" },
    { value: "AUTRE", label: "Autre" }
  ];

  // Liste des marques de carabines
  const carabines = [
    { value: "BAIKAL", label: "BAIKAL" },
    { value: "BERETTA", label: "BERETTA" },
    { value: "BROWNING", label: "BROWNING" },
    { value: "MANUFRANCE", label: "MANUFRANCE" },
    { value: "ROSSI", label: "ROSSI" },
    { value: "TANFOGLIO", label: "TANFOGLIO" },
    { value: "WINCHESTER", label: "WINCHESTER" },
    { value: "WINCHESTER-70XTM", label: "WINCHESTER-70XTM" },
    { value: "AUTRE", label: "Autre" }
  ];

  if (!isNetworkLikelyOffline() && isLoading && hunterData === undefined) {
    return (
      <div className="flex-1 p-8 flex items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-green-600"></div>
      </div>
    );
  }

  // CSS en ligne pour les champs readonly
  const readOnlyStyle = {
    backgroundColor: "#f3f4f6",
    color: "#6b7280",
    cursor: "not-allowed",
    border: "1px solid #d1d5db",
    opacity: 0.8
  };

  return (
    <div className="space-y-4 p-3 sm:p-4 md:p-8 pt-2 pb-24 max-w-6xl mx-auto">
      <div className="space-y-6">

        <div className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Mon profil chasseur</CardTitle>
                <CardDescription>
                  Informations personnelles et coordonnées
                </CardDescription>
              </div>
              <div>
                {/* Les chasseurs ne peuvent pas modifier leurs informations personnelles */}
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col md:flex-row gap-6">
                <div className="md:w-1/4 flex flex-col items-center">
                  <div className="relative mb-4">
                    <Avatar className="h-32 w-32 border-2 border-slate-200 shadow-sm">
                      <AvatarImage src={avatarUrl} alt="Photo de profil" className="object-cover" />
                      <AvatarFallback className="text-4xl">
                        {user?.firstName?.charAt(0) || user?.lastName?.charAt(0) || "P"}
                      </AvatarFallback>
                    </Avatar>
                  </div>
                  <div className="text-center">
                    <h3 className="font-medium text-lg">{user?.firstName} {user?.lastName}</h3>
                    <p className="text-sm text-muted-foreground">Chasseur</p>
                  </div>
                </div>

                <div className="md:w-3/4">
                  {editMode ? (
                    <div className="space-y-4">
                      <div className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-3 p-4 bg-gray-50 rounded-lg border border-gray-100">
                          <div className="col-span-2 flex justify-between items-center pb-2 border-b mb-2">
                            <h3 className="font-medium">Informations personnelles</h3>
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="firstName">Prénom</Label>
                            <Input
                              id="firstName"
                              name="firstName"
                              value={formData.firstName}
                              onChange={handleChange}
                              placeholder="Prénom"
                            />
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="lastName">Nom</Label>
                            <Input
                              id="lastName"
                              name="lastName"
                              value={formData.lastName}
                              onChange={handleChange}
                              placeholder="Nom"
                            />
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="dateOfBirth">Date de naissance</Label>
                            <DatePickerInput
                              id="dateOfBirth"
                              name="dateOfBirth"
                              value={formData.dateOfBirth}
                              onChange={() => {}}
                              disabled={true}
                              placeholder="JJ/MM/AAAA"
                            />
                            <p className="text-xs text-gray-500">La date de naissance ne peut pas être modifiée</p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-3 p-4 bg-gray-50 rounded-lg border border-gray-100">
                          <h3 className="col-span-2 font-medium pb-2 border-b mb-2">Identité</h3>
                          <div className="space-y-2">
                            <Label htmlFor="idNumber">Numéro de carte d'identité</Label>
                            <Input
                              id="idNumber"
                              name="idNumber"
                              value={formData.idNumber}
                              onChange={handleChange}
                              placeholder="Numéro de CIN"
                              disabled={true}
                            />
                            <p className="text-xs text-gray-500">Le numéro d'identité ne peut pas être modifié</p>
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="nationality">Nationalité</Label>
                            <Input
                              id="nationality"
                              name="nationality"
                              value={formData.nationality}
                              onChange={handleChange}
                              placeholder="Nationalité"
                              disabled={true}
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-3 p-4 bg-gray-50 rounded-lg border border-gray-100">
                          <h3 className="col-span-2 font-medium pb-2 border-b mb-2">Situation</h3>
                          <div className="space-y-2">
                            <Label htmlFor="category">Catégorie</Label>
                            <Select
                              value={formData.category}
                              onValueChange={(value) => handleSelectChange('category', value)}
                              disabled={true}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder="Sélectionner une catégorie" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="resident">Résident</SelectItem>
                                <SelectItem value="coutumier">Coutumier</SelectItem>
                                <SelectItem value="touristique">Touristique</SelectItem>
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-gray-500">La catégorie ne peut pas être modifiée</p>
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="profession">Profession</Label>
                            <Input
                              id="profession"
                              name="profession"
                              value={formData.profession}
                              onChange={handleChange}
                              placeholder="Profession"
                            />
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="experience">Expérience (années)</Label>
                            <Input
                              id="experience"
                              name="experience"
                              type="number"
                              min="0"
                              value={formData.experience}
                              onChange={handleNumericChange}
                              placeholder="Années d'expérience"
                            />
                          </div>

                          <div className="space-y-2">

                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-3 p-4 bg-gray-50 rounded-lg border border-gray-100">
                          <h3 className="col-span-2 font-medium pb-2 border-b mb-2">Coordonnées</h3>
                          <div className="space-y-2">
                            <Label htmlFor="email">Email</Label>
                            <Input
                              id="email"
                              name="email"
                              type="email"
                              value={formData.email}
                              onChange={handleChange}
                              placeholder="Email"
                            />
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="phone">Téléphone</Label>
                            <Input
                              id="phone"
                              name="phone"
                              value={formData.phone}
                              onChange={handleChange}
                              placeholder="Téléphone"
                            />
                          </div>

                          <div className="col-span-2 space-y-2">
                            <Label htmlFor="address">Adresse</Label>
                            <Input
                              id="address"
                              name="address"
                              value={formData.address}
                              onChange={handleChange}
                              placeholder="Adresse"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-3">
                        <div className="flex items-center">
                          <UserRound className="h-5 w-5 text-muted-foreground mr-2" />
                          <div className="space-y-0.5">
                            <p className="text-sm text-muted-foreground">Nom et prénom</p>
                            <p className="font-medium text-gray-500 bg-gray-100 py-1 px-2 rounded">{formData.firstName} {formData.lastName}</p>
                          </div>
                        </div>

                        <div className="flex items-center">
                          <Calendar className="h-5 w-5 text-muted-foreground mr-2" />
                          <div className="space-y-0.5">
                            <p className="text-sm text-muted-foreground">Date de naissance</p>
                            <p className="font-medium text-gray-500 bg-gray-100 py-1 px-2 rounded">
                              {formData.dateOfBirth ? new Date(formData.dateOfBirth).toLocaleDateString() : "Non renseigné"}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center">
                          <BadgeCheck className="h-5 w-5 text-muted-foreground mr-2" />
                          <div className="space-y-0.5">
                            <p className="text-sm text-muted-foreground">Numéro CIN</p>
                            <p className="font-medium text-gray-500 bg-gray-100 py-1 px-2 rounded">{formData.idNumber}</p>
                          </div>
                        </div>

                        <div className="flex items-center">
                          <Target className="h-5 w-5 text-muted-foreground mr-2" />
                          <div className="space-y-0.5">
                            <p className="text-sm text-muted-foreground">Catégorie</p>
                            <p className="font-medium text-gray-500 bg-gray-100 py-1 px-2 rounded">
                              {formData.category === "resident" ? "Résident" :
                                formData.category === "coutumier" ? "Coutumier" :
                                  formData.category === "touristique" ? "Touristique" :
                                    formData.category}
                            </p>
                          </div>
                        </div>

                        {formData.category === 'touristique' && (
                          <div className="flex items-center">
                            <BadgeCheck className="h-5 w-5 text-muted-foreground mr-2" />
                            <div className="space-y-0.5">
                              <p className="text-sm text-muted-foreground">Nationalité</p>
                              <p className="font-medium text-gray-500 bg-gray-100 py-1 px-2 rounded">
                                {formData.nationality || 'Non renseignée'}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="space-y-3">
                        <div className="flex items-center">
                          <Mail className="h-5 w-5 text-muted-foreground mr-2" />
                          <div className="space-y-0.5">
                            <p className="text-sm text-muted-foreground">Email</p>
                            <p className="font-medium text-gray-500 bg-gray-100 py-1 px-2 rounded">{formData.email}</p>
                          </div>
                        </div>

                        <div className="flex items-center">
                          <Phone className="h-5 w-5 text-muted-foreground mr-2" />
                          <div className="space-y-0.5">
                            <p className="text-sm text-muted-foreground">Téléphone</p>
                            <p className="font-medium text-gray-500 bg-gray-100 py-1 px-2 rounded">{formData.phone}</p>
                          </div>
                        </div>

                        <div className="flex items-center">
                          <MapPin className="h-5 w-5 text-muted-foreground mr-2" />
                          <div className="space-y-0.5">
                            <p className="text-sm text-muted-foreground">Adresse</p>
                            <p className="font-medium text-gray-500 bg-gray-100 py-1 px-2 rounded">{formData.address}</p>
                          </div>
                        </div>

                        <div className="flex items-center">
                          <Briefcase className="h-5 w-5 text-muted-foreground mr-2" />
                          <div className="space-y-0.5">
                            <p className="text-sm text-muted-foreground">Profession</p>
                            <p className="font-medium text-gray-500 bg-gray-100 py-1 px-2 rounded">{formData.profession || "Non renseigné"}</p>
                          </div>
                        </div>

                        <div className="flex items-center">
                          <Clock className="h-5 w-5 text-muted-foreground mr-2" />
                          <div className="space-y-0.5">
                            <p className="text-sm text-muted-foreground">Expérience</p>
                            <p className="font-medium text-gray-500 bg-gray-100 py-1 px-2 rounded">{formData.experience} an{formData.experience > 1 ? "s" : ""}</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Paramètres de connexion</CardTitle>
              <CardDescription>
                Modifiez votre nom d'utilisateur (Identifiant) et votre mot de passe.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl">
                <div className="space-y-2">
                  <Label className="flex items-center">
                    Nom d'utilisateur (Identifiant)
                    <Button 
                      variant="ghost" 
                      size="sm" 
                      className="ml-2 h-6 w-6 p-0" 
                      onClick={() => setUnlockUsername(!unlockUsername)}
                    >
                      <Pencil className={`h-3 w-3 ${unlockUsername ? 'text-green-600' : 'text-gray-400'}`} />
                    </Button>
                  </Label>
                  <Input
                    value={credentialsForm.username}
                    onChange={e => setCredentialsForm(prev => ({ ...prev, username: e.target.value }))}
                    disabled={!unlockUsername}
                    className={unlockUsername ? 'border-green-400' : ''}
                  />
                </div>
                <div className="space-y-2">
                  <Label className="flex items-center">
                    Nouveau mot de passe
                    <Button 
                      variant="ghost" 
                      size="sm" 
                      className="ml-2 h-6 w-6 p-0" 
                      onClick={() => {
                        setUnlockPassword(!unlockPassword);
                        if (unlockPassword) {
                          setCredentialsForm(prev => ({ ...prev, currentPassword: "", password: "", confirmPassword: "" }));
                        }
                      }}
                    >
                      <Pencil className={`h-3 w-3 ${unlockPassword ? 'text-green-600' : 'text-gray-400'}`} />
                    </Button>
                  </Label>
                  <div className="relative">
                    <Input
                      type={showPassword ? "text" : "password"}
                      placeholder="Laissez vide pour ne pas modifier"
                      value={credentialsForm.password}
                      onChange={e => setCredentialsForm(prev => ({ ...prev, password: e.target.value }))}
                      disabled={!unlockPassword}
                      className={`pr-10 ${unlockPassword ? 'border-green-400' : ''}`}
                    />
                    <button
                      type="button"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 focus:outline-none"
                      onClick={() => setShowPassword(!showPassword)}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <PasswordStrengthMeter password={credentialsForm.password} />
                </div>
                {credentialsForm.password.length > 0 && (
                  <>
                    <div className="space-y-2">
                      <Label>Confirmer le mot de passe</Label>
                      <div className="relative">
                        <Input
                          type={showPassword ? "text" : "password"}
                          placeholder="Répétez le nouveau mot de passe"
                          value={credentialsForm.confirmPassword}
                          onChange={e => setCredentialsForm(prev => ({ ...prev, confirmPassword: e.target.value }))}
                          className={`pr-10 ${
                            credentialsForm.confirmPassword
                              ? credentialsForm.password === credentialsForm.confirmPassword
                                ? "border-emerald-500 focus-visible:ring-emerald-500"
                                : "border-red-500 focus-visible:ring-red-500"
                              : ""
                          }`}
                        />
                      </div>
                      <PasswordMatchIndicator
                        password={credentialsForm.password}
                        confirmPassword={credentialsForm.confirmPassword}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Mot de passe actuel (requis)</Label>
                      <Input
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder="Saisissez votre mot de passe actuel"
                        value={credentialsForm.currentPassword}
                        onChange={e => setCredentialsForm(prev => ({ ...prev, currentPassword: e.target.value }))}
                        className="border-amber-300"
                      />
                    </div>
                  </>
                )}
              </div>
              <div className="mt-4 flex justify-end max-w-2xl">
                <Button
                  onClick={() => {
                    if (credentialsForm.username.trim() === "") {
                      toast({
                        title: "Erreur",
                        description: "Le nom d'utilisateur ne peut pas être vide.",
                        variant: "destructive",
                      });
                      return;
                    }
                    if (unlockPassword && credentialsForm.password.trim() === "") {
                      toast({
                        title: "Erreur",
                        description: "Le mot de passe ne peut pas être vide si vous souhaitez le modifier.",
                        variant: "destructive",
                      });
                      return;
                    }
                    if (credentialsForm.password && credentialsForm.password !== credentialsForm.confirmPassword) {
                      toast({
                        title: "Erreur",
                        description: "Les mots de passe ne correspondent pas.",
                        variant: "destructive",
                      });
                      return;
                    }
                    if (unlockPassword && credentialsForm.password && !credentialsForm.currentPassword.trim()) {
                      toast({
                        title: "Confirmation requise",
                        description: "Veuillez saisir votre mot de passe actuel.",
                        variant: "destructive",
                      });
                      return;
                    }
                    const payload: any = { username: credentialsForm.username };
                    if (unlockPassword && credentialsForm.password) {
                      payload.password = credentialsForm.password;
                      payload.currentPassword = credentialsForm.currentPassword;
                    }
                    updateCredentialsMutation.mutate(payload);
                  }}
                  disabled={
                    updateCredentialsMutation.isPending || 
                    (!unlockUsername && !unlockPassword) || 
                    credentialsForm.username.trim() === "" ||
                    (unlockPassword && credentialsForm.password.trim() === "") ||
                    (unlockPassword && credentialsForm.password !== credentialsForm.confirmPassword)
                  }
                >
                  {updateCredentialsMutation.isPending ? "Enregistrement..." : "Mettre à jour les identifiants"}
                </Button>
              </div>
            </CardContent>
          </Card>

          {activeGuideAssoc && (
            <Card className="border-blue-200/80 shadow-xs">
              <CardHeader className="p-4 sm:p-5 pb-3">
                <CardTitle className="text-base flex items-center gap-2 text-slate-900">
                  <Users className="h-4 w-4 text-blue-600 shrink-0" />
                  <span>Guide de chasse associé</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  Vous pouvez retirer cette association à tout moment si vous changez de guide.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-4 sm:p-5 pt-0 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{activeGuideName}</p>
                  {(activeGuideAssoc.guide?.phone || activeGuideAssoc.guide?.region) && (
                    <p className="text-xs text-slate-500 truncate mt-0.5">
                      {[activeGuideAssoc.guide?.phone, activeGuideAssoc.guide?.region].filter(Boolean).join(" - ")}
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={unlinkGuideMutation.isPending}
                  onClick={() => setConfirmUnlinkGuideOpen(true)}
                  className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 shrink-0 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  <span>Retirer</span>
                </Button>
              </CardContent>
            </Card>
          )}

          <DeleteMyAccountSection roleLabel="votre compte Chasseur" />
        </div>
      </div>

      <AlertDialog open={confirmUnlinkGuideOpen} onOpenChange={setConfirmUnlinkGuideOpen}>
        <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Retirer le guide associé ?</AlertDialogTitle>
            <AlertDialogDescription>
              Êtes-vous sûr de vouloir supprimer votre association avec <strong>{activeGuideName}</strong> ? Ce guide ne pourra plus soumettre de nouvelles déclarations pour votre compte.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => activeGuideAssoc && unlinkGuideMutation.mutate(activeGuideAssoc.associationId)}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Retirer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="mt-8 pt-6 border-t border-gray-100 pb-10 flex flex-col items-center gap-0.5 select-none pointer-events-none">
        <img
          src="/logo-scodi.png"
          alt="SCoDi"
          className="h-14 w-auto object-contain opacity-45 grayscale contrast-125 mix-blend-multiply"
        />
        <p className="text-[11px] font-semibold text-gray-400/90 tracking-widest">v1.0</p>
      </div>
    </div>
  );
}