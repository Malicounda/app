import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  Loader2,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  CARNET_PALETTE_PRESETS,
  CARNET_SECTION_COLORS,
  DEFAULT_CARNET_MODEL,
  DEFAULT_CARNET_NO_PERMIT_NOTICE,
  cloneCarnetModel,
  getCarnetCoverPatternCss,
  getCarnetSectionColors,
  normalizeToken,
  sanitizeCarnetDesignConfig,
  sanitizeNoPermitNotice,
  type CarnetCoverPattern,
  type CarnetDesignConfig,
  type CarnetDesignModel,
  type CarnetInfoSection,
  type CarnetNoPermitNoticeConfig,
  type CarnetPalettePreset,
  type CarnetSectionColorPreset,
} from '@shared/carnetDesign';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/api';
import { compressImageFileToDataUrlWebp } from '@/lib/imageCompression';
import {
  CARNET_DESIGN_QUERY_KEY,
  useCarnetDesignConfig,
  writeCachedCarnetDesign,
} from '@/hooks/useCarnetDesign';

export interface DynamicPermitCategoryItem {
  id: number;
  key: string;
  labelFr: string;
  groupe: string;
  genre: string;
  isActive?: boolean;
}

interface SearchableUserItem {
  id: number;
  username: string;
  firstName?: string | null;
  lastName?: string | null;
  role: string;
  region?: string | null;
  phone?: string | null;
  hunterCategory?: string | null;
}

interface CarnetDesignerPanelProps {
  permitCategories?: DynamicPermitCategoryItem[];
}

const GENRE_LABELS: Record<string, string> = {
  resident: 'Résident',
  touriste: 'Touriste',
  coutumier: 'Coutumier',
  oisellerie: 'Oisellerie',
  scientifique: 'Scientifique',
  'capture-commerciale': 'Capture commerciale',
  special: 'Spécial',
};

const GROUP_LABELS: Record<string, string> = {
  'petite-chasse': 'Petite chasse',
  'grande-chasse': 'Grande chasse',
  'gibier-eau': "Gibier d'eau",
};

function formatGenreLabel(genre: string): string {
  const norm = normalizeToken(genre);
  if (GENRE_LABELS[norm]) return GENRE_LABELS[norm];
  return genre
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatGroupLabel(groupe: string): string {
  const norm = normalizeToken(groupe);
  if (GROUP_LABELS[norm]) return GROUP_LABELS[norm];
  return groupe
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="space-y-1 min-w-0">
      <Label className="text-xs font-medium text-slate-700 block truncate">{label}</Label>
      <div className="flex items-center gap-1.5">
        <input
          type="color"
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : '#0b3d2e'}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-9 shrink-0 cursor-pointer rounded border border-slate-300 bg-white p-0.5"
          aria-label={label}
        />
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 text-xs font-mono min-w-0"
          maxLength={9}
        />
      </div>
    </div>
  );
}

