import { useDeferredValue, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BarChart3,
  ClipboardList,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  Loader2,
  MapPin,
  Receipt,
  RotateCcw,
  Search,
  ShieldCheck,
  Target,
  UserCheck,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { useVirtualTableWindow } from '@/hooks/useVirtualTableWindow';
import { exportArrayToCsv } from '@/utils/export';
import HuntersRegionSyntheseContent, {
  getHunterRegistrationRegion,
  normalizeHunterGeoKey,
} from '@/components/hunters/HuntersRegionSyntheseContent';

export interface SuperAdminHunterOverviewItem {
  id: number;
  firstName: string;
  lastName: string;
  phone?: string | null;
  idNumber?: string | null;
  category?: string | null;
  nationality?: string | null;
  dateOfBirth?: string | null;
  address?: string | null;
  profession?: string | null;
  region?: string | null;
  departement?: string | null;
  isActive: boolean;
  isMinor?: boolean;
  createdAt?: string | null;
  createdByUserId?: number | null;
  createdByName?: string | null;
  createdByRoleSnapshot?: string | null;
  createdByRegionSnapshot?: string | null;
  createdByDepartementSnapshot?: string | null;
  registeredBy?: string | null;
  registrationRegion?: string | null;
  registrationDepartement?: string | null;
  accountUsername?: string | null;
  accountActive?: boolean | null;
  permitsCount: number;
  activePermitsCount: number;
  permitsRenewalsCount?: number;
  latestPermitRenewalsCount?: number;
  latestPermitNumber?: string | null;
  latestPermitType?: string | null;
  latestPermitStatus?: string | null;
  latestPermitExpiry?: string | null;
  taxesCount: number;
  taxesTotalAmount: number;
  prelevementsCount: number;
  prelevementsPieces: number;
  permitRequestsCount: number;
  operationsCount: number;
  lastOperationAt?: string | null;
}

interface HunterOperationsPayload {
  permits: Array<{
    id: number;
    permitNumber: string;
    type?: string | null;
    status?: string | null;
    price?: number | null;
    area?: string | null;
    receiptNumber?: string | null;
    issueDate?: string | null;
    expiryDate?: string | null;
    createdAt?: string | null;
    renewalCount?: number | null;
    issuerName?: string | null;
    issuerUsername?: string | null;
    issuerRegion?: string | null;
  }>;
  taxes: Array<{
    id: number;
    taxNumber: string;
    amount?: number | null;
    animalType?: string | null;
    quantity?: number | null;
    receiptNumber?: string | null;
    issueDate?: string | null;
    issuerService?: string | null;
    permitNumber?: string | null;
    createdAt?: string | null;
    issuerName?: string | null;
    issuerUsername?: string | null;
  }>;
  prelevements: Array<{
    id: number;
    permitNumber?: string | null;
    speciesName?: string | null;
    scientificName?: string | null;
    quantity?: number | null;
    sex?: string | null;
    region?: string | null;
    departement?: string | null;
    location?: string | null;
    huntingDate?: string | null;
    sourceType?: string | null;
  }>;
  permitRequests: Array<{
    id: number;
    referenceNumber?: string | null;
    requestedType?: string | null;
    requestedCategory?: string | null;
    region?: string | null;
    status?: string | null;
    reason?: string | null;
    notes?: string | null;
    createdAt?: string | null;
  }>;
  history: Array<{
    id: number;
    operation: string;
    entityType: string;
    entityId: number;
    details: string;
    createdAt?: string | null;
    actorName?: string | null;
    actorUsername?: string | null;
    actorRole?: string | null;
    actorRegion?: string | null;
  }>;
}

function formatDateShort(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatDateTimeShort(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatFcfa(amount?: number | null): string {
  const n = Number(amount || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 FCFA';
  return `${Math.round(n).toLocaleString('fr-FR')} FCFA`;
}

export default function SuperAdminHuntersRegistryTab() {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [residenceFilter, setResidenceFilter] = useState<string>('all');
  const [registrationFilter, setRegistrationFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [analyseOpen, setAnalyseOpen] = useState(false);
  const [selectedHunter, setSelectedHunter] = useState<SuperAdminHunterOverviewItem | null>(null);
  const [opsTab, setOpsTab] = useState<'permits' | 'taxes' | 'prelevements' | 'requests' | 'history'>('permits');

  const { data, isLoading, isError } = useQuery<{ items: SuperAdminHunterOverviewItem[] }>({
    queryKey: ['/api/hunters/superadmin/overview'],
    queryFn: async () => {
      const res = await authenticatedFetch('/api/hunters/superadmin/overview');
      if (!res.ok) throw new Error('Impossible de charger la liste complète des chasseurs.');
      return res.json();
    },
    staleTime: 20_000,
  });

  const { data: opsData, isLoading: opsLoading } = useQuery<HunterOperationsPayload>({
    queryKey: ['/api/hunters/superadmin/operations', selectedHunter?.id],
    queryFn: async () => {
      const res = await authenticatedFetch(`/api/hunters/superadmin/${selectedHunter?.id}/operations`);
      if (!res.ok) throw new Error('Impossible de charger les opérations du chasseur.');
      return res.json();
    },
    enabled: Boolean(selectedHunter?.id),
    staleTime: 10_000,
  });

  const items = data?.items || [];

  const isMobileHunter = (h: SuperAdminHunterOverviewItem): boolean => {
    const rawReg = String(h.createdByRegionSnapshot || '').trim();
    const rawRes = String(h.region || '').trim();
    return Boolean(rawReg && rawRes && normalizeHunterGeoKey(rawReg) !== normalizeHunterGeoKey(rawRes));
  };

  // Options de filtre : Domicile (Région) classées par effectif décroissant
  const residenceRegionOptions = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    items.forEach((h) => {
      const reg = String(h.region || '').trim();
      if (!reg) return;
      const key = normalizeHunterGeoKey(reg);
      const prev = map.get(key);
      if (prev) prev.count += 1;
      else map.set(key, { label: reg, count: 1 });
    });
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label, 'fr')
    );
  }, [items]);

  // Options de filtre : Lieu d'enregistrement (Région) classées par effectif décroissant
  const registrationRegionOptions = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    items.forEach((h) => {
      const reg = getHunterRegistrationRegion(h);
      if (!reg) return;
      const key = normalizeHunterGeoKey(reg);
      const prev = map.get(key);
      if (prev) prev.count += 1;
      else map.set(key, { label: reg, count: 1 });
    });
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label, 'fr')
    );
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return items.filter((h) => {
      if (residenceFilter !== 'all') {
        if (normalizeHunterGeoKey(String(h.region || '')) !== normalizeHunterGeoKey(residenceFilter)) {
          return false;
        }
      }
      if (registrationFilter !== 'all') {
        if (normalizeHunterGeoKey(getHunterRegistrationRegion(h)) !== normalizeHunterGeoKey(registrationFilter)) {
          return false;
        }
      }
      if (statusFilter === 'active' && !h.isActive) return false;
      if (statusFilter === 'inactive' && h.isActive) return false;
      if (statusFilter === 'mobile' && !isMobileHunter(h)) return false;
      if (statusFilter === 'with_permits' && h.permitsCount <= 0) return false;
      if (statusFilter === 'without_permits' && h.permitsCount > 0) return false;
      if (statusFilter === 'with_renewals' && Number(h.permitsRenewalsCount || 0) <= 0) return false;
      if (statusFilter === 'with_taxes' && h.taxesCount <= 0) return false;

      if (!q) return true;
      const hay = [
        h.firstName,
        h.lastName,
        h.phone,
        h.idNumber,
        h.category,
        h.region,
        h.departement,
        h.createdByName,
        h.registeredBy,
        h.registrationRegion,
        h.accountUsername,
        h.latestPermitNumber,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [items, deferredSearch, residenceFilter, registrationFilter, statusFilter]);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    residenceFilter !== 'all' ||
    registrationFilter !== 'all' ||
    statusFilter !== 'all';

  const tableWindow = useVirtualTableWindow(filteredItems, {
    rowHeight: 60,
    viewportHeight: 540,
    overscan: 12,
    threshold: 35,
    resetKey: `${deferredSearch}|${residenceFilter}|${registrationFilter}|${statusFilter}`,
  });

  const handleExportCsv = () => {
    const header = [
      'Nom',
      'Prénom',
      'Téléphone',
      'N° Pièce',
      'Catégorie',
      'Compte',
      'Statut',
      'Créé par',
      'Service enregistrement',
      'Lieu enregistrement (Région)',
      'Domicile (Région)',
      'Domicile (Département)',
      'Mobilité',
      'Nb Permis',
      'Nb Renouvellements',
      'Dernier N° Permis',
      'Nb Taxes',
      'Total Taxes (FCFA)',
      'Nb Prélèvements',
      'Total Pièces',
      'Total Opérations',
      'Date création',
    ];
    const rows = filteredItems.map((h) => [
      h.lastName || '',
      h.firstName || '',
      h.phone || '',
      h.idNumber || '',
      h.category || '',
      h.accountUsername || '-',
      h.isActive ? 'Actif' : 'Inactif',
      h.createdByName || '-',
      h.registeredBy || '-',
      getHunterRegistrationRegion(h) || '-',
      h.region || '-',
      h.departement || '-',
      isMobileHunter(h) ? 'Oui' : 'Non',
      String(h.permitsCount),
      String(h.permitsRenewalsCount ?? 0),
      h.latestPermitNumber || '-',
      String(h.taxesCount),
      String(Math.round(h.taxesTotalAmount || 0)),
      String(h.prelevementsCount),
      String(h.prelevementsPieces),
      String(h.operationsCount),
      formatDateShort(h.createdAt),
    ]);
    exportArrayToCsv(`suivi_chasseurs_superadmin_${new Date().toISOString().slice(0, 10)}.csv`, header, rows);
  };

  return (
    <div className="scodi-table-page">
      {/* Bandeau autonome de recherche, filtres (domicile + lieu d'enregistrement) et actions - sans grande carte englobante */}
      <div className="shrink-0 bg-card border border-border rounded-lg p-3 flex flex-wrap items-center gap-2 shadow-2xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher chasseur, téléphone, N° pièce, permis, créateur..."
            className="h-8 pl-8 text-xs"
          />
        </div>

        <select
          value={residenceFilter}
          onChange={(e) => setResidenceFilter(e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs max-w-[190px]"
          aria-label="Filtrer par région de domicile"
        >
          <option value="all">Domicile : Toutes régions</option>
          {residenceRegionOptions.map((r) => (
            <option key={r.label} value={r.label}>
              Domicile : {r.label} ({r.count})
            </option>
          ))}
        </select>

        <select
          value={registrationFilter}
          onChange={(e) => setRegistrationFilter(e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs max-w-[215px]"
          aria-label="Filtrer par lieu d'enregistrement"
        >
          <option value="all">Enregistrement : Toutes régions</option>
          {registrationRegionOptions.map((r) => (
            <option key={r.label} value={r.label}>
              Enreg. : {r.label} ({r.count})
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          aria-label="Filtrer par statut ou activité"
        >
          <option value="all">Tous statuts</option>
          <option value="active">Actifs</option>
          <option value="inactive">Inactifs</option>
          <option value="mobile">En mobilité inter-régionale</option>
          <option value="with_permits">Avec permis</option>
          <option value="without_permits">Sans permis</option>
          <option value="with_renewals">Avec renouvellement(s)</option>
          <option value="with_taxes">Avec taxes</option>
        </select>

        <div className="flex items-center gap-1.5 ml-auto shrink-0">
          {hasActiveFilters && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch('');
                setResidenceFilter('all');
                setRegistrationFilter('all');
                setStatusFilter('all');
              }}
              className="h-8 px-2 text-xs whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1 shrink-0" />
              Réinitialiser
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={filteredItems.length === 0}
            onClick={handleExportCsv}
            className="h-8 px-2.5 text-xs gap-1.5 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>Excel</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setAnalyseOpen(true)}
            className="h-8 px-2.5 text-xs gap-1.5 whitespace-nowrap shrink-0 border-emerald-300 text-emerald-800 dark:text-emerald-300"
          >
            <BarChart3 className="w-3.5 h-3.5 shrink-0" />
            <span>Analyse</span>
          </Button>
        </div>
      </div>

      {/* Tableau autonome virtualisé (table-fixed + colgroup + hauteur de ligne constante) */}
      <div className="scodi-table-card bg-card border border-border rounded-lg shadow-2xs">
        <div
          ref={tableWindow.scrollRef}
          onScroll={tableWindow.onScroll}
          className="scodi-table-scroll"
        >
          <table className="w-full min-w-[960px] table-fixed text-xs border-collapse">
            <colgroup>
              <col className="w-[190px]" />
              <col className="w-[180px]" />
              <col className="w-[150px]" />
              <col className="w-[185px]" />
              <col className="w-[125px]" />
              <col className="w-[135px]" />
              <col className="w-[82px]" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-muted/90 backdrop-blur border-b border-border text-[11px] text-muted-foreground">
              <tr>
                <th className="text-left px-3 py-2.5 font-semibold">Chasseur</th>
                <th className="text-left px-2.5 py-2.5 font-semibold">Créé par / Enregistrement</th>
                <th className="text-left px-2.5 py-2.5 font-semibold">Domicile</th>
                <th className="text-left px-2.5 py-2.5 font-semibold">Permis obtenus</th>
                <th className="text-left px-2.5 py-2.5 font-semibold">Taxes associées</th>
                <th className="text-left px-2.5 py-2.5 font-semibold">Opérations</th>
                <th className="text-right px-3 py-2.5 font-semibold">Détails</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                    Chargement de la liste complète des chasseurs...
                  </td>
                </tr>
              ) : isError ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-red-600">
                    Impossible de charger les données de suivi des chasseurs.
                  </td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                    Aucun chasseur ne correspond à ces critères.
                  </td>
                </tr>
              ) : (
                <>
                  {tableWindow.topSpacerHeight > 0 && (
                    <tr style={{ height: `${tableWindow.topSpacerHeight}px` }}>
                      <td colSpan={7} />
                    </tr>
                  )}
                  {tableWindow.visibleItems.map((h) => {
                    const regRegion = getHunterRegistrationRegion(h);
                    const mobile = isMobileHunter(h);
                    return (
                      <tr
                        key={h.id}
                        className="h-[60px] border-b border-border/60 hover:bg-muted/30 transition-colors"
                      >
                        <td className="px-3 py-1.5">
                          <div className="font-semibold text-foreground truncate flex items-center gap-1.5">
                            <span className="truncate">
                              {`${h.firstName || ''} ${String(h.lastName || '').toUpperCase()}`.trim() || '-'}
                            </span>
                            <span
                              className={`inline-block h-2 w-2 rounded-full shrink-0 ${
                                h.isActive ? 'bg-emerald-500' : 'bg-slate-300'
                              }`}
                              title={h.isActive ? 'Compte actif' : 'Compte inactif'}
                            />
                          </div>
                          <div className="text-[10.5px] text-muted-foreground truncate">
                            {h.phone || h.idNumber || '-'}
                            {h.category ? ` · ${h.category}` : ''}
                          </div>
                        </td>

                        <td className="px-2.5 py-1.5">
                          <div className="font-medium text-foreground truncate">
                            {h.createdByName || h.registeredBy || '-'}
                          </div>
                          <div className="text-[10.5px] text-muted-foreground truncate">
                            {regRegion || 'Non renseigné'}
                            {h.createdAt ? ` · ${formatDateShort(h.createdAt)}` : ''}
                          </div>
                        </td>

                        <td className="px-2.5 py-1.5">
                          <div className="font-medium text-foreground truncate flex items-center gap-1">
                            <span className="truncate">{h.region || '-'}</span>
                            {mobile && (
                              <Badge
                                variant="secondary"
                                className="text-[9px] px-1 py-0 bg-blue-100 text-blue-800 border-blue-200 shrink-0"
                                title={`Domicile (${h.region}) différent du lieu d'enregistrement (${regRegion})`}
                              >
                                Mobilité
                              </Badge>
                            )}
                          </div>
                          <div className="text-[10.5px] text-muted-foreground truncate">
                            {h.departement || '-'}
                          </div>
                        </td>

                        <td className="px-2.5 py-1.5">
                          {h.permitsCount > 0 ? (
                            <>
                              <div className="font-semibold text-emerald-700 dark:text-emerald-400 truncate flex items-center gap-1.5">
                                <span className="truncate">
                                  {h.permitsCount} permis
                                  {h.activePermitsCount > 0 ? ` (${h.activePermitsCount} actif)` : ''}
                                </span>
                                <Badge
                                  variant="secondary"
                                  className={`text-[9.5px] px-1.5 py-0 shrink-0 whitespace-nowrap ${
                                    Number(h.permitsRenewalsCount || 0) > 0
                                      ? 'bg-amber-100 text-amber-800 border-amber-200'
                                      : 'bg-slate-100 text-slate-600 border-slate-200'
                                  }`}
                                  title="Nombre total de renouvellements de permis enregistrés"
                                >
                                  {Number(h.permitsRenewalsCount || 0)} renouv.
                                </Badge>
                              </div>
                              <div className="text-[10.5px] text-muted-foreground truncate font-mono">
                                {h.latestPermitNumber || '-'}
                              </div>
                            </>
                          ) : (
                            <span className="text-muted-foreground">Aucun permis</span>
                          )}
                        </td>

                        <td className="px-2.5 py-1.5">
                          {h.taxesCount > 0 ? (
                            <>
                              <div className="font-semibold text-foreground truncate tabular-nums">
                                {formatFcfa(h.taxesTotalAmount)}
                              </div>
                              <div className="text-[10.5px] text-muted-foreground truncate">
                                {h.taxesCount} taxe{h.taxesCount > 1 ? 's' : ''}
                              </div>
                            </>
                          ) : (
                            <span className="text-muted-foreground">Aucune taxe</span>
                          )}
                        </td>

                        <td className="px-2.5 py-1.5">
                          <div className="font-medium text-foreground truncate">
                            {h.prelevementsCount} prélèv. ({h.prelevementsPieces} pièce{h.prelevementsPieces > 1 ? 's' : ''})
                          </div>
                          <div className="text-[10.5px] text-muted-foreground truncate">
                            {h.operationsCount} opération{h.operationsCount > 1 ? 's' : ''}
                          </div>
                        </td>

                        <td className="px-3 py-1.5 text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setSelectedHunter(h);
                              setOpsTab('permits');
                            }}
                            className="h-7 px-2 text-[11px] gap-1 whitespace-nowrap"
                            title="Voir toutes les opérations du chasseur"
                          >
                            <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            <span>Voir</span>
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                  {tableWindow.bottomSpacerHeight > 0 && (
                    <tr style={{ height: `${tableWindow.bottomSpacerHeight}px` }}>
                      <td colSpan={7} />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>

        <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs bg-muted/40 border-t border-border text-muted-foreground">
          <span>
            Affichés : <strong className="text-foreground">{filteredItems.length}</strong> / {items.length} chasseur{items.length > 1 ? 's' : ''}
          </span>
          <span className="text-[11px]">Cliquez sur « Voir » pour consulter tous les permis, taxes et opérations</span>
        </div>
      </div>

      {/* Modale Analyse (indicateurs synthétiques rangés hors du tableau, standard SCODI) */}
      <Dialog open={analyseOpen} onOpenChange={setAnalyseOpen}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-2xl max-h-[85dvh] flex flex-col overflow-hidden rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>Analyse des Chasseurs par Région</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Synthèse par lieu d&apos;enregistrement, région de domicile et flux de mobilité inter-régionale.
            </DialogDescription>
          </DialogHeader>
          <HuntersRegionSyntheseContent
            hunters={items}
            isLoading={isLoading}
            onSelectRegistrationRegion={(reg) => {
              setRegistrationFilter(reg);
              setAnalyseOpen(false);
            }}
          />
        </DialogContent>
      </Dialog>

      {/* Modale Fiche complète des opérations d'un chasseur */}
      <Dialog open={Boolean(selectedHunter)} onOpenChange={(o) => !o && setSelectedHunter(null)}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-3xl max-h-[88dvh] flex flex-col overflow-hidden rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <ClipboardList className="h-4 w-4 text-emerald-700 shrink-0" />
              <span className="truncate">
                Dossier complet : {selectedHunter ? `${selectedHunter.firstName} ${String(selectedHunter.lastName || '').toUpperCase()}` : ''}
              </span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Origine du compte, permis obtenus, taxes associées, prélèvements et historique des opérations.
            </DialogDescription>
          </DialogHeader>

          {selectedHunter && (
            <div className="flex flex-col min-h-0 flex-1 space-y-3">
              {/* Résumé identité, créateur et lieux */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs shrink-0">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-[10.5px] font-semibold uppercase text-muted-foreground flex items-center gap-1">
                    <UserCheck className="w-3 h-3 shrink-0" />
                    <span>Création du compte</span>
                  </div>
                  <div className="font-semibold text-foreground truncate">
                    {selectedHunter.createdByName || selectedHunter.registeredBy || 'Non renseigné'}
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate">
                    {selectedHunter.registeredBy || '-'} · {formatDateShort(selectedHunter.createdAt)}
                  </div>
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="text-[10.5px] font-semibold uppercase text-muted-foreground flex items-center gap-1">
                    <MapPin className="w-3 h-3 shrink-0" />
                    <span>Domicile vs Enregistrement</span>
                  </div>
                  <div className="font-semibold text-foreground flex items-center gap-1 truncate">
                    <span className="truncate">{selectedHunter.region || '-'}</span>
                    <ArrowRight className="w-3 h-3 text-emerald-600 shrink-0" />
                    <span className="truncate">{getHunterRegistrationRegion(selectedHunter) || '-'}</span>
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate">
                    Dépt domicile : {selectedHunter.departement || '-'}
                  </div>
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="text-[10.5px] font-semibold uppercase text-muted-foreground flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 shrink-0" />
                    <span>Accès et contact</span>
                  </div>
                  <div className="font-semibold text-foreground truncate">
                    {selectedHunter.accountUsername ? `Compte : ${selectedHunter.accountUsername}` : 'Sans compte associé'}
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate">
                    Tél : {selectedHunter.phone || '-'} · ID : {selectedHunter.idNumber || '-'}
                  </div>
                </div>
              </div>

              {/* Onglets de détail des opérations */}
              <div className="flex flex-wrap gap-1.5 border-b border-border pb-2 shrink-0">
                {(
                  [
                    { key: 'permits', label: `Permis (${opsData?.permits.length ?? selectedHunter.permitsCount})`, icon: FileText },
                    { key: 'taxes', label: `Taxes (${opsData?.taxes.length ?? selectedHunter.taxesCount})`, icon: Receipt },
                    { key: 'prelevements', label: `Prélèvements (${opsData?.prelevements.length ?? selectedHunter.prelevementsCount})`, icon: Target },
                    { key: 'requests', label: `Demandes (${opsData?.permitRequests.length ?? selectedHunter.permitRequestsCount})`, icon: ClipboardList },
                    { key: 'history', label: `Opérations (${opsData?.history.length ?? 0})`, icon: History },
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setOpsTab(t.key)}
                      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        opsTab === t.key
                          ? 'bg-emerald-700 text-white'
                          : 'bg-muted text-foreground hover:bg-muted/80'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Liste détaillée */}
              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-border">
                {opsLoading ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
                    <span>Chargement des opérations...</span>
                  </div>
                ) : opsTab === 'permits' ? (
                  (opsData?.permits || []).length === 0 ? (
                    <div className="py-8 text-center text-xs text-muted-foreground">Aucun permis enregistré pour ce chasseur.</div>
                  ) : (
                    <table className="w-full text-xs border-collapse">
                      <thead className="sticky top-0 bg-muted/90 border-b border-border text-[11px] text-muted-foreground">
                        <tr>
                          <th className="text-left px-2.5 py-2 font-semibold">N° Permis</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Type / Zone</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Montant</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Validité</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Renouvellements</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Délivré par</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Statut</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {(opsData?.permits || []).map((p) => {
                          const renewCount = Number(p.renewalCount || 0);
                          return (
                          <tr key={p.id}>
                            <td className="px-2.5 py-2 font-mono font-semibold">{p.permitNumber}</td>
                            <td className="px-2.5 py-2">
                              <div>{p.type || '-'}</div>
                              <div className="text-[10.5px] text-muted-foreground">{p.area || '-'}</div>
                            </td>
                            <td className="px-2.5 py-2 tabular-nums">{formatFcfa(p.price)}</td>
                            <td className="px-2.5 py-2 whitespace-nowrap">
                              {formatDateShort(p.issueDate)} - {formatDateShort(p.expiryDate)}
                            </td>
                            <td className="px-2.5 py-2 whitespace-nowrap">
                              <Badge
                                variant="secondary"
                                className={`text-[10px] ${
                                  renewCount > 0
                                    ? 'bg-amber-100 text-amber-800 border-amber-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {renewCount} {renewCount > 1 ? 'renouvellements' : 'renouvellement'}
                              </Badge>
                            </td>
                            <td className="px-2.5 py-2">
                              {p.issuerName || p.issuerUsername || '-'}
                              {p.issuerRegion ? ` (${p.issuerRegion})` : ''}
                            </td>
                            <td className="px-2.5 py-2">
                              <Badge variant={p.status === 'active' ? 'secondary' : 'outline'} className="text-[10px]">
                                {p.status || '-'}
                              </Badge>
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )
                ) : opsTab === 'taxes' ? (
                  (opsData?.taxes || []).length === 0 ? (
                    <div className="py-8 text-center text-xs text-muted-foreground">Aucune taxe d&apos;abattage associée.</div>
                  ) : (
                    <table className="w-full text-xs border-collapse">
                      <thead className="sticky top-0 bg-muted/90 border-b border-border text-[11px] text-muted-foreground">
                        <tr>
                          <th className="text-left px-2.5 py-2 font-semibold">N° Taxe / Quittance</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Espèce / Qté</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Montant</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Date</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Émetteur</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {(opsData?.taxes || []).map((t) => (
                          <tr key={t.id}>
                            <td className="px-2.5 py-2">
                              <div className="font-mono font-semibold">{t.taxNumber}</div>
                              <div className="text-[10.5px] text-muted-foreground">Quittance : {t.receiptNumber || '-'}</div>
                            </td>
                            <td className="px-2.5 py-2">
                              {t.animalType || '-'} ({t.quantity ?? 1})
                            </td>
                            <td className="px-2.5 py-2 font-semibold tabular-nums">{formatFcfa(t.amount)}</td>
                            <td className="px-2.5 py-2 whitespace-nowrap">{formatDateShort(t.issueDate || t.createdAt)}</td>
                            <td className="px-2.5 py-2">
                              {t.issuerName || t.issuerUsername || t.issuerService || '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : opsTab === 'prelevements' ? (
                  (opsData?.prelevements || []).length === 0 ? (
                    <div className="py-8 text-center text-xs text-muted-foreground">Aucun prélèvement déclaré.</div>
                  ) : (
                    <table className="w-full text-xs border-collapse">
                      <thead className="sticky top-0 bg-muted/90 border-b border-border text-[11px] text-muted-foreground">
                        <tr>
                          <th className="text-left px-2.5 py-2 font-semibold">Date</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Espèce</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Qté / Sexe</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Permis</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Lieu / Région</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {(opsData?.prelevements || []).map((a) => (
                          <tr key={a.id}>
                            <td className="px-2.5 py-2 whitespace-nowrap">{formatDateTimeShort(a.huntingDate)}</td>
                            <td className="px-2.5 py-2 font-medium">{a.speciesName || 'Inconnue'}</td>
                            <td className="px-2.5 py-2">
                              {a.quantity ?? 1} · {a.sex || 'Inconnu'}
                            </td>
                            <td className="px-2.5 py-2 font-mono">{a.permitNumber || '-'}</td>
                            <td className="px-2.5 py-2">
                              {[a.region, a.departement, a.location].filter(Boolean).join(' - ') || '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : opsTab === 'requests' ? (
                  (opsData?.permitRequests || []).length === 0 ? (
                    <div className="py-8 text-center text-xs text-muted-foreground">Aucune demande de permis.</div>
                  ) : (
                    <table className="w-full text-xs border-collapse">
                      <thead className="sticky top-0 bg-muted/90 border-b border-border text-[11px] text-muted-foreground">
                        <tr>
                          <th className="text-left px-2.5 py-2 font-semibold">Date</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Type / Catégorie</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Région</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Statut</th>
                          <th className="text-left px-2.5 py-2 font-semibold">Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {(opsData?.permitRequests || []).map((r) => (
                          <tr key={r.id}>
                            <td className="px-2.5 py-2 whitespace-nowrap">{formatDateShort(r.createdAt)}</td>
                            <td className="px-2.5 py-2">
                              {r.requestedType || '-'} ({r.requestedCategory || '-'})
                            </td>
                            <td className="px-2.5 py-2">{r.region || '-'}</td>
                            <td className="px-2.5 py-2">
                              <Badge variant="outline" className="text-[10px]">{r.status || '-'}</Badge>
                            </td>
                            <td className="px-2.5 py-2 text-muted-foreground">{r.notes || r.reason || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : (opsData?.history || []).length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">Aucune opération journalisée dans l&apos;historique.</div>
                ) : (
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 bg-muted/90 border-b border-border text-[11px] text-muted-foreground">
                      <tr>
                        <th className="text-left px-2.5 py-2 font-semibold">Date</th>
                        <th className="text-left px-2.5 py-2 font-semibold">Opération</th>
                        <th className="text-left px-2.5 py-2 font-semibold">Acteur</th>
                        <th className="text-left px-2.5 py-2 font-semibold">Détails</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {(opsData?.history || []).map((ev) => (
                        <tr key={ev.id}>
                          <td className="px-2.5 py-2 whitespace-nowrap">{formatDateTimeShort(ev.createdAt)}</td>
                          <td className="px-2.5 py-2 font-medium">{ev.operation}</td>
                          <td className="px-2.5 py-2">
                            {ev.actorName || ev.actorUsername || '-'}
                            {ev.actorRegion ? ` (${ev.actorRegion})` : ''}
                          </td>
                          <td className="px-2.5 py-2 text-muted-foreground break-words">{ev.details || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
