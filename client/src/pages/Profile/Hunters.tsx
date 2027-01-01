import HunterCarnetModal from "@/components/hunters/HunterCarnetModal";
import HunterDetails from "@/components/hunters/HunterDetails";
import HunterForm from "@/components/hunters/HunterForm";
import { ToCompleteBadge, isHunterProfileIncomplete } from "@/components/hunters/ToCompleteBadge";
import HuntersPrelevementsModal from "@/components/hunters/HuntersPrelevementsModal";
import HuntersRegionSyntheseContent, {
  getHunterRegistrationDepartement,
  getHunterRegistrationRegion,
  normalizeHunterGeoKey,
} from "@/components/hunters/HuntersRegionSyntheseContent";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useToast } from "@/hooks/use-toast";
import { useHunters, useNationalHunters, useSectorHuntersCreatedByMe } from "@/lib/hooks/useHunters";
import { apiRequest } from "@/lib/queryClient";
import { exportArrayToCsv } from "@/utils/export";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  BookOpen,
  MoreHorizontal,
  Printer,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Table2,
  Trash2,
  User,
  UserPlus,
  X
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { authenticatedFetch } from "@/lib/authenticatedFetch";

export default function Hunters() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { showExportCsv, canExportCsv, guardExportCsv, canPrint, guardPrint } = useActionPolicy("hunters");
  const [searchTerm, setSearchTerm] = useState("");
  const [serverResults, setServerResults] = useState<any[] | null>(null);
  const [serverSearching, setServerSearching] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedHunterId, setSelectedHunterId] = useState<number | null>(null);
  const [hunterToDelete, setHunterToDelete] = useState<number | null>(null);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [carnetHunterId, setCarnetHunterId] = useState<number | null>(null);
  const [carnetHunterName, setCarnetHunterName] = useState<string>("");
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [regionFilter, setRegionFilter] = useState<string>("all");
  const [departementFilter, setDepartementFilter] = useState<string>("all");
  const [showPrelevementsModal, setShowPrelevementsModal] = useState(false);
  const [showSyntheseModal, setShowSyntheseModal] = useState(false);

  const normalizedUserRole = String(user?.role || "").trim().toLowerCase().replace(/[_\s]+/g, "-");
  const isAdminOrSuper =
    Boolean((user as any)?.isSuperAdmin) ||
    normalizedUserRole === "admin" ||
    normalizedUserRole === "super-admin" ||
    normalizedUserRole === "superadmin";
  const isOperationalAgent = Boolean(user) && !isAdminOrSuper;

  // Compteur total des prélèvements pour la pastille informative sur le bouton Prélèvements
  const { data: prelevementsSummary, refetch: refetchPrelevementsSummary } = useQuery<{
    totalRecords: number;
    totalPieces: number;
  }>({
    queryKey: ["/api/hunting-activities/admin/prelevements", "summary-count", user?.id],
    enabled: Boolean(user?.id),
    staleTime: 30_000,
    queryFn: async () => {
      const res = await authenticatedFetch("/api/hunting-activities/admin/prelevements/summary-count");
      if (!res.ok) return { totalRecords: 0, totalPieces: 0 };
      const json = await res.json();
      return {
        totalRecords: Number(json?.totalRecords) || 0,
        totalPieces: Number(json?.totalPieces) || 0,
      };
    },
  });

  // Rafraîchir automatiquement le compteur dès qu'un nouveau prélèvement arrive en temps réel
  useEffect(() => {
    const onCarnetUpdated = () => {
      void refetchPrelevementsSummary();
    };
    window.addEventListener("carnet-socket-updated", onCarnetUpdated);
    return () => {
      window.removeEventListener("carnet-socket-updated", onCarnetUpdated);
    };
  }, [refetchPrelevementsSummary]);

  useEffect(() => {
    if (!showPrelevementsModal) {
      void refetchPrelevementsSummary();
    }
  }, [showPrelevementsModal, refetchPrelevementsSummary]);
  const [activeTab, setActiveTab] = useState<"registered" | "all">(() => {
    const role = typeof window !== 'undefined' ? String(localStorage.getItem('userRole') || '').toLowerCase() : '';
    return role === 'admin' || role === 'super-admin' || role === 'superadmin' ? 'all' : 'registered';
  });

  // Synchroniser l'onglet actif avec le rôle de l'utilisateur
  useEffect(() => {
    if (!user) return;
    setActiveTab(isAdminOrSuper ? "all" : "registered");
  }, [user, isAdminOrSuper]);

  // Chasseurs enregistrés par l'agent connecté (?createdByMe=true)
  const { mySectorHunters, isLoading: isLoadingRegistered, error: errorRegistered } = useSectorHuntersCreatedByMe();
  // Liste nationale complète (pour l'onglet Liste Nationale et la vue Admin/SuperAdmin)
  const { nationalHunters, nationalLoading, nationalError } = useNationalHunters();
  // Compatibilité cache existant
  const { allHunters } = useHunters();

  // Déterminer quels chasseurs afficher selon l'onglet actif
  const hunters = activeTab === "all" ? (nationalHunters?.length ? nationalHunters : allHunters) : mySectorHunters;
  const isLoading = activeTab === "all" ? nationalLoading : isLoadingRegistered;
  const error = activeTab === "all" ? nationalError : errorRegistered;

  // Mutation pour supprimer un chasseur
  const deleteHunterMutation = useMutation({
    mutationFn: async (hunterId: number) => {
      console.log(`ðŸš« Tentative de suppression du chasseur ${hunterId}`);

      // Vérifier si l'utilisateur est admin pour forcer la suppression
      const isAdmin = localStorage.getItem('userRole') === 'admin';
      console.log(`ðŸ”‘ Suppression par admin? ${isAdmin}`);

      try {
        // Si c'est un administrateur, ajouter force=true dans l'URL
        const url = isAdmin
          ? `/api/hunters/${hunterId}?force=true`
          : `/api/hunters/${hunterId}`;

        console.log(`ðŸ”- URL d'appel: ${url}`);

        const response = await apiRequest({
          url: url,
          method: "DELETE",
        });
        console.log(`✅ Réponse de suppression:`, response);
        return response;
      } catch (error) {
        console.error(`âŒ Erreur lors de la suppression du chasseur ${hunterId}:`, error);
        throw error;
      }
    },
    onSuccess: (_data, hunterId) => {
      console.log("✅ Suppression réussie:", hunterId);
      // Certaines libs de modals (Radix) appliquent un scroll-lock / pointer-events sur le body.
      // En cas de mauvaise restauration, l'app paraît "bloquée" (menu + navigation non cliquables).
      // On force ici une restauration après fermeture.
      try {
        document.body.style.pointerEvents = '';
        document.body.style.overflow = '';
        document.documentElement.style.overflow = '';
        document.body.removeAttribute('data-scroll-locked');
        document.documentElement.removeAttribute('data-scroll-locked');
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
      toast({
        title: "Chasseur supprimé",
        description: "Le chasseur a été supprimé avec succès.",
      });
      setIsDeleteDialogOpen(false);
      // Nettoyage de la sélection et rafraîchissement des listes
      setHunterToDelete(null);
      // Si le chasseur supprimé était affiché dans un modal, fermer pour éviter une page en erreur
      if (selectedHunterId === hunterId) {
        setSelectedHunterId(null);
      }
      if (carnetHunterId === hunterId) {
        setCarnetHunterId(null);
        setCarnetHunterName("");
      }
      queryClient.invalidateQueries({ queryKey: ["/api/hunters"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters/all"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters/region", user?.region] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters/zone", user?.zone] });
    },
    onError: (error: any) => {
      console.error("âŒ Erreur lors de la suppression du chasseur:", error);
      try {
        document.body.style.pointerEvents = '';
        document.body.style.overflow = '';
        document.documentElement.style.overflow = '';
        document.body.removeAttribute('data-scroll-locked');
        document.documentElement.removeAttribute('data-scroll-locked');
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
      const errorMessage = (error && (error.response?.data?.message || error.message)) || "Une erreur est survenue lors de la suppression.";
      toast({
        title: "Erreur de suppression",
        description: errorMessage,
        variant: "destructive",
      });
      setIsDeleteDialogOpen(false);
      // Nettoyer la sélection pour réactiver les interactions
      setHunterToDelete(null);
    },
  });

  // Mutation pour activer le profil d'un chasseur
  const activateHunterMutation = useMutation({
    mutationFn: async (hunterId: number) => {
      return apiRequest({
        url: `/api/hunters/${hunterId}/activate`,
        method: "PUT",
      });
    },
    onSuccess: () => {
      toast({
        title: "Profil Activé",
        description: "Le profil du chasseur a été activé avec succès.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters/all"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters/region", user?.region] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters/zone", user?.zone] });
    },
    onError: (error: any) => {
      const errorMessage = (error && (error.response?.data?.message || error.message)) || "Une erreur est survenue lors de l'activation du profil.";
      toast({
        title: "Erreur d'activation",
        description: errorMessage,
        variant: "destructive",
      });
    },
  });

  // Mutation pour suspendre le profil d'un chasseur
  const suspendHunterMutation = useMutation({
    mutationFn: async (hunterId: number) => {
      return apiRequest({
        url: `/api/hunters/${hunterId}/suspend`,
        method: "PUT",
      });
    },
    onSuccess: () => {
      toast({
        title: "Profil Suspendu",
        description: "Le profil du chasseur a été suspendu avec succès.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters/all"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters/region", user?.region] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunters/zone", user?.zone] });
    },
    onError: (error: any) => {
      const errorMessage = (error && (error.response?.data?.message || error.message)) || "Une erreur est survenue lors de la suspension du profil.";
      toast({
        title: "Erreur de suspension",
        description: errorMessage,
        variant: "destructive",
      });
    },
  });

  // Déclencher une recherche serveur (incluant N° permis) quand l'utilisateur saisit un terme
  useEffect(() => {
    let timer: any;
    const q = (searchTerm || "").trim();
    if (q.length >= 2) {
      setServerSearching(true);
      timer = setTimeout(async () => {
        try {
          const res = await apiRequest<any[]>({ url: `/api/hunters/search?q=${encodeURIComponent(q)}`, method: 'GET' });
          const arr = Array.isArray(res) ? (res as any) : (res as any)?.data || [];
          setServerResults(arr);
        } catch (e) {
          console.error('[Hunters] search error:', e);
          setServerResults([]);
        } finally {
          setServerSearching(false);
        }
      }, 350); // debounce
    } else {
      setServerResults(null);
    }
    return () => timer && clearTimeout(timer);
  }, [searchTerm]);

  const baseList = hunters || [];

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    baseList.forEach((h: any) => {
      if (h?.category && String(h.category).trim()) set.add(String(h.category).trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "fr"));
  }, [baseList]);

  // Régions classées par nombre de chasseurs enregistrés (décroissant)
  const availableRegistrationRegions = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    baseList.forEach((h: any) => {
      const reg = getHunterRegistrationRegion(h);
      if (!reg) return;
      const key = normalizeHunterGeoKey(reg);
      const prev = map.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        map.set(key, { label: reg, count: 1 });
      }
    });
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label, "fr")
    );
  }, [baseList]);

  // Départements d'enregistrement filtrés par la région d'enregistrement sélectionnée
  const availableRegistrationDepartements = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    const targetRegKey = regionFilter !== "all" ? normalizeHunterGeoKey(regionFilter) : "";
    baseList.forEach((h: any) => {
      if (targetRegKey && normalizeHunterGeoKey(getHunterRegistrationRegion(h)) !== targetRegKey) {
        return;
      }
      const d = getHunterRegistrationDepartement(h);
      if (!d) return;
      const key = normalizeHunterGeoKey(d);
      const prev = map.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        map.set(key, { label: d, count: 1 });
      }
    });
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label, "fr")
    );
  }, [baseList, regionFilter]);

  const activeFiltersCount =
    (categoryFilter !== "all" ? 1 : 0) +
    (statusFilter !== "all" ? 1 : 0) +
    (regionFilter !== "all" ? 1 : 0) +
    (departementFilter !== "all" ? 1 : 0);

  const applyAttributeFilters = (list: any[]) =>
    list.filter((hunter: any) => {
      if (categoryFilter !== "all") {
        if (String(hunter.category || "").trim().toLowerCase() !== categoryFilter.toLowerCase()) return false;
      }
      if (statusFilter === "active" && !hunter.isActive) return false;
      if (statusFilter === "inactive" && hunter.isActive) return false;
      if (regionFilter !== "all") {
        if (normalizeHunterGeoKey(getHunterRegistrationRegion(hunter)) !== normalizeHunterGeoKey(regionFilter)) return false;
      }
      if (departementFilter !== "all") {
        if (normalizeHunterGeoKey(getHunterRegistrationDepartement(hunter)) !== normalizeHunterGeoKey(departementFilter)) return false;
      }
      return true;
    });

  const clientFiltered = baseList.filter((hunter) => {
    const searchLower = (searchTerm || "").toLowerCase();
    const lastName = (hunter.lastName || "").toLowerCase();
    const firstName = (hunter.firstName || "").toLowerCase();
    const idNumber = (hunter.idNumber || "").toLowerCase();
    const phone = (hunter.phone || "").toString().toLowerCase();
    return (
      lastName.includes(searchLower) ||
      firstName.includes(searchLower) ||
      idNumber.includes(searchLower) ||
      phone.includes(searchLower)
    );
  });

  // Sur l'onglet "Chasseurs enregistrés", restreindre la recherche serveur aux chasseurs de cet onglet
  const scopedServerResults = useMemo(() => {
    if (serverResults === null) return null;
    if (activeTab !== "registered") return serverResults;
    const allowedIds = new Set(baseList.map((h: any) => Number(h?.id)));
    return serverResults.filter((h: any) => allowedIds.has(Number(h?.id)));
  }, [serverResults, activeTab, baseList]);

  const filteredHunters = applyAttributeFilters(
    scopedServerResults !== null ? scopedServerResults : clientFiltered
  );

  const huntersTableWindow = useVirtualTableWindow(filteredHunters, {
    rowHeight: 54,
    viewportHeight: 540,
    overscan: 12,
    threshold: 40,
    resetKey: `${searchTerm}|${activeTab}|${categoryFilter}|${statusFilter}|${regionFilter}|${departementFilter}`,
  });

  const handleSearch = () => {
    // Client-side filtering is already happening with the state change
    // This function is if we decide to add server-side search in the future
  };

  const handlePrint = () => {
    if (!canPrint) {
      guardPrint(() => {});
      return;
    }
    // Ajouter une feuille de style temporaire pour l'impression qui cache tout sauf le tableau
    const style = document.createElement('style');
    style.id = 'print-style-hunters';
    style.innerHTML = `
      @media print {
        @page { margin: 16mm 12mm; }
        body * {
          visibility: hidden;
        }
        #print-header-hunters, #print-header-hunters * { visibility: visible; }
        #hunters-table, #hunters-table * {
          visibility: visible;
        }
        .print\\:hidden {
          display: none !important;
        }
        #hunters-table {
          position: absolute;
          left: 0;
          top: 0;
          width: 100%;
        }
        table { width: 100%; table-layout: auto; }
        th, td { white-space: normal !important; word-break: break-word; }
        /* Eviter les coupures de lignes sur plusieurs pages */
        thead { display: table-header-group; }
        tfoot { display: table-footer-group; }
        tr, th, td { page-break-inside: avoid; break-inside: avoid; }
        .avoid-break { page-break-inside: avoid; break-inside: avoid; }
        /* Pied de page pagination */
        #print-footer-hunters { position: fixed; bottom: 6mm; left: 12mm; right: 12mm; font-size: 11px; color: #6b7280; text-align: right; visibility: visible; }
        #print-footer-hunters .page-number::after { content: "Page " counter(page) " / " counter(pages); }
        .hidden {
          display: table-cell !important;
        }
      }
    `;
    document.head.appendChild(style);

    // En-tête d'impression (titre + date)
    const header = document.createElement('div');
    header.id = 'print-header-hunters';
    header.style.marginBottom = '12px';
    header.style.paddingBottom = '8px';
    header.style.borderBottom = '1px solid #e5e7eb';
    header.innerHTML = `
      <div style="font-family: ui-sans-serif, system-ui;">
        <div style="font-size: 18px; font-weight: 700;">Gestion des Chasseurs</div>
        <div style="font-size: 12px; color: #6b7280;">Imprimé le ${new Date().toLocaleString('fr-FR')}</div>
      </div>
    `;
    const tableWrapper = document.getElementById('hunters-table')?.parentElement;
    if (tableWrapper && tableWrapper.parentElement) {
      tableWrapper.parentElement.insertBefore(header, tableWrapper);
    } else {
      document.body.insertBefore(header, document.body.firstChild);
    }

    // Pied de page pagination
    const footer = document.createElement('div');
    footer.id = 'print-footer-hunters';
    footer.innerHTML = `<span class="page-number"></span>`;
    document.body.appendChild(footer);

    // Imprimer et nettoyer
    window.print();

    // Supprimer la feuille de style temporaire après l'impression
    setTimeout(() => {
      const printStyle = document.getElementById('print-style-hunters');
      if (printStyle) printStyle.remove();
      const hdr = document.getElementById('print-header-hunters');
      if (hdr && hdr.parentElement) hdr.parentElement.removeChild(hdr);
      const ftr = document.getElementById('print-footer-hunters');
      if (ftr && ftr.parentElement) ftr.parentElement.removeChild(ftr);
    }, 1000);
  };

  const handleExportCsv = () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    const header = [
      "Nom",
      "Prénom",
      "N° Pièce",
      "Téléphone",
      "Catégorie",
      "Région d'enregistrement",
      "Région de domicile",
      "Département",
    ];
    const rows = (filteredHunters || []).map((h: any) => [
      h.lastName || "",
      h.firstName || "",
      h.idNumber || "",
      h.phone || "",
      h.category || "",
      getHunterRegistrationRegion(h) || "",
      h.region || "",
      getHunterRegistrationDepartement(h) || h.departement || h.zone || "",
    ]);
    exportArrayToCsv(`chasseurs_${activeTab}.csv`, header, rows);
  };

  const viewHunterDetails = (hunterId: number) => {
    setSelectedHunterId(hunterId);
  };

  const handleDeleteHunter = (hunterId: number) => {
    setHunterToDelete(hunterId);
    setIsDeleteDialogOpen(true);
  };

  const confirmDeleteHunter = () => {
    if (hunterToDelete) {
      deleteHunterMutation.mutate(hunterToDelete);
    }
  };

  // Gérer l'ouverture/fermeture du dialog pour nettoyer l'état et réinitialiser la mutation
  const handleDeleteDialogChange = (open: boolean) => {
    setIsDeleteDialogOpen(open);
    if (!open) {
      setHunterToDelete(null);
      try {
        document.body.style.pointerEvents = '';
        document.body.style.overflow = '';
        document.documentElement.style.overflow = '';
        document.body.removeAttribute('data-scroll-locked');
        document.documentElement.removeAttribute('data-scroll-locked');
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
      // Réinitialiser l'état de la mutation pour éviter les boutons bloqués
      deleteHunterMutation.reset();
    }
  };

  return (
    <div className="scodi-table-page">
        <div className="shrink-0 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
          {/* Scope badge + results count */}
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-800">
              {activeTab === 'all'
                ? 'Portée : Nationale'
                : 'Portée : Chasseurs enregistrés'}
            </span>
            <span className="text-xs text-gray-600">• Résultats : {filteredHunters?.length ?? 0}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
            {isAdminOrSuper && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowSyntheseModal(true)}
                className="flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <BarChart3 className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>Synthèse</span>
              </Button>
            )}
            <Button
              onClick={() => setShowAddForm(true)}
              className="flex items-center gap-2 flex-1 sm:flex-initial whitespace-nowrap shrink-0"
            >
              <UserPlus className="h-4 w-4 shrink-0" />
              <span>Ajouter un Chasseur</span>
            </Button>
          </div>
        </div>

        {/* Tabs moved below the search/tools toolbar */}

        {/* Search and actions toolbar */}
        <div className="shrink-0 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 bg-white p-3 rounded-lg border border-slate-200/80 shadow-2xs print:hidden">
          <div className="relative w-full sm:max-w-md">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
            <Input
              type="search"
              name="hunters-search-filter"
              autoComplete="off"
              data-lpignore="true"
              data-form-type="other"
              placeholder="Rechercher (N° pièce, nom, téléphone, N° permis)"
              className="pl-10 pr-10 bg-white h-9 text-sm border-gray-300"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm("")}
                className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 focus:outline-none"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            {serverSearching && (
              <span className="absolute right-10 top-1/2 -translate-y-1/2 text-xs text-gray-500">Recherche...</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2 justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="flex items-center gap-1.5 text-xs border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold whitespace-nowrap shrink-0"
              onClick={() => setShowPrelevementsModal(true)}
            >
              <Table2 className="h-3.5 w-3.5 shrink-0" />
              <span>Prélèvements</span>
              {typeof prelevementsSummary?.totalRecords === "number" && (
                <span
                  title={`${prelevementsSummary.totalRecords} prélèvement(s) au total`}
                  className="ml-0.5 inline-flex items-center justify-center rounded-full bg-black text-white border border-red-500 text-[10px] font-bold h-5 min-w-[20px] px-1.5 leading-none tabular-nums shadow-2xs shrink-0"
                >
                  {prelevementsSummary.totalRecords}
                </span>
              )}
            </Button>
            <Button
              type="button"
              variant={showFiltersPanel || activeFiltersCount > 0 ? "default" : "outline"}
              size="sm"
              className={`flex items-center gap-1.5 text-xs whitespace-nowrap shrink-0 ${
                showFiltersPanel || activeFiltersCount > 0
                  ? "bg-slate-900 hover:bg-slate-800 text-white"
                  : ""
              }`}
              onClick={() => setShowFiltersPanel((prev) => !prev)}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              Filtres
              {activeFiltersCount > 0 && (
                <span className="ml-0.5 inline-flex items-center justify-center rounded-full bg-white text-slate-900 text-[10px] font-bold h-4 min-w-[16px] px-1">
                  {activeFiltersCount}
                </span>
              )}
            </Button>
            {showExportCsv && (
              <Button
                variant="outline"
                size="sm"
                className="flex items-center gap-1 text-xs whitespace-nowrap shrink-0"
                disabled={!canExportCsv}
                title={!canExportCsv ? "Export désactivé par l'administrateur" : undefined}
                onClick={handleExportCsv}
              >
                Exporter
              </Button>
            )}
          </div>
        </div>

        {/* Panneau de filtres dynamiques */}
        {showFiltersPanel && (
          <div className="shrink-0 rounded-lg border border-slate-200 bg-slate-50/90 p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end print:hidden">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600 uppercase">Catégorie</label>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="h-9 text-xs bg-white">
                  <SelectValue placeholder="Toutes catégories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Toutes catégories</SelectItem>
                  {availableCategories.map((cat) => (
                    <SelectItem key={cat} value={cat} className="capitalize">
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600 uppercase">Statut compte</label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 text-xs bg-white">
                  <SelectValue placeholder="Tous statuts" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous statuts</SelectItem>
                  <SelectItem value="active">Actif</SelectItem>
                  <SelectItem value="inactive">Inactif / Suspendu</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600 uppercase">Région (Enregistrement)</label>
              <Select
                value={regionFilter}
                onValueChange={(v) => {
                  setRegionFilter(v);
                  setDepartementFilter("all");
                }}
              >
                <SelectTrigger className="h-9 text-xs bg-white">
                  <SelectValue placeholder="Toutes régions" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Toutes régions</SelectItem>
                  {availableRegistrationRegions.map((reg) => (
                    <SelectItem key={reg.label} value={reg.label}>
                      {reg.label} ({reg.count})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600 uppercase">Département (Enregistrement)</label>
              <Select value={departementFilter} onValueChange={setDepartementFilter}>
                <SelectTrigger className="h-9 text-xs bg-white">
                  <SelectValue placeholder="Tous départements" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous départements</SelectItem>
                  {availableRegistrationDepartements.map((dept) => (
                    <SelectItem key={dept.label} value={dept.label}>
                      {dept.label} ({dept.count})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 w-full sm:w-auto text-xs gap-1.5 bg-white whitespace-nowrap"
                disabled={activeFiltersCount === 0}
                onClick={() => {
                  setCategoryFilter("all");
                  setStatusFilter("all");
                  setRegionFilter("all");
                  setDepartementFilter("all");
                }}
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                Réinitialiser
              </Button>
            </div>
          </div>
        )}

        {/* Onglets unifiés pour tous les agents opérationnels (hors Admin / SuperAdmin) */}
        {isOperationalAgent ? (
          <Tabs
            value={activeTab}
            className="shrink-0 w-full"
            onValueChange={(val) => {
              setActiveTab(val === "all" ? "all" : "registered");
              setRegionFilter("all");
              setDepartementFilter("all");
            }}
          >
            <TabsList className="grid w-full grid-cols-1 sm:grid-cols-2 h-auto gap-1">
              <TabsTrigger value="registered">Chasseurs enregistrés</TabsTrigger>
              <TabsTrigger value="all">Liste Nationale des Chasseurs</TabsTrigger>
            </TabsList>
          </Tabs>
        ) : null}



        <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 shadow-2xs">
          {isLoading ? (
            <div className="flex-1 flex items-center justify-center p-8 text-center">Chargement des chasseurs...</div>
          ) : error ? (
            <div className="flex-1 flex items-center justify-center p-8 text-center text-red-500">
              Erreur : impossible de charger la liste des chasseurs. Veuillez réessayer.
            </div>
          ) : filteredHunters && filteredHunters.length > 0 ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden rounded-lg print:overflow-visible">
              <div
                ref={huntersTableWindow.scrollRef}
                onScroll={huntersTableWindow.onScroll}
                className="scodi-table-scroll print:max-h-none print:overflow-visible"
              >
              <table className="w-full min-w-[760px] table-fixed" id="hunters-table">
                <colgroup>
                  <col className="w-[24%]" />
                  <col className="w-[14%]" />
                  <col className="w-[13%] hidden sm:table-column" />
                  <col className="w-[19%] hidden sm:table-column" />
                  <col className="w-[11%] hidden sm:table-column" />
                  <col className="w-[12%]" />
                  <col className="w-[70px]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-gray-50 shadow-[0_1px_0_0_rgba(229,231,235,1)]">
                  <tr className="border-b border-gray-200">
                    <th className="p-3 text-left text-xs font-medium text-gray-500 truncate">NOM COMPLET</th>
                    <th className="p-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Téléphone</th>
                    <th className="hidden sm:table-cell p-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Catégorie</th>
                    <th className="hidden sm:table-cell p-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Enregistré par</th>
                    <th className="hidden sm:table-cell p-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Statut Compte</th>
                    <th className="p-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Carnet de chasse</th>
                    <th className="p-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Actions</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {huntersTableWindow.topSpacerHeight > 0 && (
                    <tr aria-hidden="true" className="border-0">
                      <td colSpan={7} style={{ height: huntersTableWindow.topSpacerHeight, padding: 0, border: 0 }} />
                    </tr>
                  )}
                  {huntersTableWindow.visibleItems.map((hunter) => (
                    <tr key={hunter.id} className="h-[54px] hover:bg-gray-50">
                      <td className="p-2.5 text-sm text-gray-700">
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar className="h-7 w-7 sm:h-8 sm:w-8 shrink-0">
                            <AvatarFallback className="bg-amber-100 text-amber-600">
                              <User className="h-4 w-4" />
                            </AvatarFallback>
                          </Avatar>
                          <span className="text-sm truncate" title={`${hunter.firstName} ${hunter.lastName}`}>
                            {hunter.firstName} {hunter.lastName}
                          </span>
                        </div>
                      </td>
                      <td className="p-2.5 text-sm text-gray-700 truncate">{hunter.phone}</td>
                      <td className="hidden sm:table-cell p-2.5 text-sm text-gray-700 capitalize truncate">{hunter.category}</td>
                      <td className="hidden sm:table-cell p-3 text-sm text-gray-700">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate">{(hunter as any).registeredBy || '-'}</span>
                          <span className="text-xs text-gray-500 text-right whitespace-nowrap">
                            {hunter.createdAt ? new Date(hunter.createdAt).toLocaleDateString('fr-FR') : ''}
                          </span>
                        </div>
                      </td>
                      <td className="hidden sm:table-cell p-3 text-sm">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {hunter.isActive ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-800">
                              Actif
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-red-100 text-red-800">
                              Inactif
                            </span>
                          )}
                          {isHunterProfileIncomplete(hunter) && <ToCompleteBadge compact />}
                        </div>
                      </td>
                      <td className="p-3 text-sm">
                        <Button
                          variant="outline"
                          size="sm"
                          className="flex items-center gap-2 h-8 px-2 text-xs"
                          onClick={() => {
                            setCarnetHunterId(hunter.id);
                            setCarnetHunterName(`${hunter.firstName} ${hunter.lastName}`);
                          }}
                        >
                          <BookOpen className="h-4 w-4" />
                          Carnet
                        </Button>
                      </td>
                      <td className="p-3">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => viewHunterDetails(hunter.id)}>
                              Voir les détails
                            </DropdownMenuItem>
                            {user?.role === 'admin' && (
                              <>
                                {!hunter.isActive && (
                                  <DropdownMenuItem
                                    onClick={() => activateHunterMutation.mutate(hunter.id)}
                                    disabled={activateHunterMutation.isPending}
                                  >
                                    {activateHunterMutation.isPending && activateHunterMutation.variables === hunter.id ? 'Activation...' : 'Activer le Profil'}
                                  </DropdownMenuItem>
                                )}
                                {hunter.isActive && (
                                  <DropdownMenuItem
                                    onClick={() => suspendHunterMutation.mutate(hunter.id)}
                                    disabled={suspendHunterMutation.isPending}
                                  >
                                    {suspendHunterMutation.isPending && suspendHunterMutation.variables === hunter.id ? 'Suspension...' : 'Suspendre le Profil'}
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onClick={() => handleDeleteHunter(hunter.id)}
                                  className="text-red-600 hover:!text-red-700"
                                  disabled={deleteHunterMutation.isPending}
                                >
                                  {deleteHunterMutation.isPending && deleteHunterMutation.variables === hunter.id ? 'Suppression...' : 'Supprimer le chasseur'}
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  ))}
                  {huntersTableWindow.bottomSpacerHeight > 0 && (
                    <tr aria-hidden="true" className="border-0">
                      <td colSpan={7} style={{ height: huntersTableWindow.bottomSpacerHeight, padding: 0, border: 0 }} />
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
              <div className="shrink-0 px-4 py-2.5 flex flex-wrap justify-between items-center gap-2 text-xs bg-gray-50 border-t border-gray-200 text-muted-foreground">
                <span>
                  Total : <strong className="text-slate-900">{filteredHunters.length}</strong> chasseur{filteredHunters.length > 1 ? 's' : ''}
                </span>
                <span className="text-[11px] text-slate-400">Liste continue</span>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-center text-gray-500">Aucun chasseur trouvé</div>
          )}
        </div>

        {/* Add Hunter Form Modal */}
        {showAddForm && (
          <HunterForm
            open={showAddForm}
            onClose={() => setShowAddForm(false)}
          />
        )}

        {/* Hunter Details Modal */}
        {selectedHunterId && (
          <HunterDetails
            hunterId={selectedHunterId}
            open={!!selectedHunterId}
            onClose={() => setSelectedHunterId(null)}
          />
        )}

        {/* Hunter Carnet Modal */}
        {carnetHunterId && (
          <HunterCarnetModal
            hunterId={carnetHunterId}
            hunterName={carnetHunterName}
            open={!!carnetHunterId}
            onClose={() => {
              setCarnetHunterId(null);
              setCarnetHunterName("");
            }}
          />
        )}

        {/* Modale Synthèse (Admin et SuperAdmin uniquement) : enregistrements par région, domiciles et mobilité */}
        {isAdminOrSuper && (
          <Dialog open={showSyntheseModal} onOpenChange={setShowSyntheseModal}>
            <DialogContent className="w-[calc(100vw-1.5rem)] max-w-2xl max-h-[85dvh] flex flex-col overflow-hidden rounded-2xl p-5">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base">
                  <BarChart3 className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span>Synthèse des Chasseurs par Région</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Répartition des enregistrements par région, domiciles déclarés et mobilité inter-régionale (domicile différent de la région d&apos;enregistrement).
                </DialogDescription>
              </DialogHeader>

              <HuntersRegionSyntheseContent
                hunters={nationalHunters && nationalHunters.length > 0 ? nationalHunters : baseList}
                onSelectRegistrationRegion={(regLabel) => {
                  setRegionFilter(regLabel);
                  setDepartementFilter("all");
                  setShowFiltersPanel(true);
                  setShowSyntheseModal(false);
                }}
              />
            </DialogContent>
          </Dialog>
        )}

        {/* Tableau consolidé des Prélèvements (accordéon par permis + correction/suppression) */}
        <HuntersPrelevementsModal
          open={showPrelevementsModal}
          onOpenChange={setShowPrelevementsModal}
        />

        {/* Delete Confirmation Dialog */}
        <AlertDialog open={isDeleteDialogOpen} onOpenChange={handleDeleteDialogChange}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Confirmer la suppression</AlertDialogTitle>
            </AlertDialogHeader>
            <AlertDialogDescription>
              Êtes-vous sûr de vouloir supprimer ce chasseur ? Cette action ne peut pas être annulée.
              {localStorage.getItem('userRole') === 'admin' && (
                <span className="block text-red-500 mt-2">
                  En tant qu'administrateur, cette suppression sera forcée, même si le chasseur possède des permis ou un historique.
                </span>
              )}
            </AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel>Annuler</AlertDialogCancel>
              <AlertDialogAction
                onClick={confirmDeleteHunter}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                disabled={deleteHunterMutation.isPending}
              >
                {deleteHunterMutation.isPending ? (
                  <>
                    <div className="animate-spin mr-2 h-4 w-4 border-2 border-b-transparent border-white rounded-full"></div>
                    En cours...
                  </>
                ) : (
                  <>
                    <Trash2 className="mr-2 h-4 w-4" />
                    Supprimer
                  </>
                )}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
    </div>
  );
}

