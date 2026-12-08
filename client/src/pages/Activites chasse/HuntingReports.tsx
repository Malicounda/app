import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { useCarnetOffline } from '@/hooks/useCarnetOffline';
import { apiRequest } from '@/lib/api';
import { enqueueHarvestOptimistic } from '@/lib/carnetOutboxEnqueue';
import { compressVideoFrameToPhoto } from '@/lib/imageCompression';
import { setSharedLastGpsFix } from '@/lib/fastGps';
import { AuthenticatedImage } from '@/components/carnet/AuthenticatedImage';
import { CarnetSyncBanner } from '@/components/carnet/CarnetSyncBanner';
import { mergeActivitiesWithOutbox, resolveHarvestQuantity, stripTokenQueryParam } from '../../../../shared/carnetOfflineHelpers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Camera,
  Check,
  Crosshair,
  FileText,
  Loader,
  Lock,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  X
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';

// Types
interface Species {
  id: string | number;
  name: string;
  scientificName?: string;
  category: 'water' | 'small' | 'large';
  emoji: string;
  image?: string;
  description?: string;
  habitat?: string;
  groupe?: string;
  taxable?: boolean;
  chassable?: boolean;
}

interface DBSpecies {
  id: number;
  nom: string;
  nom_scientifique?: string;
  groupe: string;
  statut_protection: string;
  chassable: boolean;
  taxable: boolean;
  quota?: number | null;
  cites_annexe?: string | null;
  photo_url?: string;
  photo_data?: string;
  photo_mime?: string;
  photo_name?: string;
}

type UserPermit = {
  id: number;
  permitNumber: string;
  type: string;
  status: string;
  categoryId?: string;
};

type PermitCategory = {
  id: number;
  key: string;
  labelFr: string;
  groupe: string;
  genre: string;
  sousCategorie?: string | null;
  defaultValidityDays?: number | null;
  maxRenewals: number;
  isActive: boolean;
};

type GpsFix = {
  lat: number;
  lon: number;
  coords: string;
  accuracy: number | null;
  capturedAt: number;
  approximate: boolean;
};

const GPS_MAX_AGE_MS = 2 * 60 * 1000; // 2 minutes (dernier point connu réutilisable sans blocage)
const GPS_APPROX_ACCURACY_M = 50;
const GPS_APPROX_AGE_MS = 30 * 1000;

const EMPTY_ARRAY: any[] = [];
const EMPTY_OBJ: Record<string, any> = {};

