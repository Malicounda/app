import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Cpu,
  KeyRound,
  Loader2,
  Save,
  Search,
  Sparkles,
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
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/queryClient';
import { useVirtualTableWindow } from '@/hooks/useVirtualTableWindow';
import { compressImageFileToDataUrlWebp } from '../../../../shared/imageCompression';

type AiMode = 'vision_api' | 'bioclip_local' | 'hybrid';
type VisionProvider = 'gemini' | 'openai' | 'openai_compatible';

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
  updatedAt: string | null;
  updatedByName: string | null;
}

interface AiStats {
  totalAnalyses: number;
  todayAnalyses: number;
  matchCount: number;
  mismatchCount: number;
  unknownIdentifiedCount: number;
  inconclusiveCount: number;
  avgConfidencePct: number;
  totalCorrections: number;
  aiAssistedCorrections: number;
  todayCorrections: number;
}

interface CorrectionLogItem {
  id: number;
  recordSource: string;
  recordId: number;
  hunterName: string | null;
  permitNumber: string | null;
  photoName: string | null;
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

const DEFAULT_MODELS: Record<VisionProvider, string> = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  openai_compatible: 'llama3.2-vision',
};

export default function AiSpeciesPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'config' | 'test' | 'journal'>('config');
  const [analysisOpen, setAnalysisOpen] = useState(false);

  // Formulaire de configuration
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<AiMode>('vision_api');
  const [visionProvider, setVisionProvider] = useState<VisionProvider>('gemini');
  const [visionModel, setVisionModel] = useState('gemini-2.5-flash');
  const [visionBaseUrl, setVisionBaseUrl] = useState('');
  const [visionApiKeyDraft, setVisionApiKeyDraft] = useState('');
  const [bioclipUrl, setBioclipUrl] = useState('http://127.0.0.1:8091');
  const [autoAnalyzeOnSubmit, setAutoAnalyzeOnSubmit] = useState(true);
  const [autoAnalyzeUnknownOnly, setAutoAnalyzeUnknownOnly] = useState(false);
  const [minConfidencePct, setMinConfidencePct] = useState(60);
  const [hybridEscalationPct, setHybridEscalationPct] = useState(75);
  const [dailyQuotaLimit, setDailyQuotaLimit] = useState(500);
  const [saving, setSaving] = useState(false);

  // Test connexion et test photo
  const [testingConn, setTestingConn] = useState(false);
  const [connResult, setConnResult] = useState<{ ok: boolean; details: string; latencyMs: number } | null>(null);
  const [testDeclaredName, setTestDeclaredName] = useState('Inconnue');
  const [testPhotoPreview, setTestPhotoPreview] = useState<string | null>(null);
  const [testingPhoto, setTestingPhoto] = useState(false);
  const [testPhotoResult, setTestPhotoResult] = useState<any | null>(null);

  // Journal des corrections
  const [journalSearch, setJournalSearch] = useState('');
  const deferredSearch = useDeferredValue(journalSearch);
  const [onlyAiFilter, setOnlyAiFilter] = useState(false);

  const { data: configRes } = useQuery<{ config: AiSpeciesConfig }>({
    queryKey: ['/api/superadmin/ai-species/config'],
    queryFn: () =>
      apiRequest({ url: '/api/superadmin/ai-species/config', method: 'GET' }),
  });

  const { data: statsRes } = useQuery<{ stats: AiStats }>({
    queryKey: ['/api/superadmin/ai-species/stats'],
    queryFn: () =>
      apiRequest({ url: '/api/superadmin/ai-species/stats', method: 'GET' }),
  });

  const { data: logsRes, isLoading: logsLoading } = useQuery<{ items: CorrectionLogItem[] }>({
    queryKey: ['/api/superadmin/ai-species/correction-logs', onlyAiFilter],
    queryFn: () =>
      apiRequest({
        url: `/api/superadmin/ai-species/correction-logs?limit=300${onlyAiFilter ? '&onlyAiAssisted=true' : ''}`,
        method: 'GET',
      }),
    enabled: activeTab === 'journal',
  });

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
    setAutoAnalyzeUnknownOnly(cfg.autoAnalyzeUnknownOnly);
    setMinConfidencePct(cfg.minConfidencePct);
    setHybridEscalationPct(cfg.hybridEscalationPct);
    setDailyQuotaLimit(cfg.dailyQuotaLimit);
  }, [cfg]);

  const handleSaveConfig = async () => {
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
          ...(visionApiKeyDraft.trim() ? { visionApiKey: visionApiKeyDraft.trim() } : {}),
          bioclipUrl: bioclipUrl.trim() || 'http://127.0.0.1:8091',
          autoAnalyzeOnSubmit,
          autoAnalyzeUnknownOnly,
          minConfidencePct,
          hybridEscalationPct,
          dailyQuotaLimit,
        },
      });
      setVisionApiKeyDraft('');
      await queryClient.invalidateQueries({ queryKey: ['/api/superadmin/ai-species/config'] });
      toast({
        title: 'Configuration enregistrée',
        description: 'Les paramètres IA de vérification des espèces sont actifs.',
      });
    } catch (err: any) {
      toast({
        title: 'Erreur de sauvegarde',
        description: err?.message || 'Impossible de sauvegarder la configuration IA.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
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
        title: res.ok ? 'Connexion IA réussie' : 'Échec de connexion IA',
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
          declaredSpeciesName: testDeclaredName.trim() || null,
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

  const filteredLogs = useMemo(() => {
    const items = logsRes?.items || [];
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = [
        item.hunterName,
        item.permitNumber,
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
  }, [logsRes?.items, deferredSearch]);

  const {
    scrollRef: tableScrollRef,
    onScroll: handleTableScroll,
    visibleItems: visibleLogs,
    topSpacerHeight: topSpacerPx,
    bottomSpacerHeight: bottomSpacerPx,
  } = useVirtualTableWindow(filteredLogs, {
    rowHeight: 54,
    overscan: 8,
    resetKey: `${deferredSearch}-${onlyAiFilter}`,
  });

  return (
    <div className="w-full max-w-full min-w-0 overflow-x-hidden px-4 py-4 space-y-4">
      {/* En-tête épuré directement sur le fond neutre */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground min-w-0">
          Pilotage des moteurs (API Vision, BioCLIP local, Hybride), détection des espèces inconnues et journal des corrections agents.
        </p>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Badge
            variant={enabled ? 'default' : 'secondary'}
            className={`whitespace-nowrap shrink-0 ${enabled ? 'bg-emerald-600 text-white' : ''}`}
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
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={handleSaveConfig}
              className="bg-[#0b5d3f] hover:bg-[#094a32] text-white whitespace-nowrap shrink-0"
            >
              {saving ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Save className="w-4 h-4 mr-1.5" />}
              Enregistrer
            </Button>
          )}
        </div>
      </div>

      {/* Onglets de navigation */}
      <div className="flex flex-wrap items-center gap-1.5 bg-card border border-border rounded-lg p-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('config')}
          className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
            activeTab === 'config'
              ? 'bg-[#0b5d3f] text-white'
              : 'text-muted-foreground hover:bg-muted'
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
              ? 'bg-[#0b5d3f] text-white'
              : 'text-muted-foreground hover:bg-muted'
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
              ? 'bg-[#0b5d3f] text-white'
              : 'text-muted-foreground hover:bg-muted'
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5" />
          Journal des corrections
        </button>
      </div>

      {/* Onglet 1 : Configuration et moteurs */}
      {activeTab === 'config' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
          {/* Bloc Activation et Mode */}
          <div className="bg-card border border-border rounded-lg p-4 space-y-4 min-w-0">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-border">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-foreground">Activation du module IA</div>
                <p className="text-xs text-muted-foreground">
                  Visible uniquement pour les Agents, Administrateurs et SuperAdmin (jamais côté chasseur).
                </p>
              </div>
              <Switch checked={enabled} onCheckedChange={setEnabled} />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Mode d&apos;exécution</Label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as AiMode)}
                className="w-full h-9 rounded-md border border-input bg-background px-2.5 text-xs font-medium"
              >
                <option value="vision_api">API Vision Cloud (Gemini / OpenAI / Compatible)</option>
                <option value="bioclip_local">BioCLIP Local (conteneur souverain sur VPS)</option>
                <option value="hybrid">Hybride (BioCLIP local puis escalade API Vision si doute)</option>
              </select>
            </div>

            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-foreground">Analyse automatique à la réception</div>
                  <p className="text-[11px] text-muted-foreground">
                    Exécutée en arrière-plan dès qu&apos;une photo de prélèvement arrive (zéro blocage APK).
                  </p>
                </div>
                <Switch checked={autoAnalyzeOnSubmit} onCheckedChange={setAutoAnalyzeOnSubmit} />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-foreground">Uniquement les espèces « Inconnue »</div>
                  <p className="text-[11px] text-muted-foreground">
                    Si activé, l&apos;analyse auto ne se lance que lorsque le déclarant choisit « Inconnue ».
                  </p>
                </div>
                <Switch
                  checked={autoAnalyzeUnknownOnly}
                  onCheckedChange={setAutoAnalyzeUnknownOnly}
                  disabled={!autoAnalyzeOnSubmit}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-border">
              <div className="space-y-1">
                <Label className="text-[11px]">Confiance min (%)</Label>
                <Input
                  type="number"
                  min={10}
                  max={99}
                  value={minConfidencePct}
                  onChange={(e) => setMinConfidencePct(Number(e.target.value) || 60)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px]">Escalade hybride (%)</Label>
                <Input
                  type="number"
                  min={30}
                  max={99}
                  value={hybridEscalationPct}
                  onChange={(e) => setHybridEscalationPct(Number(e.target.value) || 75)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px]">Quota max / jour</Label>
                <Input
                  type="number"
                  min={1}
                  max={50000}
                  value={dailyQuotaLimit}
                  onChange={(e) => setDailyQuotaLimit(Number(e.target.value) || 500)}
                  className="h-8 text-xs"
                />
              </div>
            </div>
          </div>

          {/* Bloc Fournisseurs et Clés chiffrées */}
          <div className="bg-card border border-border rounded-lg p-4 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
              <div className="flex items-center gap-2 min-w-0">
                <KeyRound className="w-4 h-4 text-[#0b5d3f] shrink-0" />
                <span className="text-sm font-semibold text-foreground truncate">
                  Connecteurs IA (clés chiffrées AES-256-GCM)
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
                    <select
                      value={visionProvider}
                      onChange={(e) => {
                        const next = e.target.value as VisionProvider;
                        setVisionProvider(next);
                        setVisionModel(DEFAULT_MODELS[next]);
                      }}
                      className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="gemini">Google Gemini (recommandé)</option>
                      <option value="openai">OpenAI (GPT-4o-mini)</option>
                      <option value="openai_compatible">Compatible OpenAI / Ollama local</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Modèle Vision</Label>
                    <Input
                      value={visionModel}
                      onChange={(e) => setVisionModel(e.target.value)}
                      placeholder="gemini-2.5-flash"
                      className="h-8 text-xs"
                    />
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
                  <Input
                    type="password"
                    autoComplete="new-password"
                    value={visionApiKeyDraft}
                    onChange={(e) => setVisionApiKeyDraft(e.target.value)}
                    placeholder={cfg?.hasVisionApiKey ? 'Laisser vide pour conserver la clé actuelle' : 'Coller votre clé API ici'}
                    className="h-8 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px]">URL de base (optionnel)</Label>
                  <Input
                    value={visionBaseUrl}
                    onChange={(e) => setVisionBaseUrl(e.target.value)}
                    placeholder={
                      visionProvider === 'gemini'
                        ? 'https://generativelanguage.googleapis.com'
                        : visionProvider === 'openai'
                          ? 'https://api.openai.com/v1'
                          : 'http://127.0.0.1:11434/v1'
                    }
                    className="h-8 text-xs"
                  />
                </div>
              </div>
            )}

            {(mode === 'bioclip_local' || mode === 'hybrid') && (
              <div className="space-y-1.5 pt-2 border-t border-border">
                <Label className="text-[11px] font-semibold">URL interne du service BioCLIP (VPS)</Label>
                <Input
                  value={bioclipUrl}
                  onChange={(e) => setBioclipUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8091"
                  className="h-8 text-xs"
                />
                <p className="text-[11px] text-muted-foreground">
                  Service Docker interne (<code className="font-mono">deploy/bioclip-service/</code>) écoutant uniquement sur <code className="font-mono">127.0.0.1:8091</code> sans exposition publique.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Onglet 2 : Tester sur une photo */}
      {activeTab === 'test' && (
        <div className="space-y-3 min-w-0">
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
            <div className="space-y-1">
              <Label className="text-xs">Espèce déclarée simulée (laisser « Inconnue » pour tester la détection directe)</Label>
              <Input
                value={testDeclaredName}
                onChange={(e) => setTestDeclaredName(e.target.value)}
                placeholder="Inconnue"
                className="h-8 text-xs"
              />
            </div>

            <label className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-border bg-muted/30 p-4 cursor-pointer hover:bg-muted/50 transition-colors">
              <Upload className="w-5 h-5 text-[#0b5d3f] mb-1" />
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
                  alt="Aperçu test IA"
                  className="max-h-56 w-auto rounded-lg border border-border object-contain"
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={testingPhoto}
                  onClick={handleRunPhotoTest}
                  className="bg-[#0b5d3f] hover:bg-[#094a32] text-white whitespace-nowrap"
                >
                  {testingPhoto ? (
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4 mr-1.5" />
                  )}
                  Lancer l&apos;identification IA
                </Button>
              </div>
            )}
          </div>

          <div className="bg-card border border-border rounded-lg p-4 space-y-3 min-w-0">
            <div className="text-sm font-semibold text-foreground">Verdict du moteur IA</div>
            {!testPhotoResult ? (
              <p className="text-xs text-muted-foreground">
                Sélectionnez une photo puis cliquez sur « Lancer l&apos;identification IA » pour vérifier la reconnaissance en direct.
              </p>
            ) : (
              <div className="space-y-3">
                {testPhotoResult.matchStatus === 'no_animal' ? (
                  <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2.5 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className="bg-red-600 text-white">
                        Signalement : Photo non conforme
                      </Badge>
                      {testPhotoResult.invalidLabelFr && (
                        <Badge variant="outline" className="border-red-300 text-red-900 bg-white">
                          {testPhotoResult.invalidLabelFr}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-red-900 font-medium">
                      {testPhotoResult.reasoningFr ||
                        'Aucun animal sauvage détecté sur cette photo (objet, humain, écran ou image vide).'}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        className={
                          testPhotoResult.matchStatus === 'inconclusive'
                            ? 'bg-amber-600 text-white'
                            : 'bg-[#0b5d3f] text-white'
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

                <div className="text-[11px] text-muted-foreground">
                  Moteur : {testPhotoResult.providerUsed} ({testPhotoResult.modelUsed}) - {testPhotoResult.durationMs} ms
                </div>
              </div>
            )}
          </div>
        </div>
        </div>
      )}

      {/* Onglet 3 : Journal explicite des corrections (virtualisé + table-fixed) */}
      {activeTab === 'journal' && (
        <div className="space-y-3 min-w-0">
          <div className="bg-card border border-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={journalSearch}
                onChange={(e) => setJournalSearch(e.target.value)}
                placeholder="Rechercher par chasseur, permis, espèce ou agent..."
                className="h-8 pl-8 text-xs"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer whitespace-nowrap">
              <Switch checked={onlyAiFilter} onCheckedChange={setOnlyAiFilter} />
              Corrections assistées par IA uniquement
            </label>
          </div>

          <div className="bg-card border border-border rounded-lg overflow-hidden">
            <div ref={tableScrollRef} onScroll={handleTableScroll} className="max-h-[540px] overflow-auto">
              <table className="w-full table-fixed text-xs border-collapse">
                <colgroup>
                  <col className="w-[125px]" />
                  <col className="w-[165px]" />
                  <col className="w-[180px]" />
                  <col className="w-[190px]" />
                  <col className="w-[190px]" />
                  <col className="w-[155px]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-muted/90 backdrop-blur border-b border-border text-[11px] text-muted-foreground">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Date</th>
                    <th className="text-left px-3 py-2 font-semibold">Chasseur / Permis</th>
                    <th className="text-left px-3 py-2 font-semibold">Déclaré initialement</th>
                    <th className="text-left px-3 py-2 font-semibold">Proposition IA</th>
                    <th className="text-left px-3 py-2 font-semibold">Correction retenue</th>
                    <th className="text-left px-3 py-2 font-semibold">Corrigé par</th>
                  </tr>
                </thead>
                <tbody>
                  {logsLoading ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
                        Chargement du journal des corrections...
                      </td>
                    </tr>
                  ) : filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
                        Aucune correction enregistrée pour le moment.
                      </td>
                    </tr>
                  ) : (
                    <>
                      {topSpacerPx > 0 && (
                        <tr style={{ height: `${topSpacerPx}px` }}>
                          <td colSpan={6} />
                        </tr>
                      )}
                      {visibleLogs.map((log) => (
                        <tr key={log.id} className="h-[54px] border-b border-border/60 hover:bg-muted/30">
                          <td className="px-3 py-1.5 truncate text-[11px] text-muted-foreground">
                            {new Date(log.createdAt).toLocaleString('fr-FR', {
                              day: '2-digit',
                              month: '2-digit',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="px-3 py-1.5">
                            <div className="font-medium truncate">{log.hunterName || '-'}</div>
                            <div className="text-[10.5px] text-muted-foreground truncate">
                              {log.permitNumber || '-'}
                            </div>
                          </td>
                          <td className="px-3 py-1.5">
                            <div className="font-medium truncate">{log.originalSpeciesName || 'Inconnue'}</div>
                            <div className="text-[10.5px] text-muted-foreground truncate">
                              Qté {log.originalQuantity ?? 1}
                              {log.photoName ? ` - ${log.photoName}` : ''}
                            </div>
                          </td>
                          <td className="px-3 py-1.5">
                            {log.aiSuggestedSpeciesFr ? (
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
                          <td className="px-3 py-1.5">
                            <div className="font-semibold truncate flex items-center gap-1">
                              <span className="truncate">{log.correctedSpeciesName || '-'}</span>
                              {log.appliedAiSuggestion && (
                                <Badge variant="secondary" className="text-[9px] px-1 py-0 shrink-0">
                                  IA
                                </Badge>
                              )}
                            </div>
                            <div className="text-[10.5px] italic text-muted-foreground truncate">
                              {log.correctedScientificName || log.correctionNote || '-'}
                            </div>
                          </td>
                          <td className="px-3 py-1.5">
                            <div className="font-medium truncate">{log.correctedByName || '-'}</div>
                            <div className="text-[10.5px] text-muted-foreground truncate">
                              {log.correctedByRole || '-'}
                            </div>
                          </td>
                        </tr>
                      ))}
                      {bottomSpacerPx > 0 && (
                        <tr style={{ height: `${bottomSpacerPx}px` }}>
                          <td colSpan={6} />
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

      {/* Modale Analyse (KPI centrés conformément aux standards SCODI) */}
      <Dialog open={analysisOpen} onOpenChange={setAnalysisOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-xl max-h-[85vh] overflow-y-auto rounded-xl">
          <DialogHeader>
            <DialogTitle>Synthèse IA Espèces et Journal des corrections</DialogTitle>
            <DialogDescription>
              Indicateurs temps réel d&apos;identification photo et d&apos;aide à la correction.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="rounded-lg border border-border bg-card p-3.5 flex flex-col items-center justify-center text-center">
              <span className="text-[11px] text-muted-foreground">Analyses totales</span>
              <span className="text-xl font-bold text-foreground mt-1">{stats?.totalAnalyses ?? 0}</span>
              <span className="text-[10.5px] text-muted-foreground">{stats?.todayAnalyses ?? 0} aujourd&apos;hui</span>
            </div>
            <div className="rounded-lg border border-border bg-card p-3.5 flex flex-col items-center justify-center text-center">
              <span className="text-[11px] text-muted-foreground">Inconnues identifiées</span>
              <span className="text-xl font-bold text-emerald-600 mt-1">
                {stats?.unknownIdentifiedCount ?? 0}
              </span>
              <span className="text-[10.5px] text-muted-foreground">Confiance moy. {stats?.avgConfidencePct ?? 0} %</span>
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
                {stats?.aiAssistedCorrections ?? 0} assistées IA
              </span>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
