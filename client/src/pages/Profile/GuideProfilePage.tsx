import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    PasswordMatchIndicator,
    PasswordStrengthMeter,
} from "@/components/auth/PasswordStrengthMeter";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { apiRequestBlob } from "@/lib/api";
import {
    blobToDataUrl,
    readOfflineSnapshot,
    writeOfflineSnapshot,
} from "@/lib/offlineSnapshotCache";
import { isNetworkLikelyOffline } from "@/lib/pwaUtils";
import { apiRequest } from "@/lib/queryClient";
import { getApiBaseUrl } from "@/utils/environment";
import "@/styles/profile.css"; // Importer un style spécifique pour la page de profil
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
    Check,
    Edit,
    Loader2,
    X,
    Eye,
    EyeOff,
    Pencil
} from "lucide-react";
import { useEffect, useState } from "react";

// Cache mémoire de session pour la photo du guide (évite tout rechargement au changement d'onglet)
const guideProfilePhotoCache = new Map<string, string>();
const guideProfilePhotoMissing = new Set<string>();

export default function GuideProfilePage() {
    const { user, logout } = useAuth();
    const queryClient = useQueryClient();
    const { toast } = useToast();
    const [editMode, setEditMode] = useState(false);

    useEffect(() => {
        document.title = "Profil Guide de Chasse | SCoDiPP_Ch";
    }, []);

    // Typage des données du guide
    interface GuideProfileData {
        id?: string | number;
        firstName?: string;
        lastName?: string;
        email?: string | null;
        phone?: string | null;
        address?: string | null;
        dateOfBirth?: string | null;
        idNumber?: string | null;
        pays?: string | null;
        nationality?: string | null;
        profession?: string | null;
        experience?: number | null;
        certificationNumber?: string | null;
        certificationDate?: string | null;
        areasOfExpertise?: string | null;
        languagesSpoken?: string | null;
        equipmentType?: string | null;
        equipmentDetails?: string | null;
        region?: string | null;
        zone?: string | null;
        photo?: string | null;
        createdAt?: string | null;
    }

    // Récupérer les informations détaillées du guide (snapshot instantané + mode léger sans photo inline + cache persistant partagé avec GuideDashboard)
    const { data: guideData, isLoading } = useQuery<GuideProfileData>({
        queryKey: ['/api/guides', user?.id, 'lite'],
        initialData: () => readOfflineSnapshot<GuideProfileData>(user?.id, 'guide_lite')?.data,
        initialDataUpdatedAt: 0,
        queryFn: async () => {
            const existing = readOfflineSnapshot<GuideProfileData>(user?.id, 'guide_lite')?.data;
            try {
                const res = await apiRequest<GuideProfileData>({
                    url: `/api/guides/${user?.id}?includePhoto=false`,
                    method: 'GET',
                });
                if (
                    res &&
                    typeof res === 'object' &&
                    !Array.isArray(res) &&
                    (res.id || res.firstName || res.lastName || res.email)
                ) {
                    if (!isNetworkLikelyOffline()) {
                        writeOfflineSnapshot(user?.id, 'guide_lite', res);
                    }
                    return res;
                }
                return existing ?? {};
            } catch (err) {
                if (existing) return existing;
                if (isNetworkLikelyOffline()) return {};
                throw err;
            }
        },
        enabled: !!user?.id,
        staleTime: 10 * 60_000,
        gcTime: 30 * 60_000,
        refetchOnMount: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        placeholderData: keepPreviousData,
    });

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
        experience: 0,
        // Spécificités des guides
        certificationNumber: "",
        certificationDate: "",
        areasOfExpertise: "",
        languagesSpoken: "",
        // Informations sur l'équipement
        equipmentType: "",
        equipmentDetails: ""
    });

    // Mise à jour des données du formulaire
    useEffect(() => {
        if (user) {
            const gd = (guideData || {}) as GuideProfileData;
            setFormData({
                firstName: user.firstName || "",
                lastName: user.lastName || "",
                email: user.email || "",
                phone: (gd.phone || user.phone || "") as string,
                address: (gd.address || "") as string,
                dateOfBirth: gd.dateOfBirth ? new Date(gd.dateOfBirth).toISOString().split('T')[0] : "",
                idNumber: (gd.idNumber || "") as string,
                nationality: (gd.pays || "Sénégalaise") as string,
                profession: (gd.profession || "") as string,
                experience: (gd.experience ?? 0) || 0,
                // Spécificités des guides
                certificationNumber: (gd.certificationNumber || "") as string,
                certificationDate: (gd.certificationDate || "") as string,
                areasOfExpertise: (gd.areasOfExpertise || "") as string,
                languagesSpoken: (gd.languagesSpoken || "") as string,
                // Informations sur l'équipement
                equipmentType: (gd.equipmentType || "") as string,
                equipmentDetails: (gd.equipmentDetails || "") as string
            });
        }
    }, [user, guideData]);

    // Mutation pour mettre à jour le profil du guide
    const updateMutation = useMutation({
        mutationFn: (data: any) => {
            const targetGuideId = (guideData as any)?.id ?? (guideData as any)?.guideId ?? user?.id;
            if (!targetGuideId) {
                return Promise.reject(new Error("Profil guide introuvable."));
            }
            return apiRequest({
                url: `/api/guides/${targetGuideId}`,
                method: 'PUT',
                data
            });
        },
        onSuccess: () => {
            toast({
                title: "Profil mis à jour",
                description: "Vos informations ont été enregistrées avec succès.",
            });
            setEditMode(false);
            queryClient.invalidateQueries({ queryKey: ['/api/guides', user?.id, 'lite'] });
            queryClient.invalidateQueries({ queryKey: ['/api/guides', user?.id] });
        },
        onError: (error: any) => {
            toast({
                title: "Erreur",
                description: error.message || "Une erreur est survenue lors de la mise à jour du profil.",
                variant: "destructive",
            });
        }
    });

    const [credentialsForm, setCredentialsForm] = useState({
        username: "",
        currentPassword: "",
        password: "",
        confirmPassword: ""
    });
    const [showPassword, setShowPassword] = useState(false);
    const [unlockUsername, setUnlockUsername] = useState(false);
    const [unlockPassword, setUnlockPassword] = useState(false);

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

    // Handler pour soumettre le formulaire
    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        updateMutation.mutate(formData);
    };

    // Handler pour les changements dans le formulaire
    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value } = e.target;
        setFormData(prev => ({ ...prev, [name]: value }));
    };

    // Chargement de la photo du guide avec cache mémoire de session + snapshot persistant (0 latence hors-ligne)
    const guideId: string | number | undefined = (guideData as any)?.id ?? (guideData as any)?.guideId;
    const photoOwnerId = guideId ?? user?.id;
    const photoCacheKey = photoOwnerId ? String(photoOwnerId) : "";
    const [blobUrl, setBlobUrl] = useState<string>(() => {
        const mem = photoCacheKey ? guideProfilePhotoCache.get(photoCacheKey) : "";
        if (mem) return mem;
        return readOfflineSnapshot<string>(user?.id, 'guide_avatar')?.data || "";
    });

    useEffect(() => {
        if (!photoCacheKey) return;
        const cached = guideProfilePhotoCache.get(photoCacheKey);
        if (cached) {
            setBlobUrl(cached);
            return;
        }
        const persisted = readOfflineSnapshot<string>(user?.id, 'guide_avatar')?.data;
        if (persisted) {
            guideProfilePhotoCache.set(photoCacheKey, persisted);
            setBlobUrl(persisted);
            if (isNetworkLikelyOffline()) return;
        }
        if (isNetworkLikelyOffline() || guideProfilePhotoMissing.has(photoCacheKey)) {
            return;
        }
        let cancelled = false;
        (async () => {
            const persistBlob = (blob: Blob) => {
                if (blob.size <= 140_000) {
                    blobToDataUrl(blob)
                        .then((dataUrl) => {
                            if (dataUrl) writeOfflineSnapshot(user?.id, 'guide_avatar', dataUrl);
                        })
                        .catch(() => {});
                }
            };
            try {
                const res = await apiRequestBlob(`/api/guides/${photoCacheKey}/photo`, 'GET');
                if (res.ok && res.blob && res.blob.size > 0) {
                    const url = URL.createObjectURL(res.blob);
                    guideProfilePhotoCache.set(photoCacheKey, url);
                    if (!cancelled) setBlobUrl(url);
                    persistBlob(res.blob);
                    return;
                }
            } catch {
                // Fallback endpoint alternatif
            }

            try {
                const res2 = await apiRequestBlob(`/api/guides/photo/${photoCacheKey}`, 'GET');
                if (res2.ok && res2.blob && res2.blob.size > 0) {
                    const url = URL.createObjectURL(res2.blob);
                    guideProfilePhotoCache.set(photoCacheKey, url);
                    if (!cancelled) setBlobUrl(url);
                    persistBlob(res2.blob);
                    return;
                }
            } catch {
                // Pas de photo disponible
            }
            if (!isNetworkLikelyOffline()) {
                guideProfilePhotoMissing.add(photoCacheKey);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [photoCacheKey, user?.id]);

    // Ne pas faire de return anticipé ici pour préserver l'ordre des hooks.

    // Résolution robuste de la photo (string, objet {url|path}, tableau de strings, etc.)
    const decodePhoto = (raw: any): string => {
        if (!raw) return "";

        // Cas spécial: si c'est un Buffer (bytea de PostgreSQL), on laisse le blob s'en charger
        if (raw && typeof raw === 'object' && raw.type === "Buffer" && Array.isArray(raw.data)) {
            console.log('Photo détectée comme Buffer PostgreSQL, utilisation du blob endpoint');
            return "";
        }

        // Si c'est null, undefined, ou une chaîne vide
        if (raw === null || raw === undefined || raw === '') {
            console.log('Photo vide ou nulle détectée');
            return "";
        }

        const apiUrl = getApiBaseUrl();
        let serverOrigin = window.location.origin;
        try {
            const u = new URL(apiUrl, window.location.origin);
            serverOrigin = `${u.protocol}//${u.host}`;
        } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }

        let v = "";
        if (typeof raw === "string") {
            v = raw;
        } else if (raw && typeof raw === "object") {
            if (typeof raw.url === "string") v = raw.url;
            else if (typeof raw.path === "string") v = raw.path;
            else if (typeof raw.filename === "string") v = raw.filename;
        } else if (Array.isArray(raw) && raw.length > 0 && typeof raw[0] === "string") {
            v = raw[0];
        }

        if (!v) {
            console.log('Aucune URL de photo valide trouvée dans:', raw);
            return "";
        }
        
        const s = v.trim();
        if (!s) return "";

        console.log('Processing photo URL:', s);

        // Si c'est une data URL (base64)
        if (s.startsWith("data:")) {
            console.log('Photo détectée comme data URL base64');
            return s;
        }

        // Si c'est une URL absolue
        if (/^https?:\/\//i.test(s)) {
            console.log('Photo détectée comme URL absolue');
            return s;
        }

        // Éviter d'utiliser des endpoints protégés /api/* dans <img>
        if (s.startsWith("/api/")) {
            console.log('Photo détectée comme endpoint API, ignorée pour éviter les problèmes d\'authentification');
            return "";
        }

        // Si chemin root-relatif déjà fourni
        if (s.startsWith("/")) {
            const fullUrl = `${serverOrigin}${s}`;
            console.log('Photo détectée comme chemin absolu, URL finale:', fullUrl);
            return fullUrl;
        }

        // Si déjà un chemin 'uploads/...' sans slash initial
        if (s.toLowerCase().startsWith("uploads/")) {
            const fullUrl = `${serverOrigin}/${s}`;
            console.log('Photo détectée comme chemin uploads, URL finale:', fullUrl);
            return fullUrl;
        }

        // Par défaut: stocké à la racine des uploads
        const fullUrl = `${serverOrigin}/uploads/${s}`;
        console.log('Photo par défaut dans uploads, URL finale:', fullUrl);
        return fullUrl;
    };

    // La photo de profil doit provenir en priorité du blob en cache mémoire, puis fallback sur chemin décodé
    const primaryPhoto = decodePhoto(guideData?.photo) || decodePhoto((user as any)?.photo);
    const photoSrc = blobUrl || primaryPhoto || "";

    // Afficher le spinner uniquement en ligne au tout premier chargement si aucune donnée en cache n'est disponible
    if (!isNetworkLikelyOffline() && isLoading && !guideData) {
        return (
            <div className="p-4 md:p-8 pt-6">
                <div className="flex-1 p-8 flex items-center justify-center">
                    <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-green-600"></div>
                </div>
            </div>
        );
    }

    return (
        <div className="p-3 sm:p-4 md:p-8 pt-4 pb-24 max-w-6xl mx-auto">
            {editMode && (
                <Card className="border-amber-200 bg-amber-50 mb-6">
                    <CardHeader className="pb-2">
                        <CardTitle>Compléter votre profil</CardTitle>
                        <CardDescription>Ces informations amélioreront votre profil guide de chasse</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="text-sm text-amber-700 mb-3">
                            Certaines informations de votre profil sont incomplètes. Veuillez les renseigner ci-dessous.
                        </div>
                    </CardContent>
                </Card>
            )}

            <Card className="w-full">
                    <CardHeader className="flex flex-col sm:flex-row items-center sm:items-center sm:justify-between gap-3 sm:gap-0 text-center sm:text-left py-3">
                        <CardTitle className="text-xl font-semibold">Mon Profil Guide de Chasse</CardTitle>
                        {!editMode ? (
                            <Button variant="outline" size="sm" onClick={() => setEditMode(true)} className="w-full sm:w-auto">
                                <Edit className="mr-1 h-3 w-3" />
                                Modifier
                            </Button>
                        ) : (
                            <div className="flex gap-2 w-full sm:w-auto justify-center">
                                <Button variant="outline" size="sm" onClick={() => setEditMode(false)} className="w-full sm:w-auto">
                                    <X className="mr-1 h-3 w-3" />
                                    Annuler
                                </Button>
                                <Button size="sm" onClick={handleSubmit} className="w-full sm:w-auto">
                                    <Check className="mr-1 h-3 w-3" />
                                    Enregistrer
                                </Button>
                            </div>
                        )}
                    </CardHeader>
                    <CardContent className="p-6">
                            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                                <div className="flex flex-col items-center col-span-1">
                                    <div className="h-36 w-36 sm:h-40 sm:w-40 mb-4 rounded-full overflow-hidden border-4 border-white shadow-lg">
                                        <Avatar className="w-full h-full">
                                            <AvatarImage
                                                src={photoSrc}
                                                alt={`${guideData?.firstName || ''} ${guideData?.lastName || ''}`}
                                                className="w-full h-full object-cover"
                                                debug={true}
                                                onError={(e) => {
                                                    console.error('Erreur de chargement de l\'image de profil:', {
                                                        src: photoSrc,
                                                        error: e,
                                                        blobUrl,
                                                        primaryPhoto,
                                                        guideData: guideData ? {
                                                            id: guideData.id || 'inconnu',
                                                            hasPhoto: !!guideData.photo,
                                                            photoType: typeof guideData.photo
                                                        } : 'no guideData'
                                                    });
                                                }}
                                            />
                                            <AvatarFallback className="w-full h-full flex items-center justify-center bg-green-100">
                                                <span className="text-5xl font-bold text-green-800">
                                                    {user?.firstName?.charAt(0) || guideData?.firstName?.charAt(0) || 'G'}
                                                    {user?.lastName?.charAt(0) || guideData?.lastName?.charAt(0) || 'P'}
                                                </span>
                                            </AvatarFallback>
                                        </Avatar>
                                    </div>
                                    <h3 className="text-xl font-semibold">
                                        {user?.firstName || guideData?.firstName || 'Prénom'} {user?.lastName || guideData?.lastName || 'NOM'}
                                    </h3>
                                    <p className="text-gray-500 mb-4">Guide de Chasse</p>

                                    <div className="w-full space-y-4 mt-4">
                                        <div className="border rounded-md p-3">
                                            <h4 className="font-medium mb-2">Région d'activité</h4>
                                            <p>{user?.region || guideData?.region || 'Non spécifié'}</p>
                                        </div>

                                        <div className="border rounded-md p-3">
                                            <h4 className="font-medium mb-2">Département</h4>
                                            <p>{(user as any)?.departement || guideData?.zone || 'Non spécifié'}</p>
                                        </div>

                                        <div className="border rounded-md p-3">
                                            <h4 className="font-medium mb-2">Numéro d'identité</h4>
                                            <p>{guideData?.idNumber || 'Non spécifié'}</p>
                                        </div>

                                        <div className="border rounded-md p-3">
                                            <h4 className="font-medium mb-2">Date d'enregistrement</h4>
                                            <p>{guideData?.createdAt ? new Date(guideData.createdAt).toLocaleDateString() : 'Non spécifié'}</p>
                                        </div>

                                    </div>
                                </div>

                                <div className="lg:col-span-2">
                                    <h3 className="text-lg font-medium mb-4 sm:mb-6">Informations personnelles</h3>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div>
                                            <Label>Prénom</Label>
                                            <Input
                                                className="mt-1"
                                                value={formData.firstName}
                                                name="firstName"
                                                onChange={handleChange}
                                                disabled={!editMode}
                                            />
                                        </div>
                                        <div>
                                            <Label>Nom</Label>
                                            <Input
                                                className="mt-1"
                                                value={formData.lastName}
                                                name="lastName"
                                                onChange={handleChange}
                                                disabled={!editMode}
                                            />
                                        </div>

                                        <div>
                                            <Label>Email</Label>
                                            <Input
                                                className="mt-1"
                                                value={formData.email}
                                                name="email"
                                                onChange={handleChange}
                                                disabled={!editMode}
                                            />
                                        </div>
                                        <div>
                                            <Label>Téléphone</Label>
                                            <Input
                                                className="mt-1"
                                                value={formData.phone}
                                                name="phone"
                                                onChange={handleChange}
                                                disabled={!editMode}
                                            />
                                        </div>

                                        <div className="col-span-2">
                                            <Label>Adresse</Label>
                                            <Input
                                                className="mt-1"
                                                value={formData.address}
                                                name="address"
                                                onChange={handleChange}
                                                disabled={!editMode}
                                            />
                                        </div>

                                        <div>
                                            <Label>Expérience (années)</Label>
                                            <Input
                                                className="mt-1"
                                                type="number"
                                                min="0"
                                                value={formData.experience.toString()}
                                                name="experience"
                                                onChange={handleChange}
                                                disabled={!editMode}
                                            />
                                        </div>
                                        <div>
                                            <Label>Langues parlées</Label>
                                            <Input
                                                className="mt-1"
                                                value={formData.languagesSpoken}
                                                name="languagesSpoken"
                                                onChange={handleChange}
                                                disabled={!editMode}
                                                placeholder="Exemple: Français, Wolof, Pulaar"
                                            />
                                        </div>

                                        <div className="col-span-2">
                                            <Label>Spécialités</Label>
                                            <Input
                                                className="mt-1"
                                                value={formData.areasOfExpertise}
                                                name="areasOfExpertise"
                                                onChange={handleChange}
                                                disabled={!editMode}
                                                placeholder="Exemple: Chasse au phacochère, pistage, grande faune"
                                            />
                                        </div>
                                    </div>

                                    <div className="mt-6 flex justify-end">
                                        <Button
                                            onClick={handleSubmit}
                                            disabled={updateMutation.isPending}
                                            className="w-full sm:w-auto"
                                        >
                                            {updateMutation.isPending ? (
                                                <>
                                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                                    Enregistrement...
                                                </>
                                            ) : (
                                                <>
                                                    <Check className="h-4 w-4 mr-2" />
                                                    Enregistrer
                                                </>
                                            )}
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        </CardContent>
                    </Card>
            <div className="mt-6 space-y-4">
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
            </div>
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
