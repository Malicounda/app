import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { useToast } from '@/hooks/use-toast';
import { useVirtualTableWindow } from '@/hooks/useVirtualTableWindow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import {
  CheckCircle2,
  Database,
  Globe,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';

interface AiTaxonomyItem {
  id: number;
  scientificName: string;
  frenchName: string;
  aliases: string | null;
  groupe: string;
  taxonClass: string | null;
  taxonOrder: string | null;
  taxonFamily: string | null;
  source: string;
  externalTaxonId: string | null;
  chassable: boolean;
  active: boolean;
  addedByName: string | null;
  createdAt: string;
}

interface AiTaxonomyStats {
  officialCatalogCount: number;
  builtinReferenceCount: number;
  customTaxonomyCount: number;
  activeCustomCount: number;
  totalFedToAi: number;
  westAfricaPresetCount: number;
}

interface ExternalTaxonResult {
  scientificName: string;
  frenchName: string;
  taxonClass: string | null;
  taxonOrder: string | null;
  taxonFamily: string | null;
  externalTaxonId: string;
  source: 'gbif' | 'inaturalist';
  alreadyPresent: boolean;
}

function sourceBadgeLabel(source: string): string {
  switch (source) {
    case 'gbif':
      return 'GBIF';
    case 'inaturalist':
      return 'iNaturalist';
    case 'preset_wa':
      return 'Afrique Ouest';
    default:
      return 'Manuel';
  }
}

