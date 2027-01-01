import CitesOtpVerificationView, {
  CitesOtpLoader,
  OtpCustomAssetPlayer,
  type CitesOtpViewState,
} from '@/pages/Cites/CitesOtpVerificationView';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import {
  fetchChasseOtpDesignConfig,
  readCachedChasseOtpDesignConfig,
  writeCachedChasseOtpDesignConfig,
} from '@/lib/otpAnimationConfig';
import { apiRequest } from '@/lib/queryClient';
import { compressImageFileToDataUrlWebp } from '@shared/imageCompression';
import {
  CITES_OTP_ANIMATION_STYLES,
  DEFAULT_OTP_DIALOG_DESIGN_CONFIG,
  OTP_MAX_ASSET_BYTES,
  OTP_MAX_CUSTOM_ASSETS,
  isValidLottieAnimationJson,
  sanitizeOtpDialogDesignConfig,
  sanitizeOtpImageDataUrl,
  type OtpAnimationSpeed,
  type OtpCustomAsset,
  type OtpDialogDesignConfig,
  type OtpDigitBoxStyle,
  type OtpHeaderIconMode,
} from '@shared/cites';
import {
  CheckCircle2,
  Download,
  FileJson,
  Image as ImageIcon,
  Palette,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';

type StudioSubTab = 'models' | 'appearance' | 'import';

const COLOR_PRESETS: Array<{ label: string; primary: string; accent: string }> = [
  { label: 'Émeraude DEFCCS', primary: '#0f766e', accent: '#10b981' },
  { label: 'Forêt SN Chasse', primary: '#0b5d3f', accent: '#22c55e' },
  { label: 'Bleu institutionnel', primary: '#1d4ed8', accent: '#38bdf8' },
  { label: 'Ambre savane', primary: '#b45309', accent: '#f59e0b' },
  { label: 'Ardoise sobre', primary: '#1e293b', accent: '#64748b' },
  { label: 'Bordeaux alerte', primary: '#991b1b', accent: '#ef4444' },
];

const DIGIT_BOX_OPTIONS: Array<{ id: OtpDigitBoxStyle; label: string; hint: string }> = [
  { id: 'rounded', label: 'Cadre arrondi', hint: 'Classique net' },
  { id: 'underline', label: 'Ligne basse', hint: 'Style minimaliste' },
  { id: 'soft', label: 'Fond teinté', hint: 'Doux et moderne' },
  { id: 'pill', label: 'Pilule', hint: 'Angles arrondis' },
];

const SPEED_OPTIONS: Array<{ id: OtpAnimationSpeed; label: string }> = [
  { id: 'slow', label: 'Lente' },
  { id: 'normal', label: 'Normale' },
  { id: 'fast', label: 'Rapide' },
];

const HEADER_ICON_OPTIONS: Array<{ id: OtpHeaderIconMode; label: string }> = [
  { id: 'envelope', label: 'Enveloppe' },
  { id: 'shield', label: 'Bouclier' },
  { id: 'custom-media', label: 'Image perso' },
  { id: 'none', label: 'Aucune' },
];

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Impossible de lire le fichier.'));
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Impossible de lire le fichier texte.'));
    reader.readAsText(file, 'utf-8');
  });
}

