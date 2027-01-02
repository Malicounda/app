import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { useCarnetOffline } from '@/hooks/useCarnetOffline';
import { useResolvedCarnetDesign } from '@/hooks/useCarnetDesign';
import { SLOW_POLLING_FALLBACK_MS, useSocketConnected } from '@/hooks/use-notifications';
import { LocalOutboxImage } from '@/components/carnet/LocalOutboxImage';
import { AuthenticatedImage } from '@/components/carnet/AuthenticatedImage';
import { CarnetHarvestStatusBadge, CarnetSyncBanner } from '@/components/carnet/CarnetSyncBanner';
import CitesMobileScrollArea from '@/pages/Cites/CitesMobileScrollArea';
import { apiRequest } from '@/lib/api';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import {
  compressFileForPinnedSpecies,
  loadPinnedCameraSpeciesAsync,
  loadPinnedCameraSpeciesSync,
  persistPinnedCameraSpecies,
  upsertPinnedEntry,
  type PinnedCameraSpecies,
} from '@/lib/pinnedCameraSpecies';
import { hapticSaveLight } from '@/lib/haptics';
import {
  assignDenseSequenceNumbers,
  compareCarnetActivitiesDesc,
  mergeActivitiesWithOutbox,
} from '../../../../shared/carnetOfflineHelpers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format, isValid, parseISO } from 'date-fns';
import { Camera, Eye, Feather, FileText, Hourglass, Loader2, Pin, PinOff, X, ZoomIn } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';

// Types pour les activités de chasse
interface HuntingSpecies {
  id: string;
  name: string;
  category: string;
  count: number;
  scientificName?: string;
  sex?: string;
}

interface HuntingActivity {
  id: string;
  date: string;
  zone: string;
  region?: string;
  arrondissement?: string | null;
  commune?: string | null;
  departement?: string | null;
  permitNumber: string;
  species: HuntingSpecies[];
  guideId?: string;
  guideName?: string;
  status?: string;
  coordinates?: string;
  notes?: string;
  type?: string; // Pour différencier les déclarations d'abattage
  photoAvailable?: boolean;
  photoVersion?: string | null;
  activityNumber?: string; // Numéro d'activité pour les déclarations validées
  sequenceNumber?: number | null; // Numéro chronologique réel (1 = premier abattage)
  reportId?: number; // Ajouté pour correspondre à l'usage
}

// Interface pour les activités unifiées (backend)
interface UnifiedActivity {
  id: number;
  source_type: string;
  source_id: number;
  hunter_id: number;
  guide_id?: number;
  permit_id?: number;
  permit_number?: string;
  species_id: number;
  species_name: string;
  scientific_name?: string;
  sex: string;
  quantity: number;
  location?: string;
  lat?: number;
  lon?: number;
  hunting_date: string;
  photo_data?: string;
  photo_mime?: string;
  photo_name?: string;
  photo_version?: string | null;
  created_at: string;
  activity_number?: string;
  status: string;
  is_validated_activity: boolean;
  is_guide_declaration: boolean;
  reportId?: number; // id réel de la ligne declaration_especes
}

interface GuideActivity {
  id: string;
  date: string;
  zone: string;
  guideName: string;
  hunterCount: number;
  species: HuntingSpecies[];
  status: string; // 'verified' ou 'rejected'
  createdAt: string; // Date de création pour calculer les 48h
}

interface FilterState {
  region: string;
  date: string;
  species: string;
}