export default function CarnetDesignerPanel({ permitCategories: propCategories }: CarnetDesignerPanelProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { config: remoteConfig, isLoading } = useCarnetDesignConfig(true);

  const [draft, setDraft] = useState<CarnetDesignConfig>(() =>
    sanitizeCarnetDesignConfig(remoteConfig)
  );
  const [selectedModelId, setSelectedModelId] = useState<string>('default');
  const [editorSubTab, setEditorSubTab] = useState<'design' | 'sections' | 'noPermit' | 'pdf' | 'targets'>('design');
  const [previewMode, setPreviewMode] = useState<'carnet' | 'pdf'>('carnet');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // Catégories de permis dynamiques (depuis props ou API)
  const [fetchedCategories, setFetchedCategories] = useState<DynamicPermitCategoryItem[]>([]);
  const [categoryFilter, setCategoryFilter] = useState('');

  // Recherche utilisateurs spécifiques
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userSearchResults, setUserSearchResults] = useState<SearchableUserItem[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [knownUsersMap, setKnownUsersMap] = useState<Record<number, SearchableUserItem>>({});

  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const initializedFromServerRef = useRef(false);

  useEffect(() => {
    if (!dirty && remoteConfig?.models?.length) {
      setDraft(sanitizeCarnetDesignConfig(remoteConfig));
      if (!initializedFromServerRef.current) {
        initializedFromServerRef.current = true;
      }
    }
  }, [remoteConfig, dirty]);

  // Charger les catégories dynamiques de permis si non fournies par Settings
  useEffect(() => {
    if (propCategories && propCategories.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        const resp = await apiRequest<any>('GET', '/permit-categories?activeOnly=false');
        const list = Array.isArray(resp?.data) ? resp.data : Array.isArray((resp?.data as any)?.data) ? (resp.data as any).data : [];
        if (!cancelled && list.length > 0) {
          setFetchedCategories(
            list.map((c: any) => ({
              id: Number(c.id),
              key: String(c.key || ''),
              labelFr: String(c.labelFr || c.label_fr || c.key || ''),
              groupe: String(c.groupe || ''),
              genre: String(c.genre || ''),
              isActive: c.isActive !== false && c.is_active !== false,
            }))
          );
        }
      } catch {
        // Silencieux : les genres de base restent disponibles
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [propCategories]);

  const permitCategories = useMemo(
    () => (propCategories && propCategories.length > 0 ? propCategories : fetchedCategories),
    [propCategories, fetchedCategories]
  );

  // Liste dynamique des genres de permis (fusion des genres de la DB + genres standards)
  const availableGenres = useMemo(() => {
    const map = new Map<string, string>();
    ['resident', 'touriste', 'coutumier'].forEach((g) => map.set(g, formatGenreLabel(g)));
    for (const cat of permitCategories) {
      const norm = normalizeToken(cat.genre);
      if (norm && !map.has(norm)) {
        map.set(norm, formatGenreLabel(cat.genre));
      }
    }
    return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
  }, [permitCategories]);

  // Liste dynamique des groupes de permis (Petite chasse, Grande chasse, Gibier d'eau + groupes DB)
  const availableGroups = useMemo(() => {
    const map = new Map<string, string>();
    ['petite-chasse', 'grande-chasse', 'gibier-eau'].forEach((g) => map.set(g, formatGroupLabel(g)));
    for (const cat of permitCategories) {
      const norm = normalizeToken(cat.groupe);
      if (norm && !map.has(norm)) {
        map.set(norm, formatGroupLabel(cat.groupe));
      }
    }
    return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
  }, [permitCategories]);

  const filteredCategories = useMemo(() => {
    const q = categoryFilter.trim().toLowerCase();
    if (!q) return permitCategories;
    return permitCategories.filter(
      (c) =>
        c.labelFr.toLowerCase().includes(q) ||
        c.key.toLowerCase().includes(q) ||
        c.genre.toLowerCase().includes(q) ||
        c.groupe.toLowerCase().includes(q)
    );
  }, [permitCategories, categoryFilter]);

  const noPermitNotice = useMemo<CarnetNoPermitNoticeConfig>(
    () => sanitizeNoPermitNotice(draft.noPermitNotice),
    [draft.noPermitNotice]
  );

  const updateNoPermitNotice = useCallback(
    (patch: Partial<CarnetNoPermitNoticeConfig>) => {
      setDraft((prev) => ({
        ...prev,
        noPermitNotice: {
          ...sanitizeNoPermitNotice(prev.noPermitNotice),
          ...patch,
        },
      }));
      setDirty(true);
    },
    []
  );

  const selectedModel = useMemo<CarnetDesignModel>(() => {
    return (
      draft.models.find((m) => m.id === selectedModelId) ||
      draft.models[0] ||
      DEFAULT_CARNET_MODEL
    );
  }, [draft.models, selectedModelId]);

  // Charger les fiches des userIds déjà affectés dans les modèles
  useEffect(() => {
    const allIds = Array.from(
      new Set(draft.models.flatMap((m) => m.targets.userIds || []))
    ).filter((id) => !knownUsersMap[id]);
    if (allIds.length === 0) return;

    let cancelled = false;
    (async () => {
      try {
        const resp = await apiRequest<{ ok?: boolean; data?: SearchableUserItem[] }>(
          'GET',
          `/api/settings/carnet-design/users?ids=${allIds.join(',')}`
        );
        const rows = (resp?.data as any)?.data ?? resp?.data;
        if (!cancelled && Array.isArray(rows)) {
          setKnownUsersMap((prev) => {
            const next = { ...prev };
            for (const u of rows) {
              if (u?.id) next[Number(u.id)] = u;
            }
            return next;
          });
        }
      } catch {
        // Silencieux
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [draft.models, knownUsersMap]);

  // Recherche live des chasseurs / guides sur l'onglet Affectation
  useEffect(() => {
    if (editorSubTab !== 'targets' || selectedModel.isDefault) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        setSearchingUsers(true);
        const resp = await apiRequest<{ ok?: boolean; data?: SearchableUserItem[] }>(
          'GET',
          `/api/settings/carnet-design/users?q=${encodeURIComponent(userSearchQuery.trim())}`
        );
        const rows = (resp?.data as any)?.data ?? resp?.data;
        if (!cancelled && Array.isArray(rows)) {
          setUserSearchResults(rows);
          setKnownUsersMap((prev) => {
            const next = { ...prev };
            for (const u of rows) {
              if (u?.id) next[Number(u.id)] = u;
            }
            return next;
          });
        }
      } catch {
        if (!cancelled) setUserSearchResults([]);
      } finally {
        if (!cancelled) setSearchingUsers(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [userSearchQuery, editorSubTab, selectedModel.isDefault]);

  const updateSelectedModel = useCallback(
    (updater: (model: CarnetDesignModel) => CarnetDesignModel) => {
      setDraft((prev) => ({
        ...prev,
        models: prev.models.map((m) => (m.id === selectedModel.id ? updater(m) : m)),
      }));
      setDirty(true);
    },
    [selectedModel.id]
  );

  const handleApplyPalette = (preset: CarnetPalettePreset) => {
    updateSelectedModel((m) => ({
      ...m,
      coverFrom: preset.coverFrom,
      coverTo: preset.coverTo,
      spineFrom: preset.spineFrom,
      spineTo: preset.spineTo,
      rivetColor: preset.rivetColor,
      titleColor: preset.titleColor,
      subtitleColor: preset.subtitleColor,
      buttonBg: preset.buttonBg,
      buttonTextColor: preset.buttonTextColor,
      tabsBg: preset.tabsBg,
      tabsActiveBg: preset.tabsActiveBg,
      tabsActiveText: preset.tabsActiveText,
      innerPageBg: preset.innerPageBg,
      infoCardTitleColor: preset.infoCardTitleColor,
      permitPdf: {
        ...m.permitPdf,
        headerBgFrom: preset.permitPdf.headerBgFrom,
        headerBgTo: preset.permitPdf.headerBgTo,
        headerTextColor: preset.permitPdf.headerTextColor,
        borderColor: preset.permitPdf.borderColor,
        accentTextColor: preset.permitPdf.accentTextColor,
        badgeBgColor: preset.permitPdf.badgeBgColor,
        badgeTextColor: preset.permitPdf.badgeTextColor,
      },
    }));
  };

  const handleSyncPdfWithCarnet = () => {
    updateSelectedModel((m) => ({
      ...m,
      permitPdf: {
        ...m.permitPdf,
        headerBgFrom: m.coverFrom,
        headerBgTo: m.coverTo,
        headerTextColor: '#ffffff',
        borderColor: m.coverFrom,
        accentTextColor: m.coverTo,
        badgeBgColor: m.innerPageBg,
        badgeTextColor: m.coverFrom,
        showColoredHeaderBanner: true,
      },
    }));
    toast({
      title: 'Carte PDF harmonisée',
      description: 'Les couleurs du permis PDF reprennent celles de la couverture du carnet.',
    });
  };

  const handleCreateModel = () => {
    const newId = `modele-${Date.now().toString(36)}`;
    const base = cloneCarnetModel(DEFAULT_CARNET_MODEL);
    const nextModel: CarnetDesignModel = {
      ...base,
      id: newId,
      name: `Modèle personnalisé ${draft.models.length}`,
      isDefault: false,
      enabled: true,
      targets: { permitGenres: [], permitGroups: [], permitCategoryKeys: [], applyToGuides: false, userIds: [] },
    };
    setDraft((prev) => ({ ...prev, models: [...prev.models, nextModel] }));
    setSelectedModelId(newId);
    setEditorSubTab('design');
    setDirty(true);
  };

  const handleDuplicateModel = () => {
    const newId = `modele-${Date.now().toString(36)}`;
    const copy = cloneCarnetModel(selectedModel);
    copy.id = newId;
    copy.isDefault = false;
    copy.enabled = true;
    copy.name = `${selectedModel.name} (copie)`.slice(0, 80);
    copy.targets = { permitGenres: [], permitGroups: [], permitCategoryKeys: [], applyToGuides: false, userIds: [] };
    setDraft((prev) => ({ ...prev, models: [...prev.models, copy] }));
    setSelectedModelId(newId);
    setDirty(true);
  };

  const handleDeleteModel = () => {
    if (selectedModel.isDefault) return;
    setDraft((prev) => ({
      ...prev,
      models: prev.models.filter((m) => m.id !== selectedModel.id),
    }));
    setSelectedModelId('default');
    setEditorSubTab('design');
    setDirty(true);
  };

  const handleResetDefaultModel = () => {
    updateSelectedModel((m) => {
      const def = cloneCarnetModel(DEFAULT_CARNET_MODEL);
      return {
        ...def,
        id: m.id,
        name: m.isDefault ? def.name : m.name,
        isDefault: m.isDefault,
        enabled: m.enabled,
        targets: m.targets,
      };
    });
    toast({ title: 'Style réinitialisé', description: 'Les couleurs et sections par défaut ont été restaurées.' });
  };

  const handleLogoUpload = async (file?: File | null) => {
    if (!file) return;
    try {
      setUploadingLogo(true);
      const { dataUrl } = await compressImageFileToDataUrlWebp(file, {
        maxDimension: 320,
        quality: 0.82,
      });
      if (!dataUrl || dataUrl.length > 350_000) {
        toast({
          title: 'Image trop volumineuse',
          description: 'Choisissez un logo plus léger (PNG/JPG/WebP).',
          variant: 'destructive',
        });
        return;
      }
      updateSelectedModel((m) => ({ ...m, logoDataUrl: dataUrl }));
      toast({ title: 'Logo WebP appliqué', description: 'Pensez à enregistrer pour publier la modification.' });
    } catch {
      toast({ title: 'Erreur image', description: 'Impossible de traiter ce logo.', variant: 'destructive' });
    } finally {
      setUploadingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleAddSection = () => {
    updateSelectedModel((m) => ({
      ...m,
      sections: [
        ...m.sections,
        {
          id: `sec-${Date.now().toString(36)}`,
          title: 'Nouvelle rubrique',
          type: 'text',
          content: 'Saisissez ici les consignes ou informations à afficher dans le carnet.',
          colorPreset: 'slate',
          visible: true,
        },
      ],
    }));
  };

  const handleUpdateSection = (sectionId: string, patch: Partial<CarnetInfoSection>) => {
    updateSelectedModel((m) => ({
      ...m,
      sections: m.sections.map((s) => (s.id === sectionId ? { ...s, ...patch } : s)),
    }));
  };

  const handleMoveSection = (index: number, delta: -1 | 1) => {
    updateSelectedModel((m) => {
      const target = index + delta;
      if (target < 0 || target >= m.sections.length) return m;
      const next = [...m.sections];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...m, sections: next };
    });
  };

  const handleRemoveSection = (sectionId: string) => {
    updateSelectedModel((m) => ({
      ...m,
      sections: m.sections.filter((s) => s.id !== sectionId),
    }));
  };

  const toggleGenreTarget = (genreKey: string) => {
    if (selectedModel.isDefault) return;
    updateSelectedModel((m) => {
      const exists = m.targets.permitGenres.includes(genreKey);
      return {
        ...m,
        targets: {
          ...m.targets,
          permitGenres: exists
            ? m.targets.permitGenres.filter((g) => g !== genreKey)
            : [...m.targets.permitGenres, genreKey],
        },
      };
    });
  };

  const toggleGroupTarget = (groupKey: string) => {
    if (selectedModel.isDefault) return;
    updateSelectedModel((m) => {
      const current = m.targets.permitGroups || [];
      const exists = current.includes(groupKey);
      return {
        ...m,
        targets: {
          ...m.targets,
          permitGroups: exists
            ? current.filter((g) => g !== groupKey)
            : [...current, groupKey],
        },
      };
    });
  };

  const toggleCategoryKeyTarget = (catKey: string) => {
    if (selectedModel.isDefault) return;
    const norm = normalizeToken(catKey);
    updateSelectedModel((m) => {
      const exists = m.targets.permitCategoryKeys.includes(norm);
      return {
        ...m,
        targets: {
          ...m.targets,
          permitCategoryKeys: exists
            ? m.targets.permitCategoryKeys.filter((k) => k !== norm)
            : [...m.targets.permitCategoryKeys, norm],
        },
      };
    });
  };

  const toggleUserTarget = (userId: number) => {
    if (selectedModel.isDefault) return;
    updateSelectedModel((m) => {
      const exists = m.targets.userIds.includes(userId);
      return {
        ...m,
        targets: {
          ...m.targets,
          userIds: exists
            ? m.targets.userIds.filter((id) => id !== userId)
            : [...m.targets.userIds, userId],
        },
      };
    });
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      const payload = sanitizeCarnetDesignConfig(draft);
      const resp = await apiRequest<{ ok?: boolean; data?: CarnetDesignConfig; error?: string }>(
        'PUT',
        '/api/settings/carnet-design',
        payload
      );
      const saved = (resp?.data as any)?.data ?? resp?.data;
      if (!resp?.ok || !saved) {
        throw new Error(resp?.error || (resp?.data as any)?.error || 'Échec de sauvegarde');
      }
      const clean = sanitizeCarnetDesignConfig(saved);
      setDraft(clean);
      setDirty(false);
      writeCachedCarnetDesign(clean);
      queryClient.setQueryData(CARNET_DESIGN_QUERY_KEY, clean);
      toast({
        title: 'Configuration enregistrée',
        description: 'Les carnets de chasse et cartes permis PDF utilisent immédiatement vos modèles.',
      });
    } catch (err: any) {
      toast({
        title: 'Erreur de sauvegarde',
        description: err?.message || 'Impossible de sauvegarder la configuration.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const summarizeModelTargets = (m: CarnetDesignModel): string => {
    if (m.isDefault) return 'Tous par défaut';
    const parts: string[] = [];
    if (m.targets.userIds.length > 0) parts.push(`${m.targets.userIds.length} util.`);
    if (m.targets.applyToGuides) parts.push('Guides');
    if (m.targets.permitCategoryKeys.length > 0) parts.push(`${m.targets.permitCategoryKeys.length} permis`);
    if ((m.targets.permitGroups?.length || 0) > 0) {
      parts.push(m.targets.permitGroups.map(formatGroupLabel).join(', '));
    }
    if (m.targets.permitGenres.length > 0) {
      parts.push(m.targets.permitGenres.map(formatGenreLabel).join(', '));
    }
    return parts.length > 0 ? parts.join(' · ') : 'Non affecté';
  };

  const patternCss = getCarnetCoverPatternCss(selectedModel.coverPattern);
  const previewLogoSrc = selectedModel.logoDataUrl || '/images/logo_carnet.jpg';
  const visibleSections = selectedModel.sections.filter((s) => s.visible);

  if (isLoading) {
    return (
      <Card>
        <CardContent className="py-12 flex items-center justify-center gap-2 text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin" />
          Chargement du studio Carnet de Chasse...
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="min-w-0 max-w-full overflow-hidden">
      <CardHeader className="border-b bg-slate-50/70 pb-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <CardTitle className="text-lg sm:text-xl font-bold flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-emerald-700 shrink-0" />
              <span className="truncate">Studio Carnet de Chasse et Carte Permis PDF</span>
            </CardTitle>
            <CardDescription className="mt-1 text-xs sm:text-sm">
              Personnalisez le carnet et la carte PDF globalement, par type de permis dynamique, pour les guides ou pour des utilisateurs spécifiques.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCreateModel}
              className="whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4 mr-1.5 shrink-0" />
              Nouveau modèle
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleDuplicateModel}
              className="whitespace-nowrap shrink-0"
            >
              <Copy className="h-4 w-4 mr-1.5 shrink-0" />
              Dupliquer
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleSave}
              disabled={saving || !dirty}
              className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin shrink-0" />
              ) : (
                <Save className="h-4 w-4 mr-1.5 shrink-0" />
              )}
              {dirty ? 'Enregistrer' : 'Enregistré'}
            </Button>
          </div>
        </div>

        {/* Sélecteur de modèles */}
        <div className="mt-4 flex flex-wrap gap-2">
          {draft.models.map((model) => {
            const active = model.id === selectedModel.id;
            return (
              <button
                key={model.id}
                type="button"
                onClick={() => {
                  setSelectedModelId(model.id);
                  if (model.isDefault && editorSubTab === 'targets') {
                    setEditorSubTab('design');
                  }
                }}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-all max-w-full ${
                  active
                    ? 'border-emerald-700 bg-white shadow-sm ring-2 ring-emerald-600/20'
                    : 'border-slate-200 bg-white/70 hover:bg-white'
                }`}
              >
                <span
                  className="h-5 w-5 rounded-full shrink-0 border border-black/15 shadow-inner"
                  style={{
                    background: `linear-gradient(135deg, ${model.coverFrom}, ${model.coverTo})`,
                  }}
                />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-900 truncate max-w-[180px]">
                    {model.name}
                  </span>
                  <span className="block text-[11px] text-slate-500 truncate max-w-[180px]">
                    {summarizeModelTargets(model)}
                  </span>
                </span>
                {!model.isDefault && !model.enabled && (
                  <Badge variant="secondary" className="text-[10px] shrink-0">
                    Inactif
                  </Badge>
                )}
              </button>
            );
          })}
        </div>
      </CardHeader>

      <CardContent className="pt-5">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start min-w-0">
          {/* COLONNE GAUCHE : ÉDITEUR */}
          <div className="xl:col-span-7 space-y-4 min-w-0">
            {/* Nom du modèle + actions rapides */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 p-3.5 rounded-xl border bg-slate-50/60">
              <div className="flex-1 min-w-0 space-y-1">
                <Label htmlFor="carnet-model-name" className="text-xs font-semibold text-slate-700">
                  Nom du modèle {selectedModel.isDefault ? '(Repli général)' : '(Spécifique)'}
                </Label>
                <Input
                  id="carnet-model-name"
                  value={selectedModel.name}
                  onChange={(e) => updateSelectedModel((m) => ({ ...m, name: e.target.value }))}
                  placeholder="Ex: Carnet Touriste, Carnet Coutumier..."
                  className="h-9 bg-white"
                  maxLength={80}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!selectedModel.isDefault && (
                  <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border bg-white">
                    <Switch
                      id="carnet-model-enabled"
                      checked={selectedModel.enabled}
                      onCheckedChange={(checked) =>
                        updateSelectedModel((m) => ({ ...m, enabled: checked }))
                      }
                    />
                    <Label htmlFor="carnet-model-enabled" className="text-xs font-medium cursor-pointer">
                      Actif
                    </Label>
                  </div>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleResetDefaultModel}
                  className="whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  Réinitialiser
                </Button>
                {!selectedModel.isDefault && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={handleDeleteModel}
                    className="whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                    Supprimer
                  </Button>
                )}
              </div>
            </div>

            <Tabs
              value={editorSubTab}
              onValueChange={(v) => setEditorSubTab(v as any)}
              className="w-full min-w-0"
            >
              <TabsList className="w-full flex flex-wrap h-auto justify-start gap-1 p-1 bg-slate-100 rounded-xl">
                <TabsTrigger value="design" className="text-xs px-3 py-1.5 whitespace-nowrap">
                  <Palette className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  Couleurs et Couverture
                </TabsTrigger>
                <TabsTrigger value="sections" className="text-xs px-3 py-1.5 whitespace-nowrap">
                  <FileText className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  Sections ({selectedModel.sections.length})
                </TabsTrigger>
                <TabsTrigger value="noPermit" className="text-xs px-3 py-1.5 whitespace-nowrap">
                  <BookOpen className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  Démarches Permis
                </TabsTrigger>
                <TabsTrigger value="pdf" className="text-xs px-3 py-1.5 whitespace-nowrap">
                  <Sparkles className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  Carte Permis PDF
                </TabsTrigger>
                <TabsTrigger value="targets" className="text-xs px-3 py-1.5 whitespace-nowrap">
                  <Users className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                  Affectation
                </TabsTrigger>
              </TabsList>

              {/* SOUS-ONGLET 1 : COULEURS & COUVERTURE */}
              <TabsContent value="design" className="space-y-5 pt-3">
                {/* Palettes prêtes à l'emploi */}
                <div className="space-y-2">
                  <Label className="text-xs font-semibold text-slate-700">
                    Palettes rapides (1 clic - Carnet + Carte PDF)
                  </Label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {CARNET_PALETTE_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleApplyPalette(preset)}
                        className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 bg-white hover:border-emerald-500 hover:bg-emerald-50/30 transition-all text-left min-w-0"
                      >
                        <span
                          className="h-6 w-6 rounded-md shrink-0 border border-black/15"
                          style={{
                            background: `linear-gradient(135deg, ${preset.coverFrom}, ${preset.coverTo})`,
                          }}
                        />
                        <span className="text-xs font-medium text-slate-800 truncate">
                          {preset.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Couleurs détaillées */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 rounded-xl border bg-white">
                  <ColorField
                    label="Couverture (début)"
                    value={selectedModel.coverFrom}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, coverFrom: v }))}
                  />
                  <ColorField
                    label="Couverture (fin)"
                    value={selectedModel.coverTo}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, coverTo: v }))}
                  />
                  <ColorField
                    label="Reliure (début)"
                    value={selectedModel.spineFrom}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, spineFrom: v }))}
                  />
                  <ColorField
                    label="Reliure (fin)"
                    value={selectedModel.spineTo}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, spineTo: v }))}
                  />
                  <ColorField
                    label="Points reliure"
                    value={selectedModel.rivetColor}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, rivetColor: v }))}
                  />
                  <ColorField
                    label="Fond page intérieure"
                    value={selectedModel.innerPageBg}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, innerPageBg: v }))}
                  />
                  <ColorField
                    label="Couleur du titre"
                    value={selectedModel.titleColor}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, titleColor: v }))}
                  />
                  <ColorField
                    label="Couleur sous-titre"
                    value={selectedModel.subtitleColor}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, subtitleColor: v }))}
                  />
                  <ColorField
                    label="Bouton d'action"
                    value={selectedModel.buttonBg}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, buttonBg: v }))}
                  />
                  <ColorField
                    label="Texte du bouton"
                    value={selectedModel.buttonTextColor}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, buttonTextColor: v }))}
                  />
                  <ColorField
                    label="Barre d'onglets"
                    value={selectedModel.tabsBg}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, tabsBg: v }))}
                  />
                  <ColorField
                    label="Onglet actif"
                    value={selectedModel.tabsActiveBg}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, tabsActiveBg: v }))}
                  />
                </div>

                {/* Textes & motif */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl border bg-white">
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Titre de couverture</Label>
                    <Input
                      value={selectedModel.titleText}
                      onChange={(e) => updateSelectedModel((m) => ({ ...m, titleText: e.target.value }))}
                      maxLength={64}
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Badge catégorie (optionnel)</Label>
                    <Input
                      value={selectedModel.categoryBadgeLabel}
                      onChange={(e) =>
                        updateSelectedModel((m) => ({ ...m, categoryBadgeLabel: e.target.value }))
                      }
                      placeholder="Ex: PERMIS TOURISTE, GUIDE AGRÉÉ..."
                      maxLength={48}
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Texte du bouton principal</Label>
                    <Input
                      value={selectedModel.buttonLabel}
                      onChange={(e) => updateSelectedModel((m) => ({ ...m, buttonLabel: e.target.value }))}
                      maxLength={48}
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Motif de texture</Label>
                    <Select
                      value={selectedModel.coverPattern}
                      onValueChange={(v) =>
                        updateSelectedModel((m) => ({ ...m, coverPattern: v as CarnetCoverPattern }))
                      }
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="crosshatch">Quadrillage classique</SelectItem>
                        <SelectItem value="diagonal">Lignes diagonales</SelectItem>
                        <SelectItem value="dots">Points subtils</SelectItem>
                        <SelectItem value="none">Uni (sans motif)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Emblème / Logo de couverture */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border bg-white">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-12 w-12 rounded-full border bg-slate-100 overflow-hidden shrink-0 flex items-center justify-center">
                      <img src={previewLogoSrc} alt="Emblème" className="h-full w-full object-contain" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800">Emblème de couverture</div>
                      <div className="text-[11px] text-slate-500">
                        {selectedModel.logoDataUrl
                          ? 'Logo personnalisé (WebP optimisé)'
                          : 'Logo officiel par défaut'}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => void handleLogoUpload(e.target.files?.[0])}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={uploadingLogo}
                      onClick={() => logoInputRef.current?.click()}
                      className="whitespace-nowrap shrink-0"
                    >
                      {uploadingLogo ? (
                        <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin shrink-0" />
                      ) : (
                        <Upload className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                      )}
                      Changer le logo
                    </Button>
                    {selectedModel.logoDataUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => updateSelectedModel((m) => ({ ...m, logoDataUrl: null }))}
                        className="whitespace-nowrap shrink-0 text-slate-600"
                      >
                        <ImageIcon className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                        Logo défaut
                      </Button>
                    )}
                  </div>
                </div>
              </TabsContent>

              {/* SOUS-ONGLET 2 : SECTIONS & CONTENU */}
              <TabsContent value="sections" className="space-y-4 pt-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl border bg-white">
                  <div className="sm:col-span-2 space-y-1">
                    <Label className="text-xs font-medium">Titre du bloc intérieur</Label>
                    <Input
                      value={selectedModel.infoCardTitle}
                      onChange={(e) =>
                        updateSelectedModel((m) => ({ ...m, infoCardTitle: e.target.value }))
                      }
                      maxLength={80}
                      className="h-9"
                    />
                  </div>
                  <ColorField
                    label="Couleur du titre"
                    value={selectedModel.infoCardTitleColor}
                    onChange={(v) => updateSelectedModel((m) => ({ ...m, infoCardTitleColor: v }))}
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Sections affichées dans le carnet
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddSection}
                    disabled={selectedModel.sections.length >= 12}
                    className="whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                    Ajouter section
                  </Button>
                </div>

                <div className="space-y-3">
                  {selectedModel.sections.map((section, idx) => (
                    <div
                      key={section.id}
                      className={`p-3.5 rounded-xl border space-y-3 ${
                        section.visible ? 'bg-white border-slate-200' : 'bg-slate-50 border-dashed border-slate-300 opacity-75'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <Badge variant="outline" className="text-[10px] shrink-0">
                            #{idx + 1}
                          </Badge>
                          <Input
                            value={section.title}
                            onChange={(e) => handleUpdateSection(section.id, { title: e.target.value })}
                            placeholder="Titre de la section"
                            className="h-8 text-xs font-semibold min-w-0"
                            maxLength={120}
                          />
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            disabled={idx === 0}
                            onClick={() => handleMoveSection(idx, -1)}
                            title="Monter"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            disabled={idx === selectedModel.sections.length - 1}
                            onClick={() => handleMoveSection(idx, 1)}
                            title="Descendre"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => handleUpdateSection(section.id, { visible: !section.visible })}
                            title={section.visible ? 'Masquer' : 'Afficher'}
                          >
                            {section.visible ? (
                              <Eye className="h-3.5 w-3.5 text-emerald-700" />
                            ) : (
                              <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                            )}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-red-600 hover:text-red-700"
                            onClick={() => handleRemoveSection(section.id)}
                            title="Supprimer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="space-y-1">
                          <Label className="text-[11px] text-slate-600">Format d'affichage</Label>
                          <Select
                            value={section.type}
                            onValueChange={(v) =>
                              handleUpdateSection(section.id, { type: v === 'list' ? 'list' : 'text' })
                            }
                          >
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="text">Paragraphe (texte libre)</SelectItem>
                              <SelectItem value="list">Liste à puces (1 ligne = 1 puce)</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-1">
                          <Label className="text-[11px] text-slate-600">Couleur de la carte</Label>
                          <Select
                            value={section.colorPreset}
                            onValueChange={(v) =>
                              handleUpdateSection(section.id, {
                                colorPreset: v as CarnetSectionColorPreset,
                              })
                            }
                          >
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Object.entries(CARNET_SECTION_COLORS).map(([key, info]) => (
                                <SelectItem key={key} value={key}>
                                  {info.label}
                                </SelectItem>
                              ))}
                              <SelectItem value="custom">Couleur personnalisée</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      {section.colorPreset === 'custom' && (
                        <div className="grid grid-cols-2 gap-2.5">
                          <ColorField
                            label="Bordure"
                            value={section.accentColor || '#047857'}
                            onChange={(v) => handleUpdateSection(section.id, { accentColor: v })}
                          />
                          <ColorField
                            label="Fond"
                            value={section.bgColor || '#f8fafc'}
                            onChange={(v) => handleUpdateSection(section.id, { bgColor: v })}
                          />
                        </div>
                      )}

                      <div className="space-y-1">
                        <Label className="text-[11px] text-slate-600">
                          {section.type === 'list' ? 'Points de la liste (une ligne par puce)' : 'Contenu'}
                        </Label>
                        <Textarea
                          value={section.content}
                          onChange={(e) => handleUpdateSection(section.id, { content: e.target.value })}
                          rows={3}
                          className="text-xs resize-y"
                          maxLength={2000}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </TabsContent>

              {/* SOUS-ONGLET 2B : DÉMARCHES D'OBTENTION DU PERMIS (MODULAIRE) */}
              <TabsContent value="noPermit" className="space-y-4 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border bg-white">
                  <div className="min-w-0">
                    <Label htmlFor="carnet-no-permit-visible" className="text-xs font-semibold text-slate-900 cursor-pointer block">
                      Afficher l&apos;encart « Démarches pour l&apos;obtention du permis »
                    </Label>
                    <p className="text-[11px] text-slate-500">
                      Visible uniquement dans l&apos;espace Chasseur lorsqu&apos;aucun permis n&apos;est encore attribué. Désactivez pour masquer totalement ces démarches.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="outline" className="text-[11px] whitespace-nowrap">
                      {noPermitNotice.visible ? 'Affiché' : 'Masqué'}
                    </Badge>
                    <Switch
                      id="carnet-no-permit-visible"
                      checked={noPermitNotice.visible}
                      onCheckedChange={(checked) => updateNoPermitNotice({ visible: checked })}
                    />
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border bg-white space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Contenu et mise en forme de l&apos;encart
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs whitespace-nowrap"
                      onClick={() => updateNoPermitNotice({ ...DEFAULT_CARNET_NO_PERMIT_NOTICE })}
                    >
                      <RotateCcw className="h-3.5 w-3.5 mr-1 shrink-0" />
                      Réinitialiser
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-600">Titre principal</Label>
                      <Input
                        value={noPermitNotice.title}
                        onChange={(e) => updateNoPermitNotice({ title: e.target.value })}
                        maxLength={140}
                        className="h-8 text-xs"
                        disabled={!noPermitNotice.visible}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-600">Couleur de l&apos;encart</Label>
                      <Select
                        value={noPermitNotice.colorPreset}
                        onValueChange={(v) =>
                          updateNoPermitNotice({
                            colorPreset: v as Exclude<CarnetSectionColorPreset, 'custom'>,
                          })
                        }
                        disabled={!noPermitNotice.visible}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(CARNET_SECTION_COLORS).map(([key, info]) => (
                            <SelectItem key={key} value={key}>
                              {info.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px] text-slate-600">Texte d&apos;introduction</Label>
                    <Textarea
                      value={noPermitNotice.introText}
                      onChange={(e) => updateNoPermitNotice({ introText: e.target.value })}
                      rows={2}
                      maxLength={600}
                      className="text-xs resize-y"
                      disabled={!noPermitNotice.visible}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-[11px] text-slate-600">Titre - Documents obligatoires</Label>
                      <Input
                        value={noPermitNotice.mandatoryTitle}
                        onChange={(e) => updateNoPermitNotice({ mandatoryTitle: e.target.value })}
                        maxLength={120}
                        className="h-8 text-xs"
                        disabled={!noPermitNotice.visible}
                      />
                      <Label className="text-[11px] text-slate-500 block">
                        Liste (une ligne par document)
                      </Label>
                      <Textarea
                        value={noPermitNotice.mandatoryItems}
                        onChange={(e) => updateNoPermitNotice({ mandatoryItems: e.target.value })}
                        rows={6}
                        maxLength={2000}
                        className="text-xs resize-y"
                        disabled={!noPermitNotice.visible}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-[11px] text-slate-600">Titre - Documents optionnels</Label>
                      <Input
                        value={noPermitNotice.optionalTitle}
                        onChange={(e) => updateNoPermitNotice({ optionalTitle: e.target.value })}
                        maxLength={120}
                        className="h-8 text-xs"
                        disabled={!noPermitNotice.visible}
                      />
                      <Label className="text-[11px] text-slate-500 block">
                        Liste (laisser vide pour masquer ce bloc)
                      </Label>
                      <Textarea
                        value={noPermitNotice.optionalItems}
                        onChange={(e) => updateNoPermitNotice({ optionalItems: e.target.value })}
                        rows={3}
                        maxLength={1200}
                        className="text-xs resize-y"
                        disabled={!noPermitNotice.visible}
                      />
                      <Label className="text-[11px] text-slate-600 block pt-1">
                        Note importante en bas de l&apos;encart
                      </Label>
                      <Textarea
                        value={noPermitNotice.importantNote}
                        onChange={(e) => updateNoPermitNotice({ importantNote: e.target.value })}
                        rows={2}
                        maxLength={500}
                        className="text-xs resize-y"
                        disabled={!noPermitNotice.visible}
                      />
                    </div>
                  </div>
                </div>
              </TabsContent>

              {/* SOUS-ONGLET 3 : CARTE PERMIS PDF */}
              <TabsContent value="pdf" className="space-y-4 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl border bg-emerald-50/40">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">
                      Harmoniser avec le Carnet de Chasse
                    </div>
                    <div className="text-[11px] text-slate-600">
                      Applique automatiquement les couleurs de la couverture à l'en-tête et la bordure du permis PDF.
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleSyncPdfWithCarnet}
                    className="whitespace-nowrap shrink-0 bg-white"
                  >
                    <Sparkles className="h-3.5 w-3.5 mr-1.5 shrink-0 text-emerald-700" />
                    Synchroniser
                  </Button>
                </div>

                <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl border bg-white">
                  <div className="min-w-0">
                    <Label htmlFor="pdf-colored-banner" className="text-xs font-semibold cursor-pointer">
                      Bandeau d'en-tête coloré sur la carte PDF A6
                    </Label>
                    <p className="text-[11px] text-slate-500">
                      Affiche un bandeau dégradé officiel en haut du PDF téléchargé par le chasseur ou l'agent.
                    </p>
                  </div>
                  <Switch
                    id="pdf-colored-banner"
                    checked={selectedModel.permitPdf.showColoredHeaderBanner}
                    onCheckedChange={(checked) =>
                      updateSelectedModel((m) => ({
                        ...m,
                        permitPdf: { ...m.permitPdf, showColoredHeaderBanner: checked },
                      }))
                    }
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl border bg-white">
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Titre d'en-tête PDF</Label>
                    <Input
                      value={selectedModel.permitPdf.headerTitle}
                      onChange={(e) =>
                        updateSelectedModel((m) => ({
                          ...m,
                          permitPdf: { ...m.permitPdf, headerTitle: e.target.value },
                        }))
                      }
                      maxLength={100}
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Sous-titre d'en-tête PDF</Label>
                    <Input
                      value={selectedModel.permitPdf.headerSubtitle}
                      onChange={(e) =>
                        updateSelectedModel((m) => ({
                          ...m,
                          permitPdf: { ...m.permitPdf, headerSubtitle: e.target.value },
                        }))
                      }
                      maxLength={120}
                      className="h-9"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 rounded-xl border bg-white">
                  <ColorField
                    label="En-tête (début)"
                    value={selectedModel.permitPdf.headerBgFrom}
                    onChange={(v) =>
                      updateSelectedModel((m) => ({
                        ...m,
                        permitPdf: { ...m.permitPdf, headerBgFrom: v },
                      }))
                    }
                  />
                  <ColorField
                    label="En-tête (fin)"
                    value={selectedModel.permitPdf.headerBgTo}
                    onChange={(v) =>
                      updateSelectedModel((m) => ({
                        ...m,
                        permitPdf: { ...m.permitPdf, headerBgTo: v },
                      }))
                    }
                  />
                  <ColorField
                    label="Texte en-tête"
                    value={selectedModel.permitPdf.headerTextColor}
                    onChange={(v) =>
                      updateSelectedModel((m) => ({
                        ...m,
                        permitPdf: { ...m.permitPdf, headerTextColor: v },
                      }))
                    }
                  />
                  <ColorField
                    label="Bordure carte PDF"
                    value={selectedModel.permitPdf.borderColor}
                    onChange={(v) =>
                      updateSelectedModel((m) => ({
                        ...m,
                        permitPdf: { ...m.permitPdf, borderColor: v },
                      }))
                    }
                  />
                  <ColorField
                    label="Fond carte PDF"
                    value={selectedModel.permitPdf.cardBgColor}
                    onChange={(v) =>
                      updateSelectedModel((m) => ({
                        ...m,
                        permitPdf: { ...m.permitPdf, cardBgColor: v },
                      }))
                    }
                  />
                  <ColorField
                    label="Couleur accent"
                    value={selectedModel.permitPdf.accentTextColor}
                    onChange={(v) =>
                      updateSelectedModel((m) => ({
                        ...m,
                        permitPdf: { ...m.permitPdf, accentTextColor: v },
                      }))
                    }
                  />
                  <ColorField
                    label="Badge (fond)"
                    value={selectedModel.permitPdf.badgeBgColor}
                    onChange={(v) =>
                      updateSelectedModel((m) => ({
                        ...m,
                        permitPdf: { ...m.permitPdf, badgeBgColor: v },
                      }))
                    }
                  />
                  <ColorField
                    label="Badge (texte)"
                    value={selectedModel.permitPdf.badgeTextColor}
                    onChange={(v) =>
                      updateSelectedModel((m) => ({
                        ...m,
                        permitPdf: { ...m.permitPdf, badgeTextColor: v },
                      }))
                    }
                  />
                </div>
              </TabsContent>

              {/* SOUS-ONGLET 4 : AFFECTATION */}
              <TabsContent value="targets" className="space-y-4 pt-3">
                {selectedModel.isDefault ? (
                  <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/50 text-xs sm:text-sm text-emerald-950 space-y-2">
                    <p className="font-semibold">Modèle général par défaut</p>
                    <p>
                      Ce modèle s'applique automatiquement à tous les chasseurs, guides et cartes permis PDF qui ne correspondent à aucun modèle spécifique.
                    </p>
                    <p className="text-emerald-800">
                      Cliquez sur <strong>Nouveau modèle</strong> en haut pour créer un design spécifique (Touriste, Coutumier, Résident, Guide de chasse ou utilisateurs ciblés).
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="p-3 rounded-lg bg-slate-50 border text-[11px] text-slate-600">
                      <strong>Ordre de priorité :</strong> 1. Utilisateur spécifique &rarr; 2. Guide de Chasse &rarr; 3. Catégorie exacte &rarr; 4. Genre + Groupe combinés &rarr; 5. Groupe de permis &rarr; 6. Genre de permis &rarr; 7. Modèle général.
                    </div>

                    {/* 1. Genres de permis dynamiques */}
                    <div className="p-3.5 rounded-xl border bg-white space-y-2.5">
                      <Label className="text-xs font-semibold text-slate-800 block">
                        Par genre de permis (dynamique)
                      </Label>
                      <div className="flex flex-wrap gap-2">
                        {availableGenres.map((g) => {
                          const checked = selectedModel.targets.permitGenres.includes(g.key);
                          return (
                            <button
                              key={g.key}
                              type="button"
                              onClick={() => toggleGenreTarget(g.key)}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                                checked
                                  ? 'border-emerald-700 bg-emerald-700 text-white'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {checked && <Check className="h-3.5 w-3.5 shrink-0" />}
                              {g.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 1b. Groupes de permis dynamiques (Grande chasse, Petite chasse, Gibier d'eau...) */}
                    <div className="p-3.5 rounded-xl border bg-white space-y-2.5">
                      <div className="space-y-0.5">
                        <Label className="text-xs font-semibold text-slate-800 block">
                          Par groupe de permis (dynamique)
                        </Label>
                        <p className="text-[11px] text-slate-500">
                          Seul : cible tout le groupe. Combiné avec un genre ci-dessus : cible uniquement leur croisement (ex. Touriste + Grande chasse).
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {availableGroups.map((gr) => {
                          const checked = (selectedModel.targets.permitGroups || []).includes(gr.key);
                          return (
                            <button
                              key={gr.key}
                              type="button"
                              onClick={() => toggleGroupTarget(gr.key)}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                                checked
                                  ? 'border-emerald-700 bg-emerald-700 text-white'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {checked && <Check className="h-3.5 w-3.5 shrink-0" />}
                              {gr.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 2. Guides de chasse */}
                    <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl border bg-white">
                      <div className="min-w-0">
                        <Label htmlFor="target-guides" className="text-xs font-semibold cursor-pointer">
                          Appliquer aux Guides de Chasse
                        </Label>
                        <p className="text-[11px] text-slate-500">
                          Tous les comptes au rôle Guide de Chasse utiliseront ce modèle (sauf règle utilisateur dédiée).
                        </p>
                      </div>
                      <Switch
                        id="target-guides"
                        checked={selectedModel.targets.applyToGuides}
                        onCheckedChange={(checked) =>
                          updateSelectedModel((m) => ({
                            ...m,
                            targets: { ...m.targets, applyToGuides: checked },
                          }))
                        }
                      />
                    </div>

                    {/* 3. Catégories exactes de permis */}
                    <div className="p-3.5 rounded-xl border bg-white space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label className="text-xs font-semibold text-slate-800">
                          Par catégorie exacte de permis ({selectedModel.targets.permitCategoryKeys.length} sélectionnée(s))
                        </Label>
                        <Input
                          value={categoryFilter}
                          onChange={(e) => setCategoryFilter(e.target.value)}
                          placeholder="Filtrer les permis..."
                          className="h-8 text-xs w-full sm:w-52"
                        />
                      </div>
                      {filteredCategories.length === 0 ? (
                        <p className="text-xs text-slate-500">Aucune catégorie de permis correspondante.</p>
                      ) : (
                        <div className="max-h-44 overflow-y-auto subtle-scrollbar grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                          {filteredCategories.map((cat) => {
                            const normKey = normalizeToken(cat.key);
                            const checked = selectedModel.targets.permitCategoryKeys.includes(normKey);
                            return (
                              <button
                                key={cat.id}
                                type="button"
                                onClick={() => toggleCategoryKeyTarget(cat.key)}
                                className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors min-w-0 ${
                                  checked
                                    ? 'border-emerald-700 bg-emerald-50 text-emerald-950 font-medium'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <span className="truncate">
                                  {cat.labelFr}
                                  <span className="text-[10px] text-slate-500 ml-1">
                                    ({formatGenreLabel(cat.genre)})
                                  </span>
                                </span>
                                {checked && <Check className="h-3.5 w-3.5 text-emerald-700 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 4. Utilisateurs spécifiques */}
                    <div className="p-3.5 rounded-xl border bg-white space-y-3">
                      <Label className="text-xs font-semibold text-slate-800 block">
                        Utilisateurs spécifiques ({selectedModel.targets.userIds.length})
                      </Label>

                      {selectedModel.targets.userIds.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedModel.targets.userIds.map((uid) => {
                            const u = knownUsersMap[uid];
                            const fullName = u
                              ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.username
                              : `Utilisateur #${uid}`;
                            return (
                              <Badge
                                key={uid}
                                variant="secondary"
                                className="inline-flex items-center gap-1.5 py-1 px-2.5 text-xs"
                              >
                                <span className="truncate max-w-[180px]">{fullName}</span>
                                {u?.role === 'hunting-guide' && (
                                  <span className="text-[10px] text-amber-700 font-semibold">Guide</span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => toggleUserTarget(uid)}
                                  className="hover:text-red-600"
                                  aria-label="Retirer"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </Badge>
                            );
                          })}
                        </div>
                      )}

                      <div className="relative">
                        <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                        <Input
                          value={userSearchQuery}
                          onChange={(e) => setUserSearchQuery(e.target.value)}
                          placeholder="Rechercher un chasseur ou un guide (nom, identifiant, région)..."
                          className="h-8 pl-8 text-xs"
                        />
                      </div>

                      <div className="max-h-44 overflow-y-auto subtle-scrollbar space-y-1 pr-1">
                        {searchingUsers ? (
                          <div className="py-4 text-center text-xs text-slate-500 flex items-center justify-center gap-1.5">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Recherche...
                          </div>
                        ) : userSearchResults.length === 0 ? (
                          <p className="text-xs text-slate-500 py-2">Aucun chasseur ou guide trouvé.</p>
                        ) : (
                          userSearchResults.map((u) => {
                            const selected = selectedModel.targets.userIds.includes(u.id);
                            const name = `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.username;
                            return (
                              <button
                                key={u.id}
                                type="button"
                                onClick={() => toggleUserTarget(u.id)}
                                className={`w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                                  selected
                                    ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                                    : 'border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-medium truncate">{name}</div>
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {u.role === 'hunting-guide' ? 'Guide de Chasse' : 'Chasseur'}
                                    {u.hunterCategory ? ` · ${u.hunterCategory}` : ''}
                                    {u.region ? ` · ${u.region}` : ''}
                                  </div>
                                </div>
                                {selected ? (
                                  <Check className="h-4 w-4 text-emerald-700 shrink-0" />
                                ) : (
                                  <Plus className="h-4 w-4 text-slate-400 shrink-0" />
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </>
                )}
              </TabsContent>
            </Tabs>
          </div>

          {/* COLONNE DROITE : APERÇU TEMPS RÉEL */}
          <div className="xl:col-span-5 xl:sticky xl:top-4 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Aperçu en direct
              </span>
              <div className="inline-flex rounded-lg border bg-slate-100 p-0.5 gap-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewMode('carnet')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    previewMode === 'carnet'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Carnet
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('pdf')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    previewMode === 'pdf'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Carte Permis PDF
                </button>
              </div>
            </div>

            {previewMode === 'carnet' ? (
              <div className="space-y-2 max-w-[390px] mx-auto w-full">
                {/* Barre d'onglets simulée */}
                <div
                  className="grid grid-cols-2 rounded-lg p-1 shadow-sm"
                  style={{ backgroundColor: selectedModel.tabsBg }}
                >
                  <div
                    className="rounded-md py-1.5 text-center text-xs font-serif font-semibold"
                    style={{
                      backgroundColor: selectedModel.tabsActiveBg,
                      color: selectedModel.tabsActiveText,
                    }}
                  >
                    Carnet de Chasse
                  </div>
                  <div
                    className="rounded-md py-1.5 text-center text-xs font-serif opacity-90"
                    style={{ color: selectedModel.titleColor }}
                  >
                    Mes Activités
                  </div>
                </div>

                {/* Carnet complet */}
                <div
                  className="rounded-xl shadow-xl overflow-hidden border border-black/10"
                  style={{ backgroundColor: selectedModel.innerPageBg }}
                >
                  {/* Couverture */}
                  <div
                    className="p-4 relative overflow-hidden flex flex-col items-center font-serif text-center"
                    style={{
                      background: `linear-gradient(135deg, ${selectedModel.coverFrom}, ${selectedModel.coverTo})`,
                    }}
                  >
                    {patternCss && (
                      <div
                        className="absolute inset-0 pointer-events-none"
                        style={{
                          backgroundImage: patternCss,
                          backgroundSize: selectedModel.coverPattern === 'dots' ? '12px 12px' : undefined,
                        }}
                      />
                    )}
                    {/* Reliure latérale */}
                    <div
                      className="absolute left-0 top-0 bottom-0 w-5 shadow-inner"
                      style={{
                        background: `linear-gradient(90deg, ${selectedModel.spineFrom}, ${selectedModel.spineTo})`,
                      }}
                    >
                      <div className="flex flex-col justify-evenly h-full px-0.5">
                        {[...Array(7)].map((_, i) => (
                          <div
                            key={i}
                            className="w-1.5 h-1.5 rounded-full mx-auto shadow-inner"
                            style={{ backgroundColor: selectedModel.rivetColor }}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="ml-5 relative z-10 w-full px-2">
                      <div
                        className="text-lg font-bold tracking-wide mb-2"
                        style={{ color: selectedModel.titleColor }}
                      >
                        {selectedModel.titleText || 'CARNET DE CHASSE'}
                      </div>
                      {selectedModel.categoryBadgeLabel && (
                        <div className="mb-2">
                          <span
                            className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-sans font-semibold border border-white/25 bg-black/20"
                            style={{ color: selectedModel.titleColor }}
                          >
                            {selectedModel.categoryBadgeLabel}
                          </span>
                        </div>
                      )}
                      <div className="w-16 h-16 mx-auto mb-3 bg-white/95 rounded-full flex items-center justify-center shadow-md overflow-hidden p-1">
                        <img src={previewLogoSrc} alt="Logo carnet" className="w-full h-full object-contain" />
                      </div>
                      <div className="text-xs mb-3" style={{ color: selectedModel.subtitleColor }}>
                        {selectedModel.targets.applyToGuides ? 'Guide de Chasse' : 'Chasseur'}:{' '}
                        <span className="font-bold" style={{ color: selectedModel.titleColor }}>
                          DIOP Amadou
                        </span>
                      </div>
                      <div
                        className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-sans font-bold shadow"
                        style={{
                          backgroundColor: selectedModel.buttonBg,
                          color: selectedModel.buttonTextColor,
                        }}
                      >
                        <Crosshair className="h-3.5 w-3.5" />
                        {selectedModel.buttonLabel || 'Nouveau prélèvement'}
                      </div>
                    </div>
                  </div>

                  {/* Page intérieure */}
                  <div className="p-3 relative border-t border-black/10">
                    <div
                      className="absolute left-0 top-0 bottom-0 w-5 shadow-inner"
                      style={{
                        background: `linear-gradient(90deg, ${selectedModel.spineFrom}, ${selectedModel.spineTo})`,
                      }}
                    >
                      <div className="flex flex-col justify-evenly h-full px-0.5">
                        {[...Array(7)].map((_, i) => (
                          <div
                            key={i}
                            className="w-1.5 h-1.5 rounded-full mx-auto shadow-inner"
                            style={{ backgroundColor: selectedModel.rivetColor }}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="ml-5 bg-white p-3 rounded-lg shadow-sm space-y-2.5">
                      <div
                        className="text-sm font-bold"
                        style={{ color: selectedModel.infoCardTitleColor }}
                      >
                        {selectedModel.infoCardTitle || 'Informations importantes'}
                      </div>
                      {visibleSections.length === 0 ? (
                        <p className="text-xs text-slate-400 italic">Aucune section visible</p>
                      ) : (
                        visibleSections.map((sec) => {
                          const colors = getCarnetSectionColors(sec);
                          const lines = sec.content
                            .split('\n')
                            .map((l) => l.trim())
                            .filter(Boolean);
                          return (
                            <div
                              key={sec.id}
                              className="p-2.5 rounded border-l-4"
                              style={{
                                backgroundColor: colors.bg,
                                borderLeftColor: colors.border,
                              }}
                            >
                              <div className="text-xs font-semibold" style={{ color: colors.title }}>
                                {sec.title}
                              </div>
                              {sec.type === 'list' ? (
                                <ul
                                  className="list-disc pl-4 text-[11px] mt-1 space-y-0.5"
                                  style={{ color: colors.text }}
                                >
                                  {lines.map((line, i) => (
                                    <li key={i}>{line}</li>
                                  ))}
                                </ul>
                              ) : (
                                <div
                                  className="text-[11px] mt-1 whitespace-pre-line leading-relaxed"
                                  style={{ color: colors.text }}
                                >
                                  {sec.content}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* APERÇU CARTE PERMIS PDF & EN-TÊTE QUITUS */
              <div className="max-w-[390px] mx-auto w-full rounded-xl border overflow-hidden shadow-lg bg-slate-50">
                {/* En-tête de la modale Quitus */}
                <div
                  className="px-4 py-3 flex items-center justify-between"
                  style={{
                    background: `linear-gradient(90deg, ${selectedModel.permitPdf.headerBgFrom}, ${selectedModel.permitPdf.headerBgTo})`,
                    color: selectedModel.permitPdf.headerTextColor,
                  }}
                >
                  <div>
                    <div className="text-sm font-bold">Quitus du Permis</div>
                    <div className="text-[11px] opacity-85">N° P-SN-2026-DEMO · Détails officiels</div>
                  </div>
                  <span
                    className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                    style={{
                      backgroundColor: selectedModel.permitPdf.badgeBgColor,
                      color: selectedModel.permitPdf.badgeTextColor,
                    }}
                  >
                    {selectedModel.categoryBadgeLabel || 'Actif'}
                  </span>
                </div>

                {/* Carte PDF A6 */}
                <div className="p-4 flex justify-center">
                  <div
                    className="w-64 rounded-lg border-2 border-dashed overflow-hidden font-sans text-black shadow-sm"
                    style={{
                      backgroundColor: selectedModel.permitPdf.cardBgColor,
                      borderColor: selectedModel.permitPdf.borderColor,
                    }}
                  >
                    {selectedModel.permitPdf.showColoredHeaderBanner ? (
                      <div
                        className="px-3 py-2.5 text-center"
                        style={{
                          background: `linear-gradient(135deg, ${selectedModel.permitPdf.headerBgFrom}, ${selectedModel.permitPdf.headerBgTo})`,
                          color: selectedModel.permitPdf.headerTextColor,
                        }}
                      >
                        <div className="text-xs font-bold">{selectedModel.permitPdf.headerTitle}</div>
                        {selectedModel.permitPdf.headerSubtitle && (
                          <div className="text-[10px] opacity-90">{selectedModel.permitPdf.headerSubtitle}</div>
                        )}
                      </div>
                    ) : (
                      <div className="px-3 pt-3 pb-1 text-center">
                        <div
                          className="text-xs font-bold"
                          style={{ color: selectedModel.permitPdf.accentTextColor }}
                        >
                          {selectedModel.permitPdf.headerTitle}
                        </div>
                        {selectedModel.permitPdf.headerSubtitle && (
                          <div className="text-[10px] text-slate-600">
                            {selectedModel.permitPdf.headerSubtitle}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="p-3.5 text-left space-y-1 text-[11px]">
                      <div className="w-20 h-20 mx-auto my-2 rounded border border-slate-300 bg-slate-100 flex items-center justify-center text-[10px] font-mono text-slate-500">
                        QR CODE
                      </div>
                      <p
                        className="text-center font-semibold text-[11px]"
                        style={{ color: selectedModel.permitPdf.accentTextColor }}
                      >
                        Service des Eaux et Forêts · DEFCCS
                      </p>
                      <p>
                        <span className="font-bold">Permis de chasse :</span> P-SN-2026-DEMO
                      </p>
                      <p>
                        <span className="font-bold">Type :</span>{' '}
                        <span
                          className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold"
                          style={{
                            backgroundColor: selectedModel.permitPdf.badgeBgColor,
                            color: selectedModel.permitPdf.badgeTextColor,
                          }}
                        >
                          {selectedModel.name}
                        </span>
                      </p>
                      <p className="text-center pt-1 font-bold text-sm">DIOP AMADOU</p>
                      <p>
                        <span className="font-bold">Prix :</span> 25 000 FCFA
                      </p>
                      <p>
                        <span className="font-bold">Émis le :</span> 01/12/2025
                      </p>
                      <p>
                        <span className="font-bold">Expire le :</span> 30/04/2026
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
