import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  ClipboardList,
  Cpu,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Globe,
  KeyRound,
  Loader2,
  MapPin,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wifi,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import AuthenticatedImage from '@/components/hunters/AuthenticatedImage';
import AiTaxonomyTab from '@/components/superadmin/AiTaxonomyTab';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/queryClient';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { useVirtualTableWindow } from '@/hooks/useVirtualTableWindow';
import { exportArrayToCsv } from '@/utils/export';
import { resolveApiUrl } from '@/utils/environment';
import { compressImageFileToDataUrlWebp } from '../../../../shared/imageCompression';

type AiMode = 'vision_api' | 'bioclip_local' | 'hybrid';
type VisionProvider = 'gemini' | 'openai' | 'openai_compatible';
type CustomAiEngineType =
  | 'bioclip_local'
  | 'ollama'
  | 'gemini'
  | 'openai'
  | 'deepseek'
  | 'openrouter'
  | 'mistral'
  | 'groq'
  | 'huggingface'
  | 'github'
  | 'kaggle'
  | 'openai_compatible';

const ENGINE_TYPE_LABELS: Record<CustomAiEngineType, string> = {
  bioclip_local: 'Local HTTP',
  ollama: 'Ollama local',
  gemini: 'Gemini',
  openai: 'OpenAI',
  deepseek: 'DeepSeek',
  openrouter: 'OpenRouter',
  mistral: 'Mistral Vision',
  groq: 'Groq',
  huggingface: 'Hugging Face',
  github: 'GitHub',
  kaggle: 'Kaggle',
  openai_compatible: 'Compatible OpenAI',
};

const ENGINE_DEFAULT_ENDPOINTS: Record<CustomAiEngineType, string> = {
  bioclip_local: 'http://127.0.0.1:8091',
  ollama: 'http://127.0.0.1:11434',
  gemini: 'https://generativelanguage.googleapis.com',
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  mistral: 'https://api.mistral.ai/v1',
  groq: 'https://api.groq.com/openai/v1',
  huggingface: 'https://router.huggingface.co/v1',
  github: 'https://models.inference.ai.azure.com',
  kaggle: 'https://www.kaggle.com/api/v1',
  openai_compatible: '',
};

interface CustomAiModelEntry {
  id: string;
  name: string;
  engineType: CustomAiEngineType;
  modelId: string;
  endpointUrl: string;
  hasApiKey?: boolean;
  maskedApiKey?: string | null;
  apiKey?: string;
  notes?: string;
}

interface AiSpeciesConfig {
  id: number;
  enabled: boolean;
  mode: AiMode;
  visionProvider: VisionProvider;
  visionModel: string;
  visionBaseUrl: string;
  hasVisionApiKey: boolean;
  maskedVisionApiKey: string | null;
  bioclipUrl: string;
  autoAnalyzeOnSubmit: boolean;
  autoAnalyzeUnknownOnly: boolean;
  minConfidencePct: number;
  hybridEscalationPct: number;
  dailyQuotaLimit: number;
  customModels: CustomAiModelEntry[];
  updatedAt: string | null;
  updatedByName: string | null;
}

interface TopAlertRegion {
  region: string;
  alertsCount: number;
  nonConformeCount: number;
  mismatchCount: number;
  unknownCount: number;
  totalCount: number;
}

interface AiStats {
  totalAnalyses: number;
  todayAnalyses: number;
  matchCount: number;
  mismatchCount: number;
  unknownIdentifiedCount: number;
  noAnimalCount?: number;
  inconclusiveCount: number;
  avgConfidencePct: number;
  totalCorrections: number;
  aiAssistedCorrections: number;
  todayCorrections: number;
  topAlertRegions?: TopAlertRegion[];
}

interface CorrectionLogItem {
  id: number;
  recordSource: string;
  recordId: number;
  hunterName: string | null;
  permitNumber: string | null;
  region: string | null;
  photoName: string | null;
  hasBeforePhoto?: boolean;
  hasAfterPhoto?: boolean;
  photoWasReplaced?: boolean;
  originalAiFlagStatus?: string | null;
  beforePhotoUrl?: string;
  afterPhotoUrl?: string;
  originalSpeciesName: string | null;
  originalScientificName: string | null;
  originalQuantity: number | null;
  correctedSpeciesName: string | null;
  correctedScientificName: string | null;
  correctedQuantity: number | null;
  aiSuggestedSpeciesFr: string | null;
  aiSuggestedScientificName: string | null;
  aiConfidencePct: number | null;
  aiMatchStatus: string | null;
  appliedAiSuggestion: boolean;
  correctionNote: string | null;
  correctedByName: string | null;
  correctedByRole: string | null;
  createdAt: string;
}

const DEFAULT_CONFIG_VALUES = {
  mode: 'bioclip_local' as AiMode,
  visionProvider: 'gemini' as VisionProvider,
  visionModel: 'gemini-2.5-flash-lite',
  visionBaseUrl: '',
  bioclipUrl: 'http://127.0.0.1:8091',
  autoAnalyzeOnSubmit: true,
  minConfidencePct: 60,
  hybridEscalationPct: 75,
  dailyQuotaLimit: 500,
};

const DEFAULT_MODELS: Record<VisionProvider, string> = {
  gemini: 'gemini-2.5-flash-lite',
  openai: 'gpt-4o-mini',
  openai_compatible: 'llama3.2-vision',
};

const BUILTIN_MODEL_PRESETS: Array<CustomAiModelEntry & { builtin: true }> = [
  {
    id: 'builtin-bioclip-vps',
    name: 'BioCLIP + Filtre anti-objet (VPS)',
    engineType: 'bioclip_local',
    modelId: 'hf-hub:imageomics/bioclip',
    endpointUrl: 'http://127.0.0.1:8091',
    notes: 'Moteur souverain hors-ligne sur VPS (0 coût API)',
    builtin: true,
  },
  {
    id: 'builtin-gemini-flash-lite',
    name: 'Google Gemini 2.5 Flash-Lite',
    engineType: 'gemini',
    modelId: 'gemini-2.5-flash-lite',
    endpointUrl: 'https://generativelanguage.googleapis.com',
    notes: 'API Vision Google recommandée pour les clés récentes',
    builtin: true,
  },
  {
    id: 'builtin-openai-mini',
    name: 'OpenAI GPT-4o-mini',
    engineType: 'openai',
    modelId: 'gpt-4o-mini',
    endpointUrl: 'https://api.openai.com/v1',
    notes: 'API Vision OpenAI',
    builtin: true,
  },
];

function formatAlertStatusLabel(status?: string | null): string {
  switch (status) {
    case 'no_animal':
      return 'Photo non conforme';
    case 'mismatch':
      return 'Écart détecté';
    case 'unknown_identified':
      return 'Inconnue identifiée';
    case 'match':
      return 'Conforme';
    case 'inconclusive':
      return 'Incertain';
    default:
      return 'Sans analyse';
  }
}

async function fetchImageAsJpegDataUrl(url: string): Promise<string | null> {
  try {
    const res = await authenticatedFetch(resolveApiUrl(url));
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image non lisible'));
        el.src = objUrl;
      });
      const maxDim = 420;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round((img.naturalWidth || 200) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || 200) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.85);
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return null;
  }
}

