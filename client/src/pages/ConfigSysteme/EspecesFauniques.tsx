import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { AlertTriangle, Edit, Eye, Image, Loader2, Plus, Trash2 } from 'lucide-react';
import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';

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
  const [currentPage, setCurrentPage] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('settings_species_page');
      const n = raw ? parseInt(raw, 10) : 1;
      return Number.isFinite(n) && n > 0 ? n : 1;
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return 1;
     }
  });
  const itemsPerPage = 10;

  useEffect(() => {
    try { localStorage.setItem('settings_species_page', String(currentPage)); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  }, [currentPage]);

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Species | null>(null);
  const [deleteForceRequired, setDeleteForceRequired] = useState(false);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);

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

  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(list.length / itemsPerPage));
    if (currentPage > maxPage) setCurrentPage(maxPage);
  }, [list.length, itemsPerPage, currentPage]);

  // Pagination optimisée avec useMemo
  const paginationData = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    const paginatedList = list.slice(startIndex, endIndex);
    const totalPages = Math.ceil(list.length / itemsPerPage);
    const displayEndIndex = Math.min(startIndex + itemsPerPage, list.length);
    
    return {
      paginatedList,
      totalPages,
      startIndex,
      endIndex: displayEndIndex
    };
  }, [list, currentPage, itemsPerPage]);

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
        <tr key={sp.id} className="border-b border-gray-200 hover:bg-blue-50 transition-colors">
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
          <td className="p-2 sm:p-3 font-medium text-xs sm:text-sm">{sp.nom}</td>
          <td className="p-2 sm:p-3 text-gray-600 italic text-xs sm:text-sm">{sp.nom_scientifique || '-'}</td>
          <td className="p-2 sm:p-3">
            <span className={`px-2 py-1 rounded-full text-xs font-medium ${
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
            <span className={`px-2 py-1 rounded-full text-xs font-medium ${
              statut === 'Aucun' ? 'bg-green-100 text-green-800' :
              statut === 'Partiel' ? 'bg-yellow-100 text-yellow-800' :
              'bg-red-100 text-red-800'
            }`}>
              {statut}
            </span>
          </td>
          <td className="p-2 sm:p-3 text-center hidden md:table-cell">{sp.quota == null ? '-' : sp.quota}</td>
          <td className="p-2 sm:p-3 hidden lg:table-cell">{cites}</td>
          <td className="p-2 sm:p-3 hidden sm:table-cell">
            <span className={`px-2 py-1 rounded-full text-xs font-medium ${isChassable ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
              {isChassable ? 'Oui' : 'Non'}
            </span>
          </td>
          <td className="p-2 sm:p-3 hidden lg:table-cell">
            <span className={`px-2 py-1 rounded-full text-xs font-medium ${isTaxable ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'}`}>
              {isTaxable ? 'Taxable' : 'Non taxable'}
            </span>
          </td>
          <td className="p-2 sm:p-3">
            <div className="flex gap-2">
              <Button size="sm" variant="outline" className="h-8 w-8 p-0" onClick={async () => {
                editPhotoActionRef.current = 'unchanged';
                if (editFileInputRef.current) editFileInputRef.current.value = '';
                const cached = photoCacheRef.current[sp.id];
                const initial = cached ? { ...sp, ...cached } : sp;
                setSelectedSpecies(initial);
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
              }}>
                <Edit className="h-4 w-4" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 w-8 p-0 text-red-500 hover:bg-red-50"
                onClick={() => {
                  setDeleteTarget(sp);
                  setDeleteForceRequired(false);
                  setDeleteConfirmOpen(true);
                }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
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
  const handlePhotoUpload = useCallback(async (file: File, isEdit: boolean = false) => {
    if (!file.type.startsWith('image/')) {
      toast({ title: 'Erreur', description: 'Veuillez sélectionner une image valide (JPG, PNG, WEBP)', variant: 'destructive' });
      return;
    }

    setUploadingPhoto(true);
    const applyPhoto = (photoData: string, mime: string) => {
      if (isEdit) {
        editPhotoActionRef.current = 'replaced';
        setSelectedSpecies(prev => prev ? {
          ...prev,
          photo_data: photoData,
          photo_url: undefined,
          photo_mime: mime,
          photo_name: file.name,
          has_photo: true,
        } : null);
      } else {
        setNewSpecies(prev => ({
          ...prev,
          photo_data: photoData,
          photo_url: undefined,
          photo_mime: mime,
          photo_name: file.name,
          has_photo: true,
        }));
      }
      setUploadingPhoto(false);
    };

    const reader = new FileReader();
    reader.onerror = () => {
      setUploadingPhoto(false);
      toast({ title: 'Erreur', description: "Impossible de lire le fichier image sélectionné.", variant: 'destructive' });
    };
    reader.onload = (e) => {
      const rawDataUrl = e.target?.result as string;
      if (!rawDataUrl) {
        setUploadingPhoto(false);
        return;
      }
      if (file.size <= 150 * 1024) {
        applyPhoto(rawDataUrl, file.type);
        return;
      }

      const img = new window.Image();
      img.onload = () => {
        const maxDim = 800;
        const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          applyPhoto(rawDataUrl, file.type);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', 0.8);
        applyPhoto(
          compressed.length < rawDataUrl.length ? compressed : rawDataUrl,
          compressed.length < rawDataUrl.length ? 'image/jpeg' : file.type
        );
      };
      img.onerror = () => applyPhoto(rawDataUrl, file.type);
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  }, [toast]);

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
    <main className="page-frame-container bg-gray-50">
  <div className="page-frame-inner container mx-auto px-3 sm:px-6 py-2 space-y-6">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Espèces Fauniques</h1>
            <p className="text-xs sm:text-sm text-gray-600 mt-1 sm:mt-2">Gestion complète des espèces de chasse (petite chasse, grande chasse, gibier d'eau, etc.)</p>
          </div>
          <Button onClick={() => setNewSpeciesOpen(true)} className="bg-black hover:bg-gray-800 text-white w-full sm:w-auto">
            <Plus className="h-4 w-4 mr-2" /> Nouvelle Espèce
          </Button>
        </div>

        <Card className="shadow-md border-0">
          <CardContent className="p-0">
            {(list.length === 0 && loading) ? (
              <div className="text-center py-12">
                <Loader2 className="h-8 w-8 animate-spin mx-auto mb-4 text-blue-600" />
                <p className="text-gray-600">Chargement des espèces...</p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="bg-gray-100">
                    <tr>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700">Photo</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700">Nom</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700">Nom Scientifique</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700">Groupe</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700">Statut Protection</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 hidden md:table-cell">Quota</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 hidden lg:table-cell">CITES</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 hidden sm:table-cell">Chassable</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700 hidden lg:table-cell">Taxable</th>
                      <th className="p-2 sm:p-3 text-left font-semibold text-gray-700">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginationData.paginatedList.map((sp, idx) => renderSpeciesRow(sp, idx))}
                  </tbody>
                </table>
                {list.length > 0 && (
                  <div className="p-4 flex justify-between items-center text-sm bg-gray-50 border-t">
                    <div className="text-muted-foreground">
                      Affichage de {paginationData.startIndex + 1} à {paginationData.endIndex} sur {list.length} espèces
                    </div>
                    <div className="flex space-x-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                        disabled={currentPage === 1}
                      >
                        Précédent
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setCurrentPage(currentPage + 1)}
                        disabled={currentPage >= paginationData.totalPages}
                      >
                        Suivant
                      </Button>
                    </div>
                  </div>
                )}
                {loading && list.length > 0 && (
                  <div className="p-2 text-xs text-muted-foreground text-right">
                    Mise à jour des données...
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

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
        <Dialog open={newSpeciesOpen} onOpenChange={setNewSpeciesOpen}>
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
                    <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                      <img src={newSpecies.photo_data} alt="Aperçu" className="w-14 h-14 object-contain rounded-lg border bg-white p-0.5 shrink-0" />
                      <Button type="button" size="sm" variant="outline" className="shrink-0 h-8 text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700" onClick={() => {
                        if (newFileInputRef.current) newFileInputRef.current.value = '';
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
        <Dialog open={editSpeciesOpen} onOpenChange={setEditSpeciesOpen}>
          <DialogContent className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] sm:max-w-xl max-h-[90dvh] overflow-y-auto rounded-2xl p-4 sm:p-6 gap-0">
            <DialogHeader className="border-b pb-3 text-left pr-8">
              <DialogTitle className="text-base sm:text-lg font-semibold">Modifier l'Espèce</DialogTitle>
            </DialogHeader>
            {selectedSpecies && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 py-4">
                <div className="space-y-1.5">
                  <Label className="text-xs sm:text-sm font-medium">Nom *</Label>
                  <Input
                    value={selectedSpecies.nom}
                    onChange={(e) => setSelectedSpecies(prev => prev ? ({ ...prev, nom: e.target.value }) : null)}
                    className="h-9 sm:h-10"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs sm:text-sm font-medium">Nom Scientifique</Label>
                  <Input
                    value={selectedSpecies.nom_scientifique || ''}
                    onChange={(e) => setSelectedSpecies(prev => prev ? ({ ...prev, nom_scientifique: e.target.value }) : null)}
                    className="h-9 sm:h-10"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs sm:text-sm font-medium">Groupe</Label>
                  <Select value={selectedSpecies.groupe} onValueChange={(v: any) => setSelectedSpecies(prev => prev ? ({ ...prev, groupe: v }) : null)}>
                    <SelectTrigger className="h-9 sm:h-10">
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
                  <Label className="text-xs sm:text-sm font-medium">Statut de Protection</Label>
                  <Select value={selectedSpecies.statut_protection} onValueChange={(v: any) => setSelectedSpecies(prev => prev ? ({ ...prev, statut_protection: v }) : null)}>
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
                    value={selectedSpecies.quota ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedSpecies(prev => prev ? ({ ...prev, quota: val === '' ? null : Number(val) }) : null);
                    }}
                    placeholder="Laisser vide pour aucun quota"
                    className="h-9 sm:h-10"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs sm:text-sm font-medium">CITES Annexe</Label>
                  <Select value={selectedSpecies.cites_annexe || 'Non CITES'} onValueChange={(v: any) => setSelectedSpecies(prev => prev ? ({ ...prev, cites_annexe: v }) : null)}>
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
                      ref={editFileInputRef}
                      type="file"
                      accept="image/*"
                      className="flex-1 bg-white text-xs sm:text-sm h-9 file:mr-2.5 file:text-xs"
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
                      <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                        <img
                          src={selectedSpecies.photo_data || selectedSpecies.photo_url}
                          alt="Aperçu"
                          className="w-14 h-14 object-contain rounded-lg border bg-white p-0.5 shrink-0"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="shrink-0 h-8 text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700"
                          onClick={() => {
                            editPhotoActionRef.current = 'removed';
                            if (editFileInputRef.current) editFileInputRef.current.value = '';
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
                  <div className="flex items-center space-x-2.5 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2">
                    <Switch
                      checked={selectedSpecies.chassable}
                      onCheckedChange={(v) => setSelectedSpecies(prev => prev ? ({
                        ...prev,
                        chassable: v,
                        taxable: v ? prev.taxable : false,
                      }) : null)}
                    />
                    <Label className="text-xs sm:text-sm font-normal cursor-pointer">Chassable</Label>
                  </div>
                  <div className="flex items-center space-x-2.5 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2">
                    <Switch
                      checked={!!selectedSpecies.taxable && !!selectedSpecies.chassable}
                      disabled={!selectedSpecies.chassable}
                      onCheckedChange={(v) => setSelectedSpecies(prev => prev ? ({
                        ...prev,
                        taxable: prev.chassable ? v : false,
                      }) : null)}
                    />
                    <Label className="text-xs sm:text-sm font-normal leading-tight cursor-pointer">Taxable (Taxes d'Abattage)</Label>
                  </div>
                </div>
              </div>
            )}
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
      </div>
    </main>
  );
};

export default React.memo(EspecesFauniques);
