import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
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
import { useResolvedCarnetDesign } from '@/hooks/useCarnetDesign';
import { getCarnetCoverPatternCss, getCarnetSectionColors } from '@shared/carnetDesign';
import { apiRequest } from '@/lib/api';
import { enqueueHarvestOptimistic } from '@/lib/carnetOutboxEnqueue';
import type { CompressedPhotoResult } from '@/lib/imageCompression';
import { setSharedLastGpsFix } from '@/lib/fastGps';
import { hapticSaveLight, hapticScanError } from '@/lib/haptics';
import { checkDeviceClockIntegrity } from '@/lib/trustedClock';
import { isCapacitorNative } from '@/utils/environment';
import { App as CapacitorApp } from '@capacitor/app';
import { Preferences } from '@capacitor/preferences';
import {
  compressFileForPinnedSpecies,
  dataUrlToFile,
  loadPinnedCameraSpeciesAsync,
  loadPinnedCameraSpeciesSync,
  persistPinnedCameraSpecies,
  upsertPinnedEntry,
  type PinnedCameraSpecies,
} from '@/lib/pinnedCameraSpecies';
import { AuthenticatedImage } from '@/components/carnet/AuthenticatedImage';
import { CarnetSyncBanner } from '@/components/carnet/CarnetSyncBanner';
import { FullscreenCameraOverlay } from '@/components/carnet/FullscreenCameraOverlay';
import CitesMobileScrollArea from '@/pages/Cites/CitesMobileScrollArea';
import { HuntersIcon } from '@/components/icons/CustomIcons';
import { mergeActivitiesWithOutbox, resolveHarvestQuantity, stripTokenQueryParam } from '../../../../shared/carnetOfflineHelpers';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bird,
  Camera,
  Check,
  Crosshair,
  FileText,
  Loader,
  MapPin,
  Minus,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  X
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';

// Types
interface CarnetSpeciesPolicy {
  showDefaultSpecies: {
    water: boolean;
    small: boolean;
    large: boolean;
  };
  photoMode: 'camera_or_default' | 'camera_only';
  allowCustomSpeciesName: boolean;
}

const DEFAULT_CARNET_SPECIES_POLICY: CarnetSpeciesPolicy = {
  showDefaultSpecies: { water: true, small: true, large: true },
  photoMode: 'camera_or_default',
  allowCustomSpeciesName: true,
};

const CARNET_SPECIES_POLICY_STORAGE_KEY = 'scodi_carnet_species_policy_v1';

function sanitizeCarnetSpeciesPolicyClient(raw: unknown): CarnetSpeciesPolicy {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_CARNET_SPECIES_POLICY;
    const src = parsed as any;
    const sds = src.showDefaultSpecies && typeof src.showDefaultSpecies === 'object' ? src.showDefaultSpecies : {};
    return {
      showDefaultSpecies: {
        water: sds.water !== false,
        small: sds.small !== false,
        large: sds.large !== false,
      },
      photoMode: src.photoMode === 'camera_only' ? 'camera_only' : 'camera_or_default',
      allowCustomSpeciesName: src.allowCustomSpeciesName !== false,
    };
  } catch {
    return DEFAULT_CARNET_SPECIES_POLICY;
  }
}

function loadCachedCarnetSpeciesPolicySync(): CarnetSpeciesPolicy {
  try {
    if (typeof window === 'undefined') return DEFAULT_CARNET_SPECIES_POLICY;
    const raw = window.localStorage.getItem(CARNET_SPECIES_POLICY_STORAGE_KEY);
    return raw ? sanitizeCarnetSpeciesPolicyClient(raw) : DEFAULT_CARNET_SPECIES_POLICY;
  } catch {
    return DEFAULT_CARNET_SPECIES_POLICY;
  }
}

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

const DEFAULT_GPS_MAX_AGE_MINUTES = 2; // 2 minutes par défaut (configurable dynamiquement dans Paramètres -> Tarifs des Permis)
const GPS_TOLERANCE_STORAGE_KEY = 'scodi_declaration_gps_max_age_min';
const GPS_APPROX_ACCURACY_M = 50;
const GPS_APPROX_AGE_MS = 30 * 1000;

function readCachedGpsMaxAgeMinutes(): number {
  try {
    const raw = localStorage.getItem(GPS_TOLERANCE_STORAGE_KEY);
    const num = Math.round(Number(raw));
    if (Number.isFinite(num) && num >= 1 && num <= 60) return num;
  } catch {
    // ignore
  }
  return DEFAULT_GPS_MAX_AGE_MINUTES;
}

const EMPTY_ARRAY: any[] = [];
const EMPTY_OBJ: Record<string, any> = {};

function HunterMiniAvatar({ hunterId, name }: { hunterId?: number | null; name: string }) {
  const defaultAvatar = (
    <span className="h-8 w-8 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
      <HuntersIcon className="h-4 w-4 text-amber-600" />
    </span>
  );
  if (!hunterId) return defaultAvatar;
  return (
    <span className="h-8 w-8 rounded-full overflow-hidden border border-slate-200 bg-amber-50 flex items-center justify-center shrink-0">
      <AuthenticatedImage
        src={`/api/attachments/${hunterId}/hunter_photo?inline=1`}
        alt={name}
        className="h-full w-full object-cover"
        fallback={<HuntersIcon className="h-4 w-4 text-amber-600" />}
      />
    </span>
  );
}