export default function AiTaxonomyTab() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<AiTaxonomyItem[]>([]);
  const [stats, setStats] = useState<AiTaxonomyStats | null>(null);

  // Recherche externe GBIF / iNaturalist
  const [extSource, setExtSource] = useState<'gbif' | 'inaturalist'>('gbif');
  const [extQuery, setExtQuery] = useState('');
  const [extSearching, setExtSearching] = useState(false);
  const [extResults, setExtResults] = useState<ExternalTaxonResult[]>([]);
  const [extMessage, setExtMessage] = useState<string | null>(null);

  // Filtre tableau local
  const [localSearch, setLocalSearch] = useState('');
  const deferredLocalSearch = useDeferredValue(localSearch);
  const [sourceFilter, setSourceFilter] = useState<string>('all');

  // Actions
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AiTaxonomyItem | null>(null);

  // Formulaire ajout manuel
  const [manualSci, setManualSci] = useState('');
  const [manualFr, setManualFr] = useState('');
  const [manualGroupe, setManualGroupe] = useState('faune');
  const [manualClass, setManualClass] = useState('');
  const [manualFamily, setManualFamily] = useState('');
  const [manualAliases, setManualAliases] = useState('');

  const loadTaxonomy = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authenticatedFetch('/api/superadmin/ai-species/taxonomy');
      if (!res.ok) throw new Error('Chargement impossible');
      const json = await res.json();
      setItems(Array.isArray(json.items) ? json.items : []);
      setStats(json.stats || null);
    } catch (err: any) {
      toast({
        title: 'Erreur',
        description: err?.message || 'Impossible de charger la base taxonomique.',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadTaxonomy();
  }, [loadTaxonomy]);

  const handleImportWestAfrica = async () => {
    setBusyKey('preset-wa');
    try {
      const res = await authenticatedFetch('/api/superadmin/ai-species/taxonomy/import-west-africa-preset', {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Import impossible.');
      if (json.overview) {
        setItems(json.overview.items || []);
        setStats(json.overview.stats || null);
      }
      toast({
        title: 'Base Afrique de l\'Ouest synchronisée',
        description: json.message,
      });
    } catch (err: any) {
      toast({
        title: 'Import impossible',
        description: err?.message || 'Erreur lors de l\'import du pack faune.',
        variant: 'destructive',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleExternalSearch = async () => {
    const q = extQuery.trim();
    if (q.length < 2) {
      toast({
        title: 'Recherche trop courte',
        description: 'Saisissez au moins 2 caractères (nom français ou scientifique).',
        variant: 'destructive',
      });
      return;
    }
    setExtSearching(true);
    setExtMessage(null);
    try {
      const res = await authenticatedFetch('/api/superadmin/ai-species/taxonomy/search-external', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: extSource, query: q, limit: 15 }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setExtResults([]);
        setExtMessage(json?.message || 'Aucun résultat.');
        return;
      }
      setExtResults(Array.isArray(json.items) ? json.items : []);
      setExtMessage(json.message || null);
    } catch (err: any) {
      setExtResults([]);
      setExtMessage(err?.message || 'Impossible de contacter le service externe.');
    } finally {
      setExtSearching(false);
    }
  };

  const handleImportExternalCandidate = async (cand: ExternalTaxonResult) => {
    setBusyKey(`add:${cand.scientificName}`);
    try {
      const res = await authenticatedFetch('/api/superadmin/ai-species/taxonomy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scientificName: cand.scientificName,
          frenchName: cand.frenchName,
          groupe: cand.taxonClass === 'Aves' ? 'oiseaux' : cand.taxonClass === 'Mammalia' ? 'mammiferes' : 'faune',
          taxonClass: cand.taxonClass,
          taxonOrder: cand.taxonOrder,
          taxonFamily: cand.taxonFamily,
          source: cand.source,
          externalTaxonId: cand.externalTaxonId,
          chassable: false,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Ajout impossible.');
      if (json.overview) {
        setItems(json.overview.items || []);
        setStats(json.overview.stats || null);
      }
      setExtResults((prev) =>
        prev.map((r) => (r.scientificName === cand.scientificName ? { ...r, alreadyPresent: true } : r))
      );
      toast({ title: 'Espèce ajoutée à BioCLIP', description: json.message });
    } catch (err: any) {
      toast({ title: 'Erreur', description: err?.message || 'Ajout impossible.', variant: 'destructive' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleManualAdd = async () => {
    if (!manualSci.trim() || !manualFr.trim()) {
      toast({
        title: 'Champs requis',
        description: 'Renseignez le nom français et le nom scientifique.',
        variant: 'destructive',
      });
      return;
    }
    setBusyKey('manual');
    try {
      const res = await authenticatedFetch('/api/superadmin/ai-species/taxonomy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scientificName: manualSci.trim(),
          frenchName: manualFr.trim(),
          groupe: manualGroupe,
          taxonClass: manualClass.trim() || null,
          taxonFamily: manualFamily.trim() || null,
          aliases: manualAliases.trim() || null,
          source: 'manual',
          chassable: false,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Ajout impossible.');
      if (json.overview) {
        setItems(json.overview.items || []);
        setStats(json.overview.stats || null);
      }
      setManualOpen(false);
      setManualSci('');
      setManualFr('');
      setManualClass('');
      setManualFamily('');
      setManualAliases('');
      toast({ title: 'Espèce enregistrée', description: json.message });
    } catch (err: any) {
      toast({ title: 'Erreur', description: err?.message || 'Ajout impossible.', variant: 'destructive' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleActive = async (entry: AiTaxonomyItem) => {
    setBusyKey(`toggle:${entry.id}`);
    try {
      const res = await authenticatedFetch(`/api/superadmin/ai-species/taxonomy/${entry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !entry.active }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Mise à jour impossible.');
      if (json.overview) {
        setItems(json.overview.items || []);
        setStats(json.overview.stats || null);
      }
    } catch (err: any) {
      toast({ title: 'Erreur', description: err?.message || 'Action impossible.', variant: 'destructive' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyKey(`del:${deleteTarget.id}`);
    try {
      const res = await authenticatedFetch(`/api/superadmin/ai-species/taxonomy/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Suppression impossible.');
      if (json.overview) {
        setItems(json.overview.items || []);
        setStats(json.overview.stats || null);
      }
      setDeleteTarget(null);
      toast({ title: 'Espèce retirée', description: json.message });
    } catch (err: any) {
      toast({ title: 'Erreur', description: err?.message || 'Suppression impossible.', variant: 'destructive' });
    } finally {
      setBusyKey(null);
    }
  };

  const filteredItems = useMemo(() => {
    const q = deferredLocalSearch.trim().toLowerCase();
    return items.filter((it) => {
      if (sourceFilter !== 'all' && it.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        it.frenchName.toLowerCase().includes(q) ||
        it.scientificName.toLowerCase().includes(q) ||
        (it.taxonFamily || '').toLowerCase().includes(q) ||
        (it.taxonClass || '').toLowerCase().includes(q)
      );
    });
  }, [items, deferredLocalSearch, sourceFilter]);

  const {
    scrollRef,
    onScroll,
    visibleItems,
    topSpacerHeight,
    bottomSpacerHeight,
  } = useVirtualTableWindow(filteredItems, {
    rowHeight: 50,
    overscan: 8,
    resetKey: `${deferredLocalSearch}-${sourceFilter}`,
  });

  return (
    <div className="space-y-4 min-w-0">
      {/* Bandeau résumé et actions rapides d'enrichissement */}
      <div className="bg-card border border-border rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Database className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="text-sm font-semibold text-foreground">
              Base taxonomique transmise à BioCLIP (Prompt Ensembling)
            </span>
            <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px]">
              {stats?.totalFedToAi ?? 0} espèce(s) reconnues
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Catalogue officiel : <strong>{stats?.officialCatalogCount ?? 0}</strong> - Référentiel Sénégal intégré :{' '}
            <strong>{stats?.builtinReferenceCount ?? 0}</strong> - Enrichissement actif :{' '}
            <strong>{stats?.activeCustomCount ?? 0}</strong> / {stats?.customTaxonomyCount ?? 0} (zéro modification du catalogue permis).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busyKey === 'preset-wa'}
            onClick={() => void handleImportWestAfrica()}
            className="gap-1.5 whitespace-nowrap shrink-0 border-emerald-300 text-emerald-800 hover:bg-emerald-50"
          >
            {busyKey === 'preset-wa' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>Pack Afrique de l&apos;Ouest ({stats?.westAfricaPresetCount ?? 44})</span>
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={() => setManualOpen(true)}
            className="gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Ajouter une espèce</span>
          </Button>
        </div>
      </div>

      {/* Recherche externe en direct : GBIF Backbone (gratuit, sans clé) ou iNaturalist */}
      <div className="bg-card border border-border rounded-lg p-3.5 space-y-3">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-sky-700 shrink-0" />
          <span className="text-xs font-semibold text-foreground">
            Rechercher et importer depuis une base taxonomique internationale (sans clé payante)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={extSource} onValueChange={(v) => setExtSource(v as 'gbif' | 'inaturalist')}>
            <SelectTrigger className="h-8 w-[190px] text-xs shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="gbif">GBIF Backbone (gratuit)</SelectItem>
              <SelectItem value="inaturalist">iNaturalist (FR)</SelectItem>
            </SelectContent>
          </Select>

          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={extQuery}
              onChange={(e) => setExtQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleExternalSearch();
                }
              }}
              placeholder="Ex : francolin, tourterelle, Numida, Kobus, dendrocygne..."
              className="pl-8 h-8 text-xs"
            />
          </div>

          <Button
            type="button"
            size="sm"
            disabled={extSearching}
            onClick={() => void handleExternalSearch()}
            className="h-8 px-3 text-xs gap-1.5 bg-sky-700 hover:bg-sky-800 text-white whitespace-nowrap shrink-0"
          >
            {extSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            <span>Rechercher</span>
          </Button>
        </div>

        {extMessage && <p className="text-[11px] text-muted-foreground">{extMessage}</p>}

        {extResults.length > 0 && (
          <div className="border border-border rounded-lg divide-y divide-border max-h-64 overflow-y-auto">
            {extResults.map((cand) => {
              const isAdding = busyKey === `add:${cand.scientificName}`;
              return (
                <div
                  key={`${cand.source}-${cand.scientificName}`}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-muted/25"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground flex items-center gap-1.5 flex-wrap">
                      <span>{cand.frenchName}</span>
                      <span className="italic font-normal text-muted-foreground">{cand.scientificName}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {[cand.taxonClass, cand.taxonOrder, cand.taxonFamily].filter(Boolean).join(' - ') ||
                        sourceBadgeLabel(cand.source)}
                    </div>
                  </div>
                  <div className="shrink-0">
                    {cand.alreadyPresent ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled
                        className="h-7 px-2.5 text-[11px] gap-1 border-emerald-200 bg-emerald-50 text-emerald-800 disabled:opacity-90 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Déjà présent</span>
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={isAdding}
                        onClick={() => void handleImportExternalCandidate(cand)}
                        className="h-7 px-2.5 text-[11px] gap-1 bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
                      >
                        {isAdding ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                        <span>Ajouter</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Filtres de la table des espèces ajoutées */}
      <div className="bg-card border border-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input
            value={localSearch}
            onChange={(e) => setLocalSearch(e.target.value)}
            placeholder="Filtrer la base taxonomique enrichie..."
            className="pl-8 h-8 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { key: 'all', label: 'Toutes sources' },
            { key: 'preset_wa', label: 'Afrique Ouest' },
            { key: 'gbif', label: 'GBIF' },
            { key: 'inaturalist', label: 'iNaturalist' },
            { key: 'manual', label: 'Manuel' },
          ].map((pill) => (
            <button
              key={pill.key}
              type="button"
              onClick={() => setSourceFilter(pill.key)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                sourceFilter === pill.key
                  ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                  : 'border border-border text-muted-foreground hover:bg-muted/50'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tableau virtualisé des espèces taxonomiques enrichies (Règle 11) */}
      <div className="bg-card border border-border rounded-lg overflow-hidden">
        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Chargement de la base taxonomique...</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted-foreground space-y-2">
            <p>Aucune espèce personnalisée dans la base taxonomique enrichie.</p>
            <p className="text-[11px]">
              Cliquez sur <strong>Pack Afrique de l&apos;Ouest</strong> ou utilisez la recherche <strong>GBIF / iNaturalist</strong> ci-dessus.
            </p>
          </div>
        ) : (
          <div
            ref={scrollRef}
            onScroll={onScroll}
            className="max-h-[420px] overflow-auto"
          >
            <table className="w-full table-fixed text-xs">
              <colgroup>
                <col className="w-[24%]" />
                <col className="w-[24%]" />
                <col className="w-[20%]" />
                <col className="w-[14%]" />
                <col className="w-[10%]" />
                <col className="w-[8%]" />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Nom français</th>
                  <th className="text-left px-3 py-2 font-semibold">Nom scientifique</th>
                  <th className="text-left px-3 py-2 font-semibold">Classe / Famille</th>
                  <th className="text-left px-3 py-2 font-semibold">Source</th>
                  <th className="text-center px-2 py-2 font-semibold">BioCLIP</th>
                  <th className="text-right px-3 py-2 font-semibold">Suppr.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {topSpacerHeight > 0 && (
                  <tr style={{ height: `${topSpacerHeight}px` }}>
                    <td colSpan={6} />
                  </tr>
                )}
                {visibleItems.map((it) => (
                  <tr key={it.id} className="h-[50px] hover:bg-muted/25">
                    <td className="px-3 py-2 font-semibold text-foreground truncate" title={it.frenchName}>
                      {it.frenchName}
                    </td>
                    <td className="px-3 py-2 italic text-muted-foreground truncate" title={it.scientificName}>
                      {it.scientificName}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground truncate">
                      {[it.taxonClass, it.taxonFamily].filter(Boolean).join(' - ') || it.groupe}
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant="outline" className="text-[10px]">
                        {sourceBadgeLabel(it.source)}
                      </Badge>
                    </td>
                    <td className="px-2 py-2 text-center">
                      <Switch
                        checked={it.active}
                        disabled={busyKey === `toggle:${it.id}`}
                        onCheckedChange={() => void handleToggleActive(it)}
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => setDeleteTarget(it)}
                        className="h-7 w-7 text-red-600 hover:bg-red-50 hover:text-red-700"
                        title="Retirer cette espèce"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
                {bottomSpacerHeight > 0 && (
                  <tr style={{ height: `${bottomSpacerHeight}px` }}>
                    <td colSpan={6} />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modale d'ajout manuel */}
      <Dialog open={manualOpen} onOpenChange={setManualOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md rounded-xl">
          <DialogHeader>
            <DialogTitle className="text-base">Ajouter une espèce à la base BioCLIP</DialogTitle>
            <DialogDescription className="text-xs">
              L&apos;espèce sera immédiatement intégrée aux prompts BioCLIP (Prompt Ensembling) sans modifier la liste des permis.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="space-y-1">
              <Label className="text-xs">Nom français *</Label>
              <Input
                value={manualFr}
                onChange={(e) => setManualFr(e.target.value)}
                placeholder="Ex : Bubale major"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Nom scientifique (Latin) *</Label>
              <Input
                value={manualSci}
                onChange={(e) => setManualSci(e.target.value)}
                placeholder="Ex : Alcelaphus buselaphus"
                className="h-8 text-xs italic"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Classe (optionnel)</Label>
                <Input
                  value={manualClass}
                  onChange={(e) => setManualClass(e.target.value)}
                  placeholder="Aves, Mammalia..."
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Famille (optionnel)</Label>
                <Input
                  value={manualFamily}
                  onChange={(e) => setManualFamily(e.target.value)}
                  placeholder="Bovidae, Anatidae..."
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Groupe</Label>
              <Select value={manualGroupe} onValueChange={setManualGroupe}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="gibier-eau">Gibier d&apos;eau</SelectItem>
                  <SelectItem value="petite-chasse">Petite chasse</SelectItem>
                  <SelectItem value="grande-chasse">Grande chasse</SelectItem>
                  <SelectItem value="protegee">Espèce protégée</SelectItem>
                  <SelectItem value="faune">Autre faune</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Synonymes / noms locaux (optionnel)</Label>
              <Input
                value={manualAliases}
                onChange={(e) => setManualAliases(e.target.value)}
                placeholder="Séparés par des virgules"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setManualOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busyKey === 'manual'}
              onClick={() => void handleManualAdd()}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              {busyKey === 'manual' ? 'Ajout...' : 'Ajouter'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation suppression (Règle 3 : AlertDialog dédié) */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent className="w-[calc(100%-2rem)] sm:max-w-md rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base">Retirer cette espèce de BioCLIP</AlertDialogTitle>
            <AlertDialogDescription className="text-xs">
              Voulez-vous retirer <strong>{deleteTarget?.frenchName}</strong> (<em>{deleteTarget?.scientificName}</em>) de
              la base taxonomique enrichie ?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleConfirmDelete()}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Retirer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
