import PermitDetails from "@/components/permits/PermitDetails";
import PermitForm from "@/components/permits/PermitForm";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { useToast } from "@/hooks/use-toast";
import { useHunters } from "@/lib/hooks/useHunters";
import { usePermits } from "@/lib/hooks/usePermits";
import { isPermitExpired, isPermitSuspended } from "@/lib/utils/permits";
import { exportToCsv } from "@/utils/export";
import { format } from "date-fns";
import { BookPlus, FileDown, Printer, Search, Settings2, X } from "lucide-react";
import { useDeferredValue, useState } from "react";

export default function Permits() {
  console.log('[Permits] Composant Permits chargé');
  const { toast } = useToast();
  const { user } = useAuth();
  const { showExportCsv, canExportCsv, guardExportCsv, canPrint, guardPrint } = useActionPolicy("permits");
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>("all");
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedPermitId, setSelectedPermitId] = useState<number | null>(null);
  const deferredSearchTerm = useDeferredValue(searchTerm);

  const { allPermits: permits, isLoading: permitsLoading, error: permitsError } = usePermits();
  const { allHunters, huntersLoading, error: huntersError } = useHunters();

  const isLoading = permitsLoading || huntersLoading;
  const error = permitsError || huntersError;

  // Debug logging
  console.log('Permits Debug:', {
    permits,
    permitsLoading,
    permitsError,
    allHunters,
    huntersLoading,
    huntersError,
    isLoading,
    error
  });

  // (pagination helpers moved below, after filteredPermits is defined)

  const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const filterType = searchParams?.get('filter');

  // Sécuriser la liste pour éviter les unions non désirées
  const permitsList = Array.isArray(permits) ? permits : [];
  // Helpers: effective expiry from backend or stored, and derived status
  const getEffectiveExpiry = (p: any) => (p?.computedEffectiveExpiry || p?.expiryDate || null);
  const isExpiredDerived = (p: any) => {
    const ee = getEffectiveExpiry(p);
    if (!ee) return false;
    const d = new Date(ee);
    return !isNaN(d.getTime()) && d < new Date();
  };
  // Helpers
  const getHunterById = (hunterId: number) => {
    // prefer embedded info if present
    const p = permitsList.find((pp: any) => pp.hunterId === hunterId) as any;
    if (p && (p.hunterFirstName || p.hunterLastName || p.hunterIdNumber)) {
      console.log(`[DEBUG] Données embarquées trouvées pour hunterId ${hunterId}:`, {
        hunterFirstName: p.hunterFirstName,
        hunterLastName: p.hunterLastName,
        hunterIdNumber: p.hunterIdNumber
      });
      return {
        firstName: p.hunterFirstName || '',
        lastName: p.hunterLastName || '',
        idNumber: p.hunterIdNumber || '',
        phone: p.hunterPhone || ''
      };
    }
    const h = allHunters?.find((hh: any) => hh.id === hunterId);
    if (h) {
      console.log(`[DEBUG] Données chasseur trouvées dans allHunters pour ID ${hunterId}:`, {
        firstName: h.firstName,
        lastName: h.lastName,
        idNumber: h.idNumber
      });
      return h ? { firstName: h.firstName, lastName: h.lastName, idNumber: (h as any)?.idNumber || '', phone: (h as any)?.phone || '' } : { firstName: '', lastName: '', idNumber: '', phone: '' };
    }
    console.log(`[DEBUG] Aucune donnée trouvée pour hunterId ${hunterId}`);
    return { firstName: '', lastName: '', idNumber: '', phone: '' };
  };
  const computeIssuerServiceLocation = (permit: any) => {
    const role = (permit.issuerRole || user?.type || (user?.role === 'agent' ? 'regional' : (user?.role === 'sub-agent' ? 'secteur' : user?.role)) || '').toLowerCase();
    const region = (permit.issuerRegion || user?.region || '').toString().trim();
    const zone = (permit.issuerZone || (user as any)?.zone || '').toString().trim();
    const dept = ((permit as any).issuerDepartement || (user as any)?.departement || '').toString().trim();
    if (role === 'admin') return 'Service des Eaux et Forêts DEFCCS';
    const isRegional = role.includes('region');
    const isSector = role.includes('secteur') || role.includes('sector') || role.includes('sub-agent');
    if (isRegional) {
      return region ? `IREF/${region}` : 'IREF';
    }
    if (isSector) {
      if (dept) return `Secteur/${dept}`;
      if (zone) return `Secteur/${zone}`;
      return 'Secteur/Non défini';
    }
    // Fallbacks
    if (dept) return `Secteur/${dept}`;
    if (zone) return `Secteur/${zone}`;
    return region ? `IREF/${region}` : '';
  };

  const filteredPermits = permitsList.filter((permit: any) => {
    const searchLower = searchTerm.toLowerCase();
    // Debug: vérifier la structure du permis
    if (!permit.permitNumber) {
      console.warn('[PERMITS FILTER] Permis sans permitNumber:', permit);
      return false;
    }
    const hunter = getHunterById(permit.hunterId);
    const haystacks = [
      permit.permitNumber?.toString().toLowerCase() || '',
      hunter.firstName?.toString().toLowerCase() || '',
      hunter.lastName?.toString().toLowerCase() || '',
      hunter.idNumber?.toString().toLowerCase() || '',
      hunter.phone?.toString().toLowerCase() || '',
      (permit.receiptNumber || '').toString().toLowerCase()
    ];
    const matchesSearch = !searchLower || haystacks.some(h => h.includes(searchLower));

    // Appliquer le filtre de statut (all | active | suspended)
    const matchesStatus =
      statusFilter === 'all'
        ? true
        : statusFilter === 'active'
          ? (permit.status === 'active' && !isPermitSuspended(permit))
          : (permit.status === 'suspended' || isPermitSuspended(permit));

    if (filterType === 'expired') {
      return matchesSearch && matchesStatus && (isExpiredDerived(permit) || isPermitExpired(permit));
    }

    return matchesSearch && matchesStatus;
  });

  // Debug: afficher les résultats du filtrage
  console.log('[PERMITS FILTER] Résultats du filtrage:', {
    totalPermits: permitsList.length || 0,
    filteredPermits: filteredPermits?.length || 0,
    searchTerm,
    filterType,
    firstPermit: permitsList[0]
  });

  const permitsWindow = useVirtualTableWindow(filteredPermits || [], {
    rowHeight: 52,
    viewportHeight: 520,
    overscan: 12,
    threshold: 40,
    resetKey: `${deferredSearchTerm}|${statusFilter}`,
  });

  const handleSearch = () => {
    // Client-side filtering is already happening with the state change
  };

  const handlePrint = () => {
    if (!canPrint) {
      guardPrint(() => {});
      return;
    }
    // Ajouter une feuille de style temporaire pour l'impression qui cache tout sauf le tableau
    const style = document.createElement('style');
    style.id = 'print-style-permits';
    style.innerHTML = `
      @media print {
        body * {
          visibility: hidden;
        }
        .overflow-x-auto, .overflow-x-auto * {
          visibility: visible;
        }
        .print\\:hidden {
          display: none !important;
        }
        .overflow-x-auto {
          position: absolute;
          left: 0;
          top: 0;
          width: 100%;
        }
        table {
          width: 100%;
        }
        .hidden {
          display: table-cell !important;
        }
      }
    `;
    document.head.appendChild(style);

    // Imprimer et nettoyer
    window.print();

    // Supprimer la feuille de style temporaire après l'impression
    setTimeout(() => {
      const printStyle = document.getElementById('print-style-permits');
      if (printStyle) printStyle.remove();
    }, 1000);
  };

  const handleExportCsv = () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    if (!filteredPermits) {
      toast({
        title: "Erreur",
        description: "Impossible d'exporter en CSV. Données manquantes.",
        variant: "destructive",
      });
      return;
    }
    const columns = [
      { key: 'permitNumber', label: 'N° Permis' },
      { key: 'hunter', label: 'Chasseur' },
      { key: 'idNumber', label: "N° ID" },
      { key: 'type', label: 'Type' },
      { key: 'expiryDate', label: 'Date Expiration' },
      { key: 'price', label: 'Prix (FCFA)' },
      { key: 'receiptNumber', label: 'N° Quittance' },
      { key: 'status', label: 'Statut' },
      { key: 'issuer', label: 'Émetteur' },
    ];
    const rows = filteredPermits.map((permit: any) => ({
      permitNumber: permit.permitNumber,
      hunter: getHunterName(permit.hunterId),
      idNumber: getHunterById(permit.hunterId).idNumber || '',
      type: permit.categoryId || permit.type || '-',
      expiryDate: (() => { const ee = getEffectiveExpiry(permit); return ee ? format(new Date(ee), "dd/MM/yyyy") : ''; })(),
      price: Number(permit.price || 0).toLocaleString('fr-FR'),
      receiptNumber: permit.receiptNumber || '',
      status: getStatusText(permit),
      issuer: computeIssuerServiceLocation(permit) || '',
    }));
    exportToCsv(`permis-chasse-${format(new Date(), 'yyyy-MM-dd')}.csv`, columns, rows);
    toast({ title: "Succès", description: "Export CSV terminé." });
  };

  const viewPermitDetails = (permitId: number) => {
    setSelectedPermitId(permitId);
  };

  const getStatusClass = (permit: any) => {
    if (isPermitSuspended(permit)) return "bg-orange-100 text-orange-800";
    if (isExpiredDerived(permit) || isPermitExpired(permit)) return "bg-red-100 text-red-800";
    return "bg-green-100 text-green-800";
  };

  const getStatusText = (permit: any) => {
    if (isPermitSuspended(permit)) return "Suspendu";
    if (isExpiredDerived(permit) || isPermitExpired(permit)) return "Expiré";
    return "Actif";
  };

  const getHunterName = (hunterId: number) => {
    // Essayer d'abord de trouver les données chasseur dans les permis
    const permit = permitsList.find((p: any) => p.hunterId === hunterId);
    if (permit) {
      console.log(`[DEBUG] Données chasseur dans permis pour ID ${hunterId}:`, {
        hunterFirstName: permit.hunterFirstName,
        hunterLastName: permit.hunterLastName,
        hunterIdNumber: permit.hunterIdNumber
      });

      if (permit.hunterFirstName && permit.hunterLastName) {
        return `${permit.hunterFirstName} ${permit.hunterLastName}`;
      }
    }

    // Fallback vers les données chasseurs si disponibles
    if (!allHunters) {
      console.log(`[DEBUG] Données allHunters non disponibles pour ID ${hunterId}`);
      return "Chargement...";
    }

    const hunter = allHunters.find((h: any) => h.id === hunterId);
    if (hunter) {
      console.log(`[DEBUG] Données chasseur trouvées dans allHunters pour ID ${hunterId}:`, {
        firstName: hunter.firstName,
        lastName: hunter.lastName,
        idNumber: hunter.idNumber
      });

      if (hunter.firstName && hunter.lastName) {
        return `${hunter.firstName} ${hunter.lastName}`;
      }
    }

    // Si aucune information n'est disponible, afficher l'ID avec un message plus informatif
    console.log(`[DEBUG] Aucune donnée chasseur trouvée pour ID ${hunterId}`);
    return `Chasseur ID: ${hunterId}`;
  };

  return (
    <>
      <div className="scodi-table-page">
        <div className="shrink-0 flex flex-col md:flex-row justify-between items-start md:items-center gap-2">
          {/* Scope badge + results count */}
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-800">
              {user?.role === 'agent'
                ? `Portée: Régionale${user?.region ? ` (${user.region})` : ''}`
                : user?.role === 'sub-agent'
                  ? `Portée: Département${(user as any)?.departement || user?.zone ? ` (${(user as any)?.departement || user?.zone})` : ''}`
                  : 'Portée: Nationale'}
            </span>
            <span className="text-xs text-gray-600">• Résultats: {filteredPermits?.length ?? 0}</span>
          </div>
          <Button
            onClick={() => setShowAddForm(true)}
            className="flex items-center gap-2"
          >
            <BookPlus className="h-4 w-4" />
            Ajouter un Permis
          </Button>
        </div>

        <div className="shrink-0 bg-white rounded-lg border border-slate-200/80 shadow-2xs p-3">
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
            <div className="w-full sm:max-w-md">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400 h-4 w-4" />
                <Input
                  type="text"
                  placeholder="Rechercher (N° permis, N° quittance, N° pièce, nom, téléphone)"
                  className="pl-10 pr-10 h-9 text-sm bg-white"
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
              </div>
            </div>
            <div className="w-full sm:w-auto flex flex-wrap items-center gap-2 justify-end">
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as any)}>
                <SelectTrigger className="w-32 h-9 text-xs sm:text-sm bg-white">
                  <SelectValue placeholder="Statut" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous</SelectItem>
                  <SelectItem value="active">Actifs</SelectItem>
                  <SelectItem value="suspended">Suspendus</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="default"
                size="sm"
                className="h-9 px-3 text-xs sm:text-sm whitespace-nowrap shrink-0"
                onClick={handleSearch}
              >
                Rechercher
              </Button>
              {showExportCsv && (
                <Button
                  variant="outline"
                  size="sm"
                  className="flex items-center gap-1.5 h-9 px-3 text-xs sm:text-sm whitespace-nowrap shrink-0"
                  disabled={!canExportCsv}
                  title={!canExportCsv ? "Export désactivé par l'administrateur" : undefined}
                  onClick={handleExportCsv}
                >
                  <FileDown className="h-4 w-4 shrink-0" />
                  CSV
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="scodi-table-card bg-white rounded-lg border border-slate-200/80 shadow-2xs">
            {isLoading ? (
              <div className="flex-1 flex items-center justify-center p-8 text-center">Chargement des permis...</div>
            ) : error ? (
              <div className="flex-1 flex items-center justify-center p-8 text-center text-red-500">Erreur: Impossible de charger les permis</div>
            ) : filteredPermits && filteredPermits.length > 0 ? (
              <>
              <div
                ref={permitsWindow.scrollRef}
                onScroll={permitsWindow.onScroll}
                className="scodi-table-scroll rounded-t-lg print:max-h-none print:overflow-visible relative"
              >
                <table className="w-full min-w-[980px] table-fixed divide-y divide-gray-200">
                  <colgroup>
                    <col className="w-[130px]" />
                    <col className="w-[170px]" />
                    <col className="w-[190px]" />
                    <col className="w-[140px]" />
                    <col className="w-[115px]" />
                    <col className="w-[110px]" />
                    <col className="w-[115px]" />
                    <col className="w-[105px]" />
                    <col className="w-[72px]" />
                  </colgroup>
                  <thead className="bg-gray-50 sticky top-0 z-20">
                    <tr>
                      <th scope="col" className="px-3 md:px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">N° Permis</th>
                      <th scope="col" className="px-3 md:px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Chasseur</th>
                      <th scope="col" className="px-3 md:px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Informations</th>
                      <th scope="col" className="px-3 md:px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Type</th>
                      <th scope="col" className="px-3 md:px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Expiration</th>
                      <th scope="col" className="px-3 md:px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Prix</th>
                      <th scope="col" className="px-3 md:px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">N° Quittance</th>
                      <th scope="col" className="px-3 md:px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider truncate">Statut</th>
                      <th scope="col" className="px-3 md:px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider sticky right-0 bg-gray-50 z-30 print:hidden">Détail</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {permitsWindow.topSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={9} className="p-0 border-0" style={{ height: permitsWindow.topSpacerHeight }} />
                      </tr>
                    )}
                    {permitsWindow.visibleItems.map((permit: any) => (
                      <tr key={permit.id} className="h-[52px] hover:bg-gray-50/70">
                        <td className="px-3 md:px-4 py-2 text-xs md:text-sm font-medium text-gray-900 truncate" title={permit.permitNumber}>{permit.permitNumber}</td>
                        <td className="px-3 md:px-4 py-2 text-xs md:text-sm text-gray-500 truncate" title={getHunterName(permit.hunterId)}>{getHunterName(permit.hunterId)}</td>
                        <td className="px-3 md:px-4 py-2 text-[11px] md:text-xs text-gray-600 truncate" title={computeIssuerServiceLocation(permit) || '-'}>
                          <strong>Émetteur:</strong> {computeIssuerServiceLocation(permit) || '-'}
                        </td>
                        <td className="px-3 md:px-4 py-2 text-xs md:text-sm text-gray-500 truncate" title={permit.categoryId || permit.type || '-'}>
                          {permit.categoryId || permit.type || '-'}
                        </td>
                        <td className="px-3 md:px-4 py-2 text-xs md:text-sm text-gray-500 whitespace-nowrap">
                          {(() => { const ee = getEffectiveExpiry(permit); return ee ? format(new Date(ee), "dd/MM/yyyy") : ''; })()}
                        </td>
                        <td className="px-3 md:px-4 py-2 text-xs md:text-sm text-gray-500 whitespace-nowrap tabular-nums">
                          {Number(permit.price).toLocaleString()} FCFA
                        </td>
                        <td className="px-3 md:px-4 py-2 text-xs md:text-sm text-gray-500 truncate" title={permit.receiptNumber || ''}>
                          {permit.receiptNumber || ''}
                        </td>
                        <td className="px-3 md:px-4 py-2 whitespace-nowrap">
                          <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${getStatusClass(permit)}`}>
                            {getStatusText(permit)}
                          </span>
                        </td>
                        <td className="px-3 md:px-4 py-2 text-xs md:text-sm text-gray-500 print:hidden sticky right-0 bg-white z-10 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 w-8 p-0 rounded-lg border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                            onClick={() => viewPermitDetails(permit.id)}
                            title="Gérer et voir le détail du permis"
                            aria-label="Voir le détail du permis"
                          >
                            <Settings2 className="h-4 w-4" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                    {permitsWindow.bottomSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={9} className="p-0 border-0" style={{ height: permitsWindow.bottomSpacerHeight }} />
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="shrink-0 px-4 py-2.5 flex justify-between items-center text-xs text-gray-600 bg-gray-50 border-t rounded-b-lg">
                <span>
                  Total : <strong className="text-gray-900">{filteredPermits.length}</strong> permis
                  {permitsList.length !== filteredPermits.length ? ` sur ${permitsList.length}` : ''}
                </span>
                <span className="text-[11px] text-gray-400">Liste continue</span>
              </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center p-8 text-center text-gray-500">Aucun permis trouvé</div>
            )}
        </div>
      </div>

      {/* Add Permit Form Modal */}
      {showAddForm && (
        <PermitForm
          open={showAddForm}
          onClose={() => setShowAddForm(false)}
        />
      )}

      {/* Permit Details Modal */}
      {selectedPermitId && (
        <PermitDetails
          permitId={selectedPermitId}
          open={!!selectedPermitId}
          onClose={() => setSelectedPermitId(null)}
        />
      )}
    </>
  );
}