export default function HuntingReports() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isGuide = user?.role === 'hunting-guide' || user?.role === 'guide';
  const [, setLocation] = useLocation();
  const [selectedHunterId, setSelectedHunterId] = useState<number | null>(null);
  const carnetOffline = useCarnetOffline();

  // Durée dynamique silencieuse de maintien du dernier point GPS connu (défaut 2 min, réglable dans Paramètres)
  const { data: gpsToleranceSetting } = useQuery<{ maxAgeMinutes: number }>({
    queryKey: ['/api/settings/declaration-gps-tolerance'],
    queryFn: async () => {
      try {
        const resp: any = await apiRequest('GET', '/api/settings/declaration-gps-tolerance');
        const val = Math.round(Number(resp?.maxAgeMinutes ?? resp?.data?.maxAgeMinutes));
        if (Number.isFinite(val) && val >= 1 && val <= 60) {
          try {
            localStorage.setItem(GPS_TOLERANCE_STORAGE_KEY, String(val));
          } catch {}
          return { maxAgeMinutes: val };
        }
      } catch {
        // Hors ligne : repli silencieux sur la dernière valeur enregistrée localement (défaut 2 min)
      }
      return { maxAgeMinutes: readCachedGpsMaxAgeMinutes() };
    },
    enabled: !!user,
    staleTime: 5 * 60 * 1000,
    initialData: () => ({ maxAgeMinutes: readCachedGpsMaxAgeMinutes() }),
  });
  const gpsMaxAgeMs =
    Math.max(1, Math.min(60, Number(gpsToleranceSetting?.maxAgeMinutes) || DEFAULT_GPS_MAX_AGE_MINUTES)) *
    60 *
    1000;

  // Actualiser immédiatement permis, associations chasseurs et quotas/activités en temps réel
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onSynced = () => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hunting-activities'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/taxes/by-permit'] });
      void queryClient.invalidateQueries({ queryKey: ['hunter-permits'] });
      void queryClient.invalidateQueries({ queryKey: ['/guides'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/guides'] });
      void queryClient.invalidateQueries({ queryKey: ['/permits/by-hunters'] });
      void carnetOffline.refreshCarnet(true);
    };
    window.addEventListener('carnet-synced-item', onSynced);
    window.addEventListener('carnet-socket-updated', onSynced);
    window.addEventListener('online', onSynced);
    window.addEventListener('scodi:manual-refresh', onSynced);
    return () => {
      window.removeEventListener('carnet-synced-item', onSynced);
      window.removeEventListener('carnet-socket-updated', onSynced);
      window.removeEventListener('online', onSynced);
      window.removeEventListener('scodi:manual-refresh', onSynced);
    };
  }, [queryClient, carnetOffline.refreshCarnet]);

  // Vérifier si le chasseur a des permis actifs (snapshot local immédiat hors-ligne + rafraîchissement direct en ligne)
  const {
    data: queryHunterPermits,
    isLoading: permitsQueryLoading,
    isFetched: hunterPermitsFetched,
    isError: hunterPermitsError,
  } = useQuery<UserPermit[]>({
    queryKey: ['hunter-permits'],
    queryFn: async () => {
      if (user?.role !== 'hunter') return [];
      const response = await apiRequest('GET', '/api/permits/hunter/my-permits');
      const permits = Array.isArray(response) ? response : (response as any)?.data || [];
      return permits;
    },
    enabled: user?.role === 'hunter',
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
  const isBrowserOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  const hunterPermits =
    Array.isArray(queryHunterPermits) && (queryHunterPermits.length > 0 || (hunterPermitsFetched && !hunterPermitsError && isBrowserOnline))
      ? queryHunterPermits
      : carnetOffline.snapshot?.role === 'hunter'
      ? (carnetOffline.snapshot?.permits as UserPermit[]) || EMPTY_ARRAY
      : EMPTY_ARRAY;
  const permitsLoading = permitsQueryLoading && hunterPermits.length === 0;

  // Activités consolidées (déclarations+validées) du chasseur connecté - fusionnées avec l'outbox locale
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
    sex: 'Inconnu' as 'Mâle' | 'Femelle' | 'Inconnu',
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
  const gpsRecoverTimerRef = useRef<number | null>(null);
  const [geolocationStatus, setGeolocationStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [gpsPermissionDenied, setGpsPermissionDenied] = useState(false);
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

  const isWaterfowlCategory = useCallback((catOrGroup?: string | null): boolean => {
    const norm = String(catOrGroup || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
    return (norm.includes('gibier') && norm.includes('eau')) || norm === 'gibier-eau' || norm.includes('oiseau');
  }, []);

  const renderSpeciesPlaceholderIcon = useCallback((catOrGroup?: string | null, isLoadingPlaceholder = false) => {
    if (isWaterfowlCategory(catOrGroup)) {
      return (
        <Bird
          className={`w-7 h-7 sm:w-8 sm:h-8 text-amber-700/80 ${isLoadingPlaceholder ? 'animate-pulse' : ''}`}
          strokeWidth={1.75}
        />
      );
    }
    return (
      <span className={`text-2xl sm:text-3xl leading-none ${isLoadingPlaceholder ? 'animate-pulse opacity-80' : ''}`}>
        🦌
      </span>
    );
  }, [isWaterfowlCategory]);

  // Chargement unique & caché des espèces chassables en mode léger (fallback immédiat snapshot local)
  const { data: querySpecies = EMPTY_ARRAY, isLoading: loadingSpeciesQuery } = useQuery<Species[]>({
    queryKey: ['/api/settings/species/huntable', 'lite'],
    queryFn: async () => {
      const resp = await apiRequest<{ ok: boolean; data: DBSpecies[] }>('GET', '/api/settings/species/huntable?includePhotos=false');
      if (!resp.ok || !resp.data) return [];
      const serverResponse = resp.data as any;
      const speciesData: DBSpecies[] = Array.isArray(serverResponse) ? serverResponse : (serverResponse?.data || []);
      return speciesData.map((sp: DBSpecies) => {
        const mappedCat = mapGroupeToCategory(sp.groupe);
        return {
          id: sp.id,
          name: sp.nom,
          scientificName: sp.nom_scientifique,
          category: mappedCat,
          groupe: sp.groupe,
          emoji: isWaterfowlCategory(sp.groupe || mappedCat) ? '🦆' : '🦌',
          image: resolveSpeciesImage(sp),
          taxable: sp.taxable,
          chassable: sp.chassable,
        };
      });
    },
    staleTime: 0,
    gcTime: 30 * 60_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
  });
  const availableSpecies = useMemo<Species[]>(() => {
    if (Array.isArray(querySpecies) && querySpecies.length > 0) return querySpecies;
    const rawCached = carnetOffline.snapshot?.species || [];
    return rawCached.map((sp: DBSpecies) => {
      const mappedCat = mapGroupeToCategory(sp.groupe);
      return {
        id: sp.id,
        name: sp.nom,
        scientificName: sp.nom_scientifique,
        category: mappedCat,
        groupe: sp.groupe,
        emoji: isWaterfowlCategory(sp.groupe || mappedCat) ? '🦆' : '🦌',
        image: resolveSpeciesImage(sp),
        taxable: sp.taxable,
        chassable: sp.chassable,
      };
    });
  }, [querySpecies, carnetOffline.snapshot?.species, resolveSpeciesImage, isWaterfowlCategory]);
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
  // Caméra plein écran (capture directe anti-fraude galerie)
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [hasCaptured, setHasCaptured] = useState(false);
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  // Affichage conditionnel des champs texte pour espèce non listée (un seul interrupteur)
  const [showCustomName, setShowCustomName] = useState(false);

  // Espèces épinglées au carnet avec photo caméra (liste par défaut personnalisée propre au chasseur)
  const [pinnedCameraList, setPinnedCameraList] = useState<PinnedCameraSpecies[]>(() =>
    loadPinnedCameraSpeciesSync(user?.id)
  );
  const [pinOnConfirm, setPinOnConfirm] = useState(false);
  const [activePinnedEntry, setActivePinnedEntry] = useState<PinnedCameraSpecies | null>(null);
  const [unpinTarget, setUnpinTarget] = useState<PinnedCameraSpecies | null>(null);

  // Politique administrative du Carnet : affichage des espèces par défaut par catégorie + mode photo
  const [cachedSpeciesPolicy, setCachedSpeciesPolicy] = useState<CarnetSpeciesPolicy>(() =>
    loadCachedCarnetSpeciesPolicySync()
  );

  useEffect(() => {
    let cancelled = false;
    if (!isCapacitorNative()) return;
    Preferences.get({ key: CARNET_SPECIES_POLICY_STORAGE_KEY })
      .then(({ value }) => {
        if (!cancelled && value) {
          setCachedSpeciesPolicy(sanitizeCarnetSpeciesPolicyClient(value));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const { data: serverCarnetSpeciesPolicy } = useQuery<CarnetSpeciesPolicy>({
    queryKey: ['/api/settings/carnet-species-policy'],
    queryFn: async () => {
      const resp = await apiRequest<CarnetSpeciesPolicy>('GET', '/api/settings/carnet-species-policy');
      if (!resp.ok || !resp.data) return cachedSpeciesPolicy;
      const normalized = sanitizeCarnetSpeciesPolicyClient(resp.data);
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(CARNET_SPECIES_POLICY_STORAGE_KEY, JSON.stringify(normalized));
        }
      } catch {}
      if (isCapacitorNative()) {
        void Preferences.set({
          key: CARNET_SPECIES_POLICY_STORAGE_KEY,
          value: JSON.stringify(normalized),
        }).catch(() => {});
      }
      setCachedSpeciesPolicy(normalized);
      return normalized;
    },
    staleTime: 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  });

  const carnetSpeciesPolicy: CarnetSpeciesPolicy = serverCarnetSpeciesPolicy ?? cachedSpeciesPolicy;

  useEffect(() => {
    let cancelled = false;
    setPinnedCameraList(loadPinnedCameraSpeciesSync(user?.id));
    loadPinnedCameraSpeciesAsync(user?.id)
      .then((list) => {
        if (!cancelled) setPinnedCameraList(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const handleConfirmUnpin = useCallback(() => {
    if (!unpinTarget) return;
    const target = unpinTarget;
    setUnpinTarget(null);
    setPinnedCameraList((prev) => {
      const next = prev.filter((p) => p.pinId !== target.pinId);
      void persistPinnedCameraSpecies(user?.id, next);
      return next;
    });
    void hapticSaveLight();
    toast({
      title: 'Espèce détachée du carnet',
      description: `${target.name} a été retirée de votre liste personnalisée.`,
    });
  }, [unpinTarget, user?.id, toast]);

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

  const handleFullscreenCapture = useCallback(
    (compressed: CompressedPhotoResult) => {
      setPhotoFile(compressed.file);
      setHasCaptured(true);
      setPreviewObjectUrl(compressed.previewUrl);
      setIsCameraOpen(false);
    },
    [setPreviewObjectUrl]
  );

  const handleCloseCamera = useCallback(() => {
    setIsCameraOpen(false);
  }, []);

  const retakePhoto = useCallback(() => {
    setHasCaptured(false);
    setPhotoFile(null);
    setPreviewObjectUrl(null);
    setActivePinnedEntry(null);
    setIsCameraOpen(true);
  }, [setPreviewObjectUrl]);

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
  const {
    data: queryAssociatedHunters,
    isLoading: loadingAssociatedQuery,
    isFetched: associatedFetched,
    isError: associatedError,
  } = useQuery<Assoc[]>({
    queryKey: ['/guides', guideInfo?.id, 'hunters'],
    queryFn: async () => {
      const res: any = await apiRequest('GET', `/api/guides/${guideInfo?.id}/hunters`);
      return Array.isArray(res) ? res : (res?.data ?? []);
    },
    enabled: isGuide && !!guideInfo?.id,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
  const associatedHunters =
    Array.isArray(queryAssociatedHunters) && (queryAssociatedHunters.length > 0 || (associatedFetched && !associatedError && isBrowserOnline))
      ? queryAssociatedHunters
      : ((carnetOffline.snapshot?.associatedHunters as Assoc[]) || EMPTY_ARRAY);
  const loadingAssociatedHunters = loadingAssociatedQuery && associatedHunters.length === 0;

  const associatedHunterIdsKey = associatedHunters.map((a) => a.hunterId).sort((a, b) => a - b).join(',');

  const {
    data: queryPermitsByHunter,
    isLoading: loadingGuidePermitsQuery,
    isFetched: guidePermitsFetched,
    isError: guidePermitsError,
  } = useQuery<Record<number, UserPermit[]>>({
    queryKey: ['/permits/by-hunters', associatedHunterIdsKey],
    enabled: isGuide && associatedHunters.length > 0,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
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
    queryPermitsByHunter && (Object.keys(queryPermitsByHunter).length > 0 || (guidePermitsFetched && !guidePermitsError && isBrowserOnline))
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

  const designSourcePermits = useMemo(() => {
    if (activePermits.length > 0) return activePermits;
    return Array.isArray(hunterPermits) ? hunterPermits : [];
  }, [activePermits, hunterPermits]);

  const carnetDesign = useResolvedCarnetDesign({
    userId: user?.id ?? null,
    isGuide,
    permitCategoryKeys: designSourcePermits.flatMap((p: any) => [p?.categoryId, p?.type]),
    permitGenres: [
      (user as any)?.category,
      (user as any)?.hunterCategory,
      ...designSourcePermits.flatMap((p: any) => [p?.categoryId, p?.type]),
    ],
  });
  const carnetCoverPatternCss = getCarnetCoverPatternCss(carnetDesign.coverPattern);
  const carnetVisibleSections = useMemo(
    () => carnetDesign.sections.filter((s) => s.visible),
    [carnetDesign.sections]
  );

  // Rafraîchir les associations et permis dès l'ouverture du formulaire (si en ligne)
  useEffect(() => {
    if (!showForm || !isBrowserOnline) return;
    if (isGuide) {
      void queryClient.invalidateQueries({ queryKey: ['/guides'] });
      void queryClient.invalidateQueries({ queryKey: ['/permits/by-hunters'] });
    } else {
      void queryClient.invalidateQueries({ queryKey: ['hunter-permits'] });
    }
  }, [showForm, isGuide, isBrowserOnline, queryClient]);

  useEffect(() => {
    if (isGuide) {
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
      return;
    }

    // Cas Chasseur : sélectionner automatiquement le permis actif dès son émission / disponibilité
    if (activePermits.length === 0) {
      if (formData.permitNumber) {
        setFormData(prev => ({ ...prev, permitNumber: '' }));
      }
      return;
    }
    const stillValid = activePermits.some(p => p.permitNumber === formData.permitNumber);
    if (!stillValid) {
      setFormData(prev => ({ ...prev, permitNumber: activePermits[0].permitNumber }));
    }
  }, [isGuide, selectedHunterId, permitsByHunter, activePermits]);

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
      hapticSaveLight();

      toast({
        title: `Prélèvement enregistré (${durationMs} ms)`,
        description:
          typeof navigator !== 'undefined' && !navigator.onLine
            ? `En attente dans « Mes Prélèvements » (vous pouvez continuer à déclarer ici).`
            : 'Synchronisation en arrière-plan - vous pouvez continuer à déclarer ici.',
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

  const recordPosition = useCallback((position: {
    coords: { latitude: number; longitude: number; accuracy?: number | null };
    timestamp?: number | null;
  }): GpsFix => {
    const lat = position.coords.latitude;
    const lon = position.coords.longitude;
    const accuracy =
      typeof position.coords.accuracy === 'number' && Number.isFinite(position.coords.accuracy)
        ? Math.round(position.coords.accuracy)
        : null;
    const capturedAt =
      typeof position.timestamp === 'number' && Number.isFinite(position.timestamp) && position.timestamp > 0
        ? position.timestamp
        : Date.now();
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
    setGpsPermissionDenied(false);
    setGeolocationStatus('success');
    return fix;
  }, []);

  const stopGpsWatch = useCallback(() => {
    const current = gpsWatchIdRef.current;
    gpsWatchIdRef.current = null;
    if (current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        navigator.geolocation.clearWatch(current);
      } catch {}
    }
  }, []);

  // Utilise exclusivement navigator.geolocation (pont WebView Chromium natif Capacitor) :
  // - Évite les crashs natifs Kotlin/IONGLOCController d'Android 16 sur @capacitor/geolocation v8
  // - Déclenche automatiquement la demande d'autorisation système Android via BridgeWebChromeClient
  // - Redémarre proprement le watchId (clearWatch + watchPosition) pour récupérer le GPS sans quitter l'APK
  const startGpsWatch = useCallback(() => {
    stopGpsWatch();
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    try {
      const watchId = navigator.geolocation.watchPosition(
        (pos) => {
          recordPosition(pos);
        },
        (err) => {
          if (err?.code === 1) {
            setGpsPermissionDenied(true);
            setGeolocationStatus('error');
          }
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
      );
      gpsWatchIdRef.current = watchId;
    } catch {}
  }, [recordPosition, stopGpsWatch]);

  const acquireLiveGpsPosition = useCallback(
    async (opts: { forceFresh: boolean }) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        throw new Error('UNSUPPORTED');
      }
      const maxAge = opts.forceFresh ? 0 : gpsMaxAgeMs;
      const isPermDeniedError = (err: any): boolean => {
        if (err?.code === 1) return true;
        const msg = String(err?.message || '').toLowerCase();
        return msg.includes('denied') || msg.includes('permission') || msg.includes('refus');
      };

      const webGetCurrent = (enableHighAccuracy: boolean, timeout: number) =>
        new Promise<GeolocationPosition>((resolve, reject) => {
          try {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy,
              timeout,
              maximumAge: maxAge,
            });
          } catch (syncErr) {
            reject(syncErr);
          }
        });

      try {
        return await webGetCurrent(true, opts.forceFresh ? 6000 : 4000);
      } catch (highAccErr: any) {
        if (isPermDeniedError(highAccErr)) throw highAccErr;
        return await webGetCurrent(false, 6000);
      }
    },
    [gpsMaxAgeMs]
  );

  // Pré-chauffage GPS non bloquant dès l'ouverture du formulaire de prélèvement
  useEffect(() => {
    if (!showForm) return;
    startGpsWatch();
    return () => {
      stopGpsWatch();
    };
  }, [showForm, startGpsWatch, stopGpsWatch]);

  const getDialogGeolocation = useCallback(async (silent: boolean = false) => {
    const forceFresh = !silent;

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeolocationStatus('error');
      if (!silent) toast({ title: 'Géolocalisation non supportée', variant: 'destructive' });
      return;
    }

    // Sur actualisation manuelle : redémarrer le flux GPS et forcer un point neuf (maximumAge: 0)
    if (forceFresh) {
      setGeolocationStatus('loading');
      startGpsWatch();
    } else {
      // Si un point récent (<= durée configurée) existe déjà, l'afficher immédiatement sans bloquer
      const cached = lastKnownGpsRef.current;
      if (cached && Date.now() - cached.capturedAt <= gpsMaxAgeMs) {
        const ageMs = Date.now() - cached.capturedAt;
        const updatedFix: GpsFix = {
          ...cached,
          approximate: (cached.accuracy !== null && cached.accuracy > GPS_APPROX_ACCURACY_M) || ageMs > GPS_APPROX_AGE_MS,
        };
        setGpsFix(updatedFix);
        setDialogGpsCoords(updatedFix.coords);
        setGeolocationStatus('success');
      } else {
        if (cached) {
          lastKnownGpsRef.current = null;
          setGpsFix(null);
          setDialogGpsCoords(null);
        }
        setGeolocationStatus('loading');
      }
    }

    try {
      const position = await acquireLiveGpsPosition({ forceFresh });
      recordPosition(position);
      if (!silent) toast({ title: 'Position GPS capturée' });
    } catch (geoError: any) {
      const isPermDenied =
        geoError?.code === 1 ||
        /denied|permission|refus/i.test(String(geoError?.message || ''));
      if (isPermDenied) {
        setGpsPermissionDenied(true);
      }
      const cachedFix = lastKnownGpsRef.current;
      const stillValid =
        !isPermDenied &&
        cachedFix !== null &&
        Date.now() - cachedFix.capturedAt <= gpsMaxAgeMs;
      if (stillValid && cachedFix) {
        setGpsFix(cachedFix);
        setDialogGpsCoords(cachedFix.coords);
        setGeolocationStatus('success');
      } else {
        lastKnownGpsRef.current = null;
        setGpsFix(null);
        setDialogGpsCoords(null);
        setGeolocationStatus('error');
        if (!silent) {
          hapticScanError();
          toast({
            title: isPermDenied ? 'Autorisation GPS requise' : 'Position GPS indisponible',
            description: isPermDenied
              ? "Autorisez l'accès à la localisation pour enregistrer vos prélèvements."
              : "Activez la localisation sur votre téléphone puis réessayez.",
            variant: 'destructive',
          });
        }
      }
    }
  }, [acquireLiveGpsPosition, recordPosition, startGpsWatch, toast, gpsMaxAgeMs]);

  // Reprise GPS automatique au retour sur l'application (avec délai anti-concurrence 450 ms)
  useEffect(() => {
    if (!showForm) return;
    const scheduleRecover = () => {
      if (gpsRecoverTimerRef.current !== null) {
        window.clearTimeout(gpsRecoverTimerRef.current);
      }
      gpsRecoverTimerRef.current = window.setTimeout(() => {
        gpsRecoverTimerRef.current = null;
        startGpsWatch();
        const cached = lastKnownGpsRef.current;
        const hasValidCache = cached !== null && Date.now() - cached.capturedAt <= gpsMaxAgeMs;
        if (!hasValidCache) {
          void getDialogGeolocation(true);
        }
      }, 450);
    };

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        scheduleRecover();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    let appStateHandle: { remove: () => Promise<void> } | null = null;
    if (isCapacitorNative()) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          scheduleRecover();
        }
      }).then((h) => {
        appStateHandle = h;
      }).catch(() => {});
    }

    return () => {
      if (gpsRecoverTimerRef.current !== null) {
        window.clearTimeout(gpsRecoverTimerRef.current);
        gpsRecoverTimerRef.current = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      if (appStateHandle) {
        void appStateHandle.remove().catch(() => {});
      }
    };
  }, [showForm, startGpsWatch, getDialogGeolocation, gpsMaxAgeMs]);

  const handleSpeciesSelect = (species: Species) => {
    setIsCustomSpecies(false);
    setSelectedSpecies(species);
    setHasCaptured(false);
    setPhotoFile(null);
    setPreviewObjectUrl(null);
    setIsCameraOpen(false);
    setQuantityInput('1');
    setFormData((prev) => ({ ...prev, quantity: 1, sex: 'Inconnu' }));
    getDialogGeolocation(true);
  };

  const handleSelectPinnedCameraSpecies = (pin: PinnedCameraSpecies) => {
    if (pin.speciesId !== 'custom') {
      const matched = availableSpecies.find((s) => String(s.id) === String(pin.speciesId));
      if (matched) {
        const isChassable = (matched as any).chassable !== false;
        const isTaxable = (matched as any).taxable !== false;
        const remaining = remainingBySpeciesId[matched.id] ?? undefined;
        if (!isChassable) {
          toast({ title: "Espèce non chassable", description: "Cette espèce n'est pas autorisée à la chasse.", variant: 'destructive' });
          return;
        }
        if (isTaxable && !paidBySpeciesId[matched.id]) {
          toast({ title: "Taxe non payée", description: "Vous n'avez pas payé la taxe d'abattage pour cette espèce avec ce permis.", variant: 'destructive' });
          return;
        }
        if (isTaxable && paidBySpeciesId[matched.id] && remaining !== undefined && remaining <= 0) {
          toast({ title: "Taxes épuisées", description: "Le quota de cette espèce pour ce permis est épuisé.", variant: 'destructive' });
          return;
        }
        setIsCustomSpecies(false);
        setSelectedSpecies(matched);
      } else {
        setIsCustomSpecies(true);
        setSelectedSpecies({
          id: 'custom',
          name: pin.name,
          scientificName: pin.scientificName,
          category: pin.category,
          emoji: '🦌',
        });
        setCustomSpeciesName(pin.name);
        setCustomScientificName(pin.scientificName || '');
      }
    } else {
      setIsCustomSpecies(true);
      setSelectedSpecies({
        id: 'custom',
        name: pin.name,
        scientificName: pin.scientificName,
        category: pin.category,
        emoji: '🦌',
      });
      setCustomSpeciesName(pin.name);
      setCustomScientificName(pin.scientificName || '');
      setShowCustomName(false);
    }

    const file = dataUrlToFile(pin.photoDataUrl, pin.photoName || 'espece-epinglee.webp', pin.photoMime || 'image/webp');
    setActivePinnedEntry(pin);
    setPinOnConfirm(false);
    setPhotoFile(file);
    setHasCaptured(true);
    setPreviewObjectUrl(pin.photoDataUrl);
    setQuantityInput('1');
    setFormData((prev) => ({ ...prev, quantity: 1, sex: 'Inconnu' }));
    setIsCameraOpen(false);
    getDialogGeolocation(true);
  };

  const handleConfirmSpecies = async (sex: 'Mâle' | 'Femelle' | 'Inconnu') => {
    if (isCameraOpen && !hasCaptured) {
      toast({
        title: 'Capture photo en attente',
        description: 'Prenez la photo ou fermez la caméra avant de confirmer.',
        variant: 'destructive',
      });
      return;
    }

    // Validation silencieuse en arrière-plan : réutiliser un point dans la fenêtre dynamique configurée,
    // sinon exiger un nouveau point GPS sans message intrusif ni compte à rebours.
    let activeFix: GpsFix | null = gpsFix || lastKnownGpsRef.current;
    const isFreshEnough = activeFix && Date.now() - activeFix.capturedAt <= gpsMaxAgeMs;

    if (!isFreshEnough) {
      setGeolocationStatus('loading');
      try {
        const position = await acquireLiveGpsPosition({ forceFresh: true });
        activeFix = recordPosition(position);
      } catch (geoErr: any) {
        const isPermDenied =
          geoErr?.code === 1 ||
          /denied|permission|refus/i.test(String(geoErr?.message || ''));
        const fallback = lastKnownGpsRef.current;
        const canUseFallback =
          !isPermDenied &&
          fallback !== null &&
          Date.now() - fallback.capturedAt <= gpsMaxAgeMs;
        if (canUseFallback && fallback) {
          activeFix = { ...fallback, approximate: true };
          setGpsFix(activeFix);
          setDialogGpsCoords(activeFix.coords);
          setGeolocationStatus('success');
        } else {
          lastKnownGpsRef.current = null;
          activeFix = null;
          setGpsFix(null);
          setDialogGpsCoords(null);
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

    const freshCoords = activeFix?.coords || null;
    if (!freshCoords) {
      toast({ title: 'GPS requis', description: 'Autorisez la géolocalisation', variant: 'destructive' });
      return;
    }

    // Garde-fou anti-falsification d'horloge (recul date/heure téléphone ou écart GPS/serveur)
    const clockCheck = checkDeviceClockIntegrity(activeFix?.capturedAt ?? null);
    if (!clockCheck.ok) {
      hapticScanError();
      toast({
        title: "Horodatage de l'appareil incorrect",
        description:
          clockCheck.userMessage ||
          "Date et heure de votre appareil incorrectes. Veuillez activer la date et l'heure automatiques dans les paramètres de votre téléphone, puis réessayer.",
        variant: 'destructive',
      });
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
        if (carnetSpeciesPolicy.photoMode === 'camera_only' && !activePinnedEntry && !photoFile) {
          toast({
            title: 'Photo caméra obligatoire',
            description: 'Prenez une photo avec la caméra pour valider cette déclaration.',
            variant: 'destructive',
          });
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

      // Si le chasseur a activé « Épingler au carnet » avec sa photo caméra, sauvegarder dans sa liste personnalisée
      if (pinOnConfirm && photoFile) {
        try {
          const compact = await compressFileForPinnedSpecies(photoFile);
          if (compact.dataUrl) {
            const cat = (selectedSpecies?.category || selectedCategory) as 'water' | 'small' | 'large';
            const resolvedPinName = isCustomSpecies
              ? (customSpeciesName?.trim() || `Espèce épinglée #${pinnedCameraList.length + 1}`)
              : (selectedSpecies?.name || 'Espèce épinglée');
            const resolvedPinSci = isCustomSpecies
              ? customScientificName?.trim() || undefined
              : selectedSpecies?.scientificName;
            const { next, limitHit } = upsertPinnedEntry(pinnedCameraList, {
              pinId: activePinnedEntry?.pinId,
              speciesId: isCustomSpecies ? 'custom' : String(selectedSpecies?.id || 'custom'),
              name: resolvedPinName,
              scientificName: resolvedPinSci,
              category: cat,
              photoDataUrl: compact.dataUrl,
              photoMime: compact.mime,
              photoName: compact.name,
            });
            if (limitHit) {
              toast({
                title: 'Limite atteinte (12 espèces épinglées)',
                description: 'Détachez une espèce épinglée avant d\'en ajouter une nouvelle.',
              });
            } else {
              setPinnedCameraList(next);
              await persistPinnedCameraSpecies(user?.id, next);
              toast({
                title: 'Espèce épinglée au carnet',
                description: `${resolvedPinName} apparaît désormais dans votre liste personnalisée avec sa photo.`,
              });
            }
          }
        } catch {}
      }

      // Nettoyage et fermeture uniquement de la modale d'espèce pour enchaîner sans quitter la déclaration
      setSelectedSpecies(null);
      setIsCustomSpecies(false);
      setShowCustomName(false);
      setCustomSpeciesName('');
      setCustomScientificName('');
      setPinOnConfirm(false);
      setActivePinnedEntry(null);
      setQuantityInput('1');
      setFormData((prev) => ({ ...prev, quantity: 1, sex: 'Inconnu' }));
      setPhotoFile(null);
      setPreviewObjectUrl(null);
      setHasCaptured(false);
      setIsCameraOpen(false);
    } catch {
      // L'erreur est déjà notifiée dans onError - on conserve la photo et la saisie pour réessayer
    }
  };

  return (
    <div className="h-full w-full bg-stone-100 flex flex-col overflow-hidden">
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="container mx-auto max-w-4xl px-2 sm:px-4 pt-1.5 pb-2 sm:py-3 flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="mb-2 shrink-0">
          <Tabs value="carnet" onValueChange={(v) => { if (v === 'activites') setLocation('/hunting-activities'); }} className="w-full">
            <TabsList
              className="grid grid-cols-2 border border-white/15 rounded-lg w-full p-1 shadow-md"
              style={{ backgroundColor: carnetDesign.tabsBg }}
            >
              <TabsTrigger
                value="carnet"
                onClick={() => {
                  if (showForm) setShowForm(false);
                }}
                className="flex items-center justify-center gap-2 font-serif transition-all"
                style={{
                  backgroundColor: carnetDesign.tabsActiveBg,
                  color: carnetDesign.tabsActiveText,
                }}
              >
                Carnet de Chasse
              </TabsTrigger>
              <TabsTrigger
                value="activites"
                className="flex items-center justify-center gap-2 font-serif transition-all"
                style={{ color: carnetDesign.titleColor }}
              >
                <FileText className="h-4 w-4" />
                <span>
                  Mes Activités{carnetOffline.pendingCount > 0 ? ` (${carnetOffline.pendingCount})` : ''}
                </span>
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
            {/* Carnet unifié en un seul bloc continu calé au contenu (borné au viewport) */}
            <div
              className="w-full max-w-4xl mx-auto rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-full min-h-0"
              style={{ backgroundColor: carnetDesign.innerPageBg }}
            >
              {/* Couverture */}
              <div
                className="p-3 sm:p-5 relative overflow-hidden flex flex-col justify-center items-center font-serif text-white shrink-0"
                style={{
                  background: `linear-gradient(135deg, ${carnetDesign.coverFrom}, ${carnetDesign.coverTo})`,
                }}
              >
                {carnetCoverPatternCss && (
                  <div
                    className="absolute inset-0 pointer-events-none"
                    style={{
                      backgroundImage: carnetCoverPatternCss,
                      backgroundSize: carnetDesign.coverPattern === 'dots' ? '14px 14px' : undefined,
                    }}
                  />
                )}
                <div
                  className="absolute left-0 top-0 bottom-0 w-4 sm:w-8 shadow-inner"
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
                <div className="ml-6 sm:ml-12 relative z-10 text-center w-full px-2">
                  <h1
                    className="text-xl sm:text-3xl md:text-4xl font-bold mb-2 font-serif"
                    style={{
                      color: carnetDesign.titleColor,
                      textShadow: '2px 2px 4px rgba(0, 0, 0, 0.25)',
                    }}
                  >
                    {carnetDesign.titleText || 'CARNET DE CHASSE'}
                  </h1>
                  {carnetDesign.categoryBadgeLabel && (
                    <div className="mb-2">
                      <span
                        className="inline-block px-3 py-0.5 rounded-full text-xs font-sans font-semibold border border-white/25 bg-black/20"
                        style={{ color: carnetDesign.titleColor }}
                      >
                        {carnetDesign.categoryBadgeLabel}
                      </span>
                    </div>
                  )}
                  <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 mx-auto mb-3 sm:mb-6 bg-white/95 rounded-full flex items-center justify-center shadow-lg overflow-hidden">
                    <img
                      src={carnetDesign.logoDataUrl || '/images/logo_carnet.jpg'}
                      alt="Logo carnet"
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                  <div
                    className="text-sm sm:text-base md:text-lg font-serif mb-3 sm:mb-6"
                    style={{ color: carnetDesign.subtitleColor }}
                  >
                    <p>
                      {isGuide ? 'Guide de Chasse' : 'Chasseur'}:{' '}
                      <span className="font-bold" style={{ color: carnetDesign.titleColor }}>
                        {user ? `${user.firstName} ${user.lastName}` : 'Non identifié'}
                      </span>
                    </p>
                  </div>
                  {(hasActivePermits || user?.role === 'hunting-guide') && (
                    <Button
                      onClick={() => setShowForm(true)}
                      style={{
                        backgroundColor: carnetDesign.buttonBg,
                        color: carnetDesign.buttonTextColor,
                      }}
                      className="font-bold py-2 px-4 sm:py-3 sm:px-8 md:py-4 md:px-10 text-sm sm:text-base md:text-lg rounded-lg shadow-lg transform transition-all duration-200 hover:scale-105 hover:brightness-110 inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <Crosshair className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
                      {carnetDesign.buttonLabel || 'Nouveau prélèvement'}
                    </Button>
                  )}
                </div>
              </div>

              {/* Page intérieure collée en continuité */}
              <div
                className="p-2 sm:p-4 md:p-6 relative min-h-0 overflow-hidden flex flex-col border-t border-black/10"
                style={{ backgroundColor: carnetDesign.innerPageBg }}
              >
                <div
                  className="absolute left-0 top-0 bottom-0 w-4 sm:w-8 shadow-inner"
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
                <div className="ml-5 sm:ml-10 md:ml-12 min-h-0 overflow-y-auto subtle-scrollbar pr-1 space-y-3">
                  <div className="bg-white p-3 sm:p-4 md:p-6 rounded-lg shadow-md">
                    <h2
                      className="text-base sm:text-lg md:text-xl font-bold mb-3 sm:mb-4"
                      style={{ color: carnetDesign.infoCardTitleColor }}
                    >
                      {carnetDesign.infoCardTitle || 'Informations importantes'}
                    </h2>
                    <div className="space-y-3 sm:space-y-4">
                      {carnetVisibleSections.map((sec) => {
                        const colors = getCarnetSectionColors(sec);
                        const lines = sec.content
                          .split('\n')
                          .map((l) => l.trim())
                          .filter(Boolean);
                        return (
                          <div
                            key={sec.id}
                            className="p-2 sm:p-3 md:p-4 border-l-4 rounded"
                            style={{
                              backgroundColor: colors.bg,
                              borderLeftColor: colors.border,
                            }}
                          >
                            <h3
                              className="text-sm sm:text-base font-semibold"
                              style={{ color: colors.title }}
                            >
                              {sec.title}
                            </h3>
                            {sec.type === 'list' ? (
                              <ul
                                className="list-disc pl-4 sm:pl-5 text-xs sm:text-sm space-y-1 mt-1"
                                style={{ color: colors.text }}
                              >
                                {lines.map((line, i) => (
                                  <li key={i}>{line}</li>
                                ))}
                              </ul>
                            ) : (
                              <div
                                className="text-xs sm:text-sm mt-1 whitespace-pre-line break-words space-y-1"
                                style={{ color: colors.text }}
                              >
                                {sec.content}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-emerald-50/70 rounded-lg shadow-xl p-3 sm:p-4 md:p-8 relative flex-1 flex flex-col min-h-0">
            <CitesMobileScrollArea
              itemCount={availableSpecies.length}
              endLabel="Fin de la liste des espèces"
              contentClassName="pr-1 sm:pr-2 pb-8"
              bottomFadeClassName="from-emerald-50/90 via-emerald-50/65"
            >
            <form
              onSubmit={(e) => e.preventDefault()}
              className="space-y-4 sm:space-y-6 md:space-y-8"
            >
              <Card className="rounded-2xl border border-slate-200/80 shadow-xs bg-white">
                <CardContent className="p-4 sm:p-5">
                  <div className="max-w-md space-y-4">
                    {isGuide ? (
                      <div className="space-y-1.5">
                        <Label htmlFor="hunterSelect" className="text-sm font-semibold text-slate-800">
                          Chasseur associé
                        </Label>
                        {loadingGuideInfo || loadingAssociatedHunters || loadingGuidePermits ? (
                          <div className="flex items-center gap-2 text-sm text-slate-500 py-2">
                            <Loader className="h-4 w-4 animate-spin text-amber-600" />
                            <span>Chargement...</span>
                          </div>
                        ) : eligibleHuntersSorted.length === 0 ? (
                          <p className="text-sm text-red-600">Aucun chasseur associé avec permis actif.</p>
                        ) : eligibleHuntersSorted.length === 1 ? (
                          (() => {
                            const onlyHunter = eligibleHuntersSorted[0];
                            const fullName = `${onlyHunter.hunter?.firstName || ''} ${onlyHunter.hunter?.lastName || ''}`.trim() || `Chasseur #${onlyHunter.hunterId}`;
                            return (
                              <div className="flex items-center gap-2.5 min-h-[44px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50/70">
                                <HunterMiniAvatar hunterId={onlyHunter.hunterId} name={fullName} />
                                <span className="text-sm font-medium text-slate-900 truncate">{fullName}</span>
                              </div>
                            );
                          })()
                        ) : (
                          (() => {
                            const currentHunter = eligibleHuntersSorted.find((h) => h.hunterId === selectedHunterId) || eligibleHuntersSorted[0];
                            const currentFullName = currentHunter
                              ? `${currentHunter.hunter?.firstName || ''} ${currentHunter.hunter?.lastName || ''}`.trim() || `Chasseur #${currentHunter.hunterId}`
                              : '';
                            return (
                              <Select
                                value={selectedHunterId ? String(selectedHunterId) : ''}
                                onValueChange={(v) => setSelectedHunterId(v ? parseInt(v) : null)}
                              >
                                <SelectTrigger id="hunterSelect" className="min-h-[46px] h-auto py-1.5 px-3 rounded-xl border-slate-200 bg-white">
                                  {currentHunter ? (
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <HunterMiniAvatar hunterId={currentHunter.hunterId} name={currentFullName} />
                                      <span className="text-sm font-medium text-slate-900 truncate">{currentFullName}</span>
                                    </div>
                                  ) : (
                                    <SelectValue placeholder="Sélectionner un chasseur" />
                                  )}
                                </SelectTrigger>
                                <SelectContent>
                                  {eligibleHuntersSorted.map((h) => {
                                    const fullName = `${h.hunter?.firstName || ''} ${h.hunter?.lastName || ''}`.trim() || `Chasseur #${h.hunterId}`;
                                    return (
                                      <SelectItem key={h.id} value={String(h.hunterId)}>
                                        <div className="flex items-center gap-2.5 py-0.5">
                                          <HunterMiniAvatar hunterId={h.hunterId} name={fullName} />
                                          <span className="text-sm font-medium text-slate-900">{fullName}</span>
                                        </div>
                                      </SelectItem>
                                    );
                                  })}
                                </SelectContent>
                              </Select>
                            );
                          })()
                        )}
                      </div>
                    ) : (
                      (() => {
                        const selfName = `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.username || 'Chasseur';
                        return (
                          <div className="space-y-1.5">
                            <Label className="text-sm font-semibold text-slate-800">Chasseur</Label>
                            <div className="flex items-center gap-2.5 min-h-[44px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50/70">
                              <HunterMiniAvatar hunterId={user?.hunterId ?? null} name={selfName} />
                              <span className="text-sm font-medium text-slate-900 truncate">{selfName}</span>
                            </div>
                          </div>
                        );
                      })()
                    )}

                    <div className="space-y-1.5">
                      <Label htmlFor="permitNumber" className="text-sm font-semibold text-slate-800">
                        Numéro de permis
                      </Label>
                      {permitsLoading || (isGuide && loadingGuidePermits) ? (
                        <div className="flex items-center gap-2 text-sm text-slate-500 py-2">
                          <Loader className="h-4 w-4 animate-spin text-amber-600" />
                          <span>Chargement...</span>
                        </div>
                      ) : (isGuide && !selectedHunterId) ? (
                        <p className="text-sm text-slate-500">Veuillez d&apos;abord sélectionner un chasseur.</p>
                      ) : activePermits.length === 0 ? (
                        <p className="text-sm text-red-600">Aucun permis actif.</p>
                      ) : activePermits.length === 1 ? (
                        <div className="flex items-center min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-sm font-medium text-slate-900 truncate">
                          {activePermits[0].permitNumber} - {activePermits[0].type}
                        </div>
                      ) : (
                        <Select value={formData.permitNumber} onValueChange={(value) => setFormData({ ...formData, permitNumber: value })}>
                          <SelectTrigger id="permitNumber" className="min-h-[44px] rounded-xl border-slate-200 bg-white">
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
                    ) : availableSpecies.length === 0 &&
                      pinnedCameraList.length === 0 &&
                      allowedCategories.every((c) => carnetSpeciesPolicy.showDefaultSpecies[c] !== false) ? (
                      <div className="text-center bg-amber-100 p-3 sm:p-4 md:p-6 rounded-lg">
                        <p className="text-xs sm:text-sm text-amber-800">Aucune espèce chassable disponible. Veuillez contacter l'administrateur.</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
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
                                    setActivePinnedEntry(null);
                                    setPinOnConfirm(false);
                                    setQuantityInput('1');
                                    setFormData((prev) => ({ ...prev, quantity: 1, sex: 'Inconnu' }));
                                    setSelectedSpecies({ id: 'custom', name: 'Espèce non listée', category: cat as any, emoji: '🦌' });
                                    setIsCameraOpen(true);
                                    getDialogGeolocation(true);
                                  }}
                                >
                                  <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 flex items-center justify-center rounded-md mb-1 sm:mb-2 bg-amber-50 text-xl sm:text-2xl md:text-3xl">➕</div>
                                  <CardTitle className="text-xs sm:text-sm font-semibold text-amber-900 break-words">Ajouter une espèce non listée</CardTitle>
                                </Card>

                                {/* Espèces épinglées personnalisées du chasseur (photo caméra déjà enregistrée -> choix direct + quantité) */}
                                {pinnedCameraList
                                  .filter((pin) => pin.category === cat)
                                  .map((pin) => (
                                    <Card
                                      key={pin.pinId}
                                      className="relative cursor-pointer transition-shadow duration-200 flex flex-col items-center text-center p-1.5 sm:p-2 bg-emerald-50/85 border-emerald-400 ring-1 ring-emerald-300/60 hover:shadow-lg"
                                      onClick={() => handleSelectPinnedCameraSpecies(pin)}
                                    >
                                      <span
                                        className="absolute top-1.5 left-1.5 z-10 inline-flex items-center gap-0.5 rounded-full bg-emerald-700 text-white px-1.5 py-0.5 text-[9px] font-bold shadow-2xs"
                                        title="Espèce épinglée avec votre photo caméra"
                                      >
                                        <Pin className="h-2.5 w-2.5 shrink-0" />
                                        <span>Épinglée</span>
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setUnpinTarget(pin);
                                        }}
                                        aria-label={`Détacher ${pin.name}`}
                                        title="Retirer de ma liste personnalisée"
                                        className="absolute top-1.5 right-1.5 z-10 h-5 w-5 rounded-full bg-white/90 text-slate-500 hover:text-red-600 hover:bg-red-50 border border-slate-200 flex items-center justify-center"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                      <img
                                        src={pin.photoDataUrl}
                                        alt={pin.name}
                                        className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 object-cover rounded-md mb-1 sm:mb-2 border border-emerald-300 bg-white"
                                      />
                                      <CardTitle className="text-xs sm:text-sm font-semibold text-emerald-950 break-words line-clamp-2">
                                        {pin.name}
                                      </CardTitle>
                                    </Card>
                                  ))}

                                {carnetSpeciesPolicy.showDefaultSpecies[cat as 'water' | 'small' | 'large'] !== false &&
                                  availableSpecies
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
                                      <Card key={s.id} className={`relative cursor-pointer transition-shadow duration-200 flex flex-col items-center text-center p-1.5 sm:p-2 ${disabled ? 'bg-gray-100 border-gray-200 opacity-60' : 'bg-amber-50 border-amber-200 hover:shadow-lg hover:border-amber-400'}`}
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
                                          setActivePinnedEntry(null);
                                          setPinOnConfirm(false);
                                          handleSpeciesSelect(s);
                                        }}
                                      >
                                        {s.image ? (
                                          <AuthenticatedImage
                                            src={s.image}
                                            alt={s.name}
                                            className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 object-cover rounded-md mb-1 sm:mb-2 border border-amber-200/80 bg-white"
                                            loadingFallback={
                                              <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 rounded-md mb-1 sm:mb-2 border border-amber-200/80 bg-amber-100/50 flex flex-col items-center justify-center text-amber-800">
                                                {renderSpeciesPlaceholderIcon(s.groupe || s.category, true)}
                                              </div>
                                            }
                                            fallback={
                                              <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 rounded-md mb-1 sm:mb-2 border border-amber-200/80 bg-amber-100/70 flex flex-col items-center justify-center text-amber-800">
                                                {renderSpeciesPlaceholderIcon(s.groupe || s.category, false)}
                                                <span className="text-[10px] text-amber-700 mt-1">Sans photo</span>
                                              </div>
                                            }
                                          />
                                        ) : (
                                          <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 rounded-md mb-1 sm:mb-2 border border-amber-200/80 bg-amber-100/70 flex flex-col items-center justify-center text-amber-800">
                                            {renderSpeciesPlaceholderIcon(s.groupe || s.category, false)}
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
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </form>
            </CitesMobileScrollArea>
          </div>
        )}
        {selectedSpecies && (() => {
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
            setPinOnConfirm(false);
            setActivePinnedEntry(null);
            setIsCameraOpen(false);
            setHasCaptured(false);
            setPhotoFile(null);
            setPreviewObjectUrl(null);
            setQuantityInput('1');
            setFormData((prev) => ({ ...prev, quantity: 1, sex: 'Inconnu' }));
          };
          const isCameraOnlyPolicy = carnetSpeciesPolicy.photoMode === 'camera_only';
          const isPhotoMandatory = isCustomSpecies || (isCameraOnlyPolicy && !activePinnedEntry);
          const isConfirmDisabled =
            isEnqueuing ||
            !dialogGpsCoords ||
            (isPhotoMandatory && !hasCaptured) ||
            isCameraOpen;
          const showGpsRefresh = geolocationStatus === 'error' || !dialogGpsCoords || Boolean(gpsFix?.approximate);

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
                      {activePinnedEntry
                        ? activePinnedEntry.name
                        : isCustomSpecies
                          ? 'Espèce non listée'
                          : selectedSpecies.name}
                    </h2>
                    {!isCustomSpecies && (selectedSpecies.scientificName || selectedSpecies.habitat) && (
                      <p className="text-xs text-slate-500 mt-0.5 truncate">
                        <em>{selectedSpecies.scientificName}</em>
                        {selectedSpecies.habitat ? ` · ${selectedSpecies.habitat}` : ''}
                      </p>
                    )}
                    {activePinnedEntry && (
                      <p className="text-xs text-emerald-700 font-medium mt-0.5 inline-flex items-center gap-1">
                        <Pin className="h-3 w-3 shrink-0" />
                        <span>Espèce épinglée - choisissez la quantité</span>
                      </p>
                    )}
                    {!activePinnedEntry && isPhotoMandatory && (
                      <p className="text-xs text-amber-700 font-medium mt-0.5">
                        Photo caméra obligatoire
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={closeSpeciesModal}
                      aria-label="Fermer"
                      className="h-8 w-8 rounded-full flex items-center justify-center text-slate-500 hover:bg-stone-100 hover:text-slate-800 transition-colors shrink-0"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Corps scrollable fluide */}
                <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-3 space-y-3">
                  {/* Zone Photo / Caméra unifiée */}
                  <div className="relative">
                    {hasCaptured && capturedDataUrl ? (
                      <div className="relative w-full rounded-xl overflow-hidden bg-stone-100 border-2 border-emerald-500 shadow-sm">
                        <img
                          src={capturedDataUrl}
                          alt="Photo capturée"
                          className="block w-full aspect-[4/3] max-h-64 object-cover object-center"
                        />
                        <div className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white px-2.5 py-1 text-xs font-semibold shadow whitespace-nowrap">
                          {activePinnedEntry ? (
                            <>
                              <Pin className="h-3.5 w-3.5 shrink-0" />
                              Photo épinglée
                            </>
                          ) : (
                            <>
                              <Check className="h-3.5 w-3.5 shrink-0" />
                              Capturée
                            </>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={retakePhoto}
                          className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/95 hover:bg-white text-amber-800 border border-amber-300 px-3 py-1.5 text-xs font-semibold shadow-sm whitespace-nowrap shrink-0 transition-colors"
                        >
                          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                          Reprendre
                        </button>
                        {!isCustomSpecies && !isCameraOnlyPolicy && (
                          <button
                            type="button"
                            onClick={() => {
                              setHasCaptured(false);
                              setPhotoFile(null);
                              setPreviewObjectUrl(null);
                            }}
                            className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/95 hover:bg-white text-slate-700 border border-slate-300 px-3 py-1.5 text-xs font-semibold shadow-sm whitespace-nowrap shrink-0 transition-colors"
                          >
                            Image prédéfinie
                          </button>
                        )}
                      </div>
                    ) : isCustomSpecies ? (
                      <div className="rounded-xl border-2 border-dashed border-amber-300 bg-amber-50/70 px-4 py-8 text-center flex flex-col items-center justify-center gap-2.5">
                        <Camera className="h-8 w-8 text-amber-600" />
                        <p className="text-xs font-medium text-amber-900">
                          Photo obligatoire pour une espèce non listée
                        </p>
                        <button
                          type="button"
                          onClick={() => setIsCameraOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#0b3d2e] hover:bg-emerald-900 text-white px-4 py-2 text-xs font-semibold shadow-md whitespace-nowrap shrink-0 active:scale-95 transition-all"
                        >
                          <Camera className="h-4 w-4 shrink-0" />
                          Prendre photo
                        </button>
                      </div>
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
                        {isCameraOnlyPolicy ? (
                          <div className="absolute top-2.5 left-2.5 rounded-full bg-amber-100/95 border border-amber-300 text-amber-900 px-2.5 py-0.5 text-[11px] font-semibold shadow-xs whitespace-nowrap">
                            Photo caméra requise
                          </div>
                        ) : isTaxableSpecies ? (
                          <div className="absolute top-2.5 left-2.5 rounded-full bg-white/90 border border-emerald-200 text-emerald-900 px-2.5 py-0.5 text-[11px] font-semibold shadow-xs whitespace-nowrap">
                            Image prédéfinie
                          </div>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setIsCameraOpen(true)}
                          className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-full bg-[#0b3d2e] hover:bg-emerald-900 text-white px-3.5 py-2 text-xs font-semibold shadow-md whitespace-nowrap shrink-0 active:scale-95 transition-all"
                        >
                          <Camera className="h-4 w-4 shrink-0" />
                          Prendre photo
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Épingler cette photo au carnet (ajout dans la liste d'espèces personnalisée du chasseur) */}
                  {hasCaptured && capturedDataUrl && !activePinnedEntry && (
                    <div className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50/75">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="h-7 w-7 rounded-lg bg-emerald-100 border border-emerald-300 flex items-center justify-center text-emerald-800 shrink-0">
                          <Pin className="h-3.5 w-3.5" />
                        </div>
                        <div className="min-w-0">
                          <Label htmlFor="toggle-pin-carnet" className="m-0 text-xs font-semibold text-emerald-950 block cursor-pointer">
                            Épingler au carnet
                          </Label>
                          <p className="text-[10.5px] text-emerald-800/90 leading-tight">
                            Conserver cette espèce et sa photo dans ma liste personnalisée
                          </p>
                        </div>
                      </div>
                      <Switch
                        id="toggle-pin-carnet"
                        checked={pinOnConfirm}
                        onCheckedChange={setPinOnConfirm}
                        className="shrink-0"
                      />
                    </div>
                  )}

                  {/* Sexe de l'animal - sélecteur segmenté horizontal */}
                  <div>
                    <Label className="text-xs font-semibold text-slate-700 mb-1.5 block">Sexe de l&apos;animal</Label>
                    <div
                      role="radiogroup"
                      aria-label="Sexe de l'animal"
                      className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-stone-100 border border-stone-200"
                    >
                      {(['Mâle', 'Femelle', 'Inconnu'] as const).map((option) => {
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
                    </div>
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

                  {/* Position GPS - compacte 1 bloc, sans bouton flèche ambigu */}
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
                          {dialogGpsCoords ||
                            (geolocationStatus === 'loading'
                              ? 'Acquisition GPS...'
                              : gpsPermissionDenied
                                ? 'Autorisation GPS requise'
                                : 'Position indisponible')}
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
                          onClick={() => void getDialogGeolocation(false)}
                          disabled={geolocationStatus === 'loading'}
                          title={gpsPermissionDenied ? 'Autoriser la localisation GPS' : 'Actualiser la position GPS'}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-50 ${
                            gpsPermissionDenied
                              ? 'bg-red-600 border-red-600 text-white hover:bg-red-700'
                              : 'bg-white border-stone-300 text-slate-700 hover:bg-stone-50'
                          }`}
                        >
                          {geolocationStatus === 'loading' ? (
                            <Loader className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          {gpsPermissionDenied && <span>Autoriser</span>}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Nom facultatif pour espèce non listée (pilotable dynamiquement depuis Options administratives) */}
                  {isCustomSpecies && carnetSpeciesPolicy.allowCustomSpeciesName && (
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
                      : isPhotoMandatory && !hasCaptured
                        ? 'Photo requise'
                        : geolocationStatus === 'loading' && !dialogGpsCoords
                          ? 'Attente GPS...'
                          : "Confirmer"}
                  </Button>
                </div>
              </div>
            </div>
          );
        })()}
        <FullscreenCameraOverlay
          open={isCameraOpen}
          title={selectedSpecies ? (isCustomSpecies ? 'Espèce non listée' : selectedSpecies.name) : undefined}
          onCapture={handleFullscreenCapture}
          onClose={handleCloseCamera}
        />
        <AlertDialog open={Boolean(unpinTarget)} onOpenChange={(o) => !o && setUnpinTarget(null)}>
          <AlertDialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-2xl">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-base">Détacher du carnet ?</AlertDialogTitle>
              <AlertDialogDescription className="text-xs">
                « {unpinTarget?.name} » sera retirée de votre liste d&apos;espèces personnalisée. Vos déclarations déjà envoyées restent intactes.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="flex-row justify-end gap-2">
              <AlertDialogCancel className="mt-0">Annuler</AlertDialogCancel>
              <AlertDialogAction
                onClick={handleConfirmUnpin}
                className="bg-red-600 hover:bg-red-700 text-white"
              >
                Retirer
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  </div>
  );
}