export default function HuntingActivities() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const carnetOffline = useCarnetOffline();
  const socketConnected = useSocketConnected();

  // Actualisation temps réel sur Capture 1 ("Mes Prélèvements") dès qu'un envoi se termine ou que le réseau revient
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onCarnetRefresh = () => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hunting-activities'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/taxes'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/taxes/by-permit'] });
    };
    window.addEventListener('carnet-synced-item', onCarnetRefresh);
    window.addEventListener('carnet-socket-updated', onCarnetRefresh);
    window.addEventListener('online', onCarnetRefresh);
    window.addEventListener('scodi:manual-refresh', onCarnetRefresh);
    return () => {
      window.removeEventListener('carnet-synced-item', onCarnetRefresh);
      window.removeEventListener('carnet-socket-updated', onCarnetRefresh);
      window.removeEventListener('online', onCarnetRefresh);
      window.removeEventListener('scodi:manual-refresh', onCarnetRefresh);
    };
  }, [queryClient]);

  // Vérifier si le chasseur a des permis actifs (cache partagé avec HuntingReports + snapshot offline)
  const { data: queryHunterPermits = [] } = useQuery({
    queryKey: ['hunter-permits'],
    queryFn: async () => {
      if (user?.role !== 'hunter') return [];
      const response = await apiRequest('GET', '/api/permits/hunter/my-permits');
      const permits = Array.isArray(response) ? response : (response as any)?.data || [];
      return permits;
    },
    enabled: user?.role === 'hunter',
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    staleTime: 60_000,
  });
  const hunterPermits =
    Array.isArray(queryHunterPermits) && queryHunterPermits.length > 0
      ? queryHunterPermits
      : (carnetOffline.snapshot?.role === 'hunter' ? carnetOffline.snapshot?.permits || [] : []);

  // Vérifier si le chasseur a des permis actifs (non expirés et non suspendus)
  const hasActivePermits = Array.isArray(hunterPermits) && hunterPermits.some((permit: any) => {
    const isActive = permit.status === 'active';
    const isNotExpired = permit.expiryDate && new Date(permit.expiryDate) >= new Date();
    return isActive && isNotExpired;
  });
  const [selectedActivity, setSelectedActivity] = useState<HuntingActivity | null>(null);
  const [selectedActivityIndex, setSelectedActivityIndex] = useState<number | null>(null);
  const [selectedGuideActivity, setSelectedGuideActivity] = useState<GuideActivity | null>(null);
  const [showSpeciesDetails, setShowSpeciesDetails] = useState<{[key: string]: boolean}>({});
  const [isEditing, setIsEditing] = useState(false);
  const [editedSpecies, setEditedSpecies] = useState<HuntingSpecies[]>([]);
  const [editReason, setEditReason] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [activeTab, setActiveTab] = useState('list');
  const [openConflictsModal, setOpenConflictsModal] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<{ src?: string; localPhotoId?: string; alt: string } | null>(null);
  const [sheetDragY, setSheetDragY] = useState(0);
  const [sheetClosing, setSheetClosing] = useState(false);
  const sheetTouchStartYRef = useRef<number | null>(null);
  const sheetCloseTimerRef = useRef<number | null>(null);

  const dismissActivitySheet = () => {
    if (sheetClosing) return;
    setSheetClosing(true);
    setSheetDragY(window.innerHeight || 600);
    if (sheetCloseTimerRef.current !== null) {
      window.clearTimeout(sheetCloseTimerRef.current);
    }
    sheetCloseTimerRef.current = window.setTimeout(() => {
      setZoomPhoto(null);
      setSelectedActivityIndex(null);
      setSheetClosing(false);
      setSheetDragY(0);
      sheetCloseTimerRef.current = null;
    }, 200);
  };

  useEffect(() => {
    return () => {
      if (sheetCloseTimerRef.current !== null) {
        window.clearTimeout(sheetCloseTimerRef.current);
      }
    };
  }, []);
  // Pagination (5 éléments par page)
  const [page, setPage] = useState(1);
  const pageSize = 5;

  // État pour les filtres
  const [filters, setFilters] = useState<FilterState>({
    region: '',
    date: '',
    species: '',
  });

  useEffect(() => {
    document.title = 'Carnet de Chasse Numérique | SCoDiPP_Ch';
  }, []);

  const isGuide = user?.role === 'hunting-guide' || user?.role === 'guide';
  const carnetDesign = useResolvedCarnetDesign({
    userId: user?.id ?? null,
    isGuide,
    permitCategoryKeys: (Array.isArray(hunterPermits) ? hunterPermits : []).flatMap((p: any) => [
      p?.categoryId,
      p?.type,
    ]),
    permitGenres: [
      (user as any)?.category,
      (user as any)?.hunterCategory,
      ...(Array.isArray(hunterPermits) ? hunterPermits : []).flatMap((p: any) => [
        p?.categoryId,
        p?.type,
      ]),
    ],
  });
  const { data: guideProfile } = useQuery<{ id: number } | null>({
    queryKey: ['/api/guides', user?.id, 'lite'],
    queryFn: async () => {
      if (!user?.id) return null;
      const res: any = await apiRequest('GET', `/api/guides/${user.id}?includePhoto=false`);
      return (res && res.id) ? res : (res?.data ?? null);
    },
    enabled: isGuide && !!user?.id && !user?.guideId,
    staleTime: 5 * 60_000,
  });
  const queryId = isGuide ? (user?.guideId || guideProfile?.id || user?.id) : user?.hunterId;
  const endpointPath = isGuide ? 'guide' : 'hunter';

  // Helper unifié d'URL photo (zéro JWT dans URL, partagé carte <-> modale + cache vignettes 50 Mo)
  const getActivityPhotoUrl = (activity: HuntingActivity) => {
    if (!activity.photoAvailable || !activity.reportId) return '';
    const vParam = activity.photoVersion ? `&v=${encodeURIComponent(activity.photoVersion)}` : '';
    const rsParam = (activity as any).record_source
      ? `&record_source=${encodeURIComponent(String((activity as any).record_source))}`
      : '';
    return `/api/hunting-activities/${activity.reportId}/photo?source_type=${encodeURIComponent(
      (activity as any).source_type || ''
    )}&status=${encodeURIComponent(activity.status || '')}&is_validated=${
      activity.type === 'validated' ? 'true' : 'false'
    }${rsParam}${vParam}`;
  };

  // Index des photos catalogue d'espèces (secours hors-ligne/en-ligne si espèce listée déclarée sans photo caméra)
  const speciesPhotoIndex = useMemo(() => {
    const byId = new Map<string, string>();
    const byName = new Map<string, string>();
    const normalizeKey = (v?: string | null) =>
      String(v || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[’']/g, "'")
        .trim();

    const list = Array.isArray(carnetOffline.snapshot?.species) ? carnetOffline.snapshot.species : [];
    for (const sp of list as any[]) {
      const url = typeof sp?.photo_url === 'string' && sp.photo_url.trim() ? sp.photo_url.trim() : '';
      if (!url) continue;
      if (sp?.id != null) byId.set(String(sp.id), url);
      const n = normalizeKey(sp?.nom || sp?.name);
      if (n) byName.set(n, url);
    }
    return { byId, byName, normalizeKey };
  }, [carnetOffline.snapshot?.species]);

  const getSpeciesCatalogPhotoUrl = (activity: HuntingActivity): string => {
    const primary = Array.isArray(activity.species) && activity.species.length > 0 ? activity.species[0] : null;
    if (!primary) return '';
    const spId = String(primary.id || '').trim();
    if (spId && spId !== 'custom' && speciesPhotoIndex.byId.has(spId)) {
      return speciesPhotoIndex.byId.get(spId) || '';
    }
    const normName = speciesPhotoIndex.normalizeKey(primary.name);
    if (normName && speciesPhotoIndex.byName.has(normName)) {
      return speciesPhotoIndex.byName.get(normName) || '';
    }
    if (/^\d+$/.test(spId)) {
      return `/api/settings/species/${spId}/photo?format=raw`;
    }
    return '';
  };

  // Récupérer les activités de chasse unifiées (secours uniquement tant que le snapshot local n'est pas hydraté)
  const [pinningActivityId, setPinningActivityId] = useState<string | null>(null);
  const [pinnedSpeciesList, setPinnedSpeciesList] = useState<PinnedCameraSpecies[]>(() =>
    loadPinnedCameraSpeciesSync(user?.id)
  );

  useEffect(() => {
    let active = true;
    setPinnedSpeciesList(loadPinnedCameraSpeciesSync(user?.id));
    void loadPinnedCameraSpeciesAsync(user?.id).then((list) => {
      if (active) setPinnedSpeciesList(list);
    });
    return () => {
      active = false;
    };
  }, [user?.id, selectedActivity?.id]);

  const findMatchingPinnedEntry = (
    activity: HuntingActivity,
    photoUrl: string
  ): PinnedCameraSpecies | null => {
    const sp = activity.species?.[0];
    const spId = String(sp?.id || '').trim();
    const normName = String(sp?.name || '').trim().toLowerCase();
    const rawCat = String(sp?.category || '').toLowerCase();
    const actCategory: 'water' | 'small' | 'large' =
      rawCat.includes('water') || rawCat.includes('eau') || rawCat.includes('gibier')
        ? 'water'
        : rawCat.includes('large') || rawCat.includes('grande')
          ? 'large'
          : 'small';
    const actTs = activity.date ? new Date(activity.date).getTime() : NaN;
    const genericNames = new Set(['', 'espèces', 'espèce', 'espèce non listée', 'espèce inconnue', 'espece non listee', 'espece inconnue']);
    return (
      pinnedSpeciesList.find((p) => {
        if (p.sourceActivityId && String(p.sourceActivityId) === String(activity.id)) return true;
        if (photoUrl && p.sourcePhotoUrl && p.sourcePhotoUrl === photoUrl) return true;
        if (spId && spId !== 'custom' && p.speciesId !== 'custom' && String(p.speciesId) === spId) return true;
        if (!genericNames.has(normName) && p.name.trim().toLowerCase() === normName) return true;
        if (p.speciesId === 'custom' && p.category === actCategory && Number.isFinite(actTs)) {
          const pinTs = new Date(p.createdAt).getTime();
          if (Number.isFinite(pinTs) && Math.abs(actTs - pinTs) <= 60_000) return true;
        }
        return false;
      }) || null
    );
  };

  const handleUnpinActivityFromCarnet = async (pin: PinnedCameraSpecies) => {
    const next = pinnedSpeciesList.filter((item) => item.pinId !== pin.pinId);
    setPinnedSpeciesList(next);
    await persistPinnedCameraSpecies(user?.id, next);
    void hapticSaveLight();
    toast({
      title: 'Espèce détachée du carnet',
      description: `${pin.name} a été retirée de votre liste personnalisée.`,
    });
  };

  const handlePinActivityToCarnet = async (activity: HuntingActivity, photoUrl: string) => {
    const sp = activity.species?.[0];
    const resolvedName = (sp?.name || 'Espèce épinglée').trim();
    const resolvedSpeciesId = sp?.id && String(sp.id).trim() && String(sp.id).trim() !== 'custom'
      ? String(sp.id).trim()
      : 'custom';
    const rawCat = String(sp?.category || '').toLowerCase();
    const category: 'water' | 'small' | 'large' =
      rawCat.includes('water') || rawCat.includes('eau') || rawCat.includes('gibier')
        ? 'water'
        : rawCat.includes('large') || rawCat.includes('grande')
          ? 'large'
          : 'small';
    setPinningActivityId(activity.id);
    try {
      const resp = await authenticatedFetch(photoUrl);
      if (!resp.ok) throw new Error('Photo indisponible');
      const blob = await resp.blob();
      const file = new File([blob], 'espece-epinglee.webp', { type: blob.type || 'image/webp' });
      const compact = await compressFileForPinnedSpecies(file);
      if (!compact.dataUrl) throw new Error('Conversion impossible');
      const current = loadPinnedCameraSpeciesSync(user?.id);
      const { next, limitHit } = upsertPinnedEntry(current, {
        speciesId: resolvedSpeciesId,
        name: resolvedName,
        scientificName: sp?.scientificName || undefined,
        category,
        photoDataUrl: compact.dataUrl,
        photoMime: compact.mime,
        photoName: compact.name,
        sourceActivityId: String(activity.id),
        sourcePhotoUrl: photoUrl,
      });
      if (limitHit) {
        toast({
          title: 'Limite atteinte (12 espèces épinglées)',
          description: 'Détachez une espèce épinglée dans le carnet avant d\'en ajouter une nouvelle.',
        });
        return;
      }
      setPinnedSpeciesList(next);
      await persistPinnedCameraSpecies(user?.id, next);
      void hapticSaveLight();
      toast({
        title: 'Espèce épinglée au carnet',
        description: `${resolvedName} apparaît désormais dans votre liste personnalisée avec sa photo.`,
      });
    } catch {
      toast({
        title: 'Épinglage impossible',
        description: 'Impossible de récupérer la photo pour l\'épingler au carnet.',
        variant: 'destructive',
      });
    } finally {
      setPinningActivityId(null);
    }
  };
  const { data: unifiedActivities = [] } = useQuery({
    queryKey: ['/api/hunting-activities', endpointPath, queryId],
    queryFn: async () => {
      if (!queryId) return [];
      const response = await apiRequest<UnifiedActivity[]>('GET', `/api/hunting-activities/${endpointPath}/${queryId}?limit=20`);
      const data = Array.isArray(response) ? response : (response as any)?.data || [];
      return data as UnifiedActivity[];
    },
    enabled: !!queryId && !carnetOffline.snapshot,
    // Lecture locale instantanée via IndexedDB (carnetOffline) ; éviter un refetch bloquant à chaque ouverture d'onglet
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    staleTime: 120_000,
    // Événementiel via Socket.IO ('carnet:updated') ; fallback lent 120s uniquement si WebSocket coupée
    refetchInterval: !!queryId && !carnetOffline.snapshot && !socketConnected ? SLOW_POLLING_FALLBACK_MS : false,
    refetchIntervalInBackground: false,
  });

  // Source de vérité unique sans résurrection d'éléments supprimés : snapshot carnet_cache (ou secours) + outbox locale
  const consolidatedRawActivities = useMemo(() => {
    const rawServer =
      carnetOffline.snapshot && Array.isArray(carnetOffline.snapshot.activities)
        ? (carnetOffline.snapshot.activities as UnifiedActivity[])
        : Array.isArray(unifiedActivities)
          ? unifiedActivities
          : [];
    const normalizedServer = carnetOffline.hasMore
      ? [...rawServer].sort(compareCarnetActivitiesDesc)
      : assignDenseSequenceNumbers(rawServer);
    return mergeActivitiesWithOutbox(normalizedServer, carnetOffline.outboxItems);
  }, [carnetOffline.snapshot, carnetOffline.hasMore, unifiedActivities, carnetOffline.outboxItems]);

  // Convertir les activités unifiées au format attendu par l'interface
  const activities: HuntingActivity[] = useMemo(() => consolidatedRawActivities.map((activity: any) => {
    let calculatedType: 'validated' | 'pending' | 'ai_pending' | 'rejected' | 'direct' = 'direct';
    if (activity.status === 'ai_pending') {
      calculatedType = 'ai_pending';
    } else if (activity.is_validated_activity || activity.status === 'approved') {
      calculatedType = 'validated';
    } else if (activity.status === 'rejected') {
      calculatedType = 'rejected';
    } else if (activity.status === 'pending' || activity.status === null) {
      calculatedType = 'pending';
    }

    // Nettoyer les éventuels libellés génériques issus de couches SIG
    const cleanTerritoryLabel = (val?: string | null) => {
      const s = String(val || '').trim();
      if (!s) return '';
      const norm = s.toLowerCase();
      if (
        norm === 'régions du sénégal' ||
        norm === 'regions du senegal' ||
        norm === 'départements' ||
        norm === 'departements' ||
        norm === 'arrondissements' ||
        norm === 'communes'
      ) {
        return '';
      }
      return s;
    };

    const cleanRegion = cleanTerritoryLabel((activity as any).region_name || (activity as any).region);
    const cleanDepartement = cleanTerritoryLabel((activity as any).departement_name || (activity as any).departement);
    const cleanArrondissement = cleanTerritoryLabel((activity as any).arrondissement_name || (activity as any).arrondissement);
    const cleanCommune = cleanTerritoryLabel((activity as any).commune_name || (activity as any).commune);

    // Construire la zone avec Région/Département si disponibles
    let zoneDisplay = cleanTerritoryLabel(activity.location);
    if (cleanRegion || cleanDepartement) {
      const parts = [];
      if (cleanRegion) parts.push(`Région: ${cleanRegion}`);
      if (cleanDepartement) parts.push(`Département: ${cleanDepartement}`);
      zoneDisplay = parts.join(' / ');
    } else if (activity.lat && activity.lon) {
      zoneDisplay = `GPS: ${activity.lat}, ${activity.lon}`;
    }

    return {
      id: `${activity.source_type}-${activity.id}`,
      numericId: Number(activity.id) || 0,
      date: activity.hunting_date || activity.created_at,
      hunting_date: activity.hunting_date || activity.created_at || null,
      createdAt: activity.created_at || activity.createdAt || activity.hunting_date || null,
      zone: zoneDisplay,
      region: cleanRegion,
      departement: cleanDepartement,
      arrondissement: cleanArrondissement,
      commune: cleanCommune,
      permitNumber: activity.permit_number || '',
      species: [{
        id: String(activity.species_id ?? activity.id ?? 'species'),
        name: activity.species_name && activity.species_name !== 'null' ? activity.species_name : 'Espèce déclarée',
        category: '', // Catégorie à déterminer
        count: activity.quantity || 1,
        scientificName: activity.scientific_name,
        sex: activity.sex
      }],
      guideId: activity.guide_id?.toString(),
      guideName: activity.is_guide_declaration ? 'Guide de chasse' : undefined,
      hunterName: (activity as any).hunter_name || undefined,
      status: activity.status,
      coordinates: activity.lat && activity.lon ? `${activity.lat}, ${activity.lon}` : undefined,
      type: calculatedType,
      photoAvailable: Boolean(activity.photo_data || activity.has_photo || activity.photoAvailable),
      photoVersion: (activity as any).photo_version || null,
      reportId: (activity.is_validated_activity || (activity as any).record_source === 'activity')
        ? ((activity as any).id ?? activity.source_id)
        : (activity.source_id ?? (activity as any).id),
      activityNumber: activity.activity_number,
      sequenceNumber:
        typeof activity.sequence_number === 'number' && activity.sequence_number > 0
          ? activity.sequence_number
          : null,
      source_type: activity.source_type,
      record_source: (activity as any).record_source || null,
      review_notes: (activity as any).review_notes,
      isOptimistic: Boolean(activity.isOptimistic),
      clientId: activity.clientId,
      syncStatus: activity.syncStatus,
      uploadProgress: activity.uploadProgress,
      syncError: activity.syncError,
      localPhotoId: activity.localPhotoId,
    } as HuntingActivity & Record<string, any>;
  }), [consolidatedRawActivities]);

  // Ancien chargement direct des déclarations supprimé: on s'appuie uniquement sur l'endpoint unifié

  // Récupérer les activités des guides associés à l'utilisateur
  const { data: guideActivities = [], isLoading: guidesLoading } = useQuery({
    queryKey: ['/api/guide-activities', user?.id],
    queryFn: async () => {
      // Dans une version réelle, on ferait un appel API ici
      return [];
    },
    enabled: !!user,
  });

  // Fonction pour basculer l'affichage des détails d'espèces
  const toggleSpeciesDetails = (activityId: string) => {
    setShowSpeciesDetails(prev => ({
      ...prev,
      [activityId]: !prev[activityId]
    }));
  };

  // Utilitaire de formatage de date sûr
  const safeFormatDate = (dateStr: string, fmt = 'dd/MM/yyyy') => {
    const d = parseISO(dateStr);
    return isValid(d) ? format(d, fmt) : '-';
  };

  // Filtrage + tri optimisé : les prélèvements locaux/en cours d'envoi restent toujours épinglés en tête de page 1
  const filteredActivities = useMemo(() => {
    return activities.filter((activity) => (
      (filters.region === '' || (activity.region && activity.region.toLowerCase().includes(filters.region.toLowerCase()))) &&
      (filters.date === '' || activity.date.includes(filters.date)) &&
      (filters.species === '' || (Array.isArray(activity.species) && activity.species.some((s: HuntingSpecies) => s.name.toLowerCase().includes(filters.species.toLowerCase()))))
    ));
  }, [activities, filters.region, filters.date, filters.species]);

  const sortedActivities = useMemo(() => {
    return filteredActivities
      .slice()
      .sort((a: any, b: any) => {
        const aOpt = a.isOptimistic ? 1 : 0;
        const bOpt = b.isOptimistic ? 1 : 0;
        if (aOpt !== bOpt) return bOpt - aOpt;
        return compareCarnetActivitiesDesc(a, b);
      });
  }, [filteredActivities]);

  // Nombre total chronologique réel (serveur + prélèvements locaux en attente) pour conserver une numérotation continue 1..N sans trou
  const serverChronoCount = useMemo(() => {
    const serverLoaded = activities.filter((a: any) => !a?.isOptimistic).length;
    return carnetOffline.hasMore
      ? Math.max(carnetOffline.totalActivitiesCount || 0, serverLoaded)
      : serverLoaded;
  }, [activities, carnetOffline.hasMore, carnetOffline.totalActivitiesCount]);

  const optimisticVisibleCount = useMemo(
    () => sortedActivities.filter((a: any) => a?.isOptimistic).length,
    [sortedActivities]
  );

  const totalChronoHarvestCount = Math.max(
    sortedActivities.length,
    serverChronoCount + optimisticVisibleCount
  );

  const getActivityChronoNumber = (activity: any, index: number): number => {
    if (activity?.isOptimistic) {
      return Math.max(1, serverChronoCount + (optimisticVisibleCount - index));
    }
    if (typeof activity?.sequenceNumber === 'number' && activity.sequenceNumber > 0) {
      return activity.sequenceNumber;
    }
    const serverIndex = Math.max(0, index - optimisticVisibleCount);
    return Math.max(1, serverChronoCount - serverIndex);
  };

  // Fonction pour réinitialiser les filtres
  const resetFilters = () => {
    setFilters({
      region: '',
      date: '',
      species: '',
    });

    // Notification pour confirmer la réinitialisation
    toast({
      title: 'Filtres réinitialisés',
      description: 'Tous les filtres ont été réinitialisés avec succès.',
    });
  };

  // Vérifier si une activité est modifiable (moins de 48h)
  const isActivityEditable = (createdAt: string): boolean => {
    const creationDate = new Date(createdAt).getTime();
    const now = new Date().getTime();
    const hoursDiff = (now - creationDate) / (1000 * 60 * 60);
    return hoursDiff < 48;
  };

  // Fonction pour obtenir le statut affiché
  const getDisplayStatus = (activity: GuideActivity): string => {
    // Si plus de 48h, tout est automatiquement vérifié
    if (!isActivityEditable(activity.createdAt)) {
      return 'Vérifié';
    }

    // Sinon, afficher le statut réel
    if (activity.status === 'rejected') {
      return 'Rejeté';
    }
    return 'Vérifié';
  };

  // Fonction pour obtenir la couleur du badge de statut
  const getStatusBadgeClass = (activity: GuideActivity): string => {
    if (!isActivityEditable(activity.createdAt)) {
      return 'bg-green-100 text-green-800';
    }

    if (activity.status === 'rejected') {
      return 'bg-red-100 text-red-800';
    }

    return 'bg-green-100 text-green-800';
  };

  // Fonction pour commencer l'édition d'une activité
  const startEditing = (activity: GuideActivity) => {
    setSelectedGuideActivity(activity);
    setEditedSpecies([...activity.species]);
    setEditReason('');
    setIsEditing(true);
  };

  // Fonction pour mettre à jour la quantité d'une espèce
  const updateSpeciesCount = (id: string, count: number) => {
    setEditedSpecies(prev =>
      prev.map(species =>
        species.id === id ? { ...species, count: Math.max(0, count) } : species
      )
    );
  };

  // Fonction pour sauvegarder les modifications
  const saveChanges = () => {
    if (!selectedGuideActivity) return;

    if (!editReason.trim()) {
      toast({
        title: 'Raison requise',
        description: 'Veuillez indiquer la raison de votre modification.',
        variant: 'destructive'
      });
      return;
    }

    // Dans une version réelle, on ferait un appel API ici pour sauvegarder les modifications
    toast({
      title: 'Modifications enregistrées',
      description: 'Les modifications ont été enregistrées avec succès.',
    });

    setIsEditing(false);
    setSelectedGuideActivity(null);
    setEditReason('');
  };

  return (
    <div className="h-full w-full bg-stone-100 flex flex-col overflow-hidden">
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="container mx-auto max-w-4xl px-2 sm:px-4 pt-1.5 pb-2 sm:py-3 flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="mb-2 shrink-0">
            <Tabs value="activites" onValueChange={(v) => { if (v === 'carnet') setLocation('/hunting-reports'); }} className="w-full">
              <TabsList
                className="grid grid-cols-2 border border-white/15 rounded-lg w-full p-1 shadow-md"
                style={{ backgroundColor: carnetDesign.tabsBg }}
              >
                <TabsTrigger
                  value="carnet"
                  className="flex items-center justify-center gap-2 font-serif transition-all"
                  style={{ color: carnetDesign.titleColor }}
                >
                  Carnet de Chasse
                </TabsTrigger>
                <TabsTrigger
                  value="activites"
                  className="flex items-center justify-center gap-2 font-serif transition-all"
                  style={{
                    backgroundColor: carnetDesign.tabsActiveBg,
                    color: carnetDesign.tabsActiveText,
                  }}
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
            permits={hunterPermits}
            externalOpenConflicts={openConflictsModal}
            onExternalConflictsClose={() => setOpenConflictsModal(false)}
          />
          {!showForm ? (
            <div className="relative flex-1 flex flex-col min-h-0">
              {/* Pages du carnet */}
              <div className="bg-gradient-to-br from-amber-50 to-amber-100 rounded-lg shadow-xl p-3 sm:p-6 relative overflow-hidden flex-1 flex flex-col min-h-0" style={{
                backgroundImage: `
                  linear-gradient(90deg, rgba(139, 69, 19, 0.05) 0%, transparent 5%),
                  repeating-linear-gradient(0deg, transparent, transparent 24px, rgba(139, 69, 19, 0.1) 24px, rgba(139, 69, 19, 0.1) 25px)
                `,
                boxShadow: 'inset 0 0 20px rgba(0,0,0,0.1), 0 5px 20px rgba(0,0,0,0.2)'
              }}>
                {/* Reliure de la page */}
                <div className="absolute left-0 top-0 bottom-0 w-6 sm:w-8 bg-gradient-to-r from-emerald-900 to-emerald-800 shadow-inner">
                  <div className="flex flex-col justify-evenly h-full px-1">
                    {[...Array(8)].map((_, i) => (
                      <div key={i} className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-yellow-600 rounded-full shadow-inner mx-auto"></div>
                    ))}
                  </div>
                </div>

                <div className="ml-8 sm:ml-12 flex flex-col flex-1 min-h-0">
                  <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full flex flex-col flex-1 min-h-0">

                    <TabsContent value="list" className="data-[state=active]:flex flex-col flex-1 min-h-0 m-0">
                      <div className="flex flex-col flex-1 min-h-0">
                        {!(user?.role === 'hunter' && !hasActivePermits && filteredActivities.length === 0) && (
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-4 gap-2 shrink-0">
                            <h2 className="text-2xl font-bold text-amber-800 font-serif mb-1 sm:mb-0">
                              {user?.role === 'hunting-guide' ? 'Les Prélèvements' : 'Mes Prélèvements'}
                            </h2>
                          </div>
                        )}

                        {filteredActivities.length === 0 ? (
                          (hasActivePermits || user?.role !== 'hunter') && (
                            <div className="text-center py-12 flex-1 min-h-0 overflow-y-auto subtle-scrollbar">
                              <div className="text-6xl mb-4">📖</div>
                              <p className="text-amber-700 font-serif text-lg">Votre carnet est vide</p>
                              <p className="text-amber-600 font-serif">Commencez par déclarer votre premier prélèvement</p>
                            </div>
                          )
                        ) : (
                          <CitesMobileScrollArea
                            itemCount={sortedActivities.length}
                            endLabel={carnetOffline.hasMore ? 'Plus de prélèvements disponibles ci-dessus' : 'Fin des prélèvements'}
                            contentClassName="space-y-4 pt-2 pl-2 pr-1.5 pb-6"
                            bottomFadeClassName="from-amber-50 via-amber-50/75"
                          >
                            {sortedActivities.map((activity, index) => {
                              const isPendingRedFrame =
                                !(activity as any).isOptimistic &&
                                (activity.type === 'ai_pending' || activity.type === 'pending');
                              return (
                              <div
                                key={activity.id}
                                className={
                                  isPendingRedFrame
                                    ? 'bg-gradient-to-r from-red-100/95 via-rose-50 to-red-50/90 rounded-lg p-3 sm:p-6 shadow-md border border-red-300 border-l-4 border-l-red-600 relative'
                                    : 'bg-gradient-to-r from-amber-100 to-amber-50 rounded-lg p-3 sm:p-6 shadow-md border-l-4 border-amber-600 relative'
                                }
                                style={{
                                  backgroundImage: isPendingRedFrame
                                    ? 'repeating-linear-gradient(0deg, transparent, transparent 24px, rgba(220, 38, 38, 0.08) 24px, rgba(220, 38, 38, 0.08) 25px)'
                                    : 'repeating-linear-gradient(0deg, transparent, transparent 24px, rgba(139, 69, 19, 0.05) 24px, rgba(139, 69, 19, 0.05) 25px)',
                                }}
                              >
                                {/* Numéro chronologique réel d'abattage (1 = tout premier prélèvement) */}
                                <div
                                  className={`absolute -left-2 -top-2 w-8 h-8 text-white rounded-full flex items-center justify-center font-bold text-sm ${
                                    isPendingRedFrame ? 'bg-red-600' : 'bg-amber-600'
                                  }`}
                                >
                                  {getActivityChronoNumber(activity, index)}
                                </div>

                                {/* Badge pour indiquer le statut sync / validation */}
                                <div className="absolute -right-2 -top-2">
                                  {(activity as any).isOptimistic ? (
                                    <CarnetHarvestStatusBadge
                                      syncStatus={(activity as any).syncStatus}
                                      uploadProgress={(activity as any).uploadProgress}
                                      onResolveClick={
                                        (activity as any).syncStatus === 'conflict'
                                          ? () => setOpenConflictsModal(true)
                                          : undefined
                                      }
                                    />
                                  ) : activity.type === 'ai_pending' ? (
                                    <Badge
                                      variant="outline"
                                      className="bg-red-600 text-white border-red-700 inline-flex items-center gap-1 shadow-xs"
                                    >
                                      <Hourglass className="h-3 w-3 text-white shrink-0" />
                                      <span>Envoyé - En attente</span>
                                    </Badge>
                                  ) : activity.type === 'validated' ? (
                                    <Badge className="bg-green-600 text-white border-green-700">
                                      ✓ Envoyé · Validée
                                    </Badge>
                                  ) : activity.type === 'rejected' ? (
                                    <Badge variant="destructive" className="bg-red-600">
                                      ✗ Rejetée
                                    </Badge>
                                  ) : activity.type === 'pending' ? (
                                    <Badge
                                      variant="outline"
                                      className="bg-red-600 text-white border-red-700 inline-flex items-center gap-1 shadow-xs"
                                    >
                                      <Hourglass className="h-3 w-3 text-white shrink-0" />
                                      <span>Envoyé - En attente</span>
                                    </Badge>
                                  ) : (
                                    <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-300">
                                      ✓ Envoyé
                                    </Badge>
                                  )}
                                </div>

                                <div className="flex flex-col sm:flex-row gap-4 items-center sm:items-start justify-between">
                                  <div className="order-1 w-full sm:w-auto text-center sm:text-left">
                                    <h3 className="font-bold text-amber-800 font-serif mb-2">📅 {safeFormatDate(activity.date)}</h3>
                                    {activity.type === 'rejected' && (activity as any).review_notes && (
                                      <div className="mt-2 mb-2 p-2 bg-red-50 border border-red-200 rounded-md text-left inline-block max-w-[250px]">
                                        <p className="text-red-700 text-xs font-semibold mb-1">Motif du rejet:</p>
                                        <p className="text-red-600 text-xs italic break-words">{(activity as any).review_notes}</p>
                                      </div>
                                    )}

                                  </div>

                                  <div className="order-3 sm:order-2 flex flex-col items-center flex-1 w-full mt-2 sm:mt-0 text-center">
                                    <h4 className="font-semibold text-amber-800 font-serif mb-1">🎯 Espèces prélevées</h4>
                                    {(activity as any).hunterName || activity.permitNumber ? (
                                      <div className="text-[12px] text-amber-700 mb-3">
                                        {((activity as any).hunterName) && (
                                          <span><strong>Pour:</strong> {(activity as any).hunterName}</span>
                                        )}
                                        {((activity as any).hunterName) && activity.permitNumber ? ' • ' : ''}
                                        {activity.permitNumber && (
                                          <span><strong>Permis:</strong> {activity.permitNumber}</span>
                                        )}
                                      </div>
                                    ) : null}
                                    <div className="flex flex-col items-center">
                                      {(() => {
                                        const altText =
                                          activity.species[0]?.name && activity.species[0].name !== 'null'
                                            ? `Photo: ${activity.species[0].name}`
                                            : "Photo de l'espèce déclarée";
                                        const openDetails = () => setSelectedActivityIndex(index);
                                        if ((activity as any).localPhotoId) {
                                          return (
                                            <button
                                              type="button"
                                              onClick={openDetails}
                                              aria-label={`Voir les détails : ${altText}`}
                                              className="group relative rounded-md overflow-hidden border-2 border-amber-300 bg-white shadow-sm mb-2 cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-500 active:scale-95 transition-transform"
                                            >
                                              <LocalOutboxImage
                                                localPhotoId={(activity as any).localPhotoId}
                                                alt={altText}
                                                className="w-24 h-24 object-cover block group-hover:opacity-90 transition-opacity"
                                              />
                                            </button>
                                          );
                                        }
                                        if (activity.photoAvailable && activity.reportId) {
                                          const catalogFallbackUrl = getSpeciesCatalogPhotoUrl(activity);
                                          return (
                                            <button
                                              type="button"
                                              onClick={openDetails}
                                              aria-label={`Voir les détails : ${altText}`}
                                              className={`group relative w-24 h-24 rounded-md overflow-hidden border-2 shadow-sm mb-2 cursor-pointer focus:outline-none focus:ring-2 active:scale-95 transition-transform flex items-center justify-center ${
                                                isPendingRedFrame
                                                  ? 'border-red-400 bg-red-50/70 focus:ring-red-500'
                                                  : 'border-amber-300 bg-amber-50/70 focus:ring-amber-500'
                                              }`}
                                            >
                                              <AuthenticatedImage
                                                src={getActivityPhotoUrl(activity)}
                                                alt={altText}
                                                className="w-24 h-24 object-cover block group-hover:opacity-90 transition-opacity"
                                                fallback={
                                                  catalogFallbackUrl ? (
                                                    <AuthenticatedImage
                                                      src={catalogFallbackUrl}
                                                      alt={altText}
                                                      className="w-24 h-24 object-cover block"
                                                    />
                                                  ) : (
                                                    <Camera className="w-6 h-6 text-amber-400" />
                                                  )
                                                }
                                              />
                                            </button>
                                          );
                                        }
                                        const catalogPhotoUrl = getSpeciesCatalogPhotoUrl(activity);
                                        if (catalogPhotoUrl) {
                                          return (
                                            <button
                                              type="button"
                                              onClick={openDetails}
                                              aria-label={`Voir les détails : ${altText}`}
                                              className="group relative rounded-md overflow-hidden border-2 border-amber-300 bg-white shadow-sm mb-2 cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-500 active:scale-95 transition-transform"
                                            >
                                              <AuthenticatedImage
                                                src={catalogPhotoUrl}
                                                alt={altText}
                                                className="w-24 h-24 object-cover block group-hover:opacity-90 transition-opacity"
                                                fallback={
                                                  <div className="w-24 h-24 flex items-center justify-center bg-amber-50 text-amber-700 text-xs font-medium px-2">
                                                    Voir détails
                                                  </div>
                                                }
                                              />
                                            </button>
                                          );
                                        }
                                        return (
                                          <button
                                            type="button"
                                            onClick={openDetails}
                                            aria-label={`Voir les détails : ${altText}`}
                                            className="w-24 h-24 rounded-md border-2 border-dashed border-amber-300 bg-amber-50/80 hover:bg-amber-100 text-amber-800 flex flex-col items-center justify-center gap-1 shadow-sm mb-2 cursor-pointer active:scale-95 transition-all"
                                          >
                                            <Eye className="h-5 w-5 text-amber-700" />
                                            <span className="text-[11px] font-serif font-semibold">Détails</span>
                                          </button>
                                        );
                                      })()}
                                      <button
                                        type="button"
                                        onClick={() => setSelectedActivityIndex(index)}
                                        className="w-full cursor-pointer hover:underline focus:outline-none"
                                      >
                                        {(Array.isArray(activity.species) ? activity.species : []).map((species: HuntingSpecies) => (
                                          <div key={species.id}>
                                            <span className="font-serif text-amber-800">
                                              {species.name}
                                              {typeof species.count === 'number' && species.count > 1 ? ` (x${species.count})` : ''}
                                            </span>
                                          </div>
                                        ))}
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </div>
                              );
                            })}
                            {/* Curseur historique hors-ligne (liste continue sans pagination Précédent/Suivant) */}
                            {carnetOffline.hasMore && (
                              <div className="flex items-center justify-center pt-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => void carnetOffline.loadMoreHistory()}
                                  disabled={carnetOffline.isLoadingMore}
                                  className="bg-white border-amber-300 text-amber-800 hover:bg-amber-100"
                                >
                                  {carnetOffline.isLoadingMore ? 'Chargement...' : "Charger plus d'historique"}
                                </Button>
                              </div>
                            )}
                          </CitesMobileScrollArea>
                        )}

                        {/* Message informatif pour chasseurs sans permis - Ne pas afficher si le chasseur a déjà des activités */}
                        {user?.role === 'hunter' && !hasActivePermits && filteredActivities.length === 0 && (
                          <div className="flex-1 min-h-0 overflow-y-auto subtle-scrollbar pr-1">
                          <div className="mt-2 bg-gradient-to-br from-emerald-50 to-green-50 border-2 border-emerald-200 rounded-xl p-6 shadow-lg relative overflow-hidden">
                            {/* Décoration avec plumes */}
                            <div className="absolute top-2 right-2 opacity-20">
                              <Feather className="h-16 w-16 text-emerald-600 transform rotate-12" />
                            </div>
                            <div className="absolute bottom-2 left-2 opacity-10">
                              <Feather className="h-12 w-12 text-emerald-500 transform -rotate-45" />
                            </div>

                            <div className="relative z-10">
                              <div className="flex items-center mb-4">
                                <div className="bg-emerald-100 p-2 rounded-full mr-3">
                                  <Feather className="h-6 w-6 text-emerald-600" />
                                </div>
                                <h3 className="text-xl font-bold text-emerald-800 font-serif">
                                  📜 Information importante
                                </h3>
                              </div>

                              <div className="bg-white/60 backdrop-blur-sm rounded-lg p-4 border border-emerald-100">
                                <p className="text-emerald-700 text-lg font-medium mb-3 leading-relaxed">
                                  Pour accéder pleinement aux fonctionnalités de chasse, vous devez obtenir un permis de chasse valide.
                                </p>

                                <div className="bg-emerald-50 rounded-lg p-3 sm:p-4 border-l-4 border-emerald-400">
                                  <p className="text-emerald-800 font-semibold mb-3 flex items-start">
                                    <span className="mr-2 mt-0.5 shrink-0">🏛️</span>
                                    <span>Veuillez vous rapprocher du Service des Eaux et Forêts :</span>
                                  </p>
                                  <ul className="text-emerald-700 space-y-3 ml-2 sm:ml-6">
                                    <li className="flex items-start">
                                      <span className="w-2 h-2 bg-emerald-400 rounded-full mr-3 mt-2 shrink-0"></span>
                                      <span className="leading-snug"><strong>Inspection Régionale</strong> de votre région</span>
                                    </li>
                                    <li className="flex items-start">
                                      <span className="w-2 h-2 bg-emerald-400 rounded-full mr-3 mt-2 shrink-0"></span>
                                      <span className="leading-snug"><strong>Secteur Départemental</strong> de votre département</span>
                                    </li>
                                  </ul>
                                </div>

                                <div className="mt-5 text-center">
                                  <div className="inline-flex items-center justify-center px-4 py-2 bg-emerald-100 rounded-full max-w-full">
                                    <Feather className="h-4 w-4 text-emerald-600 mr-2 shrink-0" />
                                    <span className="text-emerald-700 font-medium text-sm leading-tight">
                                      Ensemble une gestion durable
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                          </div>
                        )}
                      </div>
                    </TabsContent>
                  </Tabs>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto subtle-scrollbar pr-1">
              <div className="bg-gradient-to-br from-amber-50 to-amber-100 rounded-lg shadow-xl p-4 sm:p-8 relative" style={{
                backgroundImage: 'repeating-linear-gradient(0deg, transparent, transparent 24px, rgba(139, 69, 19, 0.1) 24px, rgba(139, 69, 19, 0.1) 25px)',
                boxShadow: 'inset 0 0 20px rgba(0,0,0,0.1), 0 5px 20px rgba(0,0,0,0.2)'
              }}>
                {/* Reliure de la page */}
                <div className="absolute left-0 top-0 bottom-0 w-6 bg-gradient-to-r from-red-600 to-red-500 shadow-inner">
                  <div className="flex flex-col justify-evenly h-full">
                    {[...Array(20)].map((_, i) => (
                      <div key={i} className="w-1 h-1 bg-red-800 rounded-full mx-auto"></div>
                    ))}
                  </div>
                </div>

                <div className="ml-8">
                  <div className="flex items-center justify-between mb-6">
                    <h1 className="text-3xl font-bold text-amber-800 font-serif">Déclaration d'Abattage</h1>
                    <Button
                      onClick={() => setShowForm(false)}
                      variant="outline"
                      className="bg-amber-200 hover:bg-amber-300 border-amber-400 text-amber-800 font-serif"
                    >
                      ← Retour au carnet
                    </Button>
                  </div>

                  <form className="space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div>
                        <label className="block text-sm font-medium text-amber-800 font-serif mb-2">Date de chasse</label>
                        <Input type="date" className="bg-amber-50 border-amber-300 focus:border-amber-500" />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-amber-800 font-serif mb-2">Zone de chasse</label>
                        <Input placeholder="Ex: Zone A1" className="bg-amber-50 border-amber-300 focus:border-amber-500" />
                      </div>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-amber-800 font-serif mb-2">Région</label>
                      <Input placeholder="Ex: Région Nord" className="bg-amber-50 border-amber-300 focus:border-amber-500" />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-amber-800 font-serif mb-2">Coordonnées GPS (optionnel)</label>
                      <Input placeholder="Ex: 45.5017, -73.5673" className="bg-amber-50 border-amber-300 focus:border-amber-500" />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-amber-800 font-serif mb-2">Notes (optionnel)</label>
                      <Textarea
                        placeholder="Conditions météo, observations, etc."
                        className="bg-amber-50 border-amber-300 focus:border-amber-500"
                        rows={4}
                      />
                    </div>

                    <div className="flex gap-4 pt-6">
                      <Button
                        type="button"
                        onClick={() => setShowForm(false)}
                        variant="outline"
                        className="flex-1 bg-amber-200 hover:bg-amber-300 border-amber-400 text-amber-800 font-serif"
                      >
                        Annuler
                      </Button>
                      <Button
                        type="submit"
                        className="flex-1 bg-amber-600 hover:bg-amber-700 text-white font-serif"
                      >
                        Enregistrer la déclaration
                      </Button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      {/* Global Dialog for Activity Details - layout mobile fluide, sans Dialog imbriqué */}
      <Dialog
        open={selectedActivityIndex !== null}
        onOpenChange={(open) => {
          if (!open) {
            if (sheetCloseTimerRef.current !== null) {
              window.clearTimeout(sheetCloseTimerRef.current);
              sheetCloseTimerRef.current = null;
            }
            setSheetClosing(false);
            setSheetDragY(0);
            setZoomPhoto(null);
            setSelectedActivityIndex(null);
          }
        }}
      >
        {selectedActivityIndex !== null && sortedActivities[selectedActivityIndex] && (
          (() => {
            const activity = sortedActivities[selectedActivityIndex] as HuntingActivity & Record<string, any>;
            const primarySpecies = Array.isArray(activity.species) && activity.species.length > 0 ? activity.species[0] : null;
            const speciesName = primarySpecies?.name && primarySpecies.name !== 'null' ? primarySpecies.name : 'Espèce inconnue';
            const speciesCount = typeof primarySpecies?.count === 'number' ? primarySpecies.count : 1;
            const hasLocalPhoto = Boolean(activity.localPhotoId);
            const serverPhotoUrl = !hasLocalPhoto && activity.photoAvailable && activity.reportId ? getActivityPhotoUrl(activity) : '';
            const catalogPhotoUrl = !hasLocalPhoto && !serverPhotoUrl ? getSpeciesCatalogPhotoUrl(activity) : '';
            return (
              <DialogContent
                data-scodi-bottom-sheet="true"
                style={
                  sheetDragY > 0 || sheetClosing
                    ? {
                        transform: `translateY(${sheetDragY}px)`,
                        transition: sheetTouchStartYRef.current !== null ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
                      }
                    : undefined
                }
                className="top-auto bottom-0 left-0 right-0 translate-x-0 translate-y-0 w-full max-w-full rounded-t-2xl rounded-b-none h-[88dvh] max-h-[88dvh] sm:top-[50%] sm:bottom-auto sm:left-[50%] sm:right-auto sm:translate-x-[-50%] sm:translate-y-[-50%] sm:w-[calc(100vw-2rem)] sm:max-w-xl sm:rounded-2xl sm:h-auto sm:max-h-[88dvh] flex flex-col overflow-hidden p-0 gap-0 border-0 bg-stone-50 shadow-2xl"
              >
                {/* En-tête compacte : Poignée rabattable (clic ou glissement vers le bas) + Espèce + Date */}
                <div
                  className="bg-gradient-to-r from-amber-100 via-amber-50 to-amber-100 px-4 pt-2 pb-2.5 border-b border-amber-200/80 shrink-0 touch-none"
                  onTouchStart={(e) => {
                    if (window.innerWidth >= 640) return;
                    sheetTouchStartYRef.current = e.touches[0]?.clientY ?? null;
                  }}
                  onTouchMove={(e) => {
                    if (sheetTouchStartYRef.current === null || window.innerWidth >= 640) return;
                    const dy = (e.touches[0]?.clientY ?? 0) - sheetTouchStartYRef.current;
                    if (dy > 0) setSheetDragY(dy);
                  }}
                  onTouchEnd={() => {
                    if (sheetTouchStartYRef.current === null) return;
                    sheetTouchStartYRef.current = null;
                    if (sheetDragY > 90) {
                      dismissActivitySheet();
                    } else {
                      setSheetDragY(0);
                    }
                  }}
                  onTouchCancel={() => {
                    sheetTouchStartYRef.current = null;
                    setSheetDragY(0);
                  }}
                >
                  <button
                    type="button"
                    onClick={dismissActivitySheet}
                    aria-label="Rabattre et fermer la fiche"
                    className="sm:hidden w-full flex items-center justify-center py-2 -mt-1 mb-0.5 cursor-pointer active:opacity-70 focus:outline-none"
                  >
                    <span className="w-12 h-1.5 rounded-full bg-amber-400/90 shadow-xs" />
                  </button>
                  <DialogHeader className="space-y-1 text-left">
                    <div className="flex items-start justify-between gap-2 pr-6">
                      <div className="min-w-0">
                        <DialogTitle className="font-serif text-lg sm:text-xl text-amber-950 leading-tight truncate">
                          {speciesName}
                        </DialogTitle>
                        {primarySpecies?.scientificName && (
                          <p className="text-xs text-stone-500 italic truncate mt-0.5">
                            {primarySpecies.scientificName}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs px-2.5 py-0.5 rounded-full font-bold">
                        Qté : {speciesCount}
                      </span>
                    </div>
                    <DialogDescription asChild>
                      <div className="flex items-center flex-wrap gap-1.5 pt-1 text-xs text-amber-800">
                        <span className="font-medium">📅 {safeFormatDate(activity.date, 'dd/MM/yyyy • HH:mm')}</span>
                        {primarySpecies?.sex && primarySpecies.sex !== 'null' && (
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            primarySpecies.sex === 'Mâle' ? 'bg-blue-100 text-blue-800' :
                            primarySpecies.sex === 'Femelle' ? 'bg-pink-100 text-pink-800' :
                            'bg-stone-200 text-stone-700'
                          }`}>
                            {primarySpecies.sex}
                          </span>
                        )}
                        {totalChronoHarvestCount > 1 && (
                          <span className="inline-flex items-center rounded-full bg-amber-200/80 px-2 py-0.5 text-[11px] font-semibold text-amber-950">
                            N° {getActivityChronoNumber(activity, selectedActivityIndex)} / {totalChronoHarvestCount}
                          </span>
                        )}
                        {activity.isOptimistic && (
                          <CarnetHarvestStatusBadge
                            syncStatus={activity.syncStatus}
                            uploadProgress={activity.uploadProgress}
                          />
                        )}
                      </div>
                    </DialogDescription>
                  </DialogHeader>
                </div>

                {/* Contenu scrollable fluide (overscroll-contain) */}
                <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain subtle-scrollbar px-3.5 py-3 space-y-2.5">
                  {/* Bloc Photo compact en haut (tap pour agrandir sans Dialog imbriqué) */}
                  {hasLocalPhoto ? (
                    <button
                      type="button"
                      onClick={() => setZoomPhoto({ localPhotoId: activity.localPhotoId, alt: `Photo: ${speciesName}` })}
                      className="relative w-full rounded-xl overflow-hidden border border-stone-200 bg-stone-900 shadow-sm block text-left group"
                    >
                      <LocalOutboxImage
                        localPhotoId={activity.localPhotoId}
                        alt={`Photo: ${speciesName}`}
                        className="w-full max-h-56 object-cover"
                      />
                      <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/65 text-white text-[11px] font-medium px-2.5 py-1">
                        <ZoomIn className="w-3.5 h-3.5" /> Agrandir
                      </span>
                      <span className="absolute bottom-2 left-2 rounded-full bg-amber-100/95 text-amber-900 text-[10px] font-semibold px-2 py-0.5">
                        Photo locale hors-ligne
                      </span>
                    </button>
                  ) : serverPhotoUrl ? (() => {
                    const matchedPin = findMatchingPinnedEntry(activity, serverPhotoUrl);
                    return (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setZoomPhoto({ src: serverPhotoUrl, alt: `Photo: ${speciesName}` })}
                        className="relative w-full rounded-xl overflow-hidden border border-stone-200 bg-stone-900 shadow-sm block text-left group"
                      >
                        <AuthenticatedImage
                          src={serverPhotoUrl}
                          alt={`Photo: ${speciesName}`}
                          className="w-full max-h-56 object-cover"
                        />
                        <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/65 text-white text-[11px] font-medium px-2.5 py-1">
                          <ZoomIn className="w-3.5 h-3.5" /> Agrandir
                        </span>
                      </button>
                      {matchedPin ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900 min-w-0">
                            <Pin className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                            <span className="truncate">Déjà épinglée au carnet</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleUnpinActivityFromCarnet(matchedPin)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                          >
                            <PinOff className="h-3.5 w-3.5 shrink-0" />
                            <span>Désépingler</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={pinningActivityId === activity.id}
                          onClick={() => void handlePinActivityToCarnet(activity, serverPhotoUrl)}
                          className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap"
                        >
                          {pinningActivityId === activity.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                          ) : (
                            <Pin className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>Épingler au carnet</span>
                        </button>
                      )}
                    </div>
                    );
                  })() : catalogPhotoUrl ? (
                    <button
                      type="button"
                      onClick={() => setZoomPhoto({ src: catalogPhotoUrl, alt: `Photo catalogue: ${speciesName}` })}
                      className="relative w-full rounded-xl overflow-hidden border border-stone-200 bg-white shadow-sm block text-left group"
                    >
                      <AuthenticatedImage
                        src={catalogPhotoUrl}
                        alt={`Photo catalogue: ${speciesName}`}
                        className="w-full max-h-56 object-contain bg-stone-50"
                        fallback={
                          <div className="w-full py-2.5 px-3 bg-stone-100 rounded-xl border border-dashed border-stone-300 text-stone-500 text-xs text-center">
                            Aucune photo jointe à ce prélèvement
                          </div>
                        }
                      />
                      <span className="absolute bottom-2 left-2 rounded-full bg-stone-900/70 text-white text-[10px] font-medium px-2.5 py-0.5">
                        Illustration catalogue
                      </span>
                      <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/65 text-white text-[11px] font-medium px-2.5 py-1">
                        <ZoomIn className="w-3.5 h-3.5" /> Agrandir
                      </span>
                    </button>
                  ) : (
                    <div className="w-full py-2.5 px-3 bg-stone-100 rounded-xl border border-dashed border-stone-300 text-stone-500 text-xs text-center">
                      Aucune photo jointe à ce prélèvement
                    </div>
                  )}

                  {/* Bloc Acteur & Permis compact */}
                  {(activity.hunterName || activity.permitNumber || activity.activityNumber) && (
                    <div className="bg-white px-3.5 py-2.5 rounded-xl border border-stone-200/90 shadow-xs space-y-1.5 text-xs sm:text-sm">
                      <h4 className="font-semibold text-amber-900 flex items-center gap-1.5 text-xs uppercase tracking-wide">
                        <span>👤</span> Acteur et Permis
                      </h4>
                      {activity.hunterName && (
                        <div className="flex justify-between items-center gap-2 border-t border-stone-100 pt-1.5">
                          <span className="text-stone-500">Chasseur</span>
                          <span className="font-semibold text-stone-800 text-right break-words">{activity.hunterName}</span>
                        </div>
                      )}
                      {activity.permitNumber && (
                        <div className="flex justify-between items-center gap-2 border-t border-stone-100 pt-1.5">
                          <span className="text-stone-500">Permis N°</span>
                          <span className="font-mono text-amber-900 font-bold bg-amber-50 border border-amber-200 px-2 py-0.5 rounded text-xs">
                            {activity.permitNumber}
                          </span>
                        </div>
                      )}
                      {activity.activityNumber && (
                        <div className="flex justify-between items-center gap-2 border-t border-stone-100 pt-1.5">
                          <span className="text-stone-500">Référence</span>
                          <span className="font-mono text-stone-700 text-xs">{activity.activityNumber}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Bloc Localisation & GPS compact */}
                  {(activity.region || activity.departement || activity.arrondissement || activity.commune || activity.coordinates || activity.zone) && (
                    <div className="bg-white px-3.5 py-2.5 rounded-xl border border-stone-200/90 shadow-xs space-y-1.5 text-xs sm:text-sm">
                      <h4 className="font-semibold text-amber-900 flex items-center gap-1.5 text-xs uppercase tracking-wide">
                        <span>📍</span> Localisation
                      </h4>
                      {activity.region && (
                        <div className="flex justify-between gap-2 border-t border-stone-100 pt-1.5">
                          <span className="text-stone-500 shrink-0">Région</span>
                          <span className="text-right font-medium text-stone-800 break-words">{activity.region}</span>
                        </div>
                      )}
                      {activity.departement && (
                        <div className="flex justify-between gap-2 border-t border-stone-100 pt-1.5">
                          <span className="text-stone-500 shrink-0">Département</span>
                          <span className="text-right font-medium text-stone-800 break-words">{activity.departement}</span>
                        </div>
                      )}
                      {activity.arrondissement && (
                        <div className="flex justify-between gap-2 border-t border-stone-100 pt-1.5">
                          <span className="text-stone-500 shrink-0">Arrondissement</span>
                          <span className="text-right text-stone-800 break-words">{activity.arrondissement}</span>
                        </div>
                      )}
                      {activity.commune && (
                        <div className="flex justify-between gap-2 border-t border-stone-100 pt-1.5">
                          <span className="text-stone-500 shrink-0">Commune</span>
                          <span className="text-right text-stone-800 break-words">{activity.commune}</span>
                        </div>
                      )}
                      {!activity.region && !activity.departement && activity.zone && !(typeof activity.zone === 'string' && activity.zone.toUpperCase().includes('GPS')) && (
                        <div className="flex justify-between gap-2 border-t border-stone-100 pt-1.5">
                          <span className="text-stone-500 shrink-0">Zone</span>
                          <span className="text-right text-stone-800 break-words">{activity.zone}</span>
                        </div>
                      )}
                      {activity.coordinates && (
                        <div className="flex items-center justify-between gap-2 border-t border-stone-100 pt-1.5">
                          <span className="text-stone-500 shrink-0">GPS</span>
                          <span className="font-mono text-blue-700 bg-blue-50 px-2 py-0.5 rounded text-[11px] border border-blue-100 break-all">
                            {activity.coordinates}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Notes éventuelles */}
                  {activity.notes && (
                    <div className="bg-amber-50 px-3.5 py-2.5 rounded-xl border border-amber-200 text-amber-900 text-xs sm:text-sm">
                      <h4 className="font-semibold mb-1 text-xs uppercase tracking-wide">📝 Notes</h4>
                      <p className="italic text-amber-800">{activity.notes}</p>
                    </div>
                  )}

                  {/* Erreur sync éventuelle sur brouillon local */}
                  {activity.isOptimistic && activity.syncError && (
                    <div className="bg-red-50 px-3.5 py-2 rounded-xl border border-red-200 text-red-800 text-xs">
                      <strong>Statut synchronisation :</strong> {activity.syncError}
                    </div>
                  )}
                </div>

                {/* Pied de page fixe : navigation fluide entre prélèvements */}
                <div
                  className="bg-white px-3.5 pt-2.5 border-t border-stone-200 grid grid-cols-3 gap-2 shrink-0"
                  style={{
                    paddingBottom: 'max(0.625rem, var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)))',
                  }}
                >
                  <Button
                    variant="outline"
                    className="w-full border-amber-300 text-amber-900 bg-amber-50/60 hover:bg-amber-100 text-xs sm:text-sm h-10 px-2"
                    onClick={() => {
                      setZoomPhoto(null);
                      setSelectedActivityIndex(Math.max(0, selectedActivityIndex - 1));
                    }}
                    disabled={selectedActivityIndex === 0}
                  >
                    ← Précédent
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full border-amber-300 text-amber-900 bg-amber-50/60 hover:bg-amber-100 text-xs sm:text-sm h-10 px-2"
                    onClick={() => {
                      setZoomPhoto(null);
                      setSelectedActivityIndex(Math.min(sortedActivities.length - 1, selectedActivityIndex + 1));
                    }}
                    disabled={selectedActivityIndex === sortedActivities.length - 1}
                  >
                    Suivant →
                  </Button>
                  <Button
                    variant="default"
                    className="w-full bg-stone-800 hover:bg-stone-900 text-white text-xs sm:text-sm h-10 px-2"
                    onClick={() => {
                      setZoomPhoto(null);
                      setSelectedActivityIndex(null);
                    }}
                  >
                    Fermer
                  </Button>
                </div>

                {/* Visionneuse photo plein écran intégrée (zéro Dialog imbriqué => zéro blocage tactile) */}
                {zoomPhoto && (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setZoomPhoto(null)}
                    onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') setZoomPhoto(null); }}
                    className="absolute inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-3"
                  >
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setZoomPhoto(null); }}
                      aria-label="Fermer l'aperçu photo"
                      className="absolute top-3 right-3 h-9 w-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
                    >
                      <X className="w-5 h-5" />
                    </button>
                    {zoomPhoto.localPhotoId ? (
                      <LocalOutboxImage
                        localPhotoId={zoomPhoto.localPhotoId}
                        alt={zoomPhoto.alt}
                        className="max-w-full max-h-[78dvh] object-contain rounded-lg"
                      />
                    ) : zoomPhoto.src ? (
                      <AuthenticatedImage
                        src={zoomPhoto.src}
                        alt={zoomPhoto.alt}
                        className="max-w-full max-h-[78dvh] object-contain rounded-lg"
                      />
                    ) : null}
                  </div>
                )}
              </DialogContent>
            );
          })()
        )}
      </Dialog>
    </div>
  );
}