export default function HuntingReports() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isGuide = user?.role === 'hunting-guide';
  const [, setLocation] = useLocation();
  const [selectedHunterId, setSelectedHunterId] = useState<number | null>(null);
  const carnetOffline = useCarnetOffline();

  // Actualiser immédiatement les quotas/activités quand un prélèvement se synchronise en arrière-plan
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onSynced = () => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hunting-activities'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/taxes/by-permit'] });
    };
    window.addEventListener('carnet-synced-item', onSynced);
    window.addEventListener('carnet-socket-updated', onSynced);
    window.addEventListener('online', onSynced);
    return () => {
      window.removeEventListener('carnet-synced-item', onSynced);
      window.removeEventListener('carnet-socket-updated', onSynced);
      window.removeEventListener('online', onSynced);
    };
  }, [queryClient]);

  // Vérifier si le chasseur a des permis actifs (snapshot local immédiat + rafraîchissement en arrière-plan)
  const { data: queryHunterPermits = EMPTY_ARRAY, isLoading: permitsQueryLoading } = useQuery<UserPermit[]>({
    queryKey: ['hunter-permits'],
    queryFn: async () => {
      if (user?.role !== 'hunter') return [];
      const response = await apiRequest('GET', '/api/permits/hunter/my-permits');
      const permits = Array.isArray(response) ? response : (response as any)?.data || [];
      return permits;
    },
    enabled: user?.role === 'hunter',
    staleTime: 60_000,
  });
  const hunterPermits =
    Array.isArray(queryHunterPermits) && queryHunterPermits.length > 0
      ? queryHunterPermits
      : carnetOffline.snapshot?.role === 'hunter'
      ? (carnetOffline.snapshot?.permits as UserPermit[]) || EMPTY_ARRAY
      : EMPTY_ARRAY;
  const permitsLoading = permitsQueryLoading && hunterPermits.length === 0;

  // Activités consolidées (déclarations+validées) du chasseur connecté — fusionnées avec l'outbox locale
  const { data: queryMyActivities = EMPTY_ARRAY } = useQuery<any[]>({
    queryKey: ['/api/hunting-activities', 'hunter', user?.hunterId],
    enabled: !isGuide && !!user?.hunterId,
    staleTime: 30_000,
    queryFn: async () => {
      if (!user?.hunterId) return [];
      const res: any = await apiRequest('GET', `/api/hunting-activities/hunter/${user.hunterId}?limit=20`);
      return Array.isArray(res) ? res : (res?.data ?? []);
    },
  });
  const myActivities = useMemo(() => {
    const base =
      Array.isArray(queryMyActivities) && queryMyActivities.length > 0
        ? queryMyActivities
        : carnetOffline.snapshot?.activities || EMPTY_ARRAY;
    return mergeActivitiesWithOutbox(base, carnetOffline.outboxItems);
  }, [queryMyActivities, carnetOffline.snapshot?.activities, carnetOffline.outboxItems]);

  // Vérifier si le chasseur a des permis actifs (non expirés et non suspendus)
  const hasActivePermits = Array.isArray(hunterPermits) && hunterPermits.some((permit: any) => {
    const isActive = permit.status === 'active';
    const isNotExpired = permit.expiryDate && new Date(permit.expiryDate) >= new Date();
    return isActive && isNotExpired;
  });


  const [showForm, setShowForm] = useState(typeof window !== 'undefined' && window.location.search.includes('new=true'));
  const [activeTab, setActiveTab] = useState('information');

  const [formData, setFormData] = useState({
    permitNumber: '',
    speciesId: '',
    sex: 'Mâle' as 'Mâle' | 'Femelle' | 'Inconnu',
    coordinates: '',
    location: '',
    quantity: 1,
    // Champs additionnels pour backend
    category: undefined as undefined | 'water' | 'small' | 'large',
    nom_espece: '' as string | undefined,
    nom_scientifique: '' as string | undefined,
  });

  const [selectedCategory, setSelectedCategory] = useState<'water' | 'small' | 'large'>('water');
  const [selectedSpecies, setSelectedSpecies] = useState<Species | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [dialogGpsCoords, setDialogGpsCoords] = useState<string | null>(null);
  const [gpsFix, setGpsFix] = useState<GpsFix | null>(null);
  const lastKnownGpsRef = useRef<GpsFix | null>(null);
  const gpsWatchIdRef = useRef<number | null>(null);
  const [geolocationStatus, setGeolocationStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [allowedCategories, setAllowedCategories] = useState<Array<'water' | 'small' | 'large'>>([]);
  const [remainingBySpeciesId, setRemainingBySpeciesId] = useState<Record<string | number, number | undefined>>({});
  const [paidBySpeciesId, setPaidBySpeciesId] = useState<Record<string | number, boolean>>({});
  // Espèce personnalisée
  const [isCustomSpecies, setIsCustomSpecies] = useState(false);
  const [customSpeciesName, setCustomSpeciesName] = useState('');
  const [customScientificName, setCustomScientificName] = useState('');
  // Saisie quantité en texte pour éviter le clamp immédiat qui bloque la saisie
  const [quantityInput, setQuantityInput] = useState<string>('1');

  // Fonction pour convertir le groupe DB en catégorie frontend
  const mapGroupeToCategory = (g: string | null | undefined): 'water' | 'small' | 'large' => {
    if (!g) return 'small';
    const norm = String(g).toLowerCase().replace(/[^a-z0-9]+/g, '_');
    if (norm === 'gibier_eau' || norm === 'gibier_d_eau') return 'water';
    if (norm === 'grande_chasse' || norm === 'grandechasse') return 'large';
    if (norm === 'petite_chasse' || norm === 'petitechasse') return 'small';
    return 'small';
  };

  // Normaliser la source d'image d'une espèce (URL cachable versionnée ou data URL rétrocompatible)
  const resolveSpeciesImage = useCallback((sp: DBSpecies): string | undefined => {
    try {
      const data = (sp?.photo_data ?? '').toString().trim();
      const mime = (sp?.photo_mime ?? '').toString().trim();
      const url = (sp?.photo_url ?? '').toString().trim();

      if (data) {
        if (data.startsWith('data:')) return data;
        const inferredMime =
          mime ||
          (data.startsWith('iVBOR') ? 'image/png' : data.startsWith('/9j/') ? 'image/jpeg' : data.startsWith('UklGR') ? 'image/webp' : 'image/jpeg');
        return `data:${inferredMime};base64,${data}`;
      }

      if (url) {
        return stripTokenQueryParam(url);
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }
    return undefined;
  }, []);

  // Chargement unique & caché des espèces chassables en mode léger (fallback immédiat snapshot local)
  const { data: querySpecies = EMPTY_ARRAY, isLoading: loadingSpeciesQuery } = useQuery<Species[]>({
    queryKey: ['/api/settings/species/huntable', 'lite'],
    queryFn: async () => {
      const resp = await apiRequest<{ ok: boolean; data: DBSpecies[] }>('GET', '/api/settings/species/huntable?includePhotos=false');
      if (!resp.ok || !resp.data) return [];
      const serverResponse = resp.data as any;
      const speciesData: DBSpecies[] = Array.isArray(serverResponse) ? serverResponse : (serverResponse?.data || []);
      return speciesData.map((sp: DBSpecies) => ({
        id: sp.id,
        name: sp.nom,
        scientificName: sp.nom_scientifique,
        category: mapGroupeToCategory(sp.groupe),
        groupe: sp.groupe,
        emoji: '🦌',
        image: resolveSpeciesImage(sp),
        taxable: sp.taxable,
        chassable: sp.chassable,
      }));
    },
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
  });
  const availableSpecies = useMemo<Species[]>(() => {
    if (Array.isArray(querySpecies) && querySpecies.length > 0) return querySpecies;
    const rawCached = carnetOffline.snapshot?.species || [];
    return rawCached.map((sp: DBSpecies) => ({
      id: sp.id,
      name: sp.nom,
      scientificName: sp.nom_scientifique,
      category: mapGroupeToCategory(sp.groupe),
      groupe: sp.groupe,
      emoji: '🦌',
      image: resolveSpeciesImage(sp),
      taxable: sp.taxable,
      chassable: sp.chassable,
    }));
  }, [querySpecies, carnetOffline.snapshot?.species, resolveSpeciesImage]);
  const loadingSpecies = loadingSpeciesQuery && availableSpecies.length === 0;

  // Catégories de permis actives (cachées 10 min via React Query + snapshot local)
  const { data: queryPermitCategories = EMPTY_ARRAY } = useQuery<PermitCategory[]>({
    queryKey: ['/api/permit-categories', 'active'],
    queryFn: async () => {
      const resp = await apiRequest<PermitCategory[]>('GET', '/api/permit-categories?activeOnly=true');
      return resp.ok && Array.isArray(resp.data) ? resp.data : [];
    },
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
  });
  const permitCategories =
    Array.isArray(queryPermitCategories) && queryPermitCategories.length > 0
      ? queryPermitCategories
      : ((carnetOffline.snapshot?.permitCategories as PermitCategory[]) || EMPTY_ARRAY);
  // Camera capture (pour espèce non listée)
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [hasCaptured, setHasCaptured] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  // Pour forcer l'affichage du viseur dès que l'utilisateur clique sur l'icône caméra (espèce listée)
  const [cameraRequested, setCameraRequested] = useState(false);
  // Affichage conditionnel des champs texte pour espèce non listée (un seul interrupteur)
  const [showCustomName, setShowCustomName] = useState(false);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t: MediaStreamTrack) => t.stop());
      streamRef.current = null;
    }
    setIsCameraOn(false);
  }, []);

  const setPreviewObjectUrl = useCallback((nextUrl: string | null) => {
    setCapturedDataUrl((prev) => {
      if (prev && prev.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(prev);
        } catch {}
      }
      return nextUrl;
    });
  }, []);

  useEffect(() => {
    return () => {
      setCapturedDataUrl((prev) => {
        if (prev && prev.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(prev);
          } catch {}
        }
        return null;
      });
    };
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;

        videoRef.current.onloadedmetadata = async () => {
          try {
            await videoRef.current!.play();
            setIsCameraOn(true);
          } catch (playError) {
            console.error('Erreur lors de la lecture vidéo:', playError);
            setCameraError("Impossible de démarrer l'aperçu vidéo. Réessayez.");
          }
        };

        setTimeout(() => {
          if (!isCameraOn && videoRef.current && videoRef.current.srcObject) {
            videoRef.current.play().then(() => {
              setIsCameraOn(true);
            }).catch(console.error);
          }
        }, 1000);
      }
    } catch (e: any) {
      console.error('Erreur accès caméra:', e);
      setCameraError("Impossible d'accéder à la caméra. Autorisez l'accès et réessayez.");
    }
  }, [isCameraOn]);

  // Capture unique avec redimensionnement 1280px max + WebP/JPEG 0.75 (sans double encodage toDataURL)
  const capturePhoto = useCallback(async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const compressed = await compressVideoFrameToPhoto(video, canvas, {
      maxDimension: 1280,
      quality: 0.75,
      filenameBase: 'capture',
    });
    if (compressed) {
      setPhotoFile(compressed.file);
      setHasCaptured(true);
      setPreviewObjectUrl(compressed.previewUrl);
      // On éteint la caméra après capture pour économiser la batterie
      stopCamera();
    }
  }, [stopCamera, setPreviewObjectUrl]);

  const retakePhoto = useCallback(() => {
    setHasCaptured(false);
    setPhotoFile(null);
    setPreviewObjectUrl(null);
    setFormData((prev) => (prev.sex === 'Inconnu' ? { ...prev, sex: 'Mâle' } : prev));
    startCamera();
  }, [startCamera, setPreviewObjectUrl]);

  // Démarrer automatiquement la caméra quand l'utilisateur choisit "espèce non listée"
  useEffect(() => {
    if (selectedSpecies && isCustomSpecies && !isCameraOn && !hasCaptured) {
      console.log('Auto-démarrage caméra pour espèce non listée');
      startCamera();
    }
  }, [selectedSpecies, isCustomSpecies, isCameraOn, hasCaptured, startCamera]);

  const arraysEqual = <T,>(a: T[], b: T[]) => a.length === b.length && a.every((v, i) => v === b[i]);

  const normalize = (s?: string) => (s || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();
  const namesMatch = (a?: string, b?: string) => {
    const na = normalize(a);
    const nb = normalize(b);
    if (!na || !nb) return false;
    return na === nb || na.includes(nb) || nb.includes(na);
  };

  // Flux guide: récupérer profil léger (?includePhoto=false), chasseurs associés puis leurs permis
  type GuideInfo = { id: number };
  type Assoc = { id: number; hunterId: number; hunter?: { firstName?: string; lastName?: string } };
  const { data: guideInfo, isLoading: loadingGuideInfo } = useQuery<GuideInfo | undefined>({
    queryKey: ['/api/guides', user?.id, 'lite'],
    queryFn: async () => {
      if (!isGuide || !user?.id) return undefined as any;
      const res: any = await apiRequest('GET', `/api/guides/${user.id}?includePhoto=false`);
      return (res && res.id) ? (res as GuideInfo) : (res?.data as GuideInfo | undefined);
    },
    enabled: isGuide && !!user?.id,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const { data: queryAssociatedHunters = EMPTY_ARRAY, isLoading: loadingAssociatedQuery } = useQuery<Assoc[]>({
    queryKey: ['/guides', guideInfo?.id, 'hunters'],
    queryFn: async () => {
      const res: any = await apiRequest('GET', `/api/guides/${guideInfo?.id}/hunters`);
      return Array.isArray(res) ? res : (res?.data ?? []);
    },
    enabled: isGuide && !!guideInfo?.id,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const associatedHunters =
    Array.isArray(queryAssociatedHunters) && queryAssociatedHunters.length > 0
      ? queryAssociatedHunters
      : ((carnetOffline.snapshot?.associatedHunters as Assoc[]) || EMPTY_ARRAY);
  const loadingAssociatedHunters = loadingAssociatedQuery && associatedHunters.length === 0;

  const { data: queryPermitsByHunter = EMPTY_OBJ, isLoading: loadingGuidePermitsQuery } = useQuery<Record<number, UserPermit[]>>({
    queryKey: ['/permits/by-hunters', associatedHunters.map(a => a.hunterId)],
    enabled: isGuide && associatedHunters.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const entries = await Promise.all(
        associatedHunters.map(async (a) => {
          try {
            const res: any = await apiRequest('GET', `/api/permits/hunter/${a.hunterId}`);
            const list = Array.isArray(res) ? res : (res?.data ?? []);
            return [a.hunterId, list] as const;
          } catch (e) {
            if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
            return [a.hunterId, [] as UserPermit[]] as const;
          }
        })
      );
      return Object.fromEntries(entries);
    },
    placeholderData: {},
  });
  const permitsByHunter =
    queryPermitsByHunter && Object.keys(queryPermitsByHunter).length > 0
      ? queryPermitsByHunter
      : ((carnetOffline.snapshot?.permitsByHunter as Record<number, UserPermit[]>) || EMPTY_OBJ);
  const loadingGuidePermits = loadingGuidePermitsQuery && Object.keys(permitsByHunter).length === 0;

  // Flux guide: activités/déclarations du chasseur sélectionné (cache unifié + outbox locale)
  const { data: queryHunterActivities = EMPTY_ARRAY } = useQuery<any[]>({
    queryKey: ['/api/hunting-activities', 'hunter', selectedHunterId],
    enabled: isGuide && !!selectedHunterId,
    staleTime: 30_000,
    queryFn: async () => {
      if (!selectedHunterId) return [];
      const res: any = await apiRequest('GET', `/api/hunting-activities/hunter/${selectedHunterId}?limit=20`);
      return Array.isArray(res) ? res : (res?.data ?? []);
    },
  });
  const hunterActivities = useMemo(() => {
    const base =
      Array.isArray(queryHunterActivities) && queryHunterActivities.length > 0
        ? queryHunterActivities
        : (carnetOffline.snapshot?.activities || []).filter((a: any) => Number(a.hunter_id) === Number(selectedHunterId));
    return mergeActivitiesWithOutbox(
      base,
      carnetOffline.outboxItems.filter((item) => !selectedHunterId || item.hunterId === selectedHunterId)
    );
  }, [queryHunterActivities, carnetOffline.snapshot?.activities, carnetOffline.outboxItems, selectedHunterId]);
  const getActiveForHunter = (hid: number) => {
    const list = (permitsByHunter as any)[hid] as UserPermit[] | undefined;
    return Array.isArray(list) ? list.filter(p => String(p.status || '').toLowerCase() === 'active') : [];
  };
  const eligibleHunters = (associatedHunters || []).filter(h => getActiveForHunter(h.hunterId).length > 0);
  const getActiveCount = (hid: number) => getActiveForHunter(hid).length;
  const eligibleHuntersSorted = [...eligibleHunters].sort((a, b) => getActiveCount(b.hunterId) - getActiveCount(a.hunterId));
  useEffect(() => {
    if (!isGuide || !showForm) return;
    if (!selectedHunterId && eligibleHuntersSorted.length > 0) {
      setSelectedHunterId(eligibleHuntersSorted[0].hunterId);
    } else if (selectedHunterId && !eligibleHuntersSorted.some(h => h.hunterId === selectedHunterId)) {
      setSelectedHunterId(null);
    }
  }, [isGuide, showForm, selectedHunterId, JSON.stringify(eligibleHuntersSorted.map(h => h.hunterId))]);

  const activePermits = useMemo(() => {
    if (isGuide) {
      return selectedHunterId ? getActiveForHunter(selectedHunterId) : [];
    }
    return (hunterPermits || []).filter((p: any) => {
      const isActive = String(p.status || '').toLowerCase() === 'active';
      const isNotExpired = !p.expiryDate || new Date(p.expiryDate) >= new Date();
      return isActive && isNotExpired;
    });
  }, [isGuide, selectedHunterId, hunterPermits, permitsByHunter]);

  useEffect(() => {
    if (!isGuide) return;
    const list = selectedHunterId ? getActiveForHunter(selectedHunterId) : [];
    if (!list || list.length === 0) {
      if (formData.permitNumber) {
        setFormData(prev => ({ ...prev, permitNumber: '' }));
      }
      return;
    }
    const belongsToHunter = list.some(p => p.permitNumber === formData.permitNumber);
    if (!belongsToHunter) {
      setFormData(prev => ({ ...prev, permitNumber: list[0].permitNumber }));
    }
  }, [isGuide, selectedHunterId, permitsByHunter]);

  const getCategoriesForPermitCategory = useCallback((categoryKey: string): Array<'water' | 'small' | 'large'> => {
    const rawKey = String(categoryKey || '').trim();
    if (!rawKey) return [];

    const norm = (s: string) =>
      s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const keyNorm = norm(rawKey);

    // Rechercher la catégorie dans la table permit_categories
    const category = permitCategories.find(
      (c) =>
        c.key === rawKey ||
        norm(c.key || '') === keyNorm ||
        norm((c as any).labelFr || '') === keyNorm
    );

    const resolveFromText = (text: string): Array<'water' | 'small' | 'large'> | null => {
      const t = norm(text);
      if (!t) return null;
      if ((t.includes('gibier') && t.includes('eau')) || t.includes('water')) {
        return ['water'];
      }
      if (t.includes('grande')) {
        return ['large', 'small'];
      }
      if (t.includes('petite') || t.includes('coutum')) {
        return ['small'];
      }
      return null;
    };

    if (category) {
      const byGroup = resolveFromText(category.groupe || '');
      if (byGroup) return byGroup;
      const byLabel = resolveFromText(`${category.key || ''} ${(category as any).labelFr || ''}`);
      if (byLabel) return byLabel;
    }

    // Fallback direct sur la clé / le type du permis (ex: 'coutumier', 'petite-chasse', etc.)
    const byKey = resolveFromText(rawKey);
    if (byKey) return byKey;

    if (permitCategories.length > 0) {
      console.warn('[getCategoriesForPermitCategory] ⚠️ Catégorie non trouvée ou groupe non reconnu pour:', categoryKey);
    }
    return [];
  }, [permitCategories]);

  useEffect(() => {
    if (activePermits.length > 0 && !formData.permitNumber) {
      setFormData(prev => ({ ...prev, permitNumber: activePermits[0].permitNumber }));
    }
  }, [activePermits]);

  useEffect(() => {
    if (!formData.permitNumber) {
      if (allowedCategories.length !== 0) setAllowedCategories([]);
      if (selectedSpecies) setSelectedSpecies(null);
      if (Object.keys(remainingBySpeciesId).length !== 0) setRemainingBySpeciesId({});
      if (Object.keys(paidBySpeciesId).length !== 0) setPaidBySpeciesId({});
    }
  }, [formData.permitNumber]);

  // Stabiliser les IDs d'espèces pour éviter les re-renders en boucle
  const speciesIds = useMemo(() => availableSpecies.map(s => s.id).join(','), [availableSpecies]);

  // Taxes du permis couramment sélectionné (cache via React Query + snapshot local)
  const { data: queryTaxesList = EMPTY_ARRAY } = useQuery<any[]>({
    queryKey: ['/api/taxes/by-permit', formData.permitNumber],
    enabled: !!formData.permitNumber,
    queryFn: async () => {
      const permitNumber = formData.permitNumber;
      const taxesResp: any = await apiRequest('GET', `/api/taxes?permitNumber=${encodeURIComponent(permitNumber)}`);
      return Array.isArray(taxesResp)
        ? taxesResp
        : (taxesResp?.data?.data ?? taxesResp?.data ?? []);
    },
    staleTime: 30000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const taxesList = useMemo(() => {
    if (Array.isArray(queryTaxesList) && queryTaxesList.length > 0) return queryTaxesList;
    return (carnetOffline.snapshot?.taxes || []).filter(
      (t: any) => !formData.permitNumber || t.permitNumber === formData.permitNumber
    );
  }, [queryTaxesList, carnetOffline.snapshot?.taxes, formData.permitNumber]);

  useEffect(() => {
    if (formData.permitNumber) {
      const selectedPermit = activePermits.find(p => p.permitNumber === formData.permitNumber);
      if (selectedPermit) {
        const newCategories = getCategoriesForPermitCategory(selectedPermit.categoryId || selectedPermit.type);
        if (!arraysEqual(allowedCategories, newCategories)) {
          setAllowedCategories(newCategories);
        }
        // Charger les taxes souscrites pour ce permis et calculer les crédits restants par espèce
        (async () => {
          try {
            const permitNumber = formData.permitNumber;
            if (!permitNumber) {
              console.log('[Reports] Pas de permit_number');
              setRemainingBySpeciesId({});
              setPaidBySpeciesId({});
              return;
            }
            console.log('[Reports] Taxes list length:', Array.isArray(taxesList) ? taxesList.length : 'n/a');
            console.log('[Reports] Taxes brutes:', taxesList);

            // Agréger les quantités achetées par NOM d'espèce (table taxes -> animalType)
            const totalByName: Record<string, number> = {};
            taxesList.forEach((t: any) => {
              const qty = Number(t.quantity || 0);
              if (!Number.isFinite(qty) || qty <= 0) return;
              const name = t.animalType || t.speciesName || t.species_name || t.nom || t.name;
              const key = normalize(name);
              if (key) {
                totalByName[key] = (totalByName[key] || 0) + qty;
                console.log(`[Reports] Taxe: animalType='${name}' (key='${key}'), quantity=${qty}, taxNumber=${t.taxNumber}`);
              }
            });
            console.log('[Reports] totalByName (taxes achetées) keys:', Object.keys(totalByName));

            // Compter les déclarations consommées par NOM d'espèce (déclarations + activités validées)
            const usedByName: Record<string, number> = {};
            const source = (isGuide && selectedHunterId)
              ? (hunterActivities || [])
              : (myActivities || []);
            source
              .filter((r: any) => (r.permitNumber || r.permit_number) === formData.permitNumber)
              // Compter 'approved', 'pending', 'activity' validée, et direct (status null/undefined)
              .filter((r: any) => {
                const raw = (r as any).status;
                const st = raw == null ? null : String(raw).toLowerCase();
                return st === 'approved' || st === 'pending' || st === null || !!(r as any).activity_number;
              })
              .forEach((r: any) => {
                const q = Number(r.quantity || 1);
                if (!Number.isFinite(q) || q <= 0) return;
                const key = normalize(r.speciesName || r.species_name);
                if (key) usedByName[key] = (usedByName[key] || 0) + q;
              });
            console.log('[Reports] usedByName (déclarations consommées) keys:', Object.keys(usedByName));

            // Calculer le restant uniquement pour les espèces taxables (ne jamais plafonner à 0 une espèce non taxable)
            const mapRemaining: Record<string | number, number | undefined> = {};
            const mapPaid: Record<string | number, boolean> = {};
            availableSpecies.forEach(sp => {
              const isSpTaxable = (sp as any).taxable !== false;
              if (!isSpTaxable) {
                mapRemaining[sp.id] = undefined;
                mapPaid[sp.id] = true;
                return;
              }
              // Calcul par NOM: total acheté - total consommé
              let purchased = 0;
              let used = 0;
              // matcher par nom normalisé
              for (const [key, tot] of Object.entries(totalByName)) {
                if (namesMatch(key, sp.name)) purchased += Number(tot) || 0;
              }
              for (const [key, u] of Object.entries(usedByName)) {
                if (namesMatch(key, sp.name)) used += Number(u) || 0;
              }
              const remaining = Math.max(0, purchased - used);
              mapRemaining[sp.id] = remaining;
              mapPaid[sp.id] = purchased > 0;
              if (purchased > 0) {
                console.log(`[Reports] ${sp.name} - Acheté:${purchased}, Consommé:${used}, Restant:${remaining}`);
              }
            });

            setRemainingBySpeciesId(mapRemaining);
            setPaidBySpeciesId(mapPaid);
          } catch (e) {
            console.warn('Impossible de charger les taxes pour ce permis:', e);
            setRemainingBySpeciesId({});
            setPaidBySpeciesId({});
          }
        })();
      }
    }
  }, [formData.permitNumber, activePermits, getCategoriesForPermitCategory, speciesIds, isGuide, selectedHunterId, hunterActivities, myActivities, taxesList]);

  useEffect(() => {
    if (allowedCategories.length > 0 && !allowedCategories.includes(selectedCategory)) {
      setSelectedCategory(allowedCategories[0]);
    }
  }, [allowedCategories]);

  const [isEnqueuing, setIsEnqueuing] = useState(false);

  // Enregistrement optimiste (< 200 ms, zéro appel réseau bloquant) :
  // stocke la photo compressée + tâche dans IndexedDB (ne détruit jamais photo/saisie avant confirmation serveur)
  const autoSubmitReport = async (payload: any) => {
    setIsEnqueuing(true);
    try {
      const role: 'hunter' | 'hunting-guide' = isGuide ? 'hunting-guide' : 'hunter';
      const resolvedGuideId = isGuide ? (guideInfo?.id || user?.guideId || user?.id || null) : null;
      const resolvedHunterId = isGuide
        ? selectedHunterId
        : (user?.hunterId || user?.id || null);

      const basePayload: Record<string, any> = {
        ...payload,
        userId: user?.id,
        hunterId: resolvedHunterId,
        guideId: resolvedGuideId,
        date: new Date().toISOString(),
      };

      const { item, durationMs } = await enqueueHarvestOptimistic({
        userId: Number(user?.id || 0),
        role,
        hunterId: resolvedHunterId ? Number(resolvedHunterId) : null,
        guideId: resolvedGuideId ? Number(resolvedGuideId) : null,
        payload: basePayload,
        photoFile: photoFile || null,
      });

      toast({
        title: `Prélèvement enregistré (${durationMs} ms)`,
        description:
          typeof navigator !== 'undefined' && !navigator.onLine
            ? `En attente dans « Mes Prélèvements » (vous pouvez continuer à déclarer ici).`
            : 'Synchronisation en arrière-plan — vous pouvez continuer à déclarer ici.',
      });
    } catch (error: any) {
      console.error('❌ Enregistrement local optimiste impossible:', error);
      toast({
        title: 'Erreur stockage local',
        description: String(error?.message || 'Impossible de sauvegarder localement, votre saisie et photo sont conservées.'),
        variant: 'destructive',
      });
      throw error;
    } finally {
      setIsEnqueuing(false);
    }
  };

  const recordPosition = useCallback((position: GeolocationPosition): GpsFix => {
    const lat = position.coords.latitude;
    const lon = position.coords.longitude;
    const accuracy = Number.isFinite(position.coords.accuracy) ? Math.round(position.coords.accuracy) : null;
    const capturedAt = Number.isFinite(position.timestamp) && position.timestamp > 0 ? position.timestamp : Date.now();
    const ageMs = Math.max(0, Date.now() - capturedAt);
    const approximate = (accuracy !== null && accuracy > GPS_APPROX_ACCURACY_M) || ageMs > GPS_APPROX_AGE_MS;
    const fix: GpsFix = {
      lat,
      lon,
      coords: `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
      accuracy,
      capturedAt,
      approximate,
    };
    lastKnownGpsRef.current = fix;
    setSharedLastGpsFix(fix);
    setGpsFix(fix);
    setDialogGpsCoords(fix.coords);
    setGeolocationStatus('success');
    return fix;
  }, []);

  // Pré-chauffage GPS non bloquant dès l'ouverture du formulaire de prélèvement
  useEffect(() => {
    if (!showForm || typeof navigator === 'undefined' || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        recordPosition(pos);
      },
      () => {
        // Silencieux en arrière-plan : ne jamais bloquer la saisie
      },
      { enableHighAccuracy: true, maximumAge: GPS_MAX_AGE_MS, timeout: 10000 }
    );
    gpsWatchIdRef.current = watchId;
    return () => {
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        gpsWatchIdRef.current = null;
      }
    };
  }, [showForm, recordPosition]);

  const getDialogGeolocation = useCallback((silent: boolean = false) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeolocationStatus('error');
      if (!silent) toast({ title: 'Géolocalisation non supportée', variant: 'destructive' });
      return;
    }

    // Si un point récent (< 2 min) existe déjà, l'afficher immédiatement sans bloquer
    const cached = lastKnownGpsRef.current;
    if (cached && Date.now() - cached.capturedAt <= GPS_MAX_AGE_MS) {
      const ageMs = Date.now() - cached.capturedAt;
      const updatedFix: GpsFix = {
        ...cached,
        approximate: (cached.accuracy !== null && cached.accuracy > GPS_APPROX_ACCURACY_M) || ageMs > GPS_APPROX_AGE_MS,
      };
      setGpsFix(updatedFix);
      setDialogGpsCoords(updatedFix.coords);
      setGeolocationStatus('success');
    } else {
      setGeolocationStatus('loading');
    }

    // Rafraîchissement non bloquant en arrière-plan
    navigator.geolocation.getCurrentPosition(
      (position) => {
        recordPosition(position);
        if (!silent) toast({ title: 'Position GPS capturée' });
      },
      () => {
        if (!lastKnownGpsRef.current) {
          setGeolocationStatus('error');
          if (!silent) {
            toast({
              title: 'Erreur de géolocalisation',
              description: "Veuillez autoriser l'accès à votre position.",
              variant: 'destructive',
            });
          }
        }
      },
      { enableHighAccuracy: true, timeout: 4000, maximumAge: GPS_MAX_AGE_MS }
    );
  }, [recordPosition, toast]);

  const handleSpeciesSelect = (species: Species) => {
    setIsCustomSpecies(false);
    setSelectedSpecies(species);
    setHasCaptured(false);
    setPhotoFile(null);
    setPreviewObjectUrl(null);
    setCameraRequested(false);
    setQuantityInput('1');
    setFormData((prev) => ({ ...prev, quantity: 1, sex: 'Mâle' }));
    getDialogGeolocation(true);
  };

  const handleConfirmSpecies = async (sex: 'Mâle' | 'Femelle' | 'Inconnu') => {
    // Garde-fou strict : si la caméra est active/demandée, obliger la capture (ou fermeture caméra) avant de confirmer
    if ((cameraRequested || isCameraOn) && !hasCaptured) {
      toast({
        title: 'Capture photo en attente',
        description: 'Appuyez sur le déclencheur pour capturer la photo, ou fermez la caméra avant de confirmer.',
        variant: 'destructive',
      });
      return;
    }

    // Garde-fou cohérence : l'option "Inconnu" exige impérativement une photo prise via la caméra
    if (sex === 'Inconnu' && (!hasCaptured || !photoFile)) {
      toast({
        title: 'Photo caméra requise',
        description: 'Activez la caméra et prenez une photo avant de choisir « Inconnu ».',
        variant: 'destructive',
      });
      return;
    }

    // Règle validée : utiliser immédiatement le dernier point connu < 2 min (zéro attente bloquante).
    // Si aucun point < 2 min n'existe encore, tenter un fix rapide 1,5s puis retomber sur le dernier point connu.
    let activeFix: GpsFix | null = gpsFix || lastKnownGpsRef.current;
    const isFreshEnough = activeFix && Date.now() - activeFix.capturedAt <= GPS_MAX_AGE_MS;

    if (!isFreshEnough && typeof navigator !== 'undefined' && navigator.geolocation) {
      setGeolocationStatus('loading');
      try {
        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: false,
            timeout: 1500,
            maximumAge: GPS_MAX_AGE_MS,
          });
        });
        activeFix = recordPosition(position);
      } catch {
        // Ne jamais bloquer si un dernier point connu existe (même > 2 min)
        if (lastKnownGpsRef.current) {
          activeFix = { ...lastKnownGpsRef.current, approximate: true };
          setGpsFix(activeFix);
          setDialogGpsCoords(activeFix.coords);
          setGeolocationStatus('success');
        } else {
          setGeolocationStatus('error');
        }
      }
    } else if (activeFix) {
      const ageMs = Math.max(0, Date.now() - activeFix.capturedAt);
      const isApprox =
        (activeFix.accuracy !== null && activeFix.accuracy > GPS_APPROX_ACCURACY_M) ||
        ageMs > GPS_APPROX_AGE_MS;
      if (isApprox !== activeFix.approximate) {
        activeFix = { ...activeFix, approximate: isApprox };
        setGpsFix(activeFix);
      }
    }

    const freshCoords = activeFix?.coords || dialogGpsCoords;
    if (!freshCoords) {
      toast({ title: 'GPS requis', description: 'Autorisez la géolocalisation', variant: 'destructive' });
      return;
    }
    if (!formData.permitNumber) {
      toast({ title: 'Permis requis', description: 'Sélectionnez votre permis actif', variant: 'destructive' });
      return;
    }
    const gpsAccuracy = activeFix?.accuracy ?? null;
    const gpsCapturedAt = activeFix ? new Date(activeFix.capturedAt).toISOString() : new Date().toISOString();
    const gpsApproximate = Boolean(activeFix?.approximate);
    const gpsAccuracySuffix = gpsAccuracy !== null ? ` (±${gpsAccuracy}m)` : '';
    const locationLabel = `${gpsApproximate ? 'GPS approximatif' : 'GPS'}: ${freshCoords}${gpsAccuracySuffix}`;

    // Validation quantité (ne jamais plafonner à 0 une espèce non taxable ou non listée)
    const isTaxableSpecies = !isCustomSpecies && selectedSpecies ? ((selectedSpecies as any).taxable !== false) : false;
    const remainingQuota = isTaxableSpecies && selectedSpecies ? remainingBySpeciesId[selectedSpecies.id] : undefined;
    const rawNum = parseInt((quantityInput || '').trim(), 10);
    if (Number.isFinite(rawNum) && rawNum <= 0) {
      toast({ title: 'Quantité invalide', description: 'Veuillez saisir une quantité supérieure à 0', variant: 'destructive' });
      return;
    }
    if (isTaxableSpecies && remainingQuota !== undefined && Number.isFinite(rawNum) && rawNum > remainingQuota) {
      toast({ title: 'Quantité dépassée', description: `Vous ne pouvez pas déclarer plus que les taxes restantes (${remainingQuota}).`, variant: 'destructive' });
      return;
    }
    const q = resolveHarvestQuantity(quantityInput, isTaxableSpecies, remainingQuota);
    if (!Number.isFinite(q) || q <= 0) {
      toast({ title: 'Quantité invalide', description: 'Veuillez saisir une quantité supérieure à 0', variant: 'destructive' });
      return;
    }

    try {
      // Si espèce personnalisée, seule la photo est obligatoire (noms facultatifs)
      if (isCustomSpecies) {
        if (!photoFile) {
          toast({ title: 'Photo requise', description: 'Prenez une photo avec la caméra', variant: 'destructive' });
          return;
        }
        const payload = {
          ...formData,
          quantity: q,
          sex,
          speciesId: 'custom',
          coordinates: freshCoords,
          location: locationLabel,
          gpsAccuracy,
          gpsCapturedAt,
          gpsApproximate,
          category: selectedSpecies?.category || selectedCategory,
          nom_espece: customSpeciesName?.trim() ? customSpeciesName.trim() : undefined,
          nom_scientifique: customScientificName?.trim() ? customScientificName.trim() : undefined,
        };
        await autoSubmitReport(payload);
      } else {
        if (!selectedSpecies) {
          return;
        }
        const payload = {
          ...formData,
          quantity: q,
          sex,
          speciesId: selectedSpecies.id,
          coordinates: freshCoords,
          location: locationLabel,
          gpsAccuracy,
          gpsCapturedAt,
          gpsApproximate,
          category: selectedSpecies.category,
          nom_espece: selectedSpecies.name,
          nom_scientifique: selectedSpecies.scientificName,
        };
        await autoSubmitReport(payload);
      }

      // Nettoyage et fermeture uniquement de la modale d'espèce pour enchaîner sans quitter la déclaration
      setSelectedSpecies(null);
      setIsCustomSpecies(false);
      setShowCustomName(false);
      setCustomSpeciesName('');
      setCustomScientificName('');
      setQuantityInput('1');
      setFormData((prev) => ({ ...prev, quantity: 1, sex: 'Mâle' }));
      setPhotoFile(null);
      setPreviewObjectUrl(null);
      setHasCaptured(false);
      setCameraRequested(false);
    } catch {
      // L'erreur est déjà notifiée dans onError — on conserve la photo et la saisie pour réessayer
    }
  };

  return (
    <div className="h-full w-full bg-stone-100 flex flex-col overflow-hidden">
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="container mx-auto max-w-4xl px-2 sm:px-4 pt-1.5 pb-2 sm:py-3 flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="mb-2 shrink-0">
          <Tabs value="carnet" onValueChange={(v) => { if (v === 'activites') setLocation('/hunting-activities'); }} className="w-full">
            <TabsList className="grid grid-cols-2 bg-[#0b3d2e] border border-emerald-700/50 rounded-lg w-full p-1 shadow-md">
              <TabsTrigger value="carnet" className="flex items-center justify-center gap-2 data-[state=active]:bg-amber-500 data-[state=active]:text-amber-950 text-emerald-100 font-serif transition-all">
                Carnet de Chasse
              </TabsTrigger>
              <TabsTrigger value="activites" className="flex items-center justify-center gap-2 data-[state=active]:bg-amber-500 data-[state=active]:text-amber-950 text-emerald-100 font-serif transition-all">
                <FileText className="h-4 w-4" />
                Mes Activités
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <CarnetSyncBanner
          pendingItems={carnetOffline.pendingItems}
          conflictItems={carnetOffline.conflictItems}
          quotaReport={carnetOffline.quotaReport}
          permits={activePermits}
          onOpenCarnetList={() => setLocation('/hunting-activities')}
        />

        {!showForm ? (
          <div className="relative flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Carnet unifié en un seul bloc continu avec reliure dorée */}
            <div className="w-full max-w-4xl mx-auto rounded-xl shadow-2xl overflow-hidden flex flex-col flex-1 min-h-0 bg-emerald-50/70">
              {/* Couverture */}
              <div className="bg-gradient-to-br from-[#0b3d2e] to-[#14532d] p-3 sm:p-5 relative overflow-hidden flex flex-col justify-center items-center font-serif text-white shrink-0">
                <div className="absolute inset-0 opacity-20" style={{ backgroundImage: `repeating-linear-gradient(45deg, transparent, transparent 2px, rgba(34,139,34,0.15) 2px, rgba(34,139,34,0.15) 4px), repeating-linear-gradient(-45deg, transparent, transparent 2px, rgba(34,139,34,0.15) 2px, rgba(34,139,34,0.15) 4px)` }}></div>
                <div className="absolute left-0 top-0 bottom-0 w-4 sm:w-8 bg-gradient-to-r from-emerald-900 to-emerald-800 shadow-inner">
                  <div className="flex flex-col justify-evenly h-full px-0.5 sm:px-1">{[...Array(8)].map((_, i) => (<div key={i} className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-yellow-600 rounded-full shadow-inner mx-auto"></div>))}</div>
                </div>
                <div className="ml-6 sm:ml-12 relative z-10 text-center w-full px-2">
                  <h1 className="text-xl sm:text-3xl md:text-4xl font-bold text-emerald-100 mb-2 font-serif" style={{ textShadow: '2px 2px 4px rgba(1, 124, 57, 0.36)' }}>CARNET DE CHASSE</h1>
                  <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 mx-auto mb-3 sm:mb-6 bg-emerald-100 rounded-full flex items-center justify-center shadow-lg overflow-hidden">
                    <img src="/images/logo_carnet.jpg" alt="Logo carnet" className="max-w-full h-auto object-contain" />
                  </div>
                  <div className="text-emerald-200 text-sm sm:text-base md:text-lg font-serif mb-3 sm:mb-6">
                    <p>{isGuide ? 'Guide de Chasse' : 'Chasseur'}: <span className="font-bold text-emerald-100">{user ? `${user.firstName} ${user.lastName}` : 'Non identifié'}</span></p>
                  </div>
                  {(hasActivePermits || user?.role === 'hunting-guide') && (
                    <Button onClick={() => setShowForm(true)} className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold py-2 px-4 sm:py-3 sm:px-8 md:py-4 md:px-10 text-sm sm:text-base md:text-lg rounded-lg shadow-lg transform transition-all duration-200 hover:scale-105 inline-flex items-center gap-2">
                      <Crosshair className="h-4 w-4 sm:h-5 sm:w-5" />
                      Nouveau prélèvement
                    </Button>
                  )}
                </div>
              </div>

              {/* Page intérieure collée en continuité */}
              <div className="bg-emerald-50/70 p-2 sm:p-4 md:p-6 relative flex-1 min-h-0 overflow-hidden flex flex-col border-t border-emerald-900/15">
                <div className="absolute left-0 top-0 bottom-0 w-4 sm:w-8 bg-gradient-to-r from-emerald-900 to-emerald-800 shadow-inner">
                  <div className="flex flex-col justify-evenly h-full px-0.5 sm:px-1">{[...Array(8)].map((_, i) => (<div key={i} className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-yellow-600 rounded-full shadow-inner mx-auto"></div>))}</div>
                </div>
                <div className="ml-5 sm:ml-10 md:ml-12 pb-2 flex-1 min-h-0 overflow-y-auto subtle-scrollbar pr-1 space-y-3">
                  <div className="bg-white p-3 sm:p-4 md:p-6 rounded-lg shadow-md">
                    <h2 className="text-base sm:text-lg md:text-xl font-bold text-amber-900 mb-3 sm:mb-4">Informations importantes</h2>
                    <div className="space-y-3 sm:space-y-4">
                      <div className="p-2 sm:p-3 md:p-4 bg-amber-50 border-l-4 border-amber-500 rounded">
                        <h3 className="text-sm sm:text-base font-semibold text-amber-800">Règles de chasse</h3>
                        <p className="text-xs sm:text-sm text-amber-700 mt-1">
                          Consultez les réglementations en vigueur dans votre région avant toute activité de chasse.
                          Les périodes d'ouverture et les quotas sont stricts.
                        </p>
                      </div>

                      <div className="p-2 sm:p-3 md:p-4 bg-blue-50 border-l-4 border-blue-500 rounded">
                        <h3 className="text-sm sm:text-base font-semibold text-blue-800">Sécurité</h3>
                        <ul className="list-disc pl-4 sm:pl-5 text-xs sm:text-sm text-blue-700 space-y-1 mt-1">
                          <li>Portez un gilet de chasse haute visibilité</li>
                          <li>Vérifiez toujours votre matériel</li>
                          <li>Respectez les zones d'exclusion</li>
                        </ul>
                      </div>

                      <div className="p-2 sm:p-3 md:p-4 bg-green-50 border-l-4 border-green-500 rounded">
                        <h3 className="text-sm sm:text-base font-semibold text-green-800">Contacts utiles</h3>
                        <div className="text-xs sm:text-sm text-green-700 mt-1 space-y-2">
                          <p className="break-words">Service des Eaux et Forêts : <span className="font-medium">+221 33 831 01 01</span> / BP: 1831 Dakar-Hann</p>
                          <p className="break-words">Urgences : <span className="font-medium">18</span> (Sapeurs-Pompiers)</p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-emerald-50/70 rounded-lg shadow-xl p-3 sm:p-4 md:p-8 relative flex-1 flex flex-col min-h-0">
            <div className="flex flex-wrap items-center justify-between mb-4 sm:mb-6 gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <Button variant="ghost" onClick={() => setShowForm(false)} className="bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs sm:text-sm">
                  <ArrowLeft className="mr-1 sm:mr-2 h-3 w-3 sm:h-4 sm:w-4" />Retour au carnet
                </Button>
                <h1 className="text-xs sm:text-sm md:text-base font-bold text-amber-900 font-serif">📝 Nouvelle déclaration d'abattage</h1>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLocation('/hunting-activities')}
                className="bg-white border-amber-300 text-amber-900 hover:bg-amber-100 text-xs"
              >
                <FileText className="mr-1.5 h-3.5 w-3.5" />
                Mes Prélèvements
                {carnetOffline.pendingCount > 0 ? ` (${carnetOffline.pendingCount})` : ''}
              </Button>
            </div>
            <form
              onSubmit={(e) => e.preventDefault()}
              className="space-y-4 sm:space-y-6 md:space-y-8 flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y subtle-scrollbar pr-1 sm:pr-2 pb-8"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <Card>
                {!isGuide && (
                  <CardHeader className="p-3 sm:p-4 md:p-6">
                    <CardTitle className="text-base sm:text-lg md:text-xl">Permis de chasse</CardTitle>
                    <CardDescription className="text-xs sm:text-sm">Sélectionnez votre numéro de permis actif</CardDescription>
                  </CardHeader>
                )}
                <CardContent className="p-3 sm:p-4 md:p-6">
                  <div className="max-w-md space-y-3 sm:space-y-4">
                    {isGuide && (
                      <div>
                        <Label htmlFor="hunterSelect">Chasseur associé</Label>
                        {loadingGuideInfo || loadingAssociatedHunters || loadingGuidePermits ? (
                          <p>Chargement…</p>
                        ) : eligibleHuntersSorted.length === 0 ? (
                          <p className="text-red-600">Aucun chasseur associé avec permis actif.</p>
                        ) : (
                          <Select value={selectedHunterId ? String(selectedHunterId) : ""} onValueChange={(v) => setSelectedHunterId(v ? parseInt(v) : null)}>
                            <SelectTrigger id="hunterSelect">
                              <SelectValue placeholder="Sélectionner un chasseur" />
                            </SelectTrigger>
                            <SelectContent>
                              {eligibleHuntersSorted.map((h) => (
                                <SelectItem key={h.id} value={String(h.hunterId)}>
                                  {(h.hunter?.firstName || '') + ' ' + (h.hunter?.lastName || '')} — {getActiveCount(h.hunterId)} permis actif{getActiveCount(h.hunterId) > 1 ? 's' : ''}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </div>
                    )}

                    <div>
                      <Label htmlFor="permitNumber">Numéro de permis</Label>
                      {permitsLoading || (isGuide && loadingGuidePermits) ? (
                        <p>Chargement...</p>
                      ) : (isGuide && !selectedHunterId) ? (
                        <p className="text-gray-600">Veuillez d'abord sélectionner un chasseur.</p>
                      ) : activePermits.length === 0 ? (
                        <p className="text-red-600">Aucun permis actif.</p>
                      ) : (
                        <Select value={formData.permitNumber} onValueChange={(value) => setFormData({ ...formData, permitNumber: value })}>
                          <SelectTrigger id="permitNumber">
                            <SelectValue placeholder="Sélectionner un permis" />
                          </SelectTrigger>
                          <SelectContent>
                            {activePermits.map(p => (
                              <SelectItem key={p.id} value={p.permitNumber}>{p.permitNumber} - {p.type}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-3 sm:p-4 md:pt-6">
                  <div>
                    <h2 className="text-base sm:text-xl md:text-2xl font-bold text-amber-900 font-serif mb-3 sm:mb-4 border-b-2 border-amber-300 pb-2">Sélectionnez une espèce</h2>
                    {loadingSpecies ? (
                      <div className="text-center bg-gray-100 p-3 sm:p-4 md:p-6 rounded-lg">
                        <Loader className="h-6 w-6 animate-spin mx-auto mb-2 text-amber-600" />
                        <p className="text-xs sm:text-sm text-gray-600">Chargement des espèces...</p>
                      </div>
                    ) : allowedCategories.length === 0 ? (
                      <div className="text-center bg-gray-100 p-3 sm:p-4 md:p-6 rounded-lg"><p className="text-xs sm:text-sm text-gray-600">Veuillez sélectionner un permis.</p></div>
                    ) : availableSpecies.length === 0 ? (
                      <div className="text-center bg-amber-100 p-3 sm:p-4 md:p-6 rounded-lg">
                        <p className="text-xs sm:text-sm text-amber-800">Aucune espèce chassable disponible. Veuillez contacter l'administrateur.</p>
                      </div>
                    ) : (
                      <Tabs value={selectedCategory} onValueChange={(v) => setSelectedCategory(v as any)} className="w-full">
                        <TabsList className={`grid w-full bg-amber-200/50 text-xs sm:text-sm ${allowedCategories.length === 1 ? 'grid-cols-1' :
                          allowedCategories.length === 2 ? 'grid-cols-2' :
                            'grid-cols-3'
                          }`}>
                          {allowedCategories.includes('water') && <TabsTrigger value="water" className="px-1 sm:px-3">Gibier d'eau</TabsTrigger>}
                          {allowedCategories.includes('small') && <TabsTrigger value="small" className="px-1 sm:px-3">Petite chasse</TabsTrigger>}
                          {allowedCategories.includes('large') && <TabsTrigger value="large" className="px-1 sm:px-3">Grande chasse</TabsTrigger>}
                        </TabsList>
                        {['water', 'small', 'large']
                          .filter(cat => allowedCategories.includes(cat as 'water' | 'small' | 'large'))
                          .map(cat => (
                            <TabsContent key={cat} value={cat}>
                              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3 md:gap-4">
                                {/* Carte pour ajouter une espèce non présente */}
                                <Card
                                  className="cursor-pointer hover:shadow-lg transition-shadow duration-200 flex flex-col items-center text-center p-1.5 sm:p-2 bg-white border-dashed border-2 border-amber-300 hover:border-amber-500"
                                  onClick={() => {
                                    setIsCustomSpecies(true);
                                    setHasCaptured(false);
                                    setPhotoFile(null);
                                    setPreviewObjectUrl(null);
                                    setQuantityInput('1');
                                    setFormData((prev) => ({ ...prev, quantity: 1, sex: 'Mâle' }));
                                    setSelectedSpecies({ id: 'custom', name: 'Espèce non listée', category: cat as any, emoji: '🦌' });
                                    getDialogGeolocation(true);
                                  }}
                                >
                                  <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 flex items-center justify-center rounded-md mb-1 sm:mb-2 bg-amber-50 text-xl sm:text-2xl md:text-3xl">➕</div>
                                  <CardTitle className="text-xs sm:text-sm font-semibold text-amber-900 break-words">Ajouter une espèce non listée</CardTitle>
                                </Card>

                                {availableSpecies
                                  .filter(s => s.category === cat)
                                  .filter(s => {
                                    const isChassable = (s as any).chassable !== false;
                                    if (!isChassable) return false;
                                    // Afficher toutes les espèces chassables (taxables ou non)
                                    return true;
                                  })
                                  .map(s => {
                                    const remaining = remainingBySpeciesId[s.id] ?? undefined;
                                    const isChassable = (s as any).chassable !== false;
                                    const isTaxable = (s as any).taxable !== false;
                                    // Désactiver si: non chassable OU (taxable ET (pas de taxe payée OU taxes épuisées))
                                    const disabled = !isChassable || (isTaxable && (!paidBySpeciesId[s.id] || (remaining !== undefined && remaining <= 0)));
                                    return (
                                      <Card key={s.id} className={`cursor-pointer transition-shadow duration-200 flex flex-col items-center text-center p-1.5 sm:p-2 ${disabled ? 'bg-gray-100 border-gray-200 opacity-60' : 'bg-amber-50 border-amber-200 hover:shadow-lg hover:border-amber-400'}`}
                                        onClick={() => {
                                          if (disabled) {
                                            // Message contextuel: non chassable, taxe non payée ou taxes épuisées
                                            if (!isChassable) {
                                              toast({ title: "Espèce non chassable", description: "Cette espèce n'est pas autorisée à la chasse.", variant: 'destructive' });
                                            } else if (isTaxable && !paidBySpeciesId[s.id]) {
                                              toast({ title: "Taxe non payée", description: "Vous n'avez pas payé la taxe d'abattage pour cette espèce avec ce permis.", variant: 'destructive' });
                                            } else if (isTaxable && paidBySpeciesId[s.id] && remaining !== undefined && remaining <= 0) {
                                              toast({ title: "Taxes épuisées", description: "Le quota de cette espèce pour ce permis est épuisé.", variant: 'destructive' });
                                            }
                                            return;
                                          }
                                          handleSpeciesSelect(s);
                                        }}
                                      >
                                        {s.image ? (
                                          <AuthenticatedImage
                                            src={s.image}
                                            alt={s.name}
                                            className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 object-cover rounded-md mb-1 sm:mb-2 border border-amber-200/80 bg-white"
                                            fallback={
                                              <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 rounded-md mb-1 sm:mb-2 border border-amber-200/80 bg-amber-100/70 flex flex-col items-center justify-center text-amber-800">
                                                <span className="text-2xl sm:text-3xl leading-none">{s.emoji || '🦌'}</span>
                                                <span className="text-[10px] text-amber-700 mt-1">Sans photo</span>
                                              </div>
                                            }
                                          />
                                        ) : (
                                          <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 rounded-md mb-1 sm:mb-2 border border-amber-200/80 bg-amber-100/70 flex flex-col items-center justify-center text-amber-800">
                                            <span className="text-2xl sm:text-3xl leading-none">{s.emoji || '🦌'}</span>
                                            <span className="text-[10px] text-amber-700 mt-1">Sans photo</span>
                                          </div>
                                        )}
                                        <CardTitle className="text-xs sm:text-sm font-semibold text-amber-900 break-words">{s.name}</CardTitle>
                                        {isTaxable && !paidBySpeciesId[s.id] && (
                                          <div className="mt-1 text-[10px] px-2 py-0.5 rounded-full bg-red-100 text-red-800 font-semibold">
                                            Taxe non payée
                                          </div>
                                        )}
                                        {isTaxable && paidBySpeciesId[s.id] && remaining !== undefined && (
                                          <div className={`mt-1 text-[10px] px-2 py-0.5 rounded-full ${remaining > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-200 text-gray-700'}`}>
                                            {`Taxes restantes: ${remaining}`}
                                          </div>
                                        )}
                                      </Card>
                                    );
                                  })}
                              </div>
                            </TabsContent>
                          ))}
                      </Tabs>
                    )}
                  </div>
                </CardContent>
              </Card>
            </form>
          </div>
        )}
        {selectedSpecies && (() => {
          const isCameraPendingCapture = (cameraRequested || isCameraOn) && !hasCaptured;
          const isTaxableSpecies = !isCustomSpecies && selectedSpecies ? ((selectedSpecies as any).taxable !== false) : false;
          const maxQuantity = isTaxableSpecies ? (remainingBySpeciesId[selectedSpecies.id] ?? Infinity) : Infinity;
          const currentQtyNum = (() => {
            const parsed = parseInt((quantityInput || '').trim(), 10);
            return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
          })();
          const setClampedQuantity = (nextVal: number) => {
            const clamped = resolveHarvestQuantity(nextVal, isTaxableSpecies, Number.isFinite(maxQuantity) ? (maxQuantity as number) : undefined);
            setQuantityInput(String(clamped));
            setFormData((prev) => ({ ...prev, quantity: clamped }));
          };
          const closeSpeciesModal = () => {
            setSelectedSpecies(null);
            setIsCustomSpecies(false);
            setShowCustomName(false);
            setCustomSpeciesName('');
            setCustomScientificName('');
            stopCamera();
            setHasCaptured(false);
            setPhotoFile(null);
            setPreviewObjectUrl(null);
            setCameraRequested(false);
            setQuantityInput('1');
            setFormData((prev) => ({ ...prev, quantity: 1, sex: 'Mâle' }));
          };
          const isConfirmDisabled =
            isEnqueuing ||
            !dialogGpsCoords ||
            (isCustomSpecies && !hasCaptured) ||
            isCameraPendingCapture;
          const showGpsRefresh = geolocationStatus === 'error' || !dialogGpsCoords || Boolean(gpsFix?.approximate);
          const showCameraStage = isCustomSpecies || cameraRequested || isCameraOn || hasCaptured;

          return (
            <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4">
              {/* Overlay semi-transparent */}
              <div
                className="absolute inset-0 bg-black/55 backdrop-blur-[1px] z-[10000]"
                onClick={closeSpeciesModal}
              />

              {/* Modale mobile-first compacte avec en-tête et pied fixes */}
              <div
                role="dialog"
                aria-modal="true"
                aria-label={isCustomSpecies ? 'Ajouter une espèce non listée' : selectedSpecies.name}
                className="relative z-[10001] bg-white w-full sm:max-w-[460px] rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden"
              >
                {/* En-tête fixe */}
                <div className="shrink-0 px-4 pt-3 pb-2.5 border-b border-stone-200/90 bg-gradient-to-r from-emerald-50/80 via-white to-amber-50/50 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight truncate">
                      {isCustomSpecies ? 'Espèce non listée' : selectedSpecies.name}
                    </h2>
                    {!isCustomSpecies && (selectedSpecies.scientificName || selectedSpecies.habitat) && (
                      <p className="text-xs text-slate-500 mt-0.5 truncate">
                        <em>{selectedSpecies.scientificName}</em>
                        {selectedSpecies.habitat ? ` · ${selectedSpecies.habitat}` : ''}
                      </p>
                    )}
                    {isCustomSpecies && (
                      <p className="text-xs text-amber-700 font-medium mt-0.5">
                        Photo caméra obligatoire
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={closeSpeciesModal}
                    aria-label="Fermer"
                    className="h-8 w-8 rounded-full flex items-center justify-center text-slate-500 hover:bg-stone-100 hover:text-slate-800 transition-colors shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Corps scrollable fluide */}
                <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-3 space-y-3">
                  {/* Zone Photo / Caméra unifiée */}
                  <div className="relative">
                    {cameraError && (
                      <div className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700 flex items-center justify-between gap-2">
                        <span>{cameraError}</span>
                        <button
                          type="button"
                          onClick={startCamera}
                          className="font-semibold underline shrink-0"
                        >
                          Réessayer
                        </button>
                      </div>
                    )}

                    {showCameraStage ? (
                      !hasCaptured ? (
                        <div className="relative rounded-xl overflow-hidden bg-stone-950 border-2 border-amber-400 shadow-inner">
                          <video
                            ref={videoRef}
                            className="w-full h-56 sm:h-64 object-cover bg-black"
                            playsInline
                            muted
                            autoPlay
                            style={{ display: isCameraOn ? 'block' : 'none' }}
                          />
                          {!isCameraOn && (
                            <div className="w-full h-56 sm:h-64 bg-amber-50 flex flex-col items-center justify-center text-amber-800 px-4 text-center">
                              <Camera className="h-8 w-8 mb-2 text-amber-600 animate-pulse" />
                              <div className="text-sm font-semibold">Activation de la caméra...</div>
                              <div className="text-xs text-amber-700 mt-0.5">Autorisez l&apos;accès pour photographier le prélèvement</div>
                              <button
                                type="button"
                                className="mt-2.5 text-xs font-semibold text-amber-900 underline"
                                onClick={startCamera}
                              >
                                Réessayer
                              </button>
                            </div>
                          )}

                          {/* Bandeau d'instruction discret */}
                          {isCameraOn && (
                            <div className="absolute top-2.5 left-2.5 rounded-full bg-black/60 backdrop-blur-xs px-2.5 py-1 text-[11px] font-medium text-white">
                              Appuyez sur le déclencheur
                            </div>
                          )}

                          {/* Bouton fermer caméra (espèce listée uniquement) */}
                          {!isCustomSpecies && (
                            <button
                              type="button"
                              onClick={() => {
                                setCameraRequested(false);
                                setHasCaptured(false);
                                setPhotoFile(null);
                                setPreviewObjectUrl(null);
                                setFormData((prev) => (prev.sex === 'Inconnu' ? { ...prev, sex: 'Mâle' } : prev));
                                stopCamera();
                              }}
                              className="absolute top-2.5 right-2.5 rounded-full bg-white/90 hover:bg-white text-slate-800 px-2.5 py-1 text-[11px] font-semibold shadow-sm transition-colors"
                            >
                              Fermer caméra
                            </button>
                          )}

                          {/* Déclencheur circulaire natif */}
                          {isCameraOn && (
                            <div className="absolute bottom-3 left-1/2 -translate-x-1/2">
                              <button
                                type="button"
                                onClick={capturePhoto}
                                aria-label="Prendre la photo"
                                className="h-14 w-14 rounded-full bg-white/25 backdrop-blur-xs p-1 border-2 border-white shadow-lg flex items-center justify-center active:scale-90 transition-transform"
                              >
                                <span className="h-full w-full rounded-full bg-white flex items-center justify-center text-slate-900">
                                  <Camera className="h-5 w-5" />
                                </span>
                              </button>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="relative rounded-xl overflow-hidden bg-stone-950 border-2 border-emerald-500 shadow-sm">
                          <img
                            src={capturedDataUrl || ''}
                            alt="Photo capturée"
                            className="w-full h-56 sm:h-64 object-contain bg-stone-950"
                          />
                          <div className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white px-2.5 py-1 text-xs font-semibold shadow">
                            <Check className="h-3.5 w-3.5" />
                            Capturée
                          </div>
                          <button
                            type="button"
                            onClick={retakePhoto}
                            className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/95 hover:bg-white text-amber-800 border border-amber-300 px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Reprendre
                          </button>
                          {!isCustomSpecies && (
                            <button
                              type="button"
                              onClick={() => {
                                setCameraRequested(false);
                                setHasCaptured(false);
                                setPhotoFile(null);
                                setPreviewObjectUrl(null);
                                setFormData((prev) => (prev.sex === 'Inconnu' ? { ...prev, sex: 'Mâle' } : prev));
                                stopCamera();
                              }}
                              className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/95 hover:bg-white text-slate-700 border border-slate-300 px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors"
                            >
                              Image prédéfinie
                            </button>
                          )}
                        </div>
                      )
                    ) : (
                      <div className="relative rounded-xl overflow-hidden border border-emerald-200 bg-stone-50">
                        {selectedSpecies.image ? (
                          <AuthenticatedImage
                            src={selectedSpecies.image}
                            alt={selectedSpecies.name}
                            className="w-full h-44 sm:h-52 object-contain mx-auto p-2 bg-white"
                            fallback={
                              <div className="w-full h-44 sm:h-52 flex flex-col items-center justify-center bg-amber-50/70 text-amber-800">
                                <span className="text-4xl leading-none">{selectedSpecies.emoji || '🦌'}</span>
                                <span className="text-xs font-medium text-amber-700 mt-1.5">Image prédéfinie indisponible</span>
                              </div>
                            }
                          />
                        ) : (
                          <div className="w-full h-44 sm:h-52 flex flex-col items-center justify-center bg-amber-50/70 text-amber-800">
                            <span className="text-4xl leading-none">{selectedSpecies.emoji || '🦌'}</span>
                            <span className="text-xs font-medium text-amber-700 mt-1.5">Sans image prédéfinie</span>
                          </div>
                        )}
                        {isTaxableSpecies && (
                          <div className="absolute top-2.5 left-2.5 rounded-full bg-white/90 border border-emerald-200 text-emerald-900 px-2.5 py-0.5 text-[11px] font-semibold shadow-xs">
                            Image prédéfinie
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setHasCaptured(false);
                            setPreviewObjectUrl(null);
                            setCameraRequested(true);
                            startCamera();
                          }}
                          className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-full bg-[#0b3d2e] hover:bg-emerald-900 text-white px-3.5 py-2 text-xs font-semibold shadow-md active:scale-95 transition-all"
                        >
                          <Camera className="h-4 w-4" />
                          Prendre une photo
                        </button>
                      </div>
                    )}
                    <canvas ref={canvasRef} className="hidden" />
                  </div>

                  {/* Sexe de l'animal — Option A : pour les espèces taxées, le 3e bouton remplace « Inconnu » par l'appareil photo direct */}
                  <div>
                    <Label className="text-xs font-semibold text-slate-700 mb-1.5 block">Sexe de l&apos;animal</Label>
                    {isTaxableSpecies ? (
                      <>
                        <div
                          role="radiogroup"
                          aria-label="Sexe de l'animal"
                          className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-stone-100 border border-stone-200"
                        >
                          {(['Mâle', 'Femelle'] as const).map((option) => {
                            const selected = formData.sex === option;
                            return (
                              <button
                                key={option}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                onClick={() => setFormData({ ...formData, sex: option })}
                                className={`py-2 px-2 rounded-lg text-xs sm:text-sm font-semibold transition-all inline-flex items-center justify-center gap-1 ${
                                  selected
                                    ? 'bg-white text-emerald-900 shadow-xs ring-1 ring-emerald-500/40'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                <span>{option}</span>
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => {
                              if (hasCaptured && photoFile) {
                                retakePhoto();
                              } else {
                                setHasCaptured(false);
                                setPreviewObjectUrl(null);
                                setCameraRequested(true);
                                startCamera();
                              }
                            }}
                            title={
                              hasCaptured && photoFile
                                ? "Reprendre la photo de l'espèce abattue"
                                : "Prendre la photo réelle de l'espèce abattue"
                            }
                            className={`py-2 px-2 rounded-lg text-xs sm:text-sm font-semibold transition-all inline-flex items-center justify-center gap-1.5 active:scale-95 ${
                              hasCaptured && photoFile
                                ? 'bg-emerald-600 text-white shadow-xs hover:bg-emerald-700'
                                : 'bg-[#0b3d2e] text-white shadow-xs hover:bg-emerald-900'
                            }`}
                          >
                            <Camera className="h-3.5 w-3.5 shrink-0" />
                            <span>{hasCaptured && photoFile ? 'Photo ✓' : 'Photo'}</span>
                          </button>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          {hasCaptured && photoFile
                            ? "Photo réelle capturée — appuyez sur Photo pour la reprendre ou revenez à l'image prédéfinie."
                            : "Image prédéfinie sélectionnée par défaut — appuyez sur Photo pour photographier l'animal abattu."}
                        </p>
                      </>
                    ) : (
                      <>
                        <div
                          role="radiogroup"
                          aria-label="Sexe de l'animal"
                          className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-stone-100 border border-stone-200"
                        >
                          {(['Mâle', 'Femelle', 'Inconnu'] as const).map((option) => {
                            const canSelectUnknown = hasCaptured && Boolean(photoFile);
                            const isLockedOption = option === 'Inconnu' && !canSelectUnknown;
                            const selected = formData.sex === option && !isLockedOption;
                            return (
                              <button
                                key={option}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                aria-disabled={isLockedOption}
                                onClick={() => {
                                  if (isLockedOption) {
                                    toast({
                                      title: 'Photo caméra requise',
                                      description: 'Activez la caméra et prenez une photo pour pouvoir choisir « Inconnu ».',
                                      variant: 'destructive',
                                    });
                                    return;
                                  }
                                  setFormData({ ...formData, sex: option });
                                }}
                                className={`py-2 px-2 rounded-lg text-xs sm:text-sm font-semibold transition-all inline-flex items-center justify-center gap-1 ${
                                  isLockedOption
                                    ? 'text-slate-400 bg-stone-100/60 cursor-not-allowed opacity-70'
                                    : selected
                                      ? 'bg-white text-emerald-900 shadow-xs ring-1 ring-emerald-500/40'
                                      : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                {isLockedOption && <Lock className="h-3 w-3 shrink-0" />}
                                <span>{option}</span>
                              </button>
                            );
                          })}
                        </div>
                        {!(hasCaptured && Boolean(photoFile)) && (
                          <p className="mt-1 text-[11px] text-slate-500">
                            L&apos;option « Inconnu » est déverrouillée uniquement après prise de photo avec la caméra.
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  {/* Quantité - stepper ergonomique tactile */}
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50/80 px-3 py-2">
                    <div>
                      <Label htmlFor="species-quantity" className="text-xs font-semibold text-slate-700 block">
                        Quantité
                      </Label>
                      {Number.isFinite(maxQuantity) && (
                        <span className="text-[11px] text-slate-500">
                          Max autorisé : {maxQuantity}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Diminuer la quantité"
                        disabled={currentQtyNum <= 1}
                        onClick={() => setClampedQuantity(currentQtyNum - 1)}
                        className="h-9 w-9 rounded-lg border border-stone-300 bg-white flex items-center justify-center text-slate-700 hover:bg-stone-100 disabled:opacity-40 active:scale-95 transition-all"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <Input
                        id="species-quantity"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        step={1}
                        required
                        value={quantityInput}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setQuantityInput(raw);
                          const parsed = parseInt(raw.trim(), 10);
                          if (Number.isFinite(parsed) && parsed >= 1) {
                            setFormData((prev) => ({ ...prev, quantity: parsed }));
                          }
                        }}
                        onBlur={() => setClampedQuantity(parseInt((quantityInput || '').trim(), 10) || 1)}
                        className="w-14 h-9 bg-emerald-50 border-emerald-300 text-slate-900 font-bold text-base text-center px-1"
                      />
                      <button
                        type="button"
                        aria-label="Augmenter la quantité"
                        disabled={Number.isFinite(maxQuantity) && currentQtyNum >= (maxQuantity as number)}
                        onClick={() => setClampedQuantity(currentQtyNum + 1)}
                        className="h-9 w-9 rounded-lg border border-stone-300 bg-white flex items-center justify-center text-slate-700 hover:bg-stone-100 disabled:opacity-40 active:scale-95 transition-all"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Position GPS — compacte 1 bloc, sans bouton flèche ambigu */}
                  <div
                    className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 ${
                      geolocationStatus === 'error'
                        ? 'border-red-300 bg-red-50/70'
                        : gpsFix?.approximate
                          ? 'border-amber-300 bg-amber-50/70'
                          : 'border-emerald-200 bg-emerald-50/70'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <MapPin
                        className={`h-4 w-4 shrink-0 ${
                          geolocationStatus === 'error'
                            ? 'text-red-600'
                            : gpsFix?.approximate
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-slate-500 leading-none">
                          Lieu de prélèvement (GPS)
                        </div>
                        <div
                          className={`text-xs font-mono font-semibold truncate mt-1 ${
                            geolocationStatus === 'error'
                              ? 'text-red-700'
                              : gpsFix?.approximate
                                ? 'text-amber-900'
                                : 'text-emerald-900'
                          }`}
                        >
                          {dialogGpsCoords || (geolocationStatus === 'loading' ? 'Acquisition GPS...' : 'Position indisponible')}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {gpsFix && (
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                            gpsFix.approximate
                              ? 'bg-amber-100 text-amber-800 border border-amber-300'
                              : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          }`}
                        >
                          {gpsFix.approximate ? 'Approx.' : 'Précis'}
                          {gpsFix.accuracy !== null ? ` ±${gpsFix.accuracy}m` : ''}
                        </span>
                      )}
                      {showGpsRefresh && (
                        <button
                          type="button"
                          onClick={() => getDialogGeolocation(false)}
                          disabled={geolocationStatus === 'loading'}
                          title="Actualiser la position GPS"
                          className="inline-flex items-center gap-1 rounded-lg bg-white border border-stone-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-stone-50 disabled:opacity-50"
                        >
                          {geolocationStatus === 'loading' ? (
                            <Loader className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Nom facultatif pour espèce non listée */}
                  {isCustomSpecies && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between px-3 py-2 rounded-xl border border-amber-200 bg-amber-50/70">
                        <Label htmlFor="toggle-custom-name" className="m-0 text-xs font-medium text-amber-950">
                          Renseigner le nom (facultatif)
                        </Label>
                        <Switch id="toggle-custom-name" checked={showCustomName} onCheckedChange={setShowCustomName} />
                      </div>
                      {showCustomName && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <Input
                            id="custom-name"
                            value={customSpeciesName}
                            onChange={(e) => setCustomSpeciesName(e.target.value)}
                            placeholder="Ex: Espèce observée"
                            className="text-xs h-9"
                          />
                          <Input
                            id="custom-sci"
                            value={customScientificName}
                            onChange={(e) => setCustomScientificName(e.target.value)}
                            placeholder="Nom scientifique (facultatif)"
                            className="text-xs h-9"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Pied fixe toujours visible sans scroller */}
                <div className="shrink-0 px-4 py-3 border-t border-stone-200 bg-white grid grid-cols-2 gap-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={closeSpeciesModal}
                    className="h-11 rounded-xl text-sm font-semibold border-stone-300 text-slate-700"
                  >
                    Annuler
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      void handleConfirmSpecies(formData.sex);
                    }}
                    disabled={isConfirmDisabled}
                    className="h-11 rounded-xl text-sm font-semibold bg-[#0b3d2e] hover:bg-emerald-900 text-white disabled:bg-slate-200 disabled:text-slate-500 disabled:opacity-100"
                  >
                    {isEnqueuing
                      ? 'Enregistrement...'
                      : isCameraPendingCapture || (isCustomSpecies && !hasCaptured)
                        ? 'Capturez la photo'
                        : geolocationStatus === 'loading' && !dialogGpsCoords
                          ? 'Attente GPS...'
                          : "Confirmer l'espèce"}
                  </Button>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  </div>
  );
}
