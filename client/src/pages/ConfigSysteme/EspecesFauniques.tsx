import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/hooks/use-toast';
import { useVirtualTableWindow } from '@/hooks/useVirtualTableWindow';
import { apiRequest } from '@/lib/api';
import { compressImageFileToDataUrlWebp, isImageUploadFile, readFileAsDataUrl } from '@/lib/imageCompression';
import { queryClient } from '@/lib/queryClient';
import { AlertTriangle, Check, Edit, Eye, Image, Lightbulb, Loader2, MoreVertical, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';

interface SpeciesPhotoAiCandidate {
  speciesFr: string;
  scientificName: string;
  confidencePct: number;
}

interface SpeciesPhotoAiSuggestion {
  matchStatus: string;
  primarySpeciesFr: string | null;
  primaryScientificName: string | null;
  confidencePct: number;
  top3: SpeciesPhotoAiCandidate[];
  reasoningFr: string | null;
  invalidCategory?: string | null;
  invalidLabelFr?: string | null;
  providerUsed?: string;
  modelUsed?: string;
  durationMs?: number;
}

function deriveSpeciesNameFromFilename(rawFilename: string): string {
  const withoutExt = String(rawFilename || '').replace(/\.[a-z0-9]{2,5}$/i, '').trim();
  if (!withoutExt) return '';
  const cleaned = withoutExt
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 2) return '';
  // Ignorer les noms génériques d'appareil photo / captures / chiffres purs
  if (
    /^(img|dsc|pxl|vid|photo|image|capture|screenshot|whatsapp\s*image|media|scan|file)[\s0-9a-f]*$/i.test(cleaned) ||
    /^[0-9\s]+$/.test(cleaned)
  ) {
    return '';
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

interface Species {
  id: number;
  nom: string;
  nom_scientifique?: string;
  groupe: string;
  statut_protection: string;
  chassable: boolean;
  taxable: boolean;
  quota?: number | null;
  cites_annexe?: 'I' | 'II' | 'III' | 'Non CITES' | null;
  photo_url?: string;
  photo_data?: string;
  photo_mime?: string;
  photo_name?: string;
  has_photo?: boolean;
}

const EspecesFauniques: React.FC = () => {
  const [species, setSpecies] = useState<Species[]>(() => {
    try {
      const raw = localStorage.getItem('settings_species_cache_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.data) ? parsed.data : [];
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return [];
     }
  });
  const [loading, setLoading] = useState<boolean>(() => {
    try {
      return !localStorage.getItem('settings_species_cache_v1');
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return true;
     }
  });
  const speciesCache = useRef<{ data: Species[], timestamp: number } | null>(null);
  const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes
  const SOFT_WINDOW = 30 * 1000;
  // Cache persistant côté client (localStorage) avec TTL
  const LS_KEYS = {
    species: 'settings_species_cache_v1',
    groups: 'settings_species_groups_v1',
  };
  const readCache = (key: string): { ts: number; data: any } | null => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return null;
     }
  };
  const writeCache = (key: string, data: any) => {
    try {
      const sanitized = Array.isArray(data)
        ? data.map((item: any) => (
            item && typeof item.photo_data === 'string' && item.photo_data.length > 150_000
              ? { ...item, photo_data: undefined }
              : item
          ))
        : data;
      localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data: sanitized }));
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  };
  const getCachedWithTTL = (key: string, ttl: number): { expired: boolean; data: any } | null => {
    const c = readCache(key);
    if (!c || typeof c.ts !== 'number') return null;
    const expired = (Date.now() - c.ts) > ttl;
    return { expired, data: c.data };
  };
  const removeCache = (key: string) => {
    try {
      localStorage.removeItem(key);
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  };
  const [newSpeciesOpen, setNewSpeciesOpen] = useState(false);
  const [editSpeciesOpen, setEditSpeciesOpen] = useState(false);
  const [unlockedEditFields, setUnlockedEditFields] = useState<Record<string, boolean>>({});
  const [selectedSpecies, setSelectedSpecies] = useState<Species | null>(null);
  const [editPhotoLoading, setEditPhotoLoading] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const editPhotoActionRef = useRef<'unchanged' | 'replaced' | 'removed'>('unchanged');
  const editFileInputRef = useRef<HTMLInputElement | null>(null);
  const newFileInputRef = useRef<HTMLInputElement | null>(null);
  const [photoPreviewOpen, setPhotoPreviewOpen] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<string>('');
  const [previewSpecies, setPreviewSpecies] = useState<Species | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const photoCacheRef = useRef<Record<number, { photo_url?: string; photo_data?: string; photo_mime?: string; photo_name?: string }>>({});
  const photoInFlightRef = useRef<Map<number, Promise<{ photo_url?: string; photo_data?: string; photo_mime?: string; photo_name?: string } | null>>>(new Map());

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Species | null>(null);
  const [deleteForceRequired, setDeleteForceRequired] = useState(false);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);

  // Assistant IA photo sur la modale d'ajout / édition (bouton Ampoule éclairée + popup d'application)
  const [aiSuggestLoading, setAiSuggestLoading] = useState(false);
  const [aiSuggestTarget, setAiSuggestTarget] = useState<'create' | 'edit'>('create');
  const [aiSuggestion, setAiSuggestion] = useState<SpeciesPhotoAiSuggestion | null>(null);
  const [aiSuggestError, setAiSuggestError] = useState<string | null>(null);
  const [aiSuggestModalOpen, setAiSuggestModalOpen] = useState(false);
  const [selectedAiIdx, setSelectedAiIdx] = useState<number>(0);
  const aiSuggestSeqRef = useRef<number>(0);
  const lastAutoNameRef = useRef<string>('');

  const resetAiPhotoSuggestion = useCallback(() => {
    aiSuggestSeqRef.current += 1;
    setAiSuggestLoading(false);
    setAiSuggestion(null);
    setAiSuggestError(null);
    setAiSuggestModalOpen(false);
    setSelectedAiIdx(0);
  }, []);

  const runAiSuggestForSpeciesPhoto = useCallback(
    async (photoDataUrl: string, target: 'create' | 'edit', hintName?: string) => {
      const seq = ++aiSuggestSeqRef.current;
      setAiSuggestTarget(target);
      setAiSuggestLoading(true);
      setAiSuggestion(null);
      setAiSuggestError(null);
      setSelectedAiIdx(0);
      try {
        const resp = await apiRequest<{ ok: boolean; suggestion?: SpeciesPhotoAiSuggestion; error?: string }>(
          'POST',
          '/api/settings/species/ai-suggest-photo',
          { photoDataUrl, ...(hintName ? { hintName } : {}) }
        );
        if (aiSuggestSeqRef.current !== seq) return;
        const body = resp.data;
        if (resp.ok && body?.ok && body.suggestion) {
          setAiSuggestion(body.suggestion);
        } else {
          setAiSuggestError(body?.error || resp.error || "Aucune proposition de l'Assistant disponible pour cette photo.");
        }
      } catch (err: any) {
        if (aiSuggestSeqRef.current !== seq) return;
        setAiSuggestError(err?.message || "Le service Assistant est momentanément indisponible.");
      } finally {
        if (aiSuggestSeqRef.current === seq) {
          setAiSuggestLoading(false);
        }
      }
    },
    []
  );

  const [newSpecies, setNewSpecies] = useState<Partial<Species>>({
    groupe: 'petite_chasse',
    statut_protection: 'Aucun',
    chassable: true,
    taxable: true,
    quota: null,
    cites_annexe: 'Non CITES',
  });

  // Charger les groupes depuis les catégories de permis (Tarifs)
  const [groupOptions, setGroupOptions] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('settings_species_groups_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed?.data) ? parsed.data : [];
      return arr;
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return [];
     }
  });
  const groupOptionsCache = useRef<{ data: string[], timestamp: number } | null>(null);
  
  const loadGroupOptions = useCallback(async () => {
    // Mémoire d'abord
    if (groupOptionsCache.current && (Date.now() - groupOptionsCache.current.timestamp < CACHE_DURATION)) {
      setGroupOptions(groupOptionsCache.current.data);
      return;
    }
    // localStorage ensuite
    const cachedLS = getCachedWithTTL(LS_KEYS.groups, CACHE_DURATION);
    if (cachedLS && !cachedLS.expired) {
      const data = Array.isArray(cachedLS.data) ? cachedLS.data : [];
      setGroupOptions(data);
      groupOptionsCache.current = { data, timestamp: Date.now() };
      return;
    }
    if (cachedLS && Array.isArray(cachedLS.data)) {
      // Hydratation immédiate puis rafraîchissement en arrière-plan
      setGroupOptions(cachedLS.data);
    }
    
    try {
      const resp = await apiRequest<any>('GET', '/api/permit-categories?activeOnly=false');
      if (resp.ok) {
        const rows = Array.isArray(resp.data) ? resp.data : [];
        const setG = new Set<string>();
        rows.forEach((c: any) => { if (c?.groupe) setG.add(String(c.groupe)); });
        const options = Array.from(setG).sort();
        setGroupOptions(options);
        groupOptionsCache.current = { data: options, timestamp: Date.now() };
        writeCache(LS_KEYS.groups, options);
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  }, [CACHE_DURATION]);

  // Garde: s'assurer que species est toujours un tableau pour le rendu
  const list = useMemo(() => Array.isArray(species) ? species : [], [species]);

  const speciesWindow = useVirtualTableWindow(list, {
    rowHeight: 54,
    viewportHeight: 520,
    overscan: 12,
    threshold: 40,
    resetKey: list.length,
  });

  // Rendu sécurisé d'une ligne pour éviter tout crash sur des données inattendues
  const renderSpeciesRow = useCallback((sp: Species, idx: number) => {
    try {
      const cat = (sp?.groupe ?? '').toString();
      const catText = cat ? cat.replace('_', ' ') : '-';
      const statut = (sp?.statut_protection ?? 'Aucun') as string;
      const cites = (sp?.cites_annexe ?? 'Non CITES') as string;
      const isChassable = Boolean(sp?.chassable);
      const isTaxable = Boolean(sp?.taxable);

      const hasPhoto = Boolean(sp.has_photo || sp.photo_data || sp.photo_url);

      return (
        <tr key={sp.id} className="h-[54px] border-b border-gray-200 hover:bg-blue-50 transition-colors">
          <td className="p-2 sm:p-3">
            {hasPhoto ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-8 w-8 p-0 rounded-full"
                onMouseEnter={() => {
                  if (sp.has_photo && !sp.photo_data && !sp.photo_url && !photoCacheRef.current[sp.id]) {
                    void fetchSpeciesPhoto(sp.id);
                  }
                }}
                onFocus={() => {
                  if (sp.has_photo && !sp.photo_data && !sp.photo_url && !photoCacheRef.current[sp.id]) {
                    void fetchSpeciesPhoto(sp.id);
                  }
                }}
                onClick={() => previewSpeciesPhoto(sp)}
                aria-label={`Voir la photo de ${sp.nom}`}
              >
                <Eye className="h-4 w-4" />
              </Button>
            ) : (
              <div className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center">
                <Image className="h-4 w-4 text-gray-400" />
              </div>
            )}
          </td>
          <td className="p-2 sm:p-3 font-medium text-xs sm:text-sm truncate" title={sp.nom}>{sp.nom}</td>
          <td className="p-2 sm:p-3 text-gray-600 italic text-xs sm:text-sm truncate" title={sp.nom_scientifique || '-'}>{sp.nom_scientifique || '-'}</td>
          <td className="p-2 sm:p-3">
            <span className={`inline-block whitespace-nowrap px-2 py-1 rounded-full text-xs font-medium ${
              cat === 'petite_chasse' ? 'bg-green-100 text-green-800' :
              cat === 'grande_chasse' ? 'bg-orange-100 text-orange-800' :
              cat === 'gibier_eau' ? 'bg-blue-100 text-blue-800' :
              cat === 'protege' ? 'bg-red-100 text-red-800' :
              'bg-gray-100 text-gray-800'
            }`}>
              {catText}
            </span>
          </td>
          <td className="p-2 sm:p-3">
            <span className={`inline-block whitespace-nowrap px-2 py-1 rounded-full text-xs font-medium ${
              statut === 'Aucun' ? 'bg-green-100 text-green-800' :
              statut === 'Partiel' ? 'bg-yellow-100 text-yellow-800' :
              'bg-red-100 text-red-800'
            }`}>
              {statut}
            </span>
          </td>
          <td className="p-2 sm:p-3 text-center hidden md:table-cell">{sp.quota == null ? '-' : sp.quota}</td>
          <td className="p-2 sm:p-3 hidden lg:table-cell whitespace-nowrap">{cites}</td>
          <td className="p-2 sm:p-3 hidden sm:table-cell">
            <span className={`inline-block whitespace-nowrap px-2 py-1 rounded-full text-xs font-medium ${isChassable ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
              {isChassable ? 'Oui' : 'Non'}
            </span>
          </td>
          <td className="p-2 sm:p-3 hidden lg:table-cell">
            <span className={`inline-block whitespace-nowrap px-2 py-1 rounded-full text-xs font-medium ${isTaxable ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'}`}>
              {isTaxable ? 'Taxable' : 'Non taxable'}
            </span>
          </td>
          <td className="p-2 sm:p-3 text-center">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 w-8 p-0 text-slate-600 hover:text-slate-900"
                  aria-label={`Actions pour ${sp.nom}`}
                >
                  <MoreVertical className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                {(sp.has_photo || sp.photo_data || sp.photo_url) && (
                  <DropdownMenuItem
                    onClick={() => {
                      void previewSpeciesPhoto(sp);
                    }}
                    className="cursor-pointer gap-2 text-xs"
                  >
                    <Eye className="h-3.5 w-3.5 text-slate-600" />
                    <span>Voir la photo</span>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onClick={async () => {
                    editPhotoActionRef.current = 'unchanged';
                    if (editFileInputRef.current) editFileInputRef.current.value = '';
                    const cached = photoCacheRef.current[sp.id];
                    const initial = cached ? { ...sp, ...cached } : sp;
                    setSelectedSpecies(initial);
                    setUnlockedEditFields({});
                    setEditSpeciesOpen(true);
                    if ((sp.has_photo || sp.photo_url) && !initial.photo_data && !initial.photo_url) {
                      setEditPhotoLoading(true);
                      try {
                        const photoInfo = await fetchSpeciesPhoto(sp.id);
                        // Ne jamais écraser si l'utilisateur a déjà supprimé ou remplacé la photo entre-temps
                        if (photoInfo && editPhotoActionRef.current === 'unchanged') {
                          setSelectedSpecies(prev => prev && prev.id === sp.id ? { ...prev, ...photoInfo } : prev);
                        }
                      } finally {
                        setEditPhotoLoading(false);
                      }
                    } else {
                      setEditPhotoLoading(false);
                    }
                  }}
                  className="cursor-pointer gap-2 text-xs"
                >
                  <Edit className="h-3.5 w-3.5 text-emerald-700" />
                  <span>Modifier</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => {
                    setDeleteTarget(sp);
                    setDeleteForceRequired(false);
                    setDeleteConfirmOpen(true);
                  }}
                  className="cursor-pointer gap-2 text-xs text-red-600 focus:text-red-700 focus:bg-red-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Supprimer</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </td>
        </tr>
      );
    } catch (err) {
      console.error('Erreur de rendu pour l\'espèce', sp, err);
      return null;
    }
  }, []);

  const fetchSpeciesPhoto = useCallback(async (id: number) => {
    if (photoCacheRef.current[id]) {
      return photoCacheRef.current[id];
    }
    const existingPromise = photoInFlightRef.current.get(id);
    if (existingPromise) {
      return existingPromise;
    }
    const reqPromise = (async () => {
      try {
        const resp = await apiRequest<{ ok: boolean; data?: { photo_url?: string; photo_data?: string; photo_mime?: string; photo_name?: string } }>(
          'GET',
          `/api/settings/species/${id}/photo?t=${Date.now()}`
        );
        const body = resp.data as any;
        const photoInfo = resp.ok && body?.ok && body?.data ? {
          photo_url: body.data.photo_url || undefined,
          photo_data: body.data.photo_data || undefined,
          photo_mime: body.data.photo_mime || undefined,
          photo_name: body.data.photo_name || undefined,
        } : null;
        if (photoInfo) {
          photoCacheRef.current[id] = photoInfo;
          setSpecies(prev => prev.map(item => (item.id === id ? { ...item, ...photoInfo, has_photo: !!(photoInfo.photo_data || photoInfo.photo_url) } : item)));
        }
        return photoInfo;
      } catch (e) {
        if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Photo fetch error', e);
        return null;
      } finally {
        photoInFlightRef.current.delete(id);
      }
    })();
    photoInFlightRef.current.set(id, reqPromise);
    return reqPromise;
  }, []);

  // Chargement des espèces avec cache optimisé (sans blobs photo lourds à l'ouverture)
  const loadSpecies = useCallback(async (forceReload: boolean = false) => {
    const mergeCachedPhotos = (rows: Species[]) => rows.map(row => {
      const cachedPhoto = photoCacheRef.current[row.id];
      const hasPhoto = Boolean(row.has_photo || row.photo_data || row.photo_url || cachedPhoto?.photo_data || cachedPhoto?.photo_url);
      return cachedPhoto
        ? { ...row, ...cachedPhoto, has_photo: hasPhoto }
        : { ...row, has_photo: hasPhoto };
    });

    // 1) Mémoire rapide
    if (!forceReload && speciesCache.current && (Date.now() - speciesCache.current.timestamp < CACHE_DURATION)) {
      setSpecies(mergeCachedPhotos(speciesCache.current.data));
      setLoading(false);
      return;
    }
    // 2) Cache localStorage
    const cachedLS = getCachedWithTTL(LS_KEYS.species, CACHE_DURATION);
    let showSpinner = true;
    if (!forceReload && cachedLS && cachedLS.data) {
      const arr = mergeCachedPhotos(Array.isArray(cachedLS.data) ? cachedLS.data : []);
      setSpecies(arr);
      setLoading(false);
      speciesCache.current = { data: arr, timestamp: Date.now() };
      if (!cachedLS.expired) {
        return; // Cache valide, pas d'appel réseau
      } else {
        showSpinner = false; // Rafraîchissement en arrière-plan
      }
    }
    
    try {
      if (showSpinner) setLoading(true);
      const resp = await apiRequest<{ok: boolean, data: Species[], error?: string}>('GET', '/api/settings/species?includePhotos=false');
      const serverResponse = resp.data as any;
      if (resp.ok && serverResponse?.ok && Array.isArray(serverResponse.data)) {
        const speciesData = mergeCachedPhotos(serverResponse.data);
        setSpecies(speciesData);
        speciesCache.current = { data: speciesData, timestamp: Date.now() };
        writeCache(LS_KEYS.species, speciesData);
      } else {
        toast({ title: 'Erreur', description: serverResponse?.error || resp.error || "Impossible de charger les espèces", variant: 'destructive' });
        setSpecies([]);
      }
    } catch (error) {
      console.error('Erreur lors du chargement des espèces:', error);
      toast({ title: 'Erreur', description: 'Impossible de charger les espèces', variant: 'destructive' });
      setSpecies([]);
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [CACHE_DURATION, toast]);

  useEffect(() => {
    loadSpecies();
    loadGroupOptions();
  }, [loadSpecies, loadGroupOptions]);

  // Sauvegarde d'une nouvelle espèce
  const saveSpecies = useCallback(async (speciesData: Partial<Species>) => {
    try {
      const resp = await apiRequest<{ok: boolean, data: { id: number }, error?: string}>('POST', '/api/settings/species', speciesData);
      console.log('[DEBUG Frontend] saveSpecies response:', resp);

      const serverResponse = resp.data as any;
      if (resp.ok && serverResponse?.ok) {
        toast({ title: 'Succès', description: 'Espèce créée avec succès' });
        // Invalider le cache et recharger
        speciesCache.current = null;
        removeCache(LS_KEYS.species);
        loadSpecies(true);
        return true;
      }
      toast({ title: 'Erreur', description: serverResponse?.error || resp.error || "Création échouée", variant: 'destructive' });
      return false;
    } catch (error) {
      console.error('Erreur lors de la création:', error);
      toast({ title: 'Erreur', description: 'Impossible de créer l\'espèce', variant: 'destructive' });
      return false;
    }
  }, [loadSpecies, toast]);

  // Mise à jour d'une espèce
  const updateSpecies = useCallback(async (id: number, speciesData: Partial<Species> & { remove_photo?: boolean }) => {
    try {
      const resp = await apiRequest<{ok: boolean, error?: string}>('PUT', `/api/settings/species/${id}`, speciesData);

      const serverResponse = resp.data as any;
      if (resp.ok && serverResponse?.ok) {
        if (speciesData.remove_photo || speciesData.photo_data === null) {
          delete photoCacheRef.current[id];
        } else if (speciesData.photo_data || speciesData.photo_url) {
          photoCacheRef.current[id] = {
            photo_data: speciesData.photo_data,
            photo_url: speciesData.photo_url,
            photo_mime: speciesData.photo_mime,
            photo_name: speciesData.photo_name,
          };
        }
        toast({ title: 'Succès', description: "Espèce mise à jour avec succès" });
        speciesCache.current = null;
        removeCache(LS_KEYS.species);
        queryClient.invalidateQueries({ queryKey: ["/api/settings/species/huntable"] });
        queryClient.invalidateQueries({ queryKey: ["/api/settings/hunting-taxes"] });
        queryClient.invalidateQueries({ queryKey: ["/api/settings/species"] });
        await loadSpecies(true);
        return true;
      }
      toast({ title: 'Erreur', description: serverResponse?.error || resp.error || "Mise à jour échouée", variant: 'destructive' });
      return false;
    } catch (error) {
      console.error('Erreur lors de la mise à jour:', error);
      toast({ title: 'Erreur', description: 'Impossible de mettre à jour l\'espèce', variant: 'destructive' });
      return false;
    }
  }, [loadSpecies, toast]);

  // Suppression d'une espèce (sans boîte confirm() native du navigateur)
  const deleteSpecies = useCallback(async (id: number, force: boolean = false): Promise<'deleted' | 'requires_force' | 'error'> => {
    try {
      const endpoint = force ? `/api/settings/species/${id}?force=true` : `/api/settings/species/${id}`;
      const resp = await apiRequest<{ok: boolean, error?: string}>('DELETE', endpoint);
      const serverResponse = resp.data as any;
      if (resp.ok && serverResponse?.ok) {
        delete photoCacheRef.current[id];
        toast({ title: 'Succès', description: 'Espèce supprimée avec succès' });
        speciesCache.current = null;
        removeCache(LS_KEYS.species);
        loadSpecies(true);
        return 'deleted';
      }

      const errorMsg = serverResponse?.error || resp.error || 'Suppression échouée';
      const isUsageError = typeof errorMsg === 'string' && errorMsg.includes("utilisée dans les taxes d'abattage");
      if (isUsageError && !force) {
        return 'requires_force';
      }
      toast({ title: 'Erreur', description: errorMsg, variant: 'destructive' });
      return 'error';
    } catch (error) {
      console.error('Exception during deletion:', error);
      toast({ title: 'Erreur', description: 'Impossible de supprimer l\'espèce', variant: 'destructive' });
      return 'error';
    }
  }, [loadSpecies, toast]);

  // Upload de photo avec compression automatique côté client (max 800px) + état de chargement fiable
  const handlePhotoUpload = useCallback(async (rawFile: File, isEdit: boolean = false) => {
    if (!isImageUploadFile(rawFile)) {
      toast({ title: 'Erreur', description: 'Veuillez sélectionner une image valide (JPG, PNG, WEBP)', variant: 'destructive' });
      return;
    }

    setUploadingPhoto(true);
    const derivedFromFile = deriveSpeciesNameFromFilename(rawFile.name);
    const applyPhoto = (photoData: string, mime: string, name: string) => {
      if (isEdit) {
        editPhotoActionRef.current = 'replaced';
        setSelectedSpecies(prev => prev ? {
          ...prev,
          photo_data: photoData,
          photo_url: undefined,
          photo_mime: mime,
          photo_name: name,
          has_photo: true,
        } : null);
      } else {
        setNewSpecies(prev => {
          const currentNom = String(prev.nom || '').trim();
          const shouldAutoFillNom =
            Boolean(derivedFromFile) &&
            (!currentNom || currentNom === lastAutoNameRef.current);
          if (shouldAutoFillNom) {
            lastAutoNameRef.current = derivedFromFile;
          }
          return {
            ...prev,
            ...(shouldAutoFillNom ? { nom: derivedFromFile } : {}),
            photo_data: photoData,
            photo_url: undefined,
            photo_mime: mime,
            photo_name: name,
            has_photo: true,
          };
        });
      }
      setUploadingPhoto(false);
      // Lancer automatiquement l'analyse IA en arrière-plan dès le téléversement
      void runAiSuggestForSpeciesPhoto(photoData, isEdit ? 'edit' : 'create', derivedFromFile || undefined);
    };

    try {
      const { dataUrl, file, mime } = await compressImageFileToDataUrlWebp(rawFile, {
        maxDimension: 800,
        quality: 0.82,
      });
      if (!dataUrl) {
        setUploadingPhoto(false);
        return;
      }
      applyPhoto(dataUrl, mime, file.name);
    } catch {
      try {
        const rawDataUrl = await readFileAsDataUrl(rawFile);
        if (!rawDataUrl) {
          setUploadingPhoto(false);
          return;
        }
        applyPhoto(rawDataUrl, rawFile.type, rawFile.name);
      } catch {
        setUploadingPhoto(false);
        toast({ title: 'Erreur', description: "Impossible de lire le fichier image sélectionné.", variant: 'destructive' });
      }
    }
  }, [toast, runAiSuggestForSpeciesPhoto]);

  // Prévisualisation rapide et adaptative de photo
  const previewSpeciesPhoto = useCallback(async (sp: Species) => {
    setPreviewSpecies(sp);
    const cached = photoCacheRef.current[sp.id];
    const directSrc = sp.photo_data || cached?.photo_data || sp.photo_url || cached?.photo_url;
    if (directSrc) {
      setPreviewPhoto(directSrc);
      setPreviewLoading(false);
      setPhotoPreviewOpen(true);
      return;
    }

    if (!sp.has_photo) {
      toast({ title: 'Info', description: 'Aucune photo disponible pour cette espèce' });
      return;
    }

    setPreviewPhoto('');
    setPreviewLoading(true);
    setPhotoPreviewOpen(true);

    const photoInfo = await fetchSpeciesPhoto(sp.id);
    const resolvedSrc = photoInfo?.photo_data || photoInfo?.photo_url || '';
    setPreviewLoading(false);
    if (resolvedSrc) {
      setPreviewPhoto(resolvedSrc);
    } else {
      setPhotoPreviewOpen(false);
      toast({ title: 'Info', description: 'Aucune photo disponible pour cette espèce' });
    }
  }, [fetchSpeciesPhoto, toast]);

  return (
    <div className="w-full h-full flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 pt-3 pb-3 flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
        <div className="shrink-0 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="inline-flex items-center px-2 py-0.5 rounded font-medium bg-green-100 text-green-800">
              Espèces fauniques
            </span>
            <span>• Total: {list.length}</span>
            {loading && list.length > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Loader2 className="h-3 w-3 animate-spin" />
                Mise à jour...
              </span>
            )}
          </div>
          <Button onClick={() => setNewSpeciesOpen(true)} className="bg-black hover:bg-gray-800 text-white w-full sm:w-auto whitespace-nowrap shrink-0">
            <Plus className="h-4 w-4 mr-2 shrink-0" /> Nouvelle Espèce
          </Button>
        </div>

        <div className="flex-1 min-h-0 bg-white rounded-lg border border-slate-200/80 shadow-2xs flex flex-col overflow-hidden">
            {(list.length === 0 && loading) ? (
              <div className="flex-1 flex flex-col items-center justify-center py-12">
                <Loader2 className="h-8 w-8 animate-spin mx-auto mb-4 text-blue-600" />
                <p className="text-gray-600">Chargement des espèces...</p>
              </div>
            ) : (
              <div
                ref={speciesWindow.scrollRef}
                onScroll={speciesWindow.onScroll}
                className="flex-1 min-h-0 overflow-x-auto overflow-y-auto overscroll-y-contain"
              >
                <table className="w-full min-w-[920px] table-fixed text-sm">
                  <colgroup>
                    <col className="w-[62px]" />
                    <col className="w-[18%]" />
                    <col className="w-[18%]" />
                    <col className="w-[12%]" />
                    <col className="w-[12%]" />
                    <col className="w-[72px] hidden md:table-column" />
                    <col className="w-[92px] hidden lg:table-column" />
                    <col className="w-[88px] hidden sm:table-column" />
                    <col className="w-[112px] hidden lg:table-column" />
                    <col className="w-[70px]" />
                  </colgroup>
                  <thead className="bg-gray-100 sticky top-0 z-10 shadow-[0_1px_0_0_rgba(229,231,235,1)]">
                    <tr>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 truncate">Photo</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 truncate">Nom</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 truncate">Nom Scientifique</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 truncate">Groupe</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 truncate">Statut Protection</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 hidden md:table-cell truncate">Quota</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 hidden lg:table-cell truncate">CITES</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 hidden sm:table-cell truncate">Chassable</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 hidden lg:table-cell truncate">Taxable</th>
                      <th className="p-2 sm:p-3 text-center font-semibold text-gray-700 truncate">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {speciesWindow.topSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={10} className="p-0 border-0" style={{ height: speciesWindow.topSpacerHeight }} />
                      </tr>
                    )}
                    {speciesWindow.visibleItems.map((sp, idx) => renderSpeciesRow(sp, idx))}
                    {speciesWindow.bottomSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={10} className="p-0 border-0" style={{ height: speciesWindow.bottomSpacerHeight }} />
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
        </div>

        {/* Modal Confirmation Suppression (boîte unique sans popup navigateur) */}
        <Dialog
          open={deleteConfirmOpen}
          onOpenChange={(open) => {
            if (deleteSubmitting) return;
            setDeleteConfirmOpen(open);
            if (!open) {
              setDeleteTarget(null);
              setDeleteForceRequired(false);
            }
          }}
        >
          <DialogContent className="max-w-[calc(100vw-1.5rem)] sm:max-w-md rounded-xl">
            <DialogHeader className="border-b pb-3">
              <DialogTitle className="text-base sm:text-lg flex items-center gap-2 text-red-600">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                {deleteForceRequired ? 'Confirmer la suppression forcée' : 'Confirmer la suppression'}
              </DialogTitle>
            </DialogHeader>
            <div className="py-3 space-y-3 text-sm text-gray-700">
              {deleteForceRequired ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-amber-900 space-y-1.5">
                  <p className="font-semibold">
                    L'espèce « {deleteTarget?.nom} » est utilisée dans les taxes d'abattage.
                  </p>
                  <p className="text-xs sm:text-sm text-amber-800">
                    Forcer la suppression supprimera définitivement cette espèce ainsi que ses références dans les taxes d'abattage. Cette action est irréversible.
                  </p>
                </div>
              ) : deleteTarget ? (
                <p>
                  Voulez-vous vraiment supprimer l'espèce <span className="font-semibold">{deleteTarget.nom}</span> ? Cette action est irréversible.
                </p>
              ) : (
                <p>Voulez-vous vraiment supprimer cette espèce ? Cette action est irréversible.</p>
              )}
            </div>
            <DialogFooter className="border-t pt-3 flex-col-reverse sm:flex-row gap-2">
              <Button
                variant="outline"
                disabled={deleteSubmitting}
                onClick={() => {
                  setDeleteConfirmOpen(false);
                  setDeleteTarget(null);
                  setDeleteForceRequired(false);
                }}
              >
                Annuler
              </Button>
              <Button
                className="bg-red-600 hover:bg-red-700 text-white"
                disabled={deleteSubmitting}
                onClick={async () => {
                  if (!deleteTarget || deleteSubmitting) return;
                  setDeleteSubmitting(true);
                  try {
                    const result = await deleteSpecies(deleteTarget.id, deleteForceRequired);
                    if (result === 'requires_force') {
                      setDeleteForceRequired(true);
                      return;
                    }
                    setDeleteConfirmOpen(false);
                    setDeleteTarget(null);
                    setDeleteForceRequired(false);
                  } finally {
                    setDeleteSubmitting(false);
                  }
                }}
              >
                {deleteSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    Suppression...
                  </>
                ) : deleteForceRequired ? (
                  'Forcer la suppression'
                ) : (
                  'Supprimer'
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal Nouvelle Espèce */}
        <Dialog
          open={newSpeciesOpen}
          onOpenChange={(open) => {
            setNewSpeciesOpen(open);
            if (!open) {
              resetAiPhotoSuggestion();
              lastAutoNameRef.current = '';
            }
          }}
        >
          <DialogContent className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] sm:max-w-xl max-h-[90dvh] overflow-y-auto rounded-2xl p-4 sm:p-6 gap-0">
            <DialogHeader className="border-b pb-3 text-left pr-8">
              <DialogTitle className="text-base sm:text-lg font-semibold">Ajouter une Nouvelle Espèce</DialogTitle>
            </DialogHeader>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 py-4">
              <div className="space-y-1.5">
                <Label className="text-xs sm:text-sm font-medium">Nom *</Label>
                <Input
                  value={newSpecies.nom || ''}
                  onChange={(e) => setNewSpecies(prev => ({ ...prev, nom: e.target.value }))}
                  placeholder="Nom de l'espèce"
                  className="h-9 sm:h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs sm:text-sm font-medium">Nom Scientifique</Label>
                <Input
                  value={newSpecies.nom_scientifique || ''}
                  onChange={(e) => setNewSpecies(prev => ({ ...prev, nom_scientifique: e.target.value }))}
                  placeholder="Nom scientifique"
                  className="h-9 sm:h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs sm:text-sm font-medium">Groupe *</Label>
                <Select value={newSpecies.groupe} onValueChange={(v: any) => setNewSpecies(prev => ({ ...prev, groupe: v }))}>
                  <SelectTrigger className="h-9 sm:h-10">
                    <SelectValue placeholder="Sélectionner un groupe" />
                  </SelectTrigger>
                  <SelectContent>
                    {groupOptions.length > 0 ? (
                      groupOptions.map(g => (
                        <SelectItem key={g} value={g}>{g.replace('_',' ')}</SelectItem>
                      ))
                    ) : (
                      <>
                        <SelectItem value="petite_chasse">Petite Chasse</SelectItem>
                        <SelectItem value="grande_chasse">Grande Chasse</SelectItem>
                        <SelectItem value="gibier_eau">Gibier d'Eau</SelectItem>
                        <SelectItem value="protege">Protégé</SelectItem>
                        <SelectItem value="autre">Autre</SelectItem>
                      </>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs sm:text-sm font-medium">Statut de Protection</Label>
                <Select value={newSpecies.statut_protection} onValueChange={(v: any) => setNewSpecies(prev => ({ ...prev, statut_protection: v }))}>
                  <SelectTrigger className="h-9 sm:h-10">
                    <SelectValue placeholder="Sélectionner un statut" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Aucun">Aucun</SelectItem>
                    <SelectItem value="Partiel">Partiel</SelectItem>
                    <SelectItem value="Intégral">Intégral</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs sm:text-sm font-medium">Quota (optionnel)</Label>
                <Input
                  type="number"
                  min={0}
                  value={newSpecies.quota ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewSpecies(prev => ({ ...prev, quota: val === '' ? null : Number(val) }));
                  }}
                  placeholder="Laisser vide pour aucun quota"
                  className="h-9 sm:h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs sm:text-sm font-medium">CITES Annexe</Label>
                <Select value={newSpecies.cites_annexe || 'Non CITES'} onValueChange={(v: any) => setNewSpecies(prev => ({ ...prev, cites_annexe: v }))}>
                  <SelectTrigger className="h-9 sm:h-10">
                    <SelectValue placeholder="Sélectionner une annexe CITES" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="I">I</SelectItem>
                    <SelectItem value="II">II</SelectItem>
                    <SelectItem value="III">III</SelectItem>
                    <SelectItem value="Non CITES">Non CITES</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label className="text-xs sm:text-sm font-medium">Photo de l'Espèce</Label>
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:p-3">
                  <Input
                    ref={newFileInputRef}
                    type="file"
                    accept="image/*"
                    className="flex-1 bg-white text-xs sm:text-sm h-9 file:mr-2.5 file:text-xs"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handlePhotoUpload(file);
                    }}
                  />
                  {newSpecies.photo_data && (
                    <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                      <img src={newSpecies.photo_data} alt="Aperçu" className="w-14 h-14 object-contain rounded-lg border bg-white p-0.5 shrink-0" />
                      {aiSuggestTarget === 'create' && (aiSuggestLoading || aiSuggestion || aiSuggestError) && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!aiSuggestLoading) setAiSuggestModalOpen(true);
                          }}
                          disabled={aiSuggestLoading}
                          title={
                            aiSuggestLoading
                              ? "Analyse de l'Assistant en cours..."
                              : aiSuggestion
                                ? "Voir la proposition de l'Assistant (nom et nom scientifique)"
                                : aiSuggestError || "Information de l'Assistant"
                          }
                          className={`relative inline-flex items-center gap-1 h-9 px-2.5 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                            aiSuggestLoading
                              ? 'bg-amber-50 border-amber-200 text-amber-700 cursor-wait'
                              : aiSuggestion?.matchStatus === 'no_animal'
                                ? 'bg-red-50 border-red-300 text-red-700 hover:bg-red-100'
                                : aiSuggestion
                                  ? 'bg-gradient-to-br from-yellow-200 via-amber-300 to-yellow-400 border-amber-500 text-amber-950 shadow-[0_0_16px_rgba(250,204,21,0.95)] ring-2 ring-yellow-300/90 hover:shadow-[0_0_22px_rgba(245,158,11,1)]'
                                  : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {!aiSuggestLoading && aiSuggestion && aiSuggestion.matchStatus !== 'no_animal' && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute -inset-1 rounded-xl bg-yellow-400/40 blur-[4px] animate-pulse"
                            />
                          )}
                          {aiSuggestLoading ? (
                            <Loader2 className="relative h-4 w-4 animate-spin text-amber-600 shrink-0" />
                          ) : (
                            <Lightbulb
                              className={`relative h-4 w-4 shrink-0 ${
                                aiSuggestion && aiSuggestion.matchStatus !== 'no_animal'
                                  ? 'fill-yellow-300 text-amber-900 drop-shadow-[0_0_6px_rgba(250,204,21,1)]'
                                  : ''
                              }`}
                            />
                          )}
                          {!aiSuggestLoading && aiSuggestion && aiSuggestion.matchStatus !== 'no_animal' && aiSuggestion.confidencePct > 0 && (
                            <span className="relative tabular-nums font-bold">{aiSuggestion.confidencePct} %</span>
                          )}
                        </button>
                      )}
                      <Button type="button" size="sm" variant="outline" className="shrink-0 h-8 text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700" onClick={() => {
                        if (newFileInputRef.current) newFileInputRef.current.value = '';
                        resetAiPhotoSuggestion();
                        setNewSpecies(prev => ({ ...prev, photo_data: undefined, photo_mime: undefined, photo_name: undefined, photo_url: undefined }));
                      }}>
                        Supprimer
                      </Button>
                    </div>
                  )}
                </div>
              </div>
              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="flex items-center space-x-2.5 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2">
                  <Switch
                    checked={newSpecies.chassable}
                    onCheckedChange={(v) => setNewSpecies(prev => ({
                      ...prev,
                      chassable: v,
                      // Si on désactive chassable, taxable doit être false
                      taxable: v ? prev.taxable : false,
                    }))}
                  />
                  <Label className="text-xs sm:text-sm font-normal cursor-pointer">Chassable</Label>
                </div>
                <div className="flex items-center space-x-2.5 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2">
                  <Switch
                    checked={!!newSpecies.taxable && !!newSpecies.chassable}
                    disabled={!newSpecies.chassable}
                    onCheckedChange={(v) => setNewSpecies(prev => ({
                      ...prev,
                      taxable: prev.chassable ? v : false,
                    }))}
                  />
                  <Label className="text-xs sm:text-sm font-normal leading-tight cursor-pointer">Taxable (Taxes d'Abattage)</Label>
                </div>
              </div>
            </div>
            <DialogFooter className="border-t pt-3 flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <Button variant="outline" className="w-full sm:w-auto h-9 sm:h-10" onClick={() => {
                setNewSpeciesOpen(false);
                setNewSpecies({ groupe: 'petite_chasse', statut_protection: 'Aucun', chassable: true, taxable: true, quota: null, cites_annexe: 'Non CITES' });
              }}>
                Annuler
              </Button>
              <Button onClick={async () => {
                if (!newSpecies.nom || !newSpecies.groupe) {
                  toast({ title: 'Erreur', description: 'Nom et groupe sont requis', variant: 'destructive' });
                  return;
                }
                const payload = {
                  ...newSpecies,
                  taxable: newSpecies.chassable ? !!newSpecies.taxable : false,
                } as Partial<Species>;
                const success = await saveSpecies(payload);
                if (success) {
                  setNewSpeciesOpen(false);
                  setNewSpecies({ groupe: 'petite_chasse', statut_protection: 'Aucun', chassable: true, taxable: true, quota: null, cites_annexe: 'Non CITES' });
                }
              }} className="w-full sm:w-auto h-9 sm:h-10 bg-black hover:bg-gray-800">
                Créer
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal Édition Espèce */}
        <Dialog
          open={editSpeciesOpen}
          onOpenChange={(open) => {
            setEditSpeciesOpen(open);
            if (!open) {
              setUnlockedEditFields({});
              resetAiPhotoSuggestion();
            }
          }}
        >
          <DialogContent className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] sm:max-w-xl max-h-[90dvh] overflow-y-auto rounded-2xl p-4 sm:p-6 gap-0">
            <DialogHeader className="border-b pb-3 text-left pr-8">
              <DialogTitle className="text-base sm:text-lg font-semibold">Modifier l'Espèce</DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Cliquez sur le crayon d&apos;un champ pour le déverrouiller avant modification.
              </DialogDescription>
            </DialogHeader>
            {selectedSpecies && (() => {
              const toggleLock = (key: string) =>
                setUnlockedEditFields((prev) => ({ ...prev, [key]: !prev[key] }));
              const isLocked = (key: string) => !unlockedEditFields[key];
              const renderPencilBtn = (key: string) => {
                const locked = isLocked(key);
                return (
                  <button
                    type="button"
                    onClick={() => toggleLock(key)}
                    title={locked ? 'Déverrouiller ce champ' : 'Verrouiller ce champ'}
                    aria-label={locked ? 'Modifier ce champ' : 'Verrouiller ce champ'}
                    className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors shrink-0 ${
                      locked
                        ? 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-800'
                        : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    }`}
                  >
                    {locked ? <Pencil className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                  </button>
                );
              };
              return (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 py-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs sm:text-sm font-medium">Nom *</Label>
                    {renderPencilBtn('nom')}
                  </div>
                  <Input
                    readOnly={isLocked('nom')}
                    value={selectedSpecies.nom}
                    onChange={(e) => setSelectedSpecies(prev => prev ? ({ ...prev, nom: e.target.value }) : null)}
                    className={`h-9 sm:h-10 ${isLocked('nom') ? 'bg-slate-50 text-slate-700 cursor-default' : 'border-emerald-500 ring-1 ring-emerald-500/20'}`}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs sm:text-sm font-medium">Nom Scientifique</Label>
                    {renderPencilBtn('nom_scientifique')}
                  </div>
                  <Input
                    readOnly={isLocked('nom_scientifique')}
                    value={selectedSpecies.nom_scientifique || ''}
                    onChange={(e) => setSelectedSpecies(prev => prev ? ({ ...prev, nom_scientifique: e.target.value }) : null)}
                    className={`h-9 sm:h-10 ${isLocked('nom_scientifique') ? 'bg-slate-50 text-slate-700 cursor-default' : 'border-emerald-500 ring-1 ring-emerald-500/20'}`}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs sm:text-sm font-medium">Groupe</Label>
                    {renderPencilBtn('groupe')}
                  </div>
                  <Select disabled={isLocked('groupe')} value={selectedSpecies.groupe} onValueChange={(v: any) => setSelectedSpecies(prev => prev ? ({ ...prev, groupe: v }) : null)}>
                    <SelectTrigger className={`h-9 sm:h-10 ${isLocked('groupe') ? 'bg-slate-50 opacity-80' : 'border-emerald-500 ring-1 ring-emerald-500/20'}`}>
                      <SelectValue placeholder="Sélectionner un groupe" />
                    </SelectTrigger>
                    <SelectContent>
                      {(groupOptions.length > 0 ? groupOptions : ['petite_chasse','grande_chasse','gibier_eau','protege','autre']).map(g => (
                        <SelectItem key={g} value={g}>{g.replace('_',' ')}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs sm:text-sm font-medium">Statut de Protection</Label>
                    {renderPencilBtn('statut_protection')}
                  </div>
                  <Select disabled={isLocked('statut_protection')} value={selectedSpecies.statut_protection} onValueChange={(v: any) => setSelectedSpecies(prev => prev ? ({ ...prev, statut_protection: v }) : null)}>
                    <SelectTrigger className={`h-9 sm:h-10 ${isLocked('statut_protection') ? 'bg-slate-50 opacity-80' : 'border-emerald-500 ring-1 ring-emerald-500/20'}`}>
                      <SelectValue placeholder="Sélectionner un statut" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Aucun">Aucun</SelectItem>
                      <SelectItem value="Partiel">Partiel</SelectItem>
                      <SelectItem value="Intégral">Intégral</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs sm:text-sm font-medium">Quota (optionnel)</Label>
                    {renderPencilBtn('quota')}
                  </div>
                  <Input
                    type="number"
                    min={0}
                    readOnly={isLocked('quota')}
                    tabIndex={isLocked('quota') ? -1 : undefined}
                    onWheel={(e) => e.currentTarget.blur()}
                    value={selectedSpecies.quota ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedSpecies(prev => prev ? ({ ...prev, quota: val === '' ? null : Number(val) }) : null);
                    }}
                    placeholder="Laisser vide pour aucun quota"
                    className={`h-9 sm:h-10 ${isLocked('quota') ? 'bg-slate-50 text-slate-700 cursor-default' : 'border-emerald-500 ring-1 ring-emerald-500/20'}`}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs sm:text-sm font-medium">CITES Annexe</Label>
                    {renderPencilBtn('cites_annexe')}
                  </div>
                  <Select disabled={isLocked('cites_annexe')} value={selectedSpecies.cites_annexe || 'Non CITES'} onValueChange={(v: any) => setSelectedSpecies(prev => prev ? ({ ...prev, cites_annexe: v }) : null)}>
                    <SelectTrigger className={`h-9 sm:h-10 ${isLocked('cites_annexe') ? 'bg-slate-50 opacity-80' : 'border-emerald-500 ring-1 ring-emerald-500/20'}`}>
                      <SelectValue placeholder="Sélectionner une annexe CITES" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="I">I</SelectItem>
                      <SelectItem value="II">II</SelectItem>
                      <SelectItem value="III">III</SelectItem>
                      <SelectItem value="Non CITES">Non CITES</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs sm:text-sm font-medium">Photo de l'Espèce</Label>
                    {renderPencilBtn('photo')}
                  </div>
                  <div className={`flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border p-2.5 sm:p-3 ${isLocked('photo') ? 'border-slate-200 bg-slate-50/70' : 'border-emerald-400 bg-emerald-50/20'}`}>
                    <Input
                      ref={editFileInputRef}
                      type="file"
                      accept="image/*"
                      disabled={isLocked('photo')}
                      className="flex-1 bg-white text-xs sm:text-sm h-9 file:mr-2.5 file:text-xs disabled:opacity-60"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handlePhotoUpload(file, true);
                      }}
                    />
                    {uploadingPhoto ? (
                      <div className="flex items-center gap-1.5 text-xs text-slate-600 shrink-0">
                        <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
                        <span>Traitement...</span>
                      </div>
                    ) : (selectedSpecies.photo_data || selectedSpecies.photo_url) && (
                      <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                        <img
                          src={selectedSpecies.photo_data || selectedSpecies.photo_url}
                          alt="Aperçu"
                          className="w-14 h-14 object-contain rounded-lg border bg-white p-0.5 shrink-0"
                        />
                        {aiSuggestTarget === 'edit' && (aiSuggestLoading || aiSuggestion || aiSuggestError) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!aiSuggestLoading) setAiSuggestModalOpen(true);
                            }}
                            disabled={aiSuggestLoading}
                            title={
                              aiSuggestLoading
                                ? "Analyse de l'Assistant en cours..."
                                : aiSuggestion
                                  ? "Voir la proposition de l'Assistant (nom et nom scientifique)"
                                  : aiSuggestError || "Information de l'Assistant"
                            }
                            className={`relative inline-flex items-center gap-1 h-9 px-2.5 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                              aiSuggestLoading
                                ? 'bg-amber-50 border-amber-200 text-amber-700 cursor-wait'
                                : aiSuggestion?.matchStatus === 'no_animal'
                                  ? 'bg-red-50 border-red-300 text-red-700 hover:bg-red-100'
                                  : aiSuggestion
                                    ? 'bg-gradient-to-br from-yellow-200 via-amber-300 to-yellow-400 border-amber-500 text-amber-950 shadow-[0_0_16px_rgba(250,204,21,0.95)] ring-2 ring-yellow-300/90 hover:shadow-[0_0_22px_rgba(245,158,11,1)]'
                                    : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {!aiSuggestLoading && aiSuggestion && aiSuggestion.matchStatus !== 'no_animal' && (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute -inset-1 rounded-xl bg-yellow-400/40 blur-[4px] animate-pulse"
                              />
                            )}
                            {aiSuggestLoading ? (
                              <Loader2 className="relative h-4 w-4 animate-spin text-amber-600 shrink-0" />
                            ) : (
                              <Lightbulb
                                className={`relative h-4 w-4 shrink-0 ${
                                  aiSuggestion && aiSuggestion.matchStatus !== 'no_animal'
                                    ? 'fill-yellow-300 text-amber-900 drop-shadow-[0_0_6px_rgba(250,204,21,1)]'
                                    : ''
                                }`}
                              />
                            )}
                            {!aiSuggestLoading && aiSuggestion && aiSuggestion.matchStatus !== 'no_animal' && aiSuggestion.confidencePct > 0 && (
                              <span className="relative tabular-nums font-bold">{aiSuggestion.confidencePct} %</span>
                            )}
                          </button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isLocked('photo')}
                          className="shrink-0 h-8 text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                          onClick={() => {
                            editPhotoActionRef.current = 'removed';
                            if (editFileInputRef.current) editFileInputRef.current.value = '';
                            resetAiPhotoSuggestion();
                            setSelectedSpecies(prev => prev ? ({
                              ...prev,
                              photo_data: undefined,
                              photo_mime: undefined,
                              photo_name: undefined,
                              photo_url: undefined,
                              has_photo: false,
                            }) : null);
                          }}
                        >
                          Supprimer
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2">
                    <div className="flex items-center space-x-2.5">
                      <Switch
                        disabled={isLocked('chassable')}
                        checked={selectedSpecies.chassable}
                        onCheckedChange={(v) => setSelectedSpecies(prev => prev ? ({
                          ...prev,
                          chassable: v,
                          taxable: v ? prev.taxable : false,
                        }) : null)}
                      />
                      <Label className="text-xs sm:text-sm font-normal cursor-pointer">Chassable</Label>
                    </div>
                    {renderPencilBtn('chassable')}
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2">
                    <div className="flex items-center space-x-2.5">
                      <Switch
                        checked={!!selectedSpecies.taxable && !!selectedSpecies.chassable}
                        disabled={isLocked('taxable') || !selectedSpecies.chassable}
                        onCheckedChange={(v) => setSelectedSpecies(prev => prev ? ({
                          ...prev,
                          taxable: prev.chassable ? v : false,
                        }) : null)}
                      />
                      <Label className="text-xs sm:text-sm font-normal leading-tight cursor-pointer">Taxable (Taxes d'Abattage)</Label>
                    </div>
                    {renderPencilBtn('taxable')}
                  </div>
                </div>
              </div>
              );
            })()}
            <DialogFooter className="border-t pt-3 flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <Button variant="outline" className="w-full sm:w-auto h-9 sm:h-10" onClick={() => {
                setEditSpeciesOpen(false);
                setSelectedSpecies(null);
              }}>
                Annuler
              </Button>
              <Button
                type="button"
                disabled={editPhotoLoading || uploadingPhoto || savingEdit}
                onClick={async () => {
                  if (!selectedSpecies?.nom || !selectedSpecies?.groupe) {
                    toast({ title: 'Erreur', description: 'Nom et groupe sont requis', variant: 'destructive' });
                    return;
                  }
                  setSavingEdit(true);
                  try {
                    const action = editPhotoActionRef.current;
                    const basePayload: any = {
                      nom: selectedSpecies.nom,
                      nom_scientifique: selectedSpecies.nom_scientifique,
                      groupe: selectedSpecies.groupe,
                      statut_protection: selectedSpecies.statut_protection,
                      quota: selectedSpecies.quota ?? null,
                      cites_annexe: selectedSpecies.cites_annexe || 'Non CITES',
                      chassable: selectedSpecies.chassable,
                      taxable: selectedSpecies.chassable ? !!selectedSpecies.taxable : false,
                    };
                    if (action === 'removed') {
                      basePayload.remove_photo = true;
                      basePayload.photo_data = null;
                      basePayload.photo_url = null;
                      basePayload.photo_mime = null;
                      basePayload.photo_name = null;
                    } else if (action === 'replaced') {
                      basePayload.photo_data = selectedSpecies.photo_data || null;
                      basePayload.photo_url = selectedSpecies.photo_url || null;
                      basePayload.photo_mime = selectedSpecies.photo_mime || null;
                      basePayload.photo_name = selectedSpecies.photo_name || null;
                    }
                    const success = await updateSpecies(selectedSpecies.id, basePayload);
                    if (success) {
                      setEditSpeciesOpen(false);
                      setSelectedSpecies(null);
                      editPhotoActionRef.current = 'unchanged';
                    }
                  } finally {
                    setSavingEdit(false);
                  }
                }}
                className="bg-black hover:bg-gray-800"
              >
                {(editPhotoLoading || uploadingPhoto || savingEdit) ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                {uploadingPhoto ? 'Chargement photo...' : savingEdit ? 'Enregistrement...' : 'Sauvegarder'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal Prévisualisation Photo (cadre net, esthétique et adapté au format de chaque photo) */}
        <Dialog
          open={photoPreviewOpen}
          onOpenChange={(open) => {
            setPhotoPreviewOpen(open);
            if (!open) {
              setPreviewLoading(false);
              setPreviewSpecies(null);
            }
          }}
        >
          <DialogContent className="!w-fit max-w-[94vw] sm:max-w-[88vw] lg:max-w-4xl p-0 gap-0 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl">
            <DialogHeader className="px-4 py-3 pr-11 border-b border-slate-100 bg-slate-50/90 text-left space-y-0.5">
              <DialogTitle className="text-sm sm:text-base font-semibold text-slate-900 truncate max-w-[75vw] sm:max-w-md">
                {previewSpecies?.nom || 'Aperçu de la Photo'}
              </DialogTitle>
              {previewSpecies?.nom_scientifique && (
                <p className="text-xs italic text-slate-500 truncate max-w-[75vw] sm:max-w-md">
                  {previewSpecies.nom_scientifique}
                </p>
              )}
            </DialogHeader>
            <div className="p-2 sm:p-3 bg-slate-100/80 flex items-center justify-center">
              {previewLoading && !previewPhoto ? (
                <div className="min-w-[220px] min-h-[160px] flex flex-col items-center justify-center gap-2 text-xs text-slate-500 px-6 py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-emerald-700" />
                  <span>Chargement de la photo...</span>
                </div>
              ) : (
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm flex items-center justify-center">
                  <img
                    src={previewPhoto}
                    alt={previewSpecies?.nom ? `Photo de ${previewSpecies.nom}` : "Photo de l'espèce"}
                    className="block w-auto h-auto max-w-[calc(94vw-1.5rem)] sm:max-w-[calc(88vw-2rem)] lg:max-w-[820px] max-h-[75dvh] object-contain select-none"
                  />
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>

        {/* Popup Assistant IA (Ampoule éclairée) : avis d'identification avec choix libre et bouton Appliquer */}
        <Dialog open={aiSuggestModalOpen} onOpenChange={setAiSuggestModalOpen}>
          <DialogContent className="w-[calc(100vw-1.5rem)] max-w-[calc(100vw-1.5rem)] sm:max-w-md max-h-[85dvh] overflow-y-auto rounded-2xl p-4 sm:p-5 gap-3">
            <DialogHeader className="text-left pr-8 space-y-1">
              <DialogTitle className="text-base font-semibold flex items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 border border-amber-300 text-amber-700 shrink-0">
                  <Lightbulb className="h-4 w-4 fill-amber-400 text-amber-600" />
                </span>
                <span>Avis de l&apos;Assistant sur la photo</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                Sélectionnez une proposition pour remplir automatiquement le Nom et le Nom scientifique, ou fermez pour conserver votre saisie.
              </DialogDescription>
            </DialogHeader>

            {aiSuggestError ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {aiSuggestError}
              </div>
            ) : !aiSuggestion ? (
              <div className="py-6 text-center text-xs text-slate-500">
                Aucune analyse de l&apos;Assistant disponible pour cette photo.
              </div>
            ) : aiSuggestion.matchStatus === 'no_animal' ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 flex items-center">
                <Badge className="bg-red-600 text-white text-[11px]">
                  Photo non conforme
                </Badge>
              </div>
            ) : (() => {
              const candidates: SpeciesPhotoAiCandidate[] =
                Array.isArray(aiSuggestion.top3) && aiSuggestion.top3.length > 0
                  ? aiSuggestion.top3
                  : aiSuggestion.primarySpeciesFr
                    ? [
                        {
                          speciesFr: aiSuggestion.primarySpeciesFr,
                          scientificName: aiSuggestion.primaryScientificName || '',
                          confidencePct: aiSuggestion.confidencePct,
                        },
                      ]
                    : [];
              const activeCand = candidates[selectedAiIdx] || candidates[0] || null;

              return (
                <div className="space-y-3">
                  {candidates.length === 0 ? (
                    <p className="text-xs text-slate-600">
                      L&apos;Assistant n&apos;a pas pu identifier d&apos;espèce avec suffisamment de certitude.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {candidates.map((cand, idx) => {
                        const isSelected = idx === selectedAiIdx;
                        const pct = Math.max(0, Math.min(100, Math.round(Number(cand.confidencePct || 0))));
                        return (
                          <button
                            key={`${cand.speciesFr}-${idx}`}
                            type="button"
                            onClick={() => setSelectedAiIdx(idx)}
                            className={`w-full text-left rounded-xl border p-3 transition-all space-y-1.5 ${
                              isSelected
                                ? 'border-emerald-500 bg-emerald-50/75 ring-1 ring-emerald-300'
                                : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                                  {isSelected && <Check className="h-3.5 w-3.5 text-emerald-700 shrink-0" />}
                                  <span className="truncate">{cand.speciesFr}</span>
                                </div>
                                <div className="text-xs italic text-slate-600 truncate">
                                  {cand.scientificName || 'Nom scientifique non précisé'}
                                </div>
                              </div>
                              <Badge
                                className={`shrink-0 tabular-nums text-[11px] ${
                                  pct >= 75
                                    ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                    : pct >= 50
                                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                      : 'bg-slate-100 text-slate-700 border border-slate-300'
                                }`}
                              >
                                {pct} %
                              </Badge>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  pct >= 75 ? 'bg-emerald-600' : pct >= 50 ? 'bg-amber-500' : 'bg-slate-400'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {aiSuggestion.reasoningFr && (
                    <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-700 flex items-start gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-emerald-700 shrink-0 mt-0.5" />
                      <span>{aiSuggestion.reasoningFr}</span>
                    </div>
                  )}

                  <DialogFooter className="pt-2 border-t flex-row justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setAiSuggestModalOpen(false)}
                      className="whitespace-nowrap"
                    >
                      Fermer
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!activeCand}
                      onClick={() => {
                        if (!activeCand) return;
                        if (aiSuggestTarget === 'edit') {
                          setSelectedSpecies((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  nom: activeCand.speciesFr || prev.nom,
                                  nom_scientifique: activeCand.scientificName || prev.nom_scientifique,
                                }
                              : null
                          );
                        } else {
                          lastAutoNameRef.current = activeCand.speciesFr || '';
                          setNewSpecies((prev) => ({
                            ...prev,
                            nom: activeCand.speciesFr || prev.nom,
                            nom_scientifique: activeCand.scientificName || prev.nom_scientifique,
                          }));
                        }
                        setAiSuggestModalOpen(false);
                        toast({
                          title: "Proposition de l'Assistant appliquée",
                          description: `${activeCand.speciesFr}${activeCand.scientificName ? ` (${activeCand.scientificName})` : ''} renseigné. Complétez les autres champs si nécessaire.`,
                        });
                      }}
                      className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
                    >
                      Appliquer
                    </Button>
                  </DialogFooter>
                </div>
              );
            })()}
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
};

export default React.memo(EspecesFauniques);