export default function OtpAnimationSettingsPanel() {
  const { toast } = useToast();
  const [draft, setDraft] = useState<OtpDialogDesignConfig>(readCachedChasseOtpDesignConfig);
  const [savedConfig, setSavedConfig] = useState<OtpDialogDesignConfig>(readCachedChasseOtpDesignConfig);
  const [subTab, setSubTab] = useState<StudioSubTab>('models');
  const [previewState, setPreviewState] = useState<CitesOtpViewState>('checking');
  const [saving, setSaving] = useState(false);
  const [importingAsset, setImportingAsset] = useState(false);

  const assetFileInputRef = useRef<HTMLInputElement | null>(null);
  const headerIconFileInputRef = useRef<HTMLInputElement | null>(null);
  const presetImportInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchChasseOtpDesignConfig().then((cfg) => {
      if (!active) return;
      setDraft(cfg);
      setSavedConfig(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(savedConfig),
    [draft, savedConfig]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const clean = sanitizeOtpDialogDesignConfig(draft, draft.style);
      const res = await apiRequest<{
        ok?: boolean;
        otpAnimationStyle?: string;
        designConfig?: OtpDialogDesignConfig;
      }>({
        url: '/api/settings/otp-animation',
        method: 'PUT',
        data: {
          otpAnimationStyle: clean.style,
          designConfig: clean,
        },
      });
      const persisted = sanitizeOtpDialogDesignConfig(res?.designConfig ?? clean, clean.style);
      setDraft(persisted);
      setSavedConfig(persisted);
      writeCachedChasseOtpDesignConfig(persisted);
      toast({
        title: 'Studio OTP enregistré',
        description: "Le design et l'animation OTP sont immédiatement actifs sur les écrans de connexion.",
      });
    } catch (err: any) {
      toast({
        title: 'Erreur',
        description: err?.message || "Impossible d'enregistrer la configuration OTP.",
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleImportCustomAnimation = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (draft.customAssets.length >= OTP_MAX_CUSTOM_ASSETS) {
      toast({
        title: 'Galerie pleine',
        description: `Supprimez un modèle importé avant d'en ajouter un autre (maximum ${OTP_MAX_CUSTOM_ASSETS}).`,
        variant: 'destructive',
      });
      return;
    }

    setImportingAsset(true);
    try {
      const lowerName = file.name.toLowerCase();
      const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 48) || 'Animation perso';
      const newId = `otp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

      if (lowerName.endsWith('.json') || file.type === 'application/json') {
        const text = await readFileAsText(file);
        if (text.length > OTP_MAX_ASSET_BYTES) {
          throw new Error('Le fichier Lottie JSON dépasse 400 Ko. Choisissez une animation plus légère.');
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new Error('Fichier JSON invalide.');
        }
        if (!isValidLottieAnimationJson(parsed)) {
          throw new Error(
            'Ce JSON ne correspond pas à une animation Lottie valide (calques, dimensions et cadence requis).'
          );
        }
        const asset: OtpCustomAsset = {
          id: newId,
          name: baseName,
          kind: 'lottie',
          lottieJson: parsed,
          createdAt: new Date().toISOString(),
        };
        setDraft((prev) => ({
          ...prev,
          activeCustomAssetId: asset.id,
          customAssets: [asset, ...prev.customAssets].slice(0, OTP_MAX_CUSTOM_ASSETS),
        }));
        setPreviewState('checking');
        toast({
          title: 'Animation Lottie importée',
          description: `« ${asset.name} » est sélectionnée dans l'aperçu. Cliquez sur Enregistrer pour l'activer.`,
        });
        return;
      }

      // Image animée (GIF, WebP, SVG) ou image statique (PNG / JPEG compressée en WebP)
      let dataUrl: string;
      const isAnimatedOrVector =
        lowerName.endsWith('.gif') ||
        lowerName.endsWith('.webp') ||
        lowerName.endsWith('.svg') ||
        file.type === 'image/gif' ||
        file.type === 'image/webp' ||
        file.type === 'image/svg+xml';

      if (isAnimatedOrVector) {
        dataUrl = await readFileAsDataUrl(file);
      } else {
        const compressed = await compressImageFileToDataUrlWebp(file, {
          maxDimension: 320,
          quality: 0.84,
        });
        dataUrl = compressed.dataUrl;
      }

      const safeUrl = sanitizeOtpImageDataUrl(dataUrl, OTP_MAX_ASSET_BYTES);
      if (!safeUrl) {
        throw new Error(
          'Format non supporté, contenu SVG non autorisé ou taille supérieure à 400 Ko (utilisez Lottie .json, .webp, .gif, .svg ou .png).'
        );
      }

      const asset: OtpCustomAsset = {
        id: newId,
        name: baseName,
        kind: 'image',
        dataUrl: safeUrl,
        createdAt: new Date().toISOString(),
      };
      setDraft((prev) => ({
        ...prev,
        activeCustomAssetId: asset.id,
        customAssets: [asset, ...prev.customAssets].slice(0, OTP_MAX_CUSTOM_ASSETS),
      }));
      setPreviewState('checking');
      toast({
        title: 'Animation média importée',
        description: `« ${asset.name} » est prête dans l'aperçu. Cliquez sur Enregistrer pour l'activer.`,
      });
    } catch (err: any) {
      toast({
        title: 'Import refusé',
        description: err?.message || "Impossible d'importer ce modèle.",
        variant: 'destructive',
      });
    } finally {
      setImportingAsset(false);
    }
  };

  const handleImportHeaderIcon = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const lower = file.name.toLowerCase();
      const rawUrl =
        lower.endsWith('.svg') || lower.endsWith('.gif') || lower.endsWith('.webp')
          ? await readFileAsDataUrl(file)
          : (await compressImageFileToDataUrlWebp(file, { maxDimension: 220, quality: 0.86 })).dataUrl;
      const safe = sanitizeOtpImageDataUrl(rawUrl, 220_000);
      if (!safe) {
        throw new Error('Image invalide ou supérieure à 220 Ko.');
      }
      setDraft((prev) => ({
        ...prev,
        headerIconMode: 'custom-media',
        customHeaderImageDataUrl: safe,
      }));
      setPreviewState('input');
      toast({
        title: 'Icône en-tête chargée',
        description: 'Enregistrez pour appliquer la nouvelle icône sur les écrans OTP.',
      });
    } catch (err: any) {
      toast({
        title: 'Erreur image',
        description: err?.message || "Impossible de charger cette icône.",
        variant: 'destructive',
      });
    }
  };

  const handleExportPreset = () => {
    try {
      const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `scodi-otp-theme-${draft.style}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast({
        title: 'Modèle exporté',
        description: 'Fichier JSON téléchargé avec vos couleurs, textes et animations.',
      });
    } catch {
      toast({
        title: 'Erreur',
        description: "Impossible d'exporter la configuration.",
        variant: 'destructive',
      });
    }
  };

  const handleImportPreset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await readFileAsText(file);
      const parsed = JSON.parse(text);
      // Si l'utilisateur importe par erreur un Lottie ici, on l'ajoute directement à la galerie
      if (isValidLottieAnimationJson(parsed)) {
        const asset: OtpCustomAsset = {
          id: `otp_${Date.now().toString(36)}`,
          name: file.name.replace(/\.json$/i, '').slice(0, 48) || 'Lottie importé',
          kind: 'lottie',
          lottieJson: parsed,
          createdAt: new Date().toISOString(),
        };
        setDraft((prev) => ({
          ...prev,
          activeCustomAssetId: asset.id,
          customAssets: [asset, ...prev.customAssets].slice(0, OTP_MAX_CUSTOM_ASSETS),
        }));
        setPreviewState('checking');
        toast({
          title: 'Animation Lottie détectée',
          description: 'Ajoutée dans votre galerie et activée dans l’aperçu.',
        });
        return;
      }
      const next = sanitizeOtpDialogDesignConfig(parsed, draft.style);
      setDraft(next);
      setPreviewState('checking');
      toast({
        title: 'Préréglage chargé',
        description: "Vérifiez l'aperçu en direct puis cliquez sur Enregistrer.",
      });
    } catch {
      toast({
        title: 'Fichier invalide',
        description: 'Sélectionnez un préréglage SCODI (.json) ou une animation Lottie (.json).',
        variant: 'destructive',
      });
    }
  };

  const handleDeleteAsset = (assetId: string) => {
    setDraft((prev) => ({
      ...prev,
      activeCustomAssetId: prev.activeCustomAssetId === assetId ? null : prev.activeCustomAssetId,
      customAssets: prev.customAssets.filter((a) => a.id !== assetId),
    }));
  };

  const handleResetDefaults = () => {
    setDraft((prev) => ({
      ...DEFAULT_OTP_DIALOG_DESIGN_CONFIG,
      customAssets: prev.customAssets,
    }));
    setPreviewState('checking');
  };

  return (
    <Card className="border-slate-200/80 shadow-2xs">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <CardTitle className="text-sm sm:text-base flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#0b5d3f] shrink-0" />
              Studio d&apos;animation et design - Vérification par e-mail (OTP)
            </CardTitle>
            <CardDescription>
              Personnalisez les animations, couleurs, cases de code, textes et importez vos propres modèles Lottie (.json) ou médias animés (.webp, .gif, .svg).
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <input
              ref={presetImportInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportPreset}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs whitespace-nowrap shrink-0"
              onClick={() => presetImportInputRef.current?.click()}
            >
              <FileJson className="w-3.5 h-3.5 mr-1.5 shrink-0" />
              Importer thème
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs whitespace-nowrap shrink-0"
              onClick={handleExportPreset}
            >
              <Download className="w-3.5 h-3.5 mr-1.5 shrink-0" />
              Exporter
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs whitespace-nowrap shrink-0"
              onClick={handleResetDefaults}
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1.5 shrink-0" />
              Réinitialiser
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Colonne gauche : éditeur à 3 onglets */}
            <div className="lg:col-span-7 space-y-4 min-w-0">
              <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
                {(
                  [
                    { id: 'models', label: 'Modèles intégrés', icon: <Sparkles className="w-3.5 h-3.5 shrink-0" /> },
                    { id: 'appearance', label: 'Apparence et Textes', icon: <Palette className="w-3.5 h-3.5 shrink-0" /> },
                    {
                      id: 'import',
                      label: `Importer / Galerie (${draft.customAssets.length})`,
                      icon: <Upload className="w-3.5 h-3.5 shrink-0" />,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSubTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                      subTab === tab.id
                        ? 'bg-[#0b5d3f] text-white shadow-2xs'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                  </button>
                ))}
              </div>

              {subTab === 'models' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {CITES_OTP_ANIMATION_STYLES.map((preset) => {
                      const selected = !draft.activeCustomAssetId && draft.style === preset.id;
                      const displayLabel =
                        preset.id === 'pulse-shield' ? 'Bouclier officiel pulsant' : preset.label;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setDraft((prev) => ({
                              ...prev,
                              style: preset.id,
                              activeCustomAssetId: null,
                            }));
                            setPreviewState('checking');
                          }}
                          className={`w-full text-left rounded-xl border p-2.5 flex items-center gap-2.5 transition-all ${
                            selected
                              ? 'border-[#0b5d3f] bg-emerald-50/70 ring-1 ring-[#0b5d3f]/30'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="shrink-0">
                            <CitesOtpLoader
                              style={preset.id}
                              size="sm"
                              primaryColor={draft.primaryColor}
                              accentColor={draft.accentColor}
                              speed={draft.speed}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {displayLabel}
                            </p>
                            <p className="text-[11px] text-slate-500 line-clamp-2 leading-snug">
                              {preset.description}
                            </p>
                          </div>
                          <span
                            className={`w-3.5 h-3.5 rounded-full border-2 shrink-0 ${
                              selected ? 'border-[#0b5d3f] bg-[#0b5d3f]' : 'border-slate-300 bg-white'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>

                  {/* Vitesse d'animation */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">Vitesse d&apos;animation</span>
                    <div className="inline-flex items-center gap-1">
                      {SPEED_OPTIONS.map((sp) => (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() => {
                            setDraft((prev) => ({ ...prev, speed: sp.id }));
                            setPreviewState('checking');
                          }}
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                            draft.speed === sp.id
                              ? 'bg-[#0b5d3f] text-white'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {sp.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {subTab === 'appearance' && (
                <div className="space-y-4">
                  {/* Palettes rapides + sélecteurs couleur */}
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                    <p className="text-xs font-semibold text-slate-800">Couleurs du dialogue OTP</p>
                    <div className="flex flex-wrap gap-1.5">
                      {COLOR_PRESETS.map((cp) => (
                        <button
                          key={cp.label}
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              primaryColor: cp.primary,
                              accentColor: cp.accent,
                            }))
                          }
                          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 whitespace-nowrap"
                        >
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{
                              background: `linear-gradient(135deg, ${cp.accent} 0%, ${cp.primary} 100%)`,
                            }}
                          />
                          <span>{cp.label}</span>
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div className="space-y-1">
                        <Label className="text-xs text-slate-600">Couleur principale</Label>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={draft.primaryColor}
                            onChange={(e) =>
                              setDraft((prev) => ({ ...prev, primaryColor: e.target.value }))
                            }
                            className="h-9 w-10 rounded-lg border border-slate-200 cursor-pointer p-0.5 bg-white shrink-0"
                          />
                          <Input
                            value={draft.primaryColor}
                            onChange={(e) =>
                              setDraft((prev) => ({ ...prev, primaryColor: e.target.value }))
                            }
                            className="h-9 text-xs font-mono"
                            maxLength={7}
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs text-slate-600">Couleur d&apos;accent</Label>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={draft.accentColor}
                            onChange={(e) =>
                              setDraft((prev) => ({ ...prev, accentColor: e.target.value }))
                            }
                            className="h-9 w-10 rounded-lg border border-slate-200 cursor-pointer p-0.5 bg-white shrink-0"
                          />
                          <Input
                            value={draft.accentColor}
                            onChange={(e) =>
                              setDraft((prev) => ({ ...prev, accentColor: e.target.value }))
                            }
                            className="h-9 text-xs font-mono"
                            maxLength={7}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Forme des 6 cases + Icône en-tête */}
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-800">Style des 6 cases de saisie</p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {DIGIT_BOX_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setDraft((prev) => ({ ...prev, digitBoxStyle: opt.id }));
                              setPreviewState('input');
                            }}
                            className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                              draft.digitBoxStyle === opt.id
                                ? 'border-[#0b5d3f] bg-emerald-50/70 text-[#0b5d3f]'
                                : 'border-slate-200 bg-slate-50/50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <p className="text-xs font-semibold whitespace-nowrap">{opt.label}</p>
                            <p className="text-[10.5px] opacity-75">{opt.hint}</p>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2 pt-1 border-t border-slate-100">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-800">Icône d&apos;en-tête</p>
                        <input
                          ref={headerIconFileInputRef}
                          type="file"
                          accept=".webp,.gif,.png,.jpg,.jpeg,.svg"
                          className="hidden"
                          onChange={handleImportHeaderIcon}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px] whitespace-nowrap shrink-0"
                          onClick={() => headerIconFileInputRef.current?.click()}
                        >
                          <ImageIcon className="w-3.5 h-3.5 mr-1 shrink-0" />
                          Choisir image
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {HEADER_ICON_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setDraft((prev) => ({ ...prev, headerIconMode: opt.id }));
                              setPreviewState('input');
                            }}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                              draft.headerIconMode === opt.id
                                ? 'border-[#0b5d3f] bg-[#0b5d3f] text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Textes personnalisables */}
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                    <p className="text-xs font-semibold text-slate-800">Textes affichés</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <Label className="text-[11px] text-slate-600">Titre de saisie</Label>
                        <Input
                          value={draft.titleInput}
                          onChange={(e) => {
                            setDraft((prev) => ({ ...prev, titleInput: e.target.value }));
                            setPreviewState('input');
                          }}
                          className="h-8 text-xs"
                          maxLength={64}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-slate-600">Texte d&apos;attente</Label>
                        <Input
                          value={draft.checkingText}
                          onChange={(e) => {
                            setDraft((prev) => ({ ...prev, checkingText: e.target.value }));
                            setPreviewState('checking');
                          }}
                          className="h-8 text-xs"
                          maxLength={64}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-slate-600">Titre en cas d&apos;erreur</Label>
                        <Input
                          value={draft.errorTitle}
                          onChange={(e) => {
                            setDraft((prev) => ({ ...prev, errorTitle: e.target.value }));
                            setPreviewState('error');
                          }}
                          className="h-8 text-xs"
                          maxLength={48}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-slate-600">Titre de confirmation</Label>
                        <Input
                          value={draft.verifiedTitle}
                          onChange={(e) => {
                            setDraft((prev) => ({ ...prev, verifiedTitle: e.target.value }));
                            setPreviewState('verified');
                          }}
                          className="h-8 text-xs"
                          maxLength={64}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {subTab === 'import' && (
                <div className="space-y-3">
                  <div className="rounded-xl border-2 border-dashed border-emerald-300/80 bg-emerald-50/40 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-xs sm:text-sm font-semibold text-slate-900">
                          Téléverser un modèle d&apos;animation externe
                        </p>
                        <p className="text-[11px] text-slate-600">
                          Formats acceptés : <strong>Lottie (.json)</strong> depuis LottieFiles, ou <strong>WebP / GIF / SVG animé</strong> (max 400 Ko, jusqu&apos;à {OTP_MAX_CUSTOM_ASSETS} modèles sauvegardés).
                        </p>
                      </div>
                      <input
                        ref={assetFileInputRef}
                        type="file"
                        accept=".json,.webp,.gif,.svg,.png,.jpg,.jpeg,application/json,image/*"
                        className="hidden"
                        onChange={handleImportCustomAnimation}
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={importingAsset}
                        className="bg-[#0b5d3f] hover:bg-[#084730] text-white h-8 text-xs whitespace-nowrap shrink-0"
                        onClick={() => assetFileInputRef.current?.click()}
                      >
                        <Upload className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                        {importingAsset ? 'Import...' : 'Importer fichier'}
                      </Button>
                    </div>
                  </div>

                  {draft.customAssets.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 text-center space-y-1">
                      <p className="text-xs font-semibold text-slate-700">
                        Aucune animation personnalisée importée
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Importez une animation Lottie (.json) ou une image animée (.webp / .gif / .svg) pour la voir apparaître ici et l&apos;activer en un clic.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {draft.customAssets.map((asset) => {
                        const isActive = draft.activeCustomAssetId === asset.id;
                        return (
                          <div
                            key={asset.id}
                            className={`rounded-xl border p-2.5 flex items-center gap-2.5 transition-all ${
                              isActive
                                ? 'border-[#0b5d3f] bg-emerald-50/70 ring-1 ring-[#0b5d3f]/30'
                                : 'border-slate-200 bg-white'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setDraft((prev) => ({
                                  ...prev,
                                  activeCustomAssetId: isActive ? null : asset.id,
                                }));
                                setPreviewState('checking');
                              }}
                              className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                            >
                              <div className="shrink-0">
                                <OtpCustomAssetPlayer
                                  asset={asset}
                                  size="sm"
                                  speed={draft.speed}
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-slate-900 truncate">
                                  {asset.name}
                                </p>
                                <p className="text-[10.5px] text-slate-500 uppercase tracking-wide">
                                  {asset.kind === 'lottie' ? 'Lottie JSON' : 'Média animé'}
                                  {isActive ? ' - Actif' : ''}
                                </p>
                              </div>
                            </button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-slate-400 hover:text-red-600 shrink-0"
                              title="Supprimer ce modèle"
                              onClick={() => handleDeleteAsset(asset.id)}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Colonne droite : aperçu interactif en direct */}
            <div className="lg:col-span-5 space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                  Aperçu en direct
                </p>
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'input', label: 'Saisie' },
                      { id: 'checking', label: 'Vérification' },
                      { id: 'error', label: 'Erreur' },
                      { id: 'verified', label: 'Succès' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setPreviewState(st.id)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                        previewState === st.id
                          ? 'bg-[#0b5d3f] text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-100/70 p-4 flex items-center justify-center">
                <div className="w-full max-w-[330px] rounded-3xl bg-white border border-slate-200/90 shadow-lg px-5 py-4">
                  <div className="w-16 h-1.5 rounded-full bg-slate-200 mx-auto mb-3" />
                  <CitesOtpVerificationView
                    state={previewState}
                    maskedEmail="ch***r@gmail.com"
                    animationStyle={draft.style}
                    designConfig={draft}
                    errorMessage="Ce code est incorrect."
                    resendCooldownSeconds={24}
                    verifiedActionLabel="Définir le nouveau mot de passe"
                    onBack={() => setPreviewState('input')}
                    onSubmitCode={() => setPreviewState('checking')}
                    onResend={() => setPreviewState('input')}
                    onVerifiedAction={() => setPreviewState('input')}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <span className="text-xs text-slate-500">
              {isDirty
                ? 'Modifications non enregistrées dans votre Studio OTP.'
                : 'Configuration active synchronisée sur Web, Desktop et APK.'}
            </span>
            <Button
              type="submit"
              disabled={saving || !isDirty}
              className="bg-[#0b5d3f] hover:bg-[#084730] text-white whitespace-nowrap shrink-0"
            >
              <Save className="w-4 h-4 mr-1.5 shrink-0" />
              {saving ? 'Enregistrement...' : 'Enregistrer le studio OTP'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