export default function AiSpeciesPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'config' | 'test' | 'journal' | 'taxonomy'>('config');
  const [analysisOpen, setAnalysisOpen] = useState(false);

  // Formulaire de configuration + verrouillage par champ avec crayon (anti-modification brusque)
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<AiMode>('bioclip_local');
  const [visionProvider, setVisionProvider] = useState<VisionProvider>('gemini');
  const [visionModel, setVisionModel] = useState('gemini-2.5-flash-lite');
  const [visionBaseUrl, setVisionBaseUrl] = useState('');
  const [visionApiKeyDraft, setVisionApiKeyDraft] = useState('');
  const [bioclipUrl, setBioclipUrl] = useState('http://127.0.0.1:8091');
  const [autoAnalyzeOnSubmit, setAutoAnalyzeOnSubmit] = useState(true);
  const [minConfidencePct, setMinConfidencePct] = useState(60);
  const [hybridEscalationPct, setHybridEscalationPct] = useState(75);
  const [dailyQuotaLimit, setDailyQuotaLimit] = useState(500);
  const [customModels, setCustomModels] = useState<CustomAiModelEntry[]>([]);
  const [unlockedFields, setUnlockedFields] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [resetDefaultsOpen, setResetDefaultsOpen] = useState(false);

  // Ajout / découverte / détails / suppression dynamique d'un modèle IA
  const [addModelOpen, setAddModelOpen] = useState(false);
  const [newModelName, setNewModelName] = useState('');
  const [newModelType, setNewModelType] = useState<CustomAiEngineType>('ollama');
  const [newModelId, setNewModelId] = useState('');
  const [newModelEndpoint, setNewModelEndpoint] = useState('http://127.0.0.1:11434');
  const [newModelApiKey, setNewModelApiKey] = useState('');
  const [newModelNotes, setNewModelNotes] = useState('');
  const [discoveringModels, setDiscoveringModels] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<
    Array<{ id: string; label: string; details?: string }>
  >([]);
  const [discoverMessage, setDiscoverMessage] = useState<string | null>(null);
  const [selectedCustomModelKeyId, setSelectedCustomModelKeyId] = useState<string | null>(null);
  const [detailModel, setDetailModel] = useState<(CustomAiModelEntry & { builtin?: boolean }) | null>(null);
  const [deletingModel, setDeletingModel] = useState<CustomAiModelEntry | null>(null);

  // Test connexion et test photo
  const [testingConn, setTestingConn] = useState(false);
  const [connResult, setConnResult] = useState<{ ok: boolean; details: string; latencyMs: number } | null>(null);
  const [testPhotoPreview, setTestPhotoPreview] = useState<string | null>(null);
  const [testingPhoto, setTestingPhoto] = useState(false);
  const [testPhotoResult, setTestPhotoResult] = useState<any | null>(null);

  // Journal des corrections : filtres intelligents (alerte IA, confiance %, région) + aperçu Avant/Après + exports
  const [journalSearch, setJournalSearch] = useState('');
  const deferredSearch = useDeferredValue(journalSearch);
  const [alertFilter, setAlertFilter] = useState<string>('all');
  const [confidenceFilter, setConfidenceFilter] = useState<string>('all');
  const [regionFilter, setRegionFilter] = useState<string>('all');
  const [previewLog, setPreviewLog] = useState<CorrectionLogItem | null>(null);
  const [deletingLog, setDeletingLog] = useState<CorrectionLogItem | null>(null);
  const [deletingLogPending, setDeletingLogPending] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const toggleFieldUnlock = (field: string) =>
    setUnlockedFields((prev) => ({ ...prev, [field]: !prev[field] }));

  const { data: configRes } = useQuery<{ config: AiSpeciesConfig }>({
    queryKey: ['/api/superadmin/ai-species/config'],
    queryFn: () =>
      apiRequest({ url: '/api/superadmin/ai-species/config', method: 'GET' }),
  });

  const { data: statsRes } = useQuery<{ stats: AiStats }>({
    queryKey: ['/api/superadmin/ai-species/stats'],
    queryFn: () =>
      apiRequest({ url: '/api/superadmin/ai-species/stats', method: 'GET' }),
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const { data: logsRes, isLoading: logsLoading } = useQuery<{ items: CorrectionLogItem[] }>({
    queryKey: ['/api/superadmin/ai-species/correction-logs'],
    queryFn: () =>
      apiRequest({
        url: '/api/superadmin/ai-species/correction-logs?limit=500',
        method: 'GET',
      }),
    enabled: activeTab === 'journal',
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const handleConfirmDeleteLog = async () => {
    if (!deletingLog || deletingLogPending) return;
    setDeletingLogPending(true);
    try {
      await apiRequest({
        url: `/api/superadmin/ai-species/correction-logs/${deletingLog.id}`,
        method: 'DELETE',
      });
      if (previewLog?.id === deletingLog.id) {
        setPreviewLog(null);
      }
      setDeletingLog(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['/api/superadmin/ai-species/correction-logs'] }),
        queryClient.invalidateQueries({ queryKey: ['/api/superadmin/ai-species/stats'] }),
        queryClient.invalidateQueries({ queryKey: ['/api/hunting-activities/admin/prelevements/correction-logs'] }),
      ]);
      toast({
        title: 'Entrée supprimée',
        description: 'La ligne a été supprimée définitivement du journal partout dans le système.',
      });
    } catch (err: any) {
      toast({
        title: 'Suppression impossible',
        description: err?.message || "Impossible de supprimer cette entrée du journal.",
        variant: 'destructive',
      });
    } finally {
      setDeletingLogPending(false);
    }
  };

  const cfg = configRes?.config;
  const stats = statsRes?.stats;

  useEffect(() => {
    if (!cfg) return;
    setEnabled(cfg.enabled);
    setMode(cfg.mode);
    setVisionProvider(cfg.visionProvider);
    setVisionModel(cfg.visionModel);
    setVisionBaseUrl(cfg.visionBaseUrl || '');
    setBioclipUrl(cfg.bioclipUrl || 'http://127.0.0.1:8091');
    setAutoAnalyzeOnSubmit(cfg.autoAnalyzeOnSubmit);
    setMinConfidencePct(cfg.minConfidencePct);
    setHybridEscalationPct(cfg.hybridEscalationPct);
    setDailyQuotaLimit(cfg.dailyQuotaLimit);
    setCustomModels(Array.isArray(cfg.customModels) ? cfg.customModels : []);
    setUnlockedFields({});
  }, [cfg]);

  const handleSaveConfig = async (overrideModels?: CustomAiModelEntry[]) => {
    setSaving(true);
    try {
      await apiRequest({
        url: '/api/superadmin/ai-species/config',
        method: 'PUT',
        data: {
          enabled,
          mode,
          visionProvider,
          visionModel: visionModel.trim() || DEFAULT_MODELS[visionProvider],
          visionBaseUrl: visionBaseUrl.trim(),
          ...(visionApiKeyDraft.trim()
            ? { visionApiKey: visionApiKeyDraft.trim() }
            : selectedCustomModelKeyId
              ? { useCustomModelKeyId: selectedCustomModelKeyId }
              : {}),
          bioclipUrl: bioclipUrl.trim() || 'http://127.0.0.1:8091',
          autoAnalyzeOnSubmit,
          autoAnalyzeUnknownOnly: false,
          minConfidencePct,
          hybridEscalationPct,
          dailyQuotaLimit,
          customModels: overrideModels ?? customModels,
        },
      });
      setVisionApiKeyDraft('');
      setSelectedCustomModelKeyId(null);
      setUnlockedFields({});
      await queryClient.invalidateQueries({ queryKey: ['/api/superadmin/ai-species/config'] });
      toast({
        title: 'Configuration enregistrée',
        description: 'Les paramètres Assistant de vérification des espèces sont actifs.',
      });
    } catch (err: any) {
      toast({
        title: 'Erreur de sauvegarde',
        description: err?.message || 'Impossible de sauvegarder la configuration Assistant.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreDefaults = () => {
    setMode(DEFAULT_CONFIG_VALUES.mode);
    setVisionProvider(DEFAULT_CONFIG_VALUES.visionProvider);
    setVisionModel(DEFAULT_CONFIG_VALUES.visionModel);
    setVisionBaseUrl(DEFAULT_CONFIG_VALUES.visionBaseUrl);
    setBioclipUrl(DEFAULT_CONFIG_VALUES.bioclipUrl);
    setAutoAnalyzeOnSubmit(DEFAULT_CONFIG_VALUES.autoAnalyzeOnSubmit);
    setMinConfidencePct(DEFAULT_CONFIG_VALUES.minConfidencePct);
    setHybridEscalationPct(DEFAULT_CONFIG_VALUES.hybridEscalationPct);
    setDailyQuotaLimit(DEFAULT_CONFIG_VALUES.dailyQuotaLimit);
    setVisionApiKeyDraft('');
    setUnlockedFields({});
    setResetDefaultsOpen(false);
    toast({
      title: 'Valeurs par défaut restaurées',
      description: 'Cliquez sur « Enregistrer » pour appliquer ces valeurs en base.',
    });
  };

  const handleApplyCatalogModel = (entry: CustomAiModelEntry) => {
    if (entry.engineType === 'kaggle') {
      toast({
        title: `Source Kaggle enregistrée : ${entry.name}`,
        description:
          'Kaggle sert de registre de poids/notebooks : déployez le modèle dans un service local HTTP (BioCLIP/Python) pour une inférence temps réel < 1 s.',
      });
      return;
    }
    if (entry.engineType === 'github' && entry.endpointUrl.includes('github.com/')) {
      toast({
        title: `Dépôt GitHub enregistré : ${entry.name}`,
        description:
          'Un dépôt de code GitHub n’est pas une API d’inférence directe. Pour l’inférence directe avec token GitHub, utilisez GitHub Models (models.inference.ai.azure.com).',
      });
      return;
    }

    if (entry.engineType === 'bioclip_local') {
      setMode('bioclip_local');
      if (entry.endpointUrl) setBioclipUrl(entry.endpointUrl);
      setSelectedCustomModelKeyId(null);
    } else if (entry.engineType === 'ollama') {
      setMode('vision_api');
      setVisionProvider('openai_compatible');
      if (entry.modelId) setVisionModel(entry.modelId);
      const raw = (entry.endpointUrl || 'http://127.0.0.1:11434').trim().replace(/\/+$/, '');
      setVisionBaseUrl(raw.endsWith('/v1') ? raw : `${raw}/v1`);
      setSelectedCustomModelKeyId(null);
    } else if (entry.engineType === 'gemini' || entry.engineType === 'openai') {
      setMode('vision_api');
      setVisionProvider(entry.engineType);
      if (entry.modelId) setVisionModel(entry.modelId);
      setVisionBaseUrl(entry.endpointUrl || ENGINE_DEFAULT_ENDPOINTS[entry.engineType]);
      setSelectedCustomModelKeyId(entry.hasApiKey ? entry.id : null);
    } else {
      // DeepSeek, OpenRouter, Mistral, Groq, Hugging Face Inference Router, GitHub Models, Compatible OpenAI
      setMode('vision_api');
      setVisionProvider('openai_compatible');
      if (entry.modelId) setVisionModel(entry.modelId);
      setVisionBaseUrl(entry.endpointUrl || ENGINE_DEFAULT_ENDPOINTS[entry.engineType] || '');
      setSelectedCustomModelKeyId(entry.hasApiKey ? entry.id : null);
    }
    setConnResult(null);
    toast({
      title: `Modèle sélectionné : ${entry.name}`,
      description: 'Testez la connexion puis cliquez sur « Enregistrer » pour l’activer.',
    });
  };

  const handleEngineTypeChangeInModal = (nextType: CustomAiEngineType) => {
    setNewModelType(nextType);
    setDiscoveredModels([]);
    setDiscoverMessage(null);
    setNewModelEndpoint(ENGINE_DEFAULT_ENDPOINTS[nextType] || '');
    if (nextType === 'ollama' || nextType === 'bioclip_local') {
      setNewModelApiKey('');
    }
  };

  const handleDiscoverModels = async () => {
    setDiscoveringModels(true);
    setDiscoverMessage(null);
    try {
      const res: {
        ok: boolean;
        models: Array<{ id: string; label: string; details?: string }>;
        resolvedEndpoint?: string;
        message?: string;
      } = await apiRequest({
        url: '/api/superadmin/ai-species/discover-models',
        method: 'POST',
        data: {
          engineType: newModelType,
          endpointUrl: newModelEndpoint.trim() || undefined,
          apiKey: newModelApiKey.trim() || undefined,
        },
      });
      const list = Array.isArray(res?.models) ? res.models : [];
      setDiscoveredModels(list);
      setDiscoverMessage(res?.message || (list.length > 0 ? `${list.length} modèle(s) trouvé(s).` : 'Aucun modèle trouvé.'));
      if (list.length > 0 && !newModelId.trim()) {
        setNewModelId(list[0].id);
        if (!newModelName.trim()) setNewModelName(list[0].label);
      }
    } catch (err: any) {
      setDiscoveredModels([]);
      setDiscoverMessage(err?.message || 'Impossible de lister les modèles.');
    } finally {
      setDiscoveringModels(false);
    }
  };

  const handleAddCustomModel = async () => {
    const cleanName = newModelName.trim() || newModelId.trim();
    const cleanModelId = newModelId.trim();
    const cleanEndpoint = newModelEndpoint.trim();
    if (!cleanName) {
      toast({
        title: 'Nom requis',
        description: 'Sélectionnez un modèle ou indiquez un nom explicite.',
        variant: 'destructive',
      });
      return;
    }
    if (newModelType === 'bioclip_local' && !cleanEndpoint) {
      toast({
        title: 'URL requise',
        description: 'Renseignez l’URL HTTP du moteur local (ex. http://127.0.0.1:8092).',
        variant: 'destructive',
      });
      return;
    }
    if (newModelType !== 'bioclip_local' && !cleanModelId) {
      toast({
        title: 'Identifiant modèle requis',
        description: 'Sélectionnez un modèle dans la liste ou saisissez son identifiant technique.',
        variant: 'destructive',
      });
      return;
    }

    const entry: CustomAiModelEntry = {
      id: `custom-${Date.now().toString(36)}`,
      name: cleanName,
      engineType: newModelType,
      modelId: cleanModelId || cleanName,
      endpointUrl:
        newModelType === 'ollama'
          ? (cleanEndpoint || 'http://127.0.0.1:11434').replace(/\/+$/, '')
          : cleanEndpoint,
      ...(newModelApiKey.trim() ? { apiKey: newModelApiKey.trim() } : {}),
      notes: newModelNotes.trim() || undefined,
    };
    const nextList = [...customModels, entry];
    setCustomModels(nextList);
    setAddModelOpen(false);
    setNewModelName('');
    setNewModelId('');
    setNewModelApiKey('');
    setNewModelNotes('');
    setDiscoveredModels([]);
    setDiscoverMessage(null);
    await handleSaveConfig(nextList);
  };

  const handleConfirmDeleteCustomModel = async () => {
    if (!deletingModel) return;
    const nextList = customModels.filter((m) => m.id !== deletingModel.id);
    setCustomModels(nextList);
    setDeletingModel(null);
    await handleSaveConfig(nextList);
  };

  const handleClearKey = async () => {
    setSaving(true);
    try {
      await apiRequest({
        url: '/api/superadmin/ai-species/config',
        method: 'PUT',
        data: { clearVisionApiKey: true },
      });
      setVisionApiKeyDraft('');
      await queryClient.invalidateQueries({ queryKey: ['/api/superadmin/ai-species/config'] });
      toast({ title: 'Clé API supprimée', description: 'La clé chiffrée a été effacée du coffre-fort.' });
    } catch (err: any) {
      toast({
        title: 'Erreur',
        description: err?.message || 'Impossible de supprimer la clé.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setConnResult(null);
    try {
      const res: { ok: boolean; details: string; latencyMs: number } = await apiRequest({
        url: '/api/superadmin/ai-species/test-connection',
        method: 'POST',
        data: {
          mode,
          visionProvider,
          visionModel,
          visionBaseUrl,
          ...(visionApiKeyDraft.trim() ? { visionApiKey: visionApiKeyDraft.trim() } : {}),
          bioclipUrl,
        },
      });
      setConnResult(res);
      toast({
        title: res.ok ? 'Connexion Assistant réussie' : 'Échec de connexion Assistant',
        description: `${res.details} (${res.latencyMs} ms)`,
        variant: res.ok ? 'default' : 'destructive',
      });
    } catch (err: any) {
      setConnResult({ ok: false, details: err?.message || 'Erreur réseau', latencyMs: 0 });
    } finally {
      setTestingConn(false);
    }
  };

  const handleSelectTestPhoto = async (file: File | null) => {
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrlWebp(file, {
        maxDimension: 1280,
        quality: 0.82,
      });
      setTestPhotoPreview(compressed.dataUrl);
      setTestPhotoResult(null);
    } catch (err: any) {
      toast({
        title: 'Photo invalide',
        description: err?.message || 'Impossible de préparer cette image.',
        variant: 'destructive',
      });
    }
  };

  const handleRunPhotoTest = async () => {
    if (!testPhotoPreview) return;
    setTestingPhoto(true);
    setTestPhotoResult(null);
    try {
      const res: { ok: boolean; analysis: any } = await apiRequest({
        url: '/api/superadmin/ai-species/test-photo',
        method: 'POST',
        data: {
          photoDataUrl: testPhotoPreview,
          declaredSpeciesName: null,
        },
      });
      setTestPhotoResult(res.analysis);
    } catch (err: any) {
      toast({
        title: 'Analyse impossible',
        description: err?.message || "L'analyse de test a échoué.",
        variant: 'destructive',
      });
    } finally {
      setTestingPhoto(false);
    }
  };

  const availableRegions = useMemo(() => {
    const set = new Set<string>();
    for (const item of logsRes?.items || []) {
      if (item.region && item.region.trim()) set.add(item.region.trim());
    }
    for (const r of stats?.topAlertRegions || []) {
      if (r.region && r.region !== 'Non renseignée') set.add(r.region);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [logsRes?.items, stats?.topAlertRegions]);

  const filteredLogs = useMemo(() => {
    const items = logsRes?.items || [];
    const q = deferredSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (alertFilter === 'alerts_only') {
        if (!['no_animal', 'mismatch', 'unknown_identified'].includes(String(item.aiMatchStatus || ''))) {
          return false;
        }
      } else if (alertFilter === 'none') {
        if (item.aiMatchStatus) return false;
      } else if (alertFilter !== 'all') {
        if (item.aiMatchStatus !== alertFilter) return false;
      }

      if (regionFilter !== 'all') {
        if ((item.region || '').trim().toLowerCase() !== regionFilter.trim().toLowerCase()) {
          return false;
        }
      }

      if (confidenceFilter !== 'all') {
        const pct = item.aiConfidencePct;
        if (pct == null) return false;
        if (confidenceFilter === 'high' && pct < 80) return false;
        if (confidenceFilter === 'medium' && (pct < 60 || pct >= 80)) return false;
        if (confidenceFilter === 'low' && pct >= 60) return false;
      }

      if (!q) return true;
      const hay = [
        item.hunterName,
        item.permitNumber,
        item.region,
        item.originalSpeciesName,
        item.correctedSpeciesName,
        item.aiSuggestedSpeciesFr,
        item.correctedByName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [logsRes?.items, deferredSearch, alertFilter, confidenceFilter, regionFilter]);

  const handleExportJournalExcel = () => {
    const header = [
      'Date',
      'Région',
      'Chasseur',
      'Permis',
      'Déclaré initialement',
      'Qté initiale',
      'Statut alerte Assistant',
      'Proposition Assistant',
      'Nom scientifique Assistant',
      'Confiance Assistant (%)',
      'Correction retenue',
      'Nom scientifique retenu',
      'Corrigé par',
      'Motif',
    ];
    const rows = filteredLogs.map((log) => [
      new Date(log.createdAt).toLocaleString('fr-FR'),
      log.region || '-',
      log.hunterName || '-',
      log.permitNumber || '-',
      log.originalSpeciesName || 'Inconnue',
      String(log.originalQuantity ?? 1),
      formatAlertStatusLabel(log.aiMatchStatus),
      log.aiSuggestedSpeciesFr || '-',
      log.aiSuggestedScientificName || '-',
      log.aiConfidencePct != null ? String(log.aiConfidencePct) : '-',
      log.correctedSpeciesName || '-',
      log.correctedScientificName || '-',
      `${log.correctedByName || '-'} (${log.correctedByRole || '-'})`,
      log.correctionNote || '-',
    ]);
    exportArrayToCsv(`journal_ia_corrections_${new Date().toISOString().slice(0, 10)}.csv`, header, rows);
  };

  const handleExportJournalPdf = async (singleLog?: CorrectionLogItem) => {
    const targetLogs = singleLog ? [singleLog] : filteredLogs;
    if (targetLogs.length === 0) return;
    setExportingPdf(true);
    try {
      const [{ jsPDF }, autoTableMod] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ]);
      const autoTable = (autoTableMod as any).default || (autoTableMod as any);
      const doc = new jsPDF({
        orientation: singleLog ? 'portrait' : 'landscape',
        unit: 'mm',
        format: 'a4',
      });

      const title = singleLog
        ? `SYSCoDi - Fiche de correction Avant / Après (#${singleLog.id})`
        : 'SYSCoDi - Journal Assistant des alertes et corrections de prélèvements';
      doc.setFontSize(13);
      doc.setTextColor(11, 93, 63);
      doc.text(title, 14, 15);

      doc.setFontSize(9);
      doc.setTextColor(90, 100, 115);
      const filterSummary = singleLog
        ? `Chasseur : ${singleLog.hunterName || '-'} | Permis : ${singleLog.permitNumber || '-'} | Région : ${singleLog.region || '-'}`
        : `Édité le ${new Date().toLocaleString('fr-FR')} | ${targetLogs.length} entrée(s) | Filtre alerte : ${alertFilter} | Confiance : ${confidenceFilter} | Région : ${regionFilter}`;
      doc.text(filterSummary, 14, 21);

      if (singleLog) {
        const [beforeImg, afterImg] = await Promise.all([
          singleLog.beforePhotoUrl ? fetchImageAsJpegDataUrl(singleLog.beforePhotoUrl) : Promise.resolve(null),
          singleLog.afterPhotoUrl ? fetchImageAsJpegDataUrl(singleLog.afterPhotoUrl) : Promise.resolve(null),
        ]);

        doc.setFontSize(10);
        doc.setTextColor(30, 41, 59);
        doc.text('AVANT (Déclaration initiale)', 14, 31);
        doc.text('APRÈS (Correction retenue)', 110, 31);

        doc.setDrawColor(203, 213, 225);
        doc.rect(14, 34, 86, 62);
        doc.rect(110, 34, 86, 62);

        if (beforeImg) {
          doc.addImage(beforeImg, 'JPEG', 16, 36, 82, 58, undefined, 'FAST');
        } else {
          doc.setFontSize(9);
          doc.setTextColor(148, 163, 184);
          doc.text('Aucune photo disponible', 35, 65);
        }
        if (afterImg) {
          doc.addImage(afterImg, 'JPEG', 112, 36, 82, 58, undefined, 'FAST');
        } else {
          doc.setFontSize(9);
          doc.setTextColor(148, 163, 184);
          doc.text('Aucune photo disponible', 131, 65);
        }

        autoTable(doc, {
          startY: 104,
          head: [['Champ', 'Avant (Déclaré)', 'Proposition Assistant', 'Après (Retenu)']],
          body: [
            [
              'Espèce',
              singleLog.originalSpeciesName || 'Inconnue',
              singleLog.aiSuggestedSpeciesFr
                ? `${singleLog.aiSuggestedSpeciesFr} (${singleLog.aiConfidencePct ?? 0} %)`
                : formatAlertStatusLabel(singleLog.aiMatchStatus),
              singleLog.correctedSpeciesName || '-',
            ],
            [
              'Nom scientifique',
              singleLog.originalScientificName || '-',
              singleLog.aiSuggestedScientificName || '-',
              singleLog.correctedScientificName || '-',
            ],
            [
              'Quantité',
              String(singleLog.originalQuantity ?? 1),
              '-',
              String(singleLog.correctedQuantity ?? singleLog.originalQuantity ?? 1),
            ],
            [
              'Région / Agent',
              singleLog.region || '-',
              formatAlertStatusLabel(singleLog.aiMatchStatus),
              `${singleLog.correctedByName || '-'} (${singleLog.correctedByRole || '-'})`,
            ],
            [
              'Motif / Date',
              new Date(singleLog.createdAt).toLocaleString('fr-FR'),
              singleLog.photoWasReplaced ? 'Photo remplacée' : 'Photo conservée',
              singleLog.correctionNote || '-',
            ],
          ],
          styles: { fontSize: 9, cellPadding: 3 },
          headStyles: { fillColor: [11, 93, 63], textColor: 255 },
        });

        doc.save(`fiche_correction_ia_${singleLog.id}.pdf`);
      } else {
        // Précharger les miniatures Avant / Après pour les 15 premières lignes filtrées
        const thumbMap = new Map<number, { before: string | null; after: string | null }>();
        const subsetForThumbs = targetLogs.slice(0, 15);
        await Promise.all(
          subsetForThumbs.map(async (log) => {
            const [before, after] = await Promise.all([
              log.beforePhotoUrl ? fetchImageAsJpegDataUrl(log.beforePhotoUrl) : Promise.resolve(null),
              log.afterPhotoUrl ? fetchImageAsJpegDataUrl(log.afterPhotoUrl) : Promise.resolve(null),
            ]);
            thumbMap.set(log.id, { before, after });
          })
        );

        autoTable(doc, {
          startY: 26,
          head: [[
            'Date',
            'Région',
            'Chasseur / Permis',
            'Avant',
            'Après',
            'Déclaré',
            'Alerte / Assistant',
            'Corrigé',
            'Agent',
          ]],
          body: targetLogs.map((log) => [
            new Date(log.createdAt).toLocaleDateString('fr-FR'),
            log.region || '-',
            `${log.hunterName || '-'}\n${log.permitNumber || '-'}`,
            '',
            '',
            `${log.originalSpeciesName || 'Inconnue'}\nQté ${log.originalQuantity ?? 1}`,
            `${formatAlertStatusLabel(log.aiMatchStatus)}\n${
              log.aiSuggestedSpeciesFr
                ? `${log.aiSuggestedSpeciesFr} (${log.aiConfidencePct ?? 0} %)`
                : '-'
            }`,
            `${log.correctedSpeciesName || '-'}\n${log.correctedScientificName || ''}`.trim(),
            `${log.correctedByName || '-'}\n${log.correctedByRole || ''}`.trim(),
          ]),
          styles: { fontSize: 8, cellPadding: 2, minCellHeight: 16, valign: 'middle' },
          headStyles: { fillColor: [11, 93, 63], textColor: 255, minCellHeight: 8 },
          columnStyles: {
            3: { cellWidth: 18 },
            4: { cellWidth: 18 },
          },
          didDrawCell: (data: any) => {
            if (data.section !== 'body') return;
            if (data.column.index !== 3 && data.column.index !== 4) return;
            const rowLog = targetLogs[data.row.index];
            if (!rowLog) return;
            const imgs = thumbMap.get(rowLog.id);
            const imgData = data.column.index === 3 ? imgs?.before : imgs?.after;
            if (imgData) {
              try {
                doc.addImage(imgData, 'JPEG', data.cell.x + 1.5, data.cell.y + 1.5, 15, 13, undefined, 'FAST');
              } catch {}
            }
          },
        });

        doc.save(`journal_ia_corrections_${new Date().toISOString().slice(0, 10)}.pdf`);
      }

      toast({
        title: 'Export PDF généré',
        description: singleLog
          ? 'La fiche Avant / Après avec photos a été téléchargée.'
          : `${targetLogs.length} entrée(s) exportée(s) en PDF avec aperçus Avant / Après.`,
      });
    } catch (err: any) {
      toast({
        title: 'Export PDF impossible',
        description: err?.message || 'Une erreur est survenue pendant la génération du PDF.',
        variant: 'destructive',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const {
    scrollRef: tableScrollRef,
    onScroll: handleTableScroll,
    visibleItems: visibleLogs,
    topSpacerHeight: topSpacerPx,
    bottomSpacerHeight: bottomSpacerPx,
  } = useVirtualTableWindow(filteredLogs, {
    rowHeight: 58,
    overscan: 8,
    resetKey: `${deferredSearch}-${alertFilter}-${confidenceFilter}-${regionFilter}`,
  });

  const allCatalogModels = useMemo(
    () => [
      ...BUILTIN_MODEL_PRESETS,
      ...customModels.map((m) => ({ ...m, builtin: false as const })),
    ],
    [customModels]
  );

  return (
    <div className="scodi-table-page">
      {/* En-tête épuré directement sur le fond neutre */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground min-w-0">
          Pilotage des moteurs Assistant, catalogue dynamique des modèles, suivi des alertes régionales et journal des corrections Avant / Après.
        </p>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Badge
            variant={enabled ? 'default' : 'secondary'}
            className={`whitespace-nowrap shrink-0 ${
              enabled
                ? 'bg-emerald-100 text-emerald-900 border border-emerald-300 hover:bg-emerald-100'
                : ''
            }`}
          >
            {enabled ? 'Actif' : 'Désactivé'}
          </Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setAnalysisOpen(true)}
            className="whitespace-nowrap shrink-0"
          >
            <BarChart3 className="w-4 h-4 mr-1.5" />
            Analyse
          </Button>
          {activeTab === 'config' && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setResetDefaultsOpen(true)}
                className="whitespace-nowrap shrink-0"
                title="Restaurer les paramètres Assistant par défaut"
              >
                <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                Valeurs par défaut
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => void handleSaveConfig()}
                className="bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
              >
                {saving ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Save className="w-4 h-4 mr-1.5" />}
                Enregistrer
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Onglets de navigation (vert clair actif conformément à la capture 1) */}
      <div className="shrink-0 flex flex-wrap items-center gap-1.5 bg-card border border-border rounded-lg p-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('config')}
          className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
            activeTab === 'config'
              ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
              : 'text-muted-foreground hover:bg-muted border border-transparent'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" />
          Configuration et moteurs
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('test')}
          className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
            activeTab === 'test'
              ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
              : 'text-muted-foreground hover:bg-muted border border-transparent'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          Tester sur une photo
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('journal')}
          className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
            activeTab === 'journal'
              ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
              : 'text-muted-foreground hover:bg-muted border border-transparent'
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5" />
          Journal des corrections
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('taxonomy')}
          className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
            activeTab === 'taxonomy'
              ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
              : 'text-muted-foreground hover:bg-muted border border-transparent'
          }`}
        >
          <Globe className="w-3.5 h-3.5" />
          Base taxonomique
        </button>
      </div>

      {/* Onglet 1 : Configuration et moteurs */}
      {activeTab === 'config' && (
        <div className="flex-1 min-h-0 overflow-y-auto pr-0.5 pb-4 space-y-4 min-w-0">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
            {/* Bloc Activation et Mode */}
            <div className="bg-card border border-border rounded-lg p-4 space-y-4 min-w-0">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-border">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-foreground">Activation du module Assistant</div>
                  <p className="text-xs text-muted-foreground">
                    Visible uniquement pour les Agents, Administrateurs et SuperAdmin (jamais côté chasseur).
                  </p>
                </div>
                <Switch checked={enabled} onCheckedChange={setEnabled} />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Mode d&apos;exécution</Label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={mode}
                    disabled={!unlockedFields.mode}
                    onChange={(e) => setMode(e.target.value as AiMode)}
                    className={`flex-1 h-9 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                      unlockedFields.mode
                        ? 'border-emerald-400 bg-background ring-1 ring-emerald-200'
                        : 'border-input bg-muted/50 text-muted-foreground cursor-default'
                    }`}
                  >
                    <option value="bioclip_local">BioCLIP Local (moteur souverain sur VPS)</option>
                    <option value="vision_api">API Vision Cloud / Modèle externe</option>
                    <option value="hybrid">Hybride (BioCLIP local puis escalade API Vision si doute)</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => toggleFieldUnlock('mode')}
                    className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border transition-colors ${
                      unlockedFields.mode
                        ? 'border-emerald-300 bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                        : 'border-input bg-background text-muted-foreground hover:text-emerald-700 hover:bg-muted'
                    }`}
                    title={unlockedFields.mode ? 'Verrouiller le mode' : "Modifier le mode d'exécution"}
                    aria-label="Modifier le mode d'exécution"
                  >
                    {unlockedFields.mode ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-foreground">Analyse automatique à la réception</div>
                  <p className="text-[11px] text-muted-foreground">
                    Exécutée en arrière-plan dès qu&apos;une photo de prélèvement arrive (zéro blocage APK).
                  </p>
                </div>
                <Switch checked={autoAnalyzeOnSubmit} onCheckedChange={setAutoAnalyzeOnSubmit} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-border">
                <div className="space-y-1">
                  <Label className="text-[11px]">Confiance min (%)</Label>
                  <div className="relative">
                    <Input
                      type="number"
                      min={10}
                      max={99}
                      readOnly={!unlockedFields.minConfidencePct}
                      value={minConfidencePct}
                      onChange={(e) => setMinConfidencePct(Number(e.target.value) || 60)}
                      className={`h-8 text-xs pr-8 ${
                        unlockedFields.minConfidencePct
                          ? 'bg-background border-emerald-400 ring-1 ring-emerald-200'
                          : 'bg-muted/50 text-muted-foreground cursor-default'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => toggleFieldUnlock('minConfidencePct')}
                      className={`absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded ${
                        unlockedFields.minConfidencePct
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'text-muted-foreground hover:text-emerald-700 hover:bg-muted'
                      }`}
                      title="Modifier la confiance minimale"
                    >
                      {unlockedFields.minConfidencePct ? <Check className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">Escalade hybride (%)</Label>
                  <div className="relative">
                    <Input
                      type="number"
                      min={30}
                      max={99}
                      readOnly={!unlockedFields.hybridEscalationPct}
                      value={hybridEscalationPct}
                      onChange={(e) => setHybridEscalationPct(Number(e.target.value) || 75)}
                      className={`h-8 text-xs pr-8 ${
                        unlockedFields.hybridEscalationPct
                          ? 'bg-background border-emerald-400 ring-1 ring-emerald-200'
                          : 'bg-muted/50 text-muted-foreground cursor-default'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => toggleFieldUnlock('hybridEscalationPct')}
                      className={`absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded ${
                        unlockedFields.hybridEscalationPct
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'text-muted-foreground hover:text-emerald-700 hover:bg-muted'
                      }`}
                      title="Modifier le seuil d'escalade hybride"
                    >
                      {unlockedFields.hybridEscalationPct ? <Check className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">Quota max / jour</Label>
                  <div className="relative">
                    <Input
                      type="number"
                      min={1}
                      max={50000}
                      readOnly={!unlockedFields.dailyQuotaLimit}
                      value={dailyQuotaLimit}
                      onChange={(e) => setDailyQuotaLimit(Number(e.target.value) || 500)}
                      className={`h-8 text-xs pr-8 ${
                        unlockedFields.dailyQuotaLimit
                          ? 'bg-background border-emerald-400 ring-1 ring-emerald-200'
                          : 'bg-muted/50 text-muted-foreground cursor-default'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => toggleFieldUnlock('dailyQuotaLimit')}
                      className={`absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded ${
                        unlockedFields.dailyQuotaLimit
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'text-muted-foreground hover:text-emerald-700 hover:bg-muted'
                      }`}
                      title="Modifier le quota journalier"
                    >
                      {unlockedFields.dailyQuotaLimit ? <Check className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Bloc Fournisseurs et Clés chiffrées (verrouillé par crayon anti-changement brusque) */}
            <div className="bg-card border border-border rounded-lg p-4 space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
                <div className="flex items-center gap-2 min-w-0">
                  <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="text-sm font-semibold text-foreground truncate">
                    Connecteurs Assistant (clés chiffrées AES-256-GCM)
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={testingConn}
                  onClick={handleTestConnection}
                  className="whitespace-nowrap shrink-0"
                >
                  {testingConn ? (
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <Wifi className="w-3.5 h-3.5 mr-1.5" />
                  )}
                  Tester la connexion
                </Button>
              </div>

              {connResult && (
                <div
                  className={`rounded-md border px-3 py-2 text-xs flex items-center gap-2 ${
                    connResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  {connResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0 text-red-600" />
                  )}
                  <span className="min-w-0 break-words">
                    {connResult.details} ({connResult.latencyMs} ms)
                  </span>
                </div>
              )}

              {(mode === 'vision_api' || mode === 'hybrid') && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-[11px]">Fournisseur Vision</Label>
                      <div className="flex items-center gap-1">
                        <select
                          value={visionProvider}
                          disabled={!unlockedFields.visionProvider}
                          onChange={(e) => {
                            const next = e.target.value as VisionProvider;
                            setVisionProvider(next);
                            setVisionModel(DEFAULT_MODELS[next]);
                          }}
                          className={`flex-1 h-8 rounded-md border px-2 text-xs ${
                            unlockedFields.visionProvider
                              ? 'border-emerald-400 bg-background ring-1 ring-emerald-200'
                              : 'border-input bg-muted/50 text-muted-foreground cursor-default'
                          }`}
                        >
                          <option value="gemini">Google Gemini</option>
                          <option value="openai">OpenAI (GPT-4o)</option>
                          <option value="openai_compatible">Compatible OpenAI / Ollama / OpenRouter</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => toggleFieldUnlock('visionProvider')}
                          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
                            unlockedFields.visionProvider
                              ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                              : 'border-input bg-background text-muted-foreground hover:text-emerald-700'
                          }`}
                          title="Modifier le fournisseur Vision"
                        >
                          {unlockedFields.visionProvider ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Modèle Vision</Label>
                      <div className="relative">
                        <Input
                          value={visionModel}
                          readOnly={!unlockedFields.visionModel}
                          onChange={(e) => setVisionModel(e.target.value)}
                          placeholder="gemini-2.5-flash"
                          className={`h-8 text-xs pr-8 ${
                            unlockedFields.visionModel
                              ? 'bg-background border-emerald-400 ring-1 ring-emerald-200'
                              : 'bg-muted/50 text-muted-foreground cursor-default'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => toggleFieldUnlock('visionModel')}
                          className={`absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded ${
                            unlockedFields.visionModel
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'text-muted-foreground hover:text-emerald-700 hover:bg-muted'
                          }`}
                          title="Modifier le modèle Vision"
                        >
                          {unlockedFields.visionModel ? <Check className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-[11px]">
                        Clé API Vision {cfg?.hasVisionApiKey ? `(enregistrée : ${cfg.maskedVisionApiKey})` : '(aucune)'}
                      </Label>
                      {cfg?.hasVisionApiKey && (
                        <button
                          type="button"
                          onClick={handleClearKey}
                          className="text-[11px] text-red-600 hover:underline whitespace-nowrap"
                        >
                          Effacer la clé
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Input
                        type="password"
                        autoComplete="new-password"
                        readOnly={!unlockedFields.visionApiKey}
                        value={visionApiKeyDraft}
                        onChange={(e) => setVisionApiKeyDraft(e.target.value)}
                        placeholder={
                          unlockedFields.visionApiKey
                            ? 'Coller votre clé API ici'
                            : cfg?.hasVisionApiKey
                              ? 'Clé protégée - cliquez sur le crayon pour modifier'
                              : 'Cliquez sur le crayon pour saisir une clé API'
                        }
                        className={`h-8 text-xs pr-8 ${
                          unlockedFields.visionApiKey
                            ? 'bg-background border-emerald-400 ring-1 ring-emerald-200'
                            : 'bg-muted/50 text-muted-foreground cursor-default'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => toggleFieldUnlock('visionApiKey')}
                        className={`absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded ${
                          unlockedFields.visionApiKey
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'text-muted-foreground hover:text-emerald-700 hover:bg-muted'
                        }`}
                        title="Modifier la clé API Vision"
                      >
                        {unlockedFields.visionApiKey ? <Check className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px]">URL de base (optionnel)</Label>
                    <div className="relative">
                      <Input
                        value={visionBaseUrl}
                        readOnly={!unlockedFields.visionBaseUrl}
                        onChange={(e) => setVisionBaseUrl(e.target.value)}
                        placeholder={
                          visionProvider === 'gemini'
                            ? 'https://generativelanguage.googleapis.com'
                            : visionProvider === 'openai'
                              ? 'https://api.openai.com/v1'
                              : 'http://127.0.0.1:11434/v1'
                        }
                        className={`h-8 text-xs pr-8 ${
                          unlockedFields.visionBaseUrl
                            ? 'bg-background border-emerald-400 ring-1 ring-emerald-200'
                            : 'bg-muted/50 text-muted-foreground cursor-default'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => toggleFieldUnlock('visionBaseUrl')}
                        className={`absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded ${
                          unlockedFields.visionBaseUrl
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'text-muted-foreground hover:text-emerald-700 hover:bg-muted'
                        }`}
                        title="Modifier l'URL de base"
                      >
                        {unlockedFields.visionBaseUrl ? <Check className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {(mode === 'bioclip_local' || mode === 'hybrid') && (
                <div className="space-y-1.5 pt-2 border-t border-border">
                  <Label className="text-[11px] font-semibold">URL interne du service BioCLIP (VPS)</Label>
                  <div className="relative">
                    <Input
                      value={bioclipUrl}
                      readOnly={!unlockedFields.bioclipUrl}
                      onChange={(e) => setBioclipUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8091"
                      className={`h-9 text-xs pr-9 font-mono ${
                        unlockedFields.bioclipUrl
                          ? 'bg-background border-emerald-400 ring-1 ring-emerald-200 text-foreground'
                          : 'bg-muted/50 text-muted-foreground cursor-default'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => toggleFieldUnlock('bioclipUrl')}
                      className={`absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                        unlockedFields.bioclipUrl
                          ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                          : 'text-muted-foreground hover:text-emerald-700 hover:bg-muted'
                      }`}
                      title={unlockedFields.bioclipUrl ? 'Verrouiller cette URL' : "Modifier l'URL BioCLIP"}
                      aria-label="Modifier l'URL interne BioCLIP"
                    >
                      {unlockedFields.bioclipUrl ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Service souverain interne (<code className="font-mono">deploy/bioclip-service/</code>) protégé par verrouillage crayon.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Catalogue dynamique en liste compacte avec icônes robot et bouton détails (...) */}
          <div className="bg-card border border-border rounded-lg p-4 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-foreground">
                  Modèles Assistant disponibles ({allCatalogModels.length})
                </div>
                <p className="text-xs text-muted-foreground">
                  Ajoutez un modèle par clé API (Gemini, OpenAI, OpenRouter) ou détectez directement vos modèles locaux Ollama / BioCLIP.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  handleEngineTypeChangeInModal('ollama');
                  setAddModelOpen(true);
                }}
                className="border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 mr-1.5" />
                Ajouter un modèle
              </Button>
            </div>

            <div className="rounded-lg border border-border divide-y divide-border overflow-hidden">
              {allCatalogModels.map((entry) => {
                const isActive =
                  (entry.engineType === 'bioclip_local' &&
                    mode === 'bioclip_local' &&
                    bioclipUrl.replace(/\/+$/, '') === entry.endpointUrl.replace(/\/+$/, '')) ||
                  ((entry.engineType === 'gemini' || entry.engineType === 'openai') &&
                    mode === 'vision_api' &&
                    visionProvider === entry.engineType &&
                    visionModel === entry.modelId) ||
                  (entry.engineType !== 'bioclip_local' &&
                    entry.engineType !== 'gemini' &&
                    entry.engineType !== 'openai' &&
                    entry.engineType !== 'kaggle' &&
                    mode === 'vision_api' &&
                    visionProvider === 'openai_compatible' &&
                    visionModel === entry.modelId);
                const typeLabel = ENGINE_TYPE_LABELS[entry.engineType] || 'Compatible';
                return (
                  <div
                    key={entry.id}
                    className={`px-3 py-2.5 flex items-center justify-between gap-3 min-w-0 transition-colors ${
                      isActive ? 'bg-emerald-50/75' : 'bg-background hover:bg-muted/35'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div
                        className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 border ${
                          isActive
                            ? 'bg-emerald-100 border-emerald-300 text-emerald-800'
                            : 'bg-muted/60 border-border text-muted-foreground'
                        }`}
                      >
                        <Bot className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs font-semibold text-foreground truncate" title={entry.name}>
                            {entry.name}
                          </span>
                          <Badge
                            variant="outline"
                            className={`text-[10px] px-1.5 py-0 shrink-0 ${
                              isActive
                                ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                : 'bg-background text-muted-foreground'
                            }`}
                          >
                            {typeLabel}
                          </Badge>
                          {entry.hasApiKey && (
                            <span
                              className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700 shrink-0"
                              title={`Clé API chiffrée enregistrée (${entry.maskedApiKey || '••••'})`}
                            >
                              <KeyRound className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-muted-foreground truncate">
                          {entry.modelId || entry.endpointUrl}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant={isActive ? 'secondary' : 'outline'}
                        onClick={() => handleApplyCatalogModel(entry)}
                        className={`h-7 px-2.5 text-[11px] whitespace-nowrap ${
                          isActive
                            ? 'bg-emerald-100 text-emerald-900 border border-emerald-300 hover:bg-emerald-200'
                            : 'hover:bg-emerald-50 hover:text-emerald-900'
                        }`}
                      >
                        {isActive ? 'Actif' : 'Utiliser'}
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        onClick={() => setDetailModel(entry)}
                        className="h-7 w-7 text-muted-foreground hover:text-foreground shrink-0"
                        title="Détails du modèle"
                        aria-label="Détails du modèle"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Onglet 2 : Tester sur une photo (champ espèce simulée retiré conformément à la capture 2) */}
      {activeTab === 'test' && (
        <div className="flex-1 min-h-0 overflow-y-auto pr-0.5 pb-4 space-y-3 min-w-0">
          <div className="rounded-lg border border-border bg-card px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="font-semibold text-foreground">Moteur configuré :</span>
              <Badge variant="outline">
                {cfg?.mode === 'bioclip_local'
                  ? `BioCLIP local (${cfg.bioclipUrl})`
                  : cfg?.mode === 'hybrid'
                    ? `Hybride (BioCLIP + ${cfg.visionProvider} / ${cfg.visionModel})`
                    : `API Vision (${cfg?.visionProvider || 'gemini'} / ${cfg?.visionModel || 'gemini-2.5-flash'})`}
              </Badge>
              {cfg?.mode === 'vision_api' && !cfg.hasVisionApiKey && cfg.visionProvider !== 'openai_compatible' && (
                <span className="text-amber-700 font-medium">
                  Aucune clé API enregistrée - ajoutez une clé dans Configuration et moteurs.
                </span>
              )}
              {cfg?.mode === 'bioclip_local' && (
                <span className="text-muted-foreground">
                  Requiert le service Python BioCLIP démarré sur {cfg.bioclipUrl}.
                </span>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setActiveTab('config')}
              className="h-7 px-2.5 text-[11px] whitespace-nowrap shrink-0"
            >
              Configurer le moteur
            </Button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
            <div className="bg-card border border-border rounded-lg p-4 space-y-3 min-w-0">
              <div className="text-sm font-semibold text-foreground">Photo de gibier à tester</div>

              <label className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-border bg-muted/30 p-5 cursor-pointer hover:bg-muted/50 transition-colors">
                <Upload className="w-5 h-5 text-emerald-700 mb-1" />
                <span className="text-xs font-medium text-foreground">Choisir une photo (compressée en WebP)</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleSelectTestPhoto(e.target.files?.[0] || null)}
                />
              </label>

              {testPhotoPreview && (
                <div className="flex flex-col items-center gap-2">
                  <img
                    src={testPhotoPreview}
                    alt="Aperçu test Assistant"
                    className="max-h-56 w-auto rounded-lg border border-border object-contain"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={testingPhoto}
                    onClick={handleRunPhotoTest}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
                  >
                    {testingPhoto ? (
                      <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4 mr-1.5" />
                    )}
                    Lancer l&apos;identification Assistant
                  </Button>
                </div>
              )}
            </div>

            <div className="bg-card border border-border rounded-lg p-4 space-y-3 min-w-0">
              <div className="text-sm font-semibold text-foreground">Verdict du moteur Assistant</div>
              {!testPhotoResult ? (
                <p className="text-xs text-muted-foreground">
                  Sélectionnez une photo puis cliquez sur « Lancer l&apos;identification Assistant » pour vérifier la reconnaissance en direct.
                </p>
              ) : (
                <div className="space-y-3">
                  {testPhotoResult.matchStatus === 'no_animal' ? (
                    <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2.5 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className="bg-red-600 text-white">Photo non conforme</Badge>
                      </div>
                      {testPhotoResult.invalidLabelFr && (
                        <p className="text-xs text-slate-700">
                          Selon le modèle, l&apos;image ressemble à :{' '}
                          <span className="font-semibold text-foreground">{testPhotoResult.invalidLabelFr}</span>
                          {typeof testPhotoResult.invalidConfidencePct === 'number' && testPhotoResult.invalidConfidencePct > 0
                            ? ` (${testPhotoResult.invalidConfidencePct} %)`
                            : ''}
                        </p>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          className={
                            testPhotoResult.matchStatus === 'inconclusive'
                              ? 'bg-amber-600 text-white'
                              : 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                          }
                        >
                          {testPhotoResult.primarySpeciesFr || 'Non identifié'} - {testPhotoResult.confidencePct} %
                        </Badge>
                        {testPhotoResult.primaryScientificName && (
                          <span className="text-xs italic text-muted-foreground">
                            {testPhotoResult.primaryScientificName}
                          </span>
                        )}
                        <Badge variant="outline">
                          {testPhotoResult.inCatalog ? 'Présente dans especes' : 'Hors catalogue SCODI'}
                        </Badge>
                      </div>

                      {testPhotoResult.recaptureSuspect && (
                        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge className="bg-amber-600 text-white text-[11px]">
                              {testPhotoResult.recaptureType === 'recapture_print'
                                ? 'Suspicion photo imprimée / papier'
                                : "Suspicion photo d'écran (interposition)"}
                            </Badge>
                            {Number(testPhotoResult.recaptureScorePct || 0) > 0 && (
                              <Badge variant="outline" className="border-amber-300 bg-white text-amber-900 text-[10px]">
                                Indice {testPhotoResult.recaptureScorePct} %
                                {Number(testPhotoResult.moireScorePct || 0) > 0
                                  ? ` - Moiré ${testPhotoResult.moireScorePct} %`
                                  : ''}
                              </Badge>
                            )}
                          </div>
                          {testPhotoResult.recaptureReasonFr && (
                            <p className="text-xs text-amber-900 font-medium">{testPhotoResult.recaptureReasonFr}</p>
                          )}
                        </div>
                      )}

                      {testPhotoResult.reasoningFr && (
                        <p className="text-xs text-foreground bg-muted/50 rounded-md p-2.5 border border-border">
                          {testPhotoResult.reasoningFr}
                        </p>
                      )}

                      {Array.isArray(testPhotoResult.top3) && testPhotoResult.top3.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-muted-foreground">Top 3 probabilités</div>
                          {testPhotoResult.top3.map((cand: any, i: number) => (
                            <div
                              key={i}
                              className="flex items-center justify-between gap-2 text-xs rounded border border-border px-2.5 py-1.5"
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-semibold">{cand.speciesFr}</span>
                                {cand.scientificName && (
                                  <span className="italic text-muted-foreground ml-1.5">({cand.scientificName})</span>
                                )}
                              </div>
                              <Badge variant="secondary" className="shrink-0">
                                {cand.confidencePct} %
                              </Badge>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  {testPhotoResult.duplicateWarningFr && (
                    <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 space-y-1">
                      <Badge className="bg-rose-600 text-white text-[11px]">Doublon visuel détecté</Badge>
                      <p className="text-xs text-rose-900 font-medium">{testPhotoResult.duplicateWarningFr}</p>
                    </div>
                  )}

                  <div className="text-[11px] text-muted-foreground">
                    Moteur : {testPhotoResult.providerUsed} ({testPhotoResult.modelUsed}) - {testPhotoResult.durationMs} ms
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Onglet 3 : Journal explicite des corrections (filtres alertes/confiance/région + Avant/Après + PDF/Excel) */}
      {activeTab === 'journal' && (
        <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden min-w-0">
          {/* Bandeau des régions les plus alertées (cliquable en 1 clic) */}
          {stats?.topAlertRegions && stats.topAlertRegions.length > 0 && (
            <div className="shrink-0 bg-card border border-border rounded-lg px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
              <div className="inline-flex items-center gap-1.5 font-semibold text-amber-800 shrink-0">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Régions les plus alertées :</span>
              </div>
              {stats.topAlertRegions.slice(0, 6).map((r) => {
                const active = regionFilter.toLowerCase() === r.region.toLowerCase();
                return (
                  <button
                    key={r.region}
                    type="button"
                    onClick={() => setRegionFilter(active ? 'all' : r.region)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-400'
                        : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                    }`}
                    title={`${r.alertsCount} alerte(s) dont ${r.nonConformeCount} photo(s) non conforme(s) et ${r.mismatchCount} écart(s)`}
                  >
                    <MapPin className="w-3 h-3 shrink-0" />
                    <span>{r.region}</span>
                    <span className="font-bold">({r.alertsCount})</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Barre de recherche, filtres alertes/confiance/région et exports Excel/PDF */}
          <div className="shrink-0 bg-card border border-border rounded-lg p-3 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={journalSearch}
                onChange={(e) => setJournalSearch(e.target.value)}
                placeholder="Rechercher chasseur, permis, espèce, région, agent..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <select
              value={alertFilter}
              onChange={(e) => setAlertFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              aria-label="Filtrer par alerte Assistant"
            >
              <option value="all">Toutes les alertes</option>
              <option value="alerts_only">Alertes Assistant uniquement</option>
              <option value="no_animal">Photo non conforme</option>
              <option value="mismatch">Écart détecté</option>
              <option value="unknown_identified">Inconnue identifiée</option>
              <option value="match">Conforme</option>
              <option value="none">Sans analyse Assistant</option>
            </select>

            <select
              value={confidenceFilter}
              onChange={(e) => setConfidenceFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              aria-label="Filtrer par pourcentage de reconnaissance"
            >
              <option value="all">Toutes confiances</option>
              <option value="high">80 % et plus</option>
              <option value="medium">60 % à 79 %</option>
              <option value="low">Moins de 60 %</option>
            </select>

            <select
              value={regionFilter}
              onChange={(e) => setRegionFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs max-w-[165px]"
              aria-label="Filtrer par région"
            >
              <option value="all">Toutes les régions</option>
              {availableRegions.map((reg) => (
                <option key={reg} value={reg}>
                  {reg}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5 shrink-0 ml-auto">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={filteredLogs.length === 0}
                onClick={handleExportJournalExcel}
                className="h-8 px-2.5 text-xs gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>Excel</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={filteredLogs.length === 0 || exportingPdf}
                onClick={() => void handleExportJournalPdf()}
                className="h-8 px-2.5 text-xs gap-1.5 whitespace-nowrap shrink-0 border-emerald-300 text-emerald-900 hover:bg-emerald-50"
              >
                {exportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                )}
                <span>PDF</span>
              </Button>
            </div>
          </div>

          <div className="scodi-table-card bg-card border border-border rounded-lg">
            <div ref={tableScrollRef} onScroll={handleTableScroll} className="scodi-table-scroll">
              <table className="w-full table-fixed text-xs border-collapse">
                <colgroup>
                  <col className="w-[115px]" />
                  <col className="w-[115px]" />
                  <col className="w-[155px]" />
                  <col className="w-[165px]" />
                  <col className="w-[175px]" />
                  <col className="w-[165px]" />
                  <col className="w-[125px]" />
                  <col className="w-[95px]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-muted/90 backdrop-blur border-b border-border text-[11px] text-muted-foreground">
                  <tr>
                    <th className="text-left px-2.5 py-2 font-semibold">Date</th>
                    <th className="text-left px-2.5 py-2 font-semibold">Région</th>
                    <th className="text-left px-2.5 py-2 font-semibold">Chasseur / Permis</th>
                    <th className="text-left px-2.5 py-2 font-semibold">Déclaré initialement</th>
                    <th className="text-left px-2.5 py-2 font-semibold">Proposition Assistant</th>
                    <th className="text-left px-2.5 py-2 font-semibold">Correction retenue</th>
                    <th className="text-left px-2.5 py-2 font-semibold">Corrigé par</th>
                    <th className="text-right px-2.5 py-2 font-semibold">Détails</th>
                  </tr>
                </thead>
                <tbody>
                  {logsLoading ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">
                        Chargement du journal des corrections...
                      </td>
                    </tr>
                  ) : filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">
                        Aucune correction ne correspond à ces critères.
                      </td>
                    </tr>
                  ) : (
                    <>
                      {topSpacerPx > 0 && (
                        <tr style={{ height: `${topSpacerPx}px` }}>
                          <td colSpan={8} />
                        </tr>
                      )}
                      {visibleLogs.map((log) => (
                        <tr key={log.id} className="h-[58px] border-b border-border/60 hover:bg-muted/30">
                          <td className="px-2.5 py-1.5 truncate text-[11px] text-muted-foreground">
                            {new Date(log.createdAt).toLocaleString('fr-FR', {
                              day: '2-digit',
                              month: '2-digit',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="px-2.5 py-1.5 truncate text-[11px] font-medium text-foreground">
                            {log.region || '-'}
                          </td>
                          <td className="px-2.5 py-1.5">
                            <div className="font-medium truncate">{log.hunterName || '-'}</div>
                            <div className="text-[10.5px] text-muted-foreground truncate">
                              {log.permitNumber || '-'}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5">
                            <div className="font-medium truncate">{log.originalSpeciesName || 'Inconnue'}</div>
                            <div className="text-[10.5px] text-muted-foreground truncate">
                              Qté {log.originalQuantity ?? 1}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5">
                            {log.aiMatchStatus === 'no_animal' ? (
                              <Badge className="bg-red-100 text-red-800 border border-red-200 text-[10px]">
                                Photo non conforme
                              </Badge>
                            ) : log.aiSuggestedSpeciesFr ? (
                              <>
                                <div className="font-medium truncate text-emerald-700 dark:text-emerald-400">
                                  {log.aiSuggestedSpeciesFr} ({log.aiConfidencePct ?? 0} %)
                                </div>
                                <div className="text-[10.5px] italic text-muted-foreground truncate">
                                  {log.aiSuggestedScientificName || '-'}
                                </div>
                              </>
                            ) : (
                              <span className="text-muted-foreground">Aucune analyse</span>
                            )}
                          </td>
                          <td className="px-2.5 py-1.5">
                            <div className="font-semibold truncate flex items-center gap-1">
                              <span className="truncate">{log.correctedSpeciesName || '-'}</span>
                              {log.appliedAiSuggestion && (
                                <Badge variant="secondary" className="text-[9px] px-1 py-0 shrink-0">
                                  Assistant
                                </Badge>
                              )}
                            </div>
                            <div className="text-[10.5px] italic text-muted-foreground truncate">
                              {log.correctedScientificName || log.correctionNote || '-'}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5">
                            <div className="font-medium truncate">{log.correctedByName || '-'}</div>
                            <div className="text-[10.5px] text-muted-foreground truncate">
                              {log.correctedByRole || '-'}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 text-right">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7 text-muted-foreground hover:text-foreground"
                                  title="Détails et actions"
                                  aria-label="Détails et actions"
                                >
                                  <MoreVertical className="w-4 h-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-40">
                                <DropdownMenuItem
                                  onClick={() => setPreviewLog(log)}
                                  className="text-xs cursor-pointer gap-2"
                                >
                                  <Eye className="w-3.5 h-3.5 text-emerald-700" />
                                  <span>Voir</span>
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onClick={() => setDeletingLog(log)}
                                  className="text-xs cursor-pointer gap-2 text-red-600 focus:text-red-700 focus:bg-red-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Supprimer</span>
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </td>
                        </tr>
                      ))}
                      {bottomSpacerPx > 0 && (
                        <tr style={{ height: `${bottomSpacerPx}px` }}>
                          <td colSpan={8} />
                        </tr>
                      )}
                    </>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Onglet 4 : Base taxonomique dynamique (GBIF / iNaturalist / Pack Afrique de l'Ouest) */}
      {activeTab === 'taxonomy' && (
        <div className="flex-1 min-h-0 overflow-y-auto pr-0.5 pb-4">
          <AiTaxonomyTab />
        </div>
      )}

      {/* Modale Aperçu Avant / Après d'une correction (avec images + export PDF individuel) */}
      <Dialog open={Boolean(previewLog)} onOpenChange={(o) => !o && setPreviewLog(null)}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-3xl max-h-[88vh] overflow-y-auto rounded-xl">
          <DialogHeader>
            <DialogTitle>Aperçu Avant / Après de la correction</DialogTitle>
            <DialogDescription className="text-xs">
              {previewLog?.hunterName || '-'} - Permis {previewLog?.permitNumber || '-'} - Région :{' '}
              {previewLog?.region || 'Non renseignée'}
            </DialogDescription>
          </DialogHeader>

          {previewLog && (
            <div className="space-y-4 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Carte AVANT */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Badge variant="outline" className="bg-white text-slate-800 border-slate-300">
                        Avant (Déclaré initialement)
                      </Badge>
                      {previewLog.originalAiFlagStatus === 'no_animal' && (
                        <Badge className="bg-red-100 text-red-800 border border-red-200 text-[10px] px-1.5 py-0">
                          Photo signalée
                        </Badge>
                      )}
                      {previewLog.originalAiFlagStatus === 'mismatch' && (
                        <Badge className="bg-amber-100 text-amber-800 border border-amber-200 text-[10px] px-1.5 py-0">
                          Signalée (écart)
                        </Badge>
                      )}
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      Qté {previewLog.originalQuantity ?? 1}
                    </span>
                  </div>
                  <div className="h-52 rounded-lg border border-slate-200 bg-white flex items-center justify-center overflow-hidden p-1.5">
                    {previewLog.beforePhotoUrl ? (
                      <AuthenticatedImage
                        src={resolveApiUrl(previewLog.beforePhotoUrl)}
                        alt={previewLog.originalSpeciesName || 'Photo avant correction'}
                        loading="eager"
                        className="max-h-full max-w-full w-auto h-auto object-contain rounded"
                        fallback={
                          <span className="text-xs text-muted-foreground">Aucune photo initiale</span>
                        }
                      />
                    ) : (
                      <span className="text-xs text-muted-foreground">Aucune photo initiale</span>
                    )}
                  </div>
                  <div className="text-xs space-y-2">
                    <div>
                      <div className="font-semibold text-foreground">
                        {previewLog.originalSpeciesName || 'Inconnue'}
                      </div>
                      <div className="italic text-muted-foreground">
                        {previewLog.originalScientificName || '-'}
                      </div>
                    </div>

                    {(previewLog.originalAiFlagStatus === 'no_animal' ||
                      (!previewLog.originalAiFlagStatus && previewLog.photoWasReplaced)) && (
                      <div className="rounded-lg border border-red-200 bg-red-50/80 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-red-900">Statut photo initiale</span>
                          <Badge className="bg-red-100 text-red-800 border border-red-300 text-[10px] font-bold px-2 py-0">
                            Non conforme
                          </Badge>
                        </div>
                        <div className="h-2 w-full rounded-full bg-red-200/80 overflow-hidden">
                          <div className="h-full w-full rounded-full bg-red-600" />
                        </div>
                        <div className="text-[10px] font-medium text-red-700">
                          Image classée non conforme par le contrôle Assistant avant remplacement
                        </div>
                      </div>
                    )}

                    {previewLog.originalAiFlagStatus === 'mismatch' && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-amber-900">Statut photo initiale</span>
                          <Badge className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold px-2 py-0">
                            Espèce discordante
                          </Badge>
                        </div>
                        <div className="text-[10px] font-medium text-amber-800">
                          Espèce déclarée différente de la photo initiale
                        </div>
                      </div>
                    )}

                    {previewLog.originalAiFlagStatus === 'unknown_identified' && (
                      <div className="rounded-lg border border-sky-200 bg-sky-50/80 p-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-sky-900">Statut photo initiale</span>
                          <Badge className="bg-sky-100 text-sky-900 border border-sky-300 text-[10px] font-bold px-2 py-0">
                            Espèce inconnue
                          </Badge>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Carte APRÈS */}
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300">
                      Après (Correction retenue)
                    </Badge>
                    <span className="text-[11px] text-muted-foreground">
                      {previewLog.photoWasReplaced ? 'Photo remplacée' : 'Photo conservée'}
                    </span>
                  </div>
                  <div className="h-52 rounded-lg border border-emerald-200 bg-white flex items-center justify-center overflow-hidden p-1.5">
                    {previewLog.afterPhotoUrl ? (
                      <AuthenticatedImage
                        src={resolveApiUrl(previewLog.afterPhotoUrl)}
                        alt={previewLog.correctedSpeciesName || 'Photo après correction'}
                        loading="eager"
                        className="max-h-full max-w-full w-auto h-auto object-contain rounded"
                        fallback={
                          <span className="text-xs text-muted-foreground">Aucune photo finale</span>
                        }
                      />
                    ) : (
                      <span className="text-xs text-muted-foreground">Aucune photo finale</span>
                    )}
                  </div>
                  <div className="text-xs space-y-2">
                    <div>
                      <div className="font-semibold text-foreground flex items-center gap-1.5">
                        <span>{previewLog.correctedSpeciesName || '-'}</span>
                        {previewLog.appliedAiSuggestion && (
                          <Badge variant="secondary" className="text-[10px]">
                            Assistée
                          </Badge>
                        )}
                      </div>
                      <div className="italic text-muted-foreground">
                        {previewLog.correctedScientificName || '-'}
                      </div>
                    </div>

                    {/* Barre de progression professionnelle de correspondance IA */}
                    <div className="rounded-lg border border-emerald-200/80 bg-white/90 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-slate-600">Correspondance Assistant</span>
                        {previewLog.aiMatchStatus === 'no_animal' ? (
                          <Badge className="bg-red-100 text-red-800 border border-red-200 text-[10px] px-1.5 py-0">
                            Photo non conforme (0 %)
                          </Badge>
                        ) : previewLog.aiSuggestedSpeciesFr ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 tabular-nums">
                            <span className="truncate max-w-[130px] text-slate-600 font-normal">
                              {previewLog.aiSuggestedSpeciesFr}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                (previewLog.aiConfidencePct ?? 0) >= 80
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : (previewLog.aiConfidencePct ?? 0) >= 60
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {previewLog.aiConfidencePct ?? 0} %
                            </span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground font-medium">Aucune analyse</span>
                        )}
                      </div>
                      {previewLog.aiSuggestedSpeciesFr && previewLog.aiMatchStatus !== 'no_animal' && (
                        <div className="space-y-1">
                          <div className="relative h-2.5 w-full rounded-full bg-slate-200/90 overflow-hidden shadow-inner">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${
                                (previewLog.aiConfidencePct ?? 0) >= 80
                                  ? 'bg-gradient-to-r from-emerald-500 to-emerald-600'
                                  : (previewLog.aiConfidencePct ?? 0) >= 60
                                    ? 'bg-gradient-to-r from-amber-400 to-amber-500'
                                    : 'bg-gradient-to-r from-slate-400 to-slate-500'
                              }`}
                              style={{ width: `${Math.max(4, Math.min(100, previewLog.aiConfidencePct ?? 0))}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-slate-400 tabular-nums">
                            <span>0 %</span>
                            <span className="font-medium text-slate-500">
                              {(previewLog.aiConfidencePct ?? 0) >= 80
                                ? 'Confiance élevée'
                                : (previewLog.aiConfidencePct ?? 0) >= 60
                                  ? 'Confiance modérée'
                                  : 'Confiance faible'}
                            </span>
                            <span>100 %</span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-card p-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div>
                  <span className="text-[10.5px] text-muted-foreground block">Verdict Assistant</span>
                  <span className="font-medium text-foreground">
                    {previewLog.aiMatchStatus === 'no_animal'
                      ? 'Photo non conforme'
                      : previewLog.aiSuggestedSpeciesFr
                        ? `${previewLog.aiSuggestedSpeciesFr} (${previewLog.aiConfidencePct ?? 0} %)`
                        : 'Aucune analyse'}
                  </span>
                </div>
                <div>
                  <span className="text-[10.5px] text-muted-foreground block">Corrigé par</span>
                  <span className="font-medium text-foreground">
                    {previewLog.correctedByName || '-'} ({previewLog.correctedByRole || '-'})
                  </span>
                </div>
                <div>
                  <span className="text-[10.5px] text-muted-foreground block">Date et motif</span>
                  <span className="font-medium text-foreground">
                    {new Date(previewLog.createdAt).toLocaleString('fr-FR')}
                    {previewLog.correctionNote ? ` - ${previewLog.correctionNote}` : ''}
                  </span>
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            {previewLog && (
              <Button
                type="button"
                variant="outline"
                disabled={exportingPdf}
                onClick={() => void handleExportJournalPdf(previewLog)}
                className="gap-1.5 border-emerald-300 text-emerald-900 hover:bg-emerald-50 whitespace-nowrap"
              >
                {exportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                Exporter fiche PDF
              </Button>
            )}
            <Button type="button" variant="secondary" onClick={() => setPreviewLog(null)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale Détails d'un modèle (ouverte par les trois points ...) */}
      <Dialog open={Boolean(detailModel)} onOpenChange={(o) => !o && setDetailModel(null)}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md max-h-[85vh] overflow-y-auto rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Bot className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="truncate">{detailModel?.name}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Informations techniques et état de connexion de ce modèle Assistant.
            </DialogDescription>
          </DialogHeader>

          {detailModel && (
            <div className="space-y-2.5 py-1 text-xs">
              <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Type de moteur</span>
                  <Badge variant="outline">
                    {ENGINE_TYPE_LABELS[detailModel.engineType] || detailModel.engineType}
                  </Badge>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Identifiant modèle</span>
                  <span className="font-mono text-foreground truncate max-w-[220px]" title={detailModel.modelId}>
                    {detailModel.modelId || '-'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Endpoint / URL</span>
                  <span className="font-mono text-foreground truncate max-w-[220px]" title={detailModel.endpointUrl}>
                    {detailModel.endpointUrl || '-'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Clé API dédiée</span>
                  <span className="font-medium text-foreground">
                    {detailModel.engineType === 'ollama' || detailModel.engineType === 'bioclip_local'
                      ? 'Non requise (local)'
                      : detailModel.hasApiKey
                        ? `Enregistrée (${detailModel.maskedApiKey || 'chiffrée'})`
                        : 'Utilise la clé principale du coffre'}
                  </span>
                </div>
                {detailModel.notes && (
                  <div className="pt-1.5 border-t border-border/60">
                    <span className="text-muted-foreground block mb-0.5">Notes</span>
                    <p className="text-foreground">{detailModel.notes}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          <DialogFooter className="flex flex-row items-center justify-between gap-2 sm:justify-between">
            {detailModel && !detailModel.builtin ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const target = detailModel;
                  setDetailModel(null);
                  setDeletingModel(target);
                }}
                className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 gap-1.5 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Supprimer
              </Button>
            ) : (
              <div />
            )}
            <div className="flex items-center gap-2">
              {detailModel && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    handleApplyCatalogModel(detailModel);
                    setDetailModel(null);
                  }}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
                >
                  Utiliser ce modèle
                </Button>
              )}
              <Button type="button" size="sm" variant="secondary" onClick={() => setDetailModel(null)}>
                Fermer
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale d'ajout d'un modèle IA dynamique (Ollama auto-détection ou ajout par clé API) */}
      <Dialog open={addModelOpen} onOpenChange={setAddModelOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-lg max-h-[88vh] overflow-y-auto rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Ajouter un modèle Assistant</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Détectez automatiquement les modèles installés sur Ollama (sans clé) ou ajoutez un fournisseur par clé API chiffrée.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1">
              <Label className="text-xs">Type de fournisseur / source *</Label>
              <select
                value={newModelType}
                onChange={(e) => handleEngineTypeChangeInModal(e.target.value as CustomAiEngineType)}
                className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="ollama">Ollama (installé sur la machine - sans clé)</option>
                <option value="bioclip_local">Service local HTTP (BioCLIP / SpeciesNet)</option>
                <option value="gemini">Google Gemini Vision (clé API)</option>
                <option value="openai">OpenAI Vision (clé API)</option>
                <option value="deepseek">DeepSeek (clé API)</option>
                <option value="openrouter">OpenRouter - Multi-modèles Vision (clé API)</option>
                <option value="mistral">Mistral AI - Pixtral Vision (clé API)</option>
                <option value="groq">Groq Vision (clé API)</option>
                <option value="huggingface">Hugging Face Inference / Hub (token hf_...)</option>
                <option value="github">GitHub Models API ou Dépôt GitHub (token ghp_ / github_pat_)</option>
                <option value="kaggle">Kaggle Models / Datasets (token Kaggle)</option>
                <option value="openai_compatible">Autre API compatible OpenAI (xAI, LM Studio, vLLM)</option>
              </select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">
                {newModelType === 'github'
                  ? 'Endpoint GitHub Models ou dépôt (owner/repo)'
                  : newModelType === 'huggingface'
                    ? 'Routeur HF ou dépôt (owner/model)'
                    : 'URL du service ou endpoint'}
              </Label>
              <Input
                value={newModelEndpoint}
                onChange={(e) => setNewModelEndpoint(e.target.value)}
                placeholder={
                  ENGINE_DEFAULT_ENDPOINTS[newModelType] ||
                  'https://mon-fournisseur.exemple/v1'
                }
                className="h-8 text-xs font-mono"
              />
              {newModelType === 'deepseek' && (
                <p className="text-[10.5px] text-amber-700">
                  Info : l&apos;API DeepSeek publique actuelle est principalement texte ; pour DeepSeek-VL ou des modèles vision multi-fournisseurs, vous pouvez aussi utiliser OpenRouter ou Hugging Face.
                </p>
              )}
              {newModelType === 'github' && (
                <p className="text-[10.5px] text-muted-foreground">
                  Laissez <code className="font-mono">https://models.inference.ai.azure.com</code> pour l&apos;inférence Vision directe avec votre token GitHub, ou saisissez <code className="font-mono">owner/repo</code> pour indexer un dépôt privé.
                </p>
              )}
              {newModelType === 'kaggle' && (
                <p className="text-[10.5px] text-muted-foreground">
                  Saisissez votre clé au format <code className="font-mono">utilisateur:cle_api</code> (issue de kaggle.json) ou votre token Kaggle pour référencer vos modèles.
                </p>
              )}
            </div>

            {newModelType !== 'ollama' && newModelType !== 'bioclip_local' && (
              <div className="space-y-1">
                <Label className="text-xs">
                  {newModelType === 'huggingface'
                    ? 'Token Hugging Face (hf_..., chiffré AES-256-GCM)'
                    : newModelType === 'github'
                      ? 'Token GitHub (ghp_... ou github_pat_..., chiffré AES-256-GCM)'
                      : newModelType === 'kaggle'
                        ? 'Clé / Token Kaggle (utilisateur:cle_api, chiffré AES-256-GCM)'
                        : 'Clé API du compte (chiffrée AES-256-GCM)'}
                </Label>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={newModelApiKey}
                  onChange={(e) => setNewModelApiKey(e.target.value)}
                  placeholder={
                    newModelType === 'huggingface'
                      ? 'hf_...'
                      : newModelType === 'github'
                        ? 'github_pat_... ou ghp_...'
                        : newModelType === 'kaggle'
                          ? 'mon_compte:cle_api_kaggle'
                          : 'Coller la clé API de votre compte'
                  }
                  className="h-8 text-xs"
                />
              </div>
            )}

            {/* Découverte automatique des modèles installés (Ollama / Local / API) */}
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-emerald-950">
                  {newModelType === 'ollama'
                    ? 'Modèles installés sur Ollama'
                    : newModelType === 'bioclip_local'
                      ? 'Détection du service local'
                      : 'Lister les modèles du fournisseur'}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={discoveringModels}
                  onClick={() => void handleDiscoverModels()}
                  className="h-7 px-2.5 text-[11px] bg-white border-emerald-300 text-emerald-900 hover:bg-emerald-50 whitespace-nowrap"
                >
                  {discoveringModels ? (
                    <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3 mr-1.5" />
                  )}
                  Actualiser la liste
                </Button>
              </div>

              {discoverMessage && (
                <p className="text-[11px] text-muted-foreground">{discoverMessage}</p>
              )}

              {discoveredModels.length > 0 && (
                <div className="space-y-1">
                  <Label className="text-[11px]">Choisir un modèle détecté</Label>
                  <select
                    value={newModelId}
                    onChange={(e) => {
                      const pickedId = e.target.value;
                      const found = discoveredModels.find((m) => m.id === pickedId);
                      setNewModelId(pickedId);
                      if (found) setNewModelName(found.label);
                    }}
                    className="w-full h-8 rounded-md border border-emerald-300 bg-white px-2 text-xs font-mono"
                  >
                    {discoveredModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}{m.details ? ` (${m.details})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Nom d&apos;affichage *</Label>
                <Input
                  value={newModelName}
                  onChange={(e) => setNewModelName(e.target.value)}
                  placeholder="Ex: Qwen2.5-VL (Ollama)"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Identifiant technique</Label>
                <Input
                  value={newModelId}
                  onChange={(e) => setNewModelId(e.target.value)}
                  placeholder={
                    newModelType === 'ollama'
                      ? 'Ex: qwen2.5vl:7b'
                      : newModelType === 'bioclip_local'
                        ? 'Ex: hf-hub:imageomics/bioclip-2'
                        : 'Ex: gemini-2.5-pro'
                  }
                  className="h-8 text-xs font-mono"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Notes (optionnel)</Label>
              <Input
                value={newModelNotes}
                onChange={(e) => setNewModelNotes(e.target.value)}
                placeholder="Ex: Modèle local vision rapide sur poste ou VPS"
                className="h-8 text-xs"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setAddModelOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => void handleAddCustomModel()}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              Enregistrer le modèle
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale Analyse (KPI centrés + classement des régions les plus alertées) */}
      <Dialog open={analysisOpen} onOpenChange={setAnalysisOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-xl max-h-[85vh] overflow-y-auto rounded-xl">
          <DialogHeader>
            <DialogTitle>Synthèse Assistant Espèces et Alertes par région</DialogTitle>
            <DialogDescription>
              Indicateurs temps réel d&apos;identification photo, alertes régionales et journal des corrections.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="rounded-lg border border-border bg-card p-3.5 flex flex-col items-center justify-center text-center">
              <span className="text-[11px] text-muted-foreground">Analyses totales</span>
              <span className="text-xl font-bold text-foreground mt-1">{stats?.totalAnalyses ?? 0}</span>
              <span className="text-[10.5px] text-muted-foreground">
                {stats?.todayAnalyses ?? 0} aujourd&apos;hui - moy. {stats?.avgConfidencePct ?? 0} %
              </span>
            </div>
            <div className="rounded-lg border border-border bg-card p-3.5 flex flex-col items-center justify-center text-center">
              <span className="text-[11px] text-muted-foreground">Photos non conformes</span>
              <span className="text-xl font-bold text-red-600 mt-1">{stats?.noAnimalCount ?? 0}</span>
              <span className="text-[10.5px] text-muted-foreground">
                {stats?.unknownIdentifiedCount ?? 0} inconnue(s) identifiée(s)
              </span>
            </div>
            <div className="rounded-lg border border-border bg-card p-3.5 flex flex-col items-center justify-center text-center">
              <span className="text-[11px] text-muted-foreground">Écarts détectés</span>
              <span className="text-xl font-bold text-amber-600 mt-1">{stats?.mismatchCount ?? 0}</span>
              <span className="text-[10.5px] text-muted-foreground">{stats?.matchCount ?? 0} conformes</span>
            </div>
            <div className="rounded-lg border border-border bg-card p-3.5 flex flex-col items-center justify-center text-center">
              <span className="text-[11px] text-muted-foreground">Corrections journal</span>
              <span className="text-xl font-bold text-blue-600 mt-1">{stats?.totalCorrections ?? 0}</span>
              <span className="text-[10.5px] text-muted-foreground">
                {stats?.aiAssistedCorrections ?? 0} assistées
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-border space-y-2">
            <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-emerald-700" />
              <span>Régions avec le plus d&apos;alertes Assistant</span>
            </div>
            {stats?.topAlertRegions && stats.topAlertRegions.length > 0 ? (
              <div className="space-y-1.5">
                {stats.topAlertRegions.map((reg) => {
                  const maxAlerts = Math.max(1, stats.topAlertRegions?.[0]?.alertsCount || 1);
                  const pctWidth = Math.max(8, Math.round((reg.alertsCount / maxAlerts) * 100));
                  return (
                    <div key={reg.region} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-foreground">{reg.region}</span>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {reg.alertsCount} alerte(s) ({reg.nonConformeCount} non conforme, {reg.mismatchCount} écart)
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{ width: `${pctWidth}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Aucune alerte régionale enregistrée pour le moment.
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirmation SCODI : Restaurer valeurs par défaut */}
      <AlertDialog open={resetDefaultsOpen} onOpenChange={setResetDefaultsOpen}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Restaurer les valeurs par défaut ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le mode d&apos;exécution (`BioCLIP Local`), l&apos;URL (`http://127.0.0.1:8091`), les seuils (`60 %` / `75 %`) et le quota (`500 / jour`) seront remis à leurs valeurs initiales recommandées. Votre catalogue de modèles personnalisés est conservé.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleRestoreDefaults}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              Restaurer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation SCODI : Supprimer un modèle personnalisé */}
      <AlertDialog open={Boolean(deletingModel)} onOpenChange={(o) => !o && setDeletingModel(null)}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce modèle personnalisé ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le modèle <span className="font-semibold text-foreground">{deletingModel?.name}</span> sera retiré du catalogue dynamique.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleConfirmDeleteCustomModel()}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation SCODI : Supprimer une entrée du journal des corrections */}
      <AlertDialog open={Boolean(deletingLog)} onOpenChange={(o) => !o && setDeletingLog(null)}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer cette entrée du journal ?</AlertDialogTitle>
            <AlertDialogDescription>
              La correction de{' '}
              <span className="font-semibold text-foreground">
                {deletingLog?.originalSpeciesName || 'Inconnue'}
              </span>{' '}
              vers{' '}
              <span className="font-semibold text-foreground">
                {deletingLog?.correctedSpeciesName || '-'}
              </span>{' '}
              ({deletingLog?.hunterName || '-'}) sera supprimée définitivement partout (SuperAdmin, Administrateurs et Agents).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingLogPending}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingLogPending}
              onClick={() => void handleConfirmDeleteLog()}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {deletingLogPending ? 'Suppression...' : 'Supprimer'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
