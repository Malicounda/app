import { useDeferredValue, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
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
  Trash2,
  UserCheck,
  UserRoundX,
} from 'lucide-react';
import { HuntersIcon, UserProfileIcon } from '@/components/icons/CustomIcons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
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
  accountUserId?: number | null;
  accountUsername?: string | null;
  accountActive?: boolean | null;
  accountSuspended?: boolean | null;
  deletionRequestedAt?: string | null;
  deletionReason?: string | null;
  reactivationRequestedAt?: string | null;
  anonymizedAt?: string | null;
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

interface GuidePendingDeletionItem {
  userId: number;
  username: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  region: string | null;
  deletionRequestedAt: string;
  deletionReason: string | null;
  reactivationRequestedAt: string | null;
}

export interface SuperAdminAmodiataireOverviewItem {
  id: number;
  name: string;
  companyName?: string | null;
  phone?: string | null;
  email?: string | null;
  region?: string | null;
  departement?: string | null;
  commune?: string | null;
  isActive: boolean;
  createdAt?: string | null;
  accountUserId?: number | null;
  accountUsername?: string | null;
  accountActive?: boolean | null;
  accountSuspended?: boolean | null;
  deletionRequestedAt?: string | null;
  deletionReason?: string | null;
  reactivationRequestedAt?: string | null;
  anonymizedAt?: string | null;
  zonesCount: number;
  zoneNames?: string | null;
  guidesCount: number;
  huntersCount: number;
  licencesCount: number;
  licencesTotalFcfa: number;
  amodiationPaymentsCount: number;
  amodiationPaymentsTotalFcfa: number;
  totalPaidFcfa: number;
}

export default function SuperAdminHuntersRegistryTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [entityView, setEntityView] = useState<'hunters' | 'amodiataires'>('hunters');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [residenceFilter, setResidenceFilter] = useState<string>('all');
  const [registrationFilter, setRegistrationFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [amoSearch, setAmoSearch] = useState('');
  const deferredAmoSearch = useDeferredValue(amoSearch);
  const [amoRegionFilter, setAmoRegionFilter] = useState<string>('all');
  const [amoStatusFilter, setAmoStatusFilter] = useState<string>('all');
  const [selectedAmodiataire, setSelectedAmodiataire] = useState<SuperAdminAmodiataireOverviewItem | null>(null);
  const [analyseOpen, setAnalyseOpen] = useState(false);
  const [selectedHunter, setSelectedHunter] = useState<SuperAdminHunterOverviewItem | null>(null);
  const [opsTab, setOpsTab] = useState<'permits' | 'taxes' | 'prelevements' | 'requests' | 'history'>('permits');
  const [accountActionModal, setAccountActionModal] = useState<{
    mode: 'reactivate' | 'finalize';
    userId: number;
    displayName: string;
    roleLabel: string;
  } | null>(null);
  const [adminPassword, setAdminPassword] = useState('');
  const [actionSubmitting, setActionSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery<{
    items: SuperAdminHunterOverviewItem[];
    amodiataires?: SuperAdminAmodiataireOverviewItem[];
    guidePendingItems?: GuidePendingDeletionItem[];
    deletionSummary?: {
      pendingDeletionCount: number;
      pendingReactivationCount: number;
      totalAttentionCount: number;
    };
  }>({
    queryKey: ['/api/hunters/superadmin/overview'],
    queryFn: async () => {
      const res = await authenticatedFetch('/api/hunters/superadmin/overview');
      if (!res.ok) throw new Error('Impossible de charger la liste complète des chasseurs.');
      return res.json();
    },
    staleTime: 20_000,
  });

  const handleConfirmAccountAction = async () => {
    if (!accountActionModal) return;
    if (!adminPassword.trim()) {
      setActionError('Veuillez saisir votre mot de passe Super-Administrateur.');
      return;
    }
    setActionError(null);
    setActionSubmitting(true);
    try {
      const endpoint =
        accountActionModal.mode === 'reactivate'
          ? `/api/hunters/superadmin/accounts/${accountActionModal.userId}/reactivate`
          : `/api/hunters/superadmin/accounts/${accountActionModal.userId}/finalize-deletion`;
      const res = await authenticatedFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adminPassword }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(payload?.message || 'Opération refusée.');
        return;
      }
      toast({
        title:
          accountActionModal.mode === 'reactivate'
            ? 'Compte réactivé'
            : 'Compte clôturé et anonymisé',
        description: payload?.message || 'Action enregistrée avec succès.',
      });
      setAccountActionModal(null);
      setAdminPassword('');
      setSelectedHunter(null);
      setSelectedAmodiataire(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['/api/hunters/superadmin/overview'] }),
        queryClient.invalidateQueries({ queryKey: ['superadmin-account-deletion-summary'] }),
      ]);
    } catch (err: any) {
      setActionError(err?.message || 'Erreur réseau lors du traitement.');
    } finally {
      setActionSubmitting(false);
    }
  };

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
  const amodiataires = data?.amodiataires || [];
  const guidePendingItems = data?.guidePendingItems || [];

  const isHunterEffectivelyActive = (h: SuperAdminHunterOverviewItem): boolean => {
    if (h.anonymizedAt) return false;
    if (h.deletionRequestedAt) return false;
    if (h.accountActive === false) return false;
    return Boolean(h.isActive);
  };

  const isAmoEffectivelyActive = (a: SuperAdminAmodiataireOverviewItem): boolean => {
    if (a.anonymizedAt) return false;
    if (a.deletionRequestedAt) return false;
    if (a.accountActive === false) return false;
    return Boolean(a.isActive);
  };

  const amoAttentionCount = useMemo(
    () => amodiataires.filter((a) => Boolean(a.deletionRequestedAt && !a.anonymizedAt)).length,
    [amodiataires]
  );

  const hunterAttentionCount = useMemo(
    () => items.filter((h) => Boolean(h.deletionRequestedAt && !h.anonymizedAt)).length,
    [items]
  );

  const amoRegionOptions = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    amodiataires.forEach((a) => {
      const reg = String(a.region || '').trim();
      if (!reg) return;
      const key = normalizeHunterGeoKey(reg);
      const prev = map.get(key);
      if (prev) prev.count += 1;
      else map.set(key, { label: reg, count: 1 });
    });
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label, 'fr')
    );
  }, [amodiataires]);

  const filteredAmodiataires = useMemo(() => {
    const q = deferredAmoSearch.trim().toLowerCase();
    return amodiataires.filter((a) => {
      if (amoRegionFilter !== 'all') {
        if (normalizeHunterGeoKey(String(a.region || '')) !== normalizeHunterGeoKey(amoRegionFilter)) {
          return false;
        }
      }
      const effActive = isAmoEffectivelyActive(a);
      if (amoStatusFilter === 'active' && !effActive) return false;
      if (amoStatusFilter === 'inactive' && effActive) return false;
      if (amoStatusFilter === 'reactivation_requested' && !(a.reactivationRequestedAt && !a.anonymizedAt)) return false;
      if (amoStatusFilter === 'deletion_requested' && !(a.deletionRequestedAt && !a.anonymizedAt)) return false;
      if (amoStatusFilter === 'anonymized' && !a.anonymizedAt) return false;
      if (amoStatusFilter === 'with_payments' && a.totalPaidFcfa <= 0) return false;
      if (amoStatusFilter === 'without_payments' && a.totalPaidFcfa > 0) return false;

      if (!q) return true;
      const hay = [
        a.name,
        a.companyName,
        a.phone,
        a.email,
        a.region,
        a.departement,
        a.zoneNames,
        a.accountUsername,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [amodiataires, deferredAmoSearch, amoRegionFilter, amoStatusFilter]);

  const hasActiveAmoFilters =
    Boolean(amoSearch.trim()) || amoRegionFilter !== 'all' || amoStatusFilter !== 'all';

  const handleExportAmoCsv = () => {
    const header = [
      'Amodiataire',
      'Structure',
      'Téléphone',
      'Compte',
      'Statut',
      'Région',
      'Département',
      'Nb Zones',
      'Zones amodiées',
      'Guides',
      'Chasseurs accueillis',
      'Licences (FCFA)',
      'Taxes amodiation (FCFA)',
      'Total versé (FCFA)',
    ];
    const rows = filteredAmodiataires.map((a) => [
      a.name || '',
      a.companyName || '-',
      a.phone || '-',
      a.accountUsername || '-',
      a.anonymizedAt ? 'Clôturé (anonymisé)' : isAmoEffectivelyActive(a) ? 'Actif' : 'Compte désactivé',
      a.region || '-',
      a.departement || '-',
      String(a.zonesCount),
      a.zoneNames || '-',
      String(a.guidesCount),
      String(a.huntersCount),
      String(Math.round(a.licencesTotalFcfa || 0)),
      String(Math.round(a.amodiationPaymentsTotalFcfa || 0)),
      String(Math.round(a.totalPaidFcfa || 0)),
    ]);
    exportArrayToCsv(`suivi_amodiataires_superadmin_${new Date().toISOString().slice(0, 10)}.csv`, header, rows);
  };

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
      const effectiveActive = isHunterEffectivelyActive(h);
      if (statusFilter === 'active' && !effectiveActive) return false;
      if (statusFilter === 'inactive' && effectiveActive) return false;
      if (statusFilter === 'reactivation_requested' && !(h.reactivationRequestedAt && !h.anonymizedAt)) return false;
      if (statusFilter === 'deletion_requested' && !(h.deletionRequestedAt && !h.anonymizedAt)) return false;
      if (statusFilter === 'anonymized' && !h.anonymizedAt) return false;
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
    rowHeight: 68,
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
      {/* Sélecteur de profil suivi : Chasseurs vs Amodiataires */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setEntityView('hunters')}
            className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap border ${
              entityView === 'hunters'
                ? 'bg-amber-50 text-amber-900 border-amber-300 shadow-2xs dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-700/70'
                : 'border-transparent text-foreground hover:bg-muted'
            }`}
          >
            <HuntersIcon className="h-4 w-4 shrink-0 text-amber-500" size={16} />
            <span>Chasseurs ({items.length})</span>
            {hunterAttentionCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                {hunterAttentionCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setEntityView('amodiataires')}
            className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap border ${
              entityView === 'amodiataires'
                ? 'bg-purple-50 text-purple-900 border-purple-300 shadow-2xs dark:bg-purple-950/50 dark:text-purple-200 dark:border-purple-700/70'
                : 'border-transparent text-foreground hover:bg-muted'
            }`}
          >
            <UserProfileIcon className="h-4 w-4 shrink-0 text-purple-600" size={16} />
            <span>Amodiataires ({amodiataires.length})</span>
            {amoAttentionCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-purple-600 text-white text-[10px] font-bold">
                {amoAttentionCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {entityView === 'amodiataires' ? (
        <>
          {/* Bandeau de filtres spécifique Amodiataires */}
          <div className="shrink-0 bg-card border border-border rounded-lg p-3 flex flex-wrap items-center gap-2 shadow-2xs">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={amoSearch}
                onChange={(e) => setAmoSearch(e.target.value)}
                placeholder="Rechercher amodiataire, société, zone amodiée, téléphone..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <select
              value={amoRegionFilter}
              onChange={(e) => setAmoRegionFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs max-w-[195px]"
              aria-label="Filtrer les amodiataires par région"
            >
              <option value="all">Région : Toutes</option>
              {amoRegionOptions.map((r) => (
                <option key={r.label} value={r.label}>
                  {r.label} ({r.count})
                </option>
              ))}
            </select>

            <select
              value={amoStatusFilter}
              onChange={(e) => setAmoStatusFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              aria-label="Filtrer les amodiataires par statut"
            >
              <option value="all">Tous statuts</option>
              <option value="active">Actifs</option>
              <option value="inactive">Désactivés / Inactifs</option>
              <option value="reactivation_requested">Demandes de réactivation</option>
              <option value="deletion_requested">Suppression demandée</option>
              <option value="anonymized">Clôturés / Anonymisés</option>
              <option value="with_payments">Avec paiements enregistrés</option>
              <option value="without_payments">Sans paiement enregistré</option>
            </select>

            <div className="flex items-center gap-1.5 ml-auto shrink-0">
              {hasActiveAmoFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAmoSearch('');
                    setAmoRegionFilter('all');
                    setAmoStatusFilter('all');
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
                disabled={filteredAmodiataires.length === 0}
                onClick={handleExportAmoCsv}
                className="h-8 px-2.5 text-xs gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>Excel</span>
              </Button>
            </div>
          </div>

          {/* Tableau des Amodiataires */}
          <div className="scodi-table-card bg-card border border-border rounded-lg shadow-2xs">
            <div className="scodi-table-scroll">
              <table className="w-full min-w-[960px] table-fixed text-xs border-collapse">
                <colgroup>
                  <col className="w-[240px]" />
                  <col className="w-[140px]" />
                  <col className="w-[180px]" />
                  <col className="w-[125px]" />
                  <col className="w-[125px]" />
                  <col className="w-[125px]" />
                  <col className="w-[82px]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-muted/90 backdrop-blur border-b border-border text-[11px] text-muted-foreground">
                  <tr>
                    <th className="text-left px-3 py-2.5 font-semibold">Amodiataire</th>
                    <th className="text-left px-2.5 py-2.5 font-semibold">Territoire</th>
                    <th className="text-left px-2.5 py-2.5 font-semibold">Zones amodiées</th>
                    <th className="text-left px-2.5 py-2.5 font-semibold">Guides et Chasseurs</th>
                    <th className="text-right px-2.5 py-2.5 font-semibold">Licences</th>
                    <th className="text-right px-2.5 py-2.5 font-semibold">Taxes amodiation</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Détails</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                        Chargement de la liste des amodiataires...
                      </td>
                    </tr>
                  ) : filteredAmodiataires.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                        Aucun amodiataire ne correspond à ces critères.
                      </td>
                    </tr>
                  ) : (
                    filteredAmodiataires.map((a) => {
                      const effActive = isAmoEffectivelyActive(a);
                      const hasReact = Boolean(a.reactivationRequestedAt && !a.anonymizedAt);
                      const isAnon = Boolean(a.anonymizedAt);
                      return (
                        <tr
                          key={a.id}
                          className={`h-[68px] border-b border-border/60 transition-colors ${
                            hasReact
                              ? 'bg-amber-50/40 hover:bg-amber-50/70'
                              : !effActive
                                ? 'bg-slate-50/40 hover:bg-muted/30'
                                : 'hover:bg-muted/30'
                          }`}
                        >
                          <td className="px-3 py-1.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <div
                                className={`h-7 w-7 rounded-full flex items-center justify-center shrink-0 border ${
                                  effActive
                                    ? 'bg-purple-100/90 text-purple-600 border-purple-300/80'
                                    : 'bg-slate-100 text-slate-400 border-slate-200'
                                }`}
                              >
                                {effActive ? (
                                  <UserProfileIcon className="h-4 w-4 text-purple-600" size={16} />
                                ) : (
                                  <UserRoundX className="h-3.5 w-3.5" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="font-semibold text-foreground truncate flex items-center gap-1.5">
                                  <span className={`truncate ${!effActive ? 'text-slate-500' : ''}`}>
                                    {a.name || '-'}
                                  </span>
                                  <span
                                    className={`inline-block h-2 w-2 rounded-full shrink-0 ${
                                      effActive
                                        ? 'bg-emerald-500'
                                        : hasReact
                                          ? 'bg-amber-500 animate-pulse'
                                          : isAnon
                                            ? 'bg-rose-400'
                                            : 'bg-slate-300'
                                    }`}
                                    title={effActive ? 'Compte actif' : hasReact ? 'Réactivation demandée' : 'Compte désactivé'}
                                  />
                                </div>
                                <div className="text-[10.5px] text-muted-foreground truncate">
                                  {a.companyName ? `${a.companyName} · ` : ''}
                                  {a.phone || a.accountUsername || '-'}
                                </div>
                                {!effActive && (
                                  <div
                                    className={`text-[10px] font-medium truncate mt-0.5 ${
                                      isAnon
                                        ? 'text-rose-600'
                                        : hasReact
                                          ? 'text-amber-700 font-semibold'
                                          : 'text-slate-500'
                                    }`}
                                  >
                                    {isAnon
                                      ? 'Compte clôturé (anonymisé)'
                                      : hasReact
                                        ? 'Compte désactivé · Réactivation demandée'
                                        : 'Compte désactivé'}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5">
                            <div className="font-medium text-foreground truncate">{a.region || '-'}</div>
                            <div className="text-[10.5px] text-muted-foreground truncate">{a.departement || '-'}</div>
                          </td>
                          <td className="px-2.5 py-1.5">
                            <div className="font-semibold text-foreground truncate">
                              {a.zonesCount} zone{a.zonesCount > 1 ? 's' : ''}
                            </div>
                            <div className="text-[10.5px] text-muted-foreground truncate" title={a.zoneNames || ''}>
                              {a.zoneNames || 'Aucune zone rattachée'}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5">
                            <div className="font-medium text-foreground truncate">
                              {a.huntersCount} chasseur{a.huntersCount > 1 ? 's' : ''}
                            </div>
                            <div className="text-[10.5px] text-muted-foreground truncate">
                              {a.guidesCount} guide{a.guidesCount > 1 ? 's' : ''}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 text-right tabular-nums">
                            <div className="font-semibold text-foreground">{formatFcfa(a.licencesTotalFcfa)}</div>
                            <div className="text-[10.5px] text-muted-foreground">
                              {a.licencesCount} licence{a.licencesCount > 1 ? 's' : ''}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 text-right tabular-nums">
                            <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                              {formatFcfa(a.amodiationPaymentsTotalFcfa)}
                            </div>
                            <div className="text-[10.5px] text-muted-foreground">
                              {a.amodiationPaymentsCount} paiement{a.amodiationPaymentsCount > 1 ? 's' : ''}
                            </div>
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setSelectedAmodiataire(a)}
                              className="h-7 px-2 text-[11px] gap-1 whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              <span>Voir</span>
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs bg-muted/40 border-t border-border text-muted-foreground">
              <span>
                Affichés : <strong className="text-foreground">{filteredAmodiataires.length}</strong> / {amodiataires.length} amodiataire{amodiataires.length > 1 ? 's' : ''}
              </span>
              <span className="text-[11px]">Cliquez sur « Voir » pour consulter la fiche ou traiter une demande de réactivation / clôture</span>
            </div>
          </div>
        </>
      ) : (
        <>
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
          <option value="inactive">Désactivés / Inactifs</option>
          <option value="reactivation_requested">Demandes de réactivation</option>
          <option value="deletion_requested">Suppression demandée (en attente)</option>
          <option value="anonymized">Clôturés / Anonymisés</option>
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

      {/* Bandeau compact des Guides de chasse ayant demandé suppression / réactivation */}
      {guidePendingItems.length > 0 && (
        <div className="shrink-0 rounded-lg border border-amber-300 bg-amber-50/80 px-3 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-amber-950">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
              Guides de chasse désactivés en attente de décision ({guidePendingItems.length})
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {guidePendingItems.map((g) => {
              const gName = `${g.firstName || ''} ${String(g.lastName || '').toUpperCase()}`.trim() || g.username;
              return (
                <div
                  key={g.userId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-white px-2.5 py-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="h-7 w-7 rounded-full bg-slate-100 border border-slate-200 text-slate-400 flex items-center justify-center shrink-0">
                      <UserRoundX className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate flex items-center gap-1.5">
                        <span className="truncate">{gName}</span>
                        {g.reactivationRequestedAt && (
                          <Badge className="bg-amber-500 text-white text-[9.5px] px-1.5 py-0">
                            Réactivation demandée
                          </Badge>
                        )}
                      </div>
                      <div className="text-[10.5px] text-slate-500 truncate">
                        Compte désactivé · {g.phone || g.username}
                        {g.region ? ` · ${g.region}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setAdminPassword('');
                        setActionError(null);
                        setAccountActionModal({
                          mode: 'reactivate',
                          userId: g.userId,
                          displayName: gName,
                          roleLabel: 'Guide de chasse',
                        });
                      }}
                      className="h-7 px-2 text-[11px] border-emerald-300 text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                    >
                      Réactiver
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setAdminPassword('');
                        setActionError(null);
                        setAccountActionModal({
                          mode: 'finalize',
                          userId: g.userId,
                          displayName: gName,
                          roleLabel: 'Guide de chasse',
                        });
                      }}
                      className="h-7 px-2 text-[11px] border-red-300 text-red-700 hover:bg-red-50 whitespace-nowrap"
                    >
                      Clôturer
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tableau autonome virtualisé (table-fixed + colgroup + hauteur de ligne constante) */}
      <div className="scodi-table-card bg-card border border-border rounded-lg shadow-2xs">
        <div
          ref={tableWindow.scrollRef}
          onScroll={tableWindow.onScroll}
          className="scodi-table-scroll"
        >
          <table className="w-full min-w-[990px] table-fixed text-xs border-collapse">
            <colgroup>
              <col className="w-[235px]" />
              <col className="w-[175px]" />
              <col className="w-[145px]" />
              <col className="w-[180px]" />
              <col className="w-[120px]" />
              <col className="w-[130px]" />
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
                    const effectiveActive = isHunterEffectivelyActive(h);
                    const hasReactivationReq = Boolean(h.reactivationRequestedAt && !h.anonymizedAt);
                    const hasDeletionReq = Boolean(h.deletionRequestedAt && !h.anonymizedAt);
                    const isAnon = Boolean(h.anonymizedAt);
                    return (
                      <tr
                        key={h.id}
                        className={`h-[68px] border-b border-border/60 transition-colors ${
                          hasReactivationReq
                            ? 'bg-amber-50/40 hover:bg-amber-50/70'
                            : !effectiveActive
                              ? 'bg-slate-50/40 hover:bg-muted/30'
                              : 'hover:bg-muted/30'
                        }`}
                      >
                        <td className="px-3 py-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <div
                              className={`h-7 w-7 rounded-full flex items-center justify-center shrink-0 border ${
                                effectiveActive
                                  ? 'bg-amber-100/90 text-amber-500 border-amber-300/80'
                                  : 'bg-slate-100 text-slate-400 border-slate-200'
                              }`}
                              title={
                                isAnon
                                  ? 'Compte clôturé et anonymisé'
                                  : hasReactivationReq
                                    ? 'Compte désactivé - Réactivation demandée'
                                    : !effectiveActive
                                      ? 'Compte désactivé'
                                      : 'Compte chasseur actif'
                              }
                            >
                              {effectiveActive ? (
                                <HuntersIcon className="h-4 w-4 text-amber-500" size={16} />
                              ) : (
                                <UserRoundX className="h-3.5 w-3.5" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-foreground truncate flex items-center gap-1.5">
                                <span className={`truncate ${!effectiveActive ? 'text-slate-500' : ''}`}>
                                  {`${h.firstName || ''} ${String(h.lastName || '').toUpperCase()}`.trim() || '-'}
                                </span>
                                <span
                                  className={`inline-block h-2 w-2 rounded-full shrink-0 ${
                                    effectiveActive
                                      ? 'bg-emerald-500'
                                      : hasReactivationReq
                                        ? 'bg-amber-500 animate-pulse'
                                        : isAnon
                                          ? 'bg-rose-400'
                                          : 'bg-slate-300'
                                  }`}
                                  title={
                                    effectiveActive
                                      ? 'Compte actif'
                                      : hasReactivationReq
                                        ? 'Compte désactivé - Demande de réactivation en attente'
                                        : hasDeletionReq
                                          ? 'Compte désactivé - Demande de suppression en attente'
                                          : isAnon
                                            ? 'Compte définitivement clôturé et anonymisé'
                                            : 'Compte désactivé'
                                  }
                                />
                              </div>
                              <div className="text-[10.5px] text-muted-foreground truncate">
                                {h.phone || h.idNumber || '-'}
                                {h.category ? ` · ${h.category}` : ''}
                              </div>
                              {!effectiveActive && (
                                <div className="flex items-center gap-1.5 mt-0.5 truncate">
                                  <span
                                    className={`text-[10px] font-medium truncate ${
                                      isAnon
                                        ? 'text-rose-600'
                                        : hasReactivationReq
                                          ? 'text-amber-700 font-semibold'
                                          : 'text-slate-500'
                                    }`}
                                  >
                                    {isAnon
                                      ? 'Compte clôturé (anonymisé)'
                                      : hasReactivationReq
                                        ? 'Compte désactivé · Réactivation demandée'
                                        : 'Compte désactivé'}
                                  </span>
                                </div>
                              )}
                            </div>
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
        </>
      )}

      {/* Modale Fiche complète d'un Amodiataire (avec actions Réactiver / Clôturer si demande en cours) */}
      <Dialog open={Boolean(selectedAmodiataire)} onOpenChange={(o) => !o && setSelectedAmodiataire(null)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-xl max-h-[min(84dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl">
          <DialogHeader className="shrink-0 px-5 py-4 border-b border-border bg-muted/40 text-left pr-10">
            <DialogTitle className="flex items-center gap-2 text-base">
              <UserProfileIcon className="h-4 w-4 text-purple-600 shrink-0" size={16} />
              <span className="truncate">{selectedAmodiataire?.name || 'Amodiataire'}</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-left">
              Fiche de suivi amodiataire : zones attribuées, redevances versées et statut du compte.
            </DialogDescription>
          </DialogHeader>

          {selectedAmodiataire && (
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-lg border border-border bg-muted/30 p-3">
                <div>
                  <div className="text-[10.5px] uppercase text-muted-foreground font-semibold">Structure et contact</div>
                  <div className="font-semibold text-foreground mt-0.5">{selectedAmodiataire.companyName || selectedAmodiataire.name}</div>
                  <div className="text-[11px] text-muted-foreground">
                    Tél : {selectedAmodiataire.phone || '-'} · Compte : {selectedAmodiataire.accountUsername || 'Non lié'}
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] uppercase text-muted-foreground font-semibold">Territoire et zones</div>
                  <div className="font-semibold text-foreground mt-0.5">
                    {selectedAmodiataire.region || '-'}
                    {selectedAmodiataire.departement ? ` / ${selectedAmodiataire.departement}` : ''}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {selectedAmodiataire.zoneNames || 'Aucune zone rattachée'}
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] uppercase text-muted-foreground font-semibold">Équipe et chasseurs</div>
                  <div className="font-semibold text-foreground mt-0.5">
                    {selectedAmodiataire.huntersCount} chasseur{selectedAmodiataire.huntersCount > 1 ? 's' : ''} · {selectedAmodiataire.guidesCount} guide{selectedAmodiataire.guidesCount > 1 ? 's' : ''}
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] uppercase text-muted-foreground font-semibold">Total redevances versées</div>
                  <div className="font-bold text-emerald-700 mt-0.5 tabular-nums">
                    {formatFcfa(selectedAmodiataire.totalPaidFcfa)}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Lic. {formatFcfa(selectedAmodiataire.licencesTotalFcfa)} · Taxe {formatFcfa(selectedAmodiataire.amodiationPaymentsTotalFcfa)}
                  </div>
                </div>
              </div>

              {selectedAmodiataire.accountUserId &&
                (selectedAmodiataire.deletionRequestedAt || selectedAmodiataire.anonymizedAt) && (
                  <div
                    className={`rounded-lg border p-3 space-y-2 ${
                      selectedAmodiataire.anonymizedAt
                        ? 'border-rose-200 bg-rose-50/70 text-rose-900'
                        : selectedAmodiataire.reactivationRequestedAt
                          ? 'border-amber-300 bg-amber-50/80 text-amber-950'
                          : 'border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="font-semibold">
                      {selectedAmodiataire.anonymizedAt
                        ? `Compte clôturé et anonymisé le ${formatDateTimeShort(selectedAmodiataire.anonymizedAt)}`
                        : selectedAmodiataire.reactivationRequestedAt
                          ? `Compte désactivé (demande de réactivation le ${formatDateTimeShort(selectedAmodiataire.reactivationRequestedAt)})`
                          : `Compte désactivé suite à demande de suppression du ${formatDateTimeShort(selectedAmodiataire.deletionRequestedAt)}`}
                    </div>
                    {selectedAmodiataire.deletionReason && (
                      <div className="text-[11px] opacity-85">Motif : {selectedAmodiataire.deletionReason}</div>
                    )}
                    {!selectedAmodiataire.anonymizedAt && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setAdminPassword('');
                            setActionError(null);
                            setAccountActionModal({
                              mode: 'reactivate',
                              userId: selectedAmodiataire.accountUserId!,
                              displayName: selectedAmodiataire.name,
                              roleLabel: 'Amodiataire',
                            });
                          }}
                          className="h-8 px-2.5 text-xs bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1 shrink-0" />
                          Réactiver le compte
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          onClick={() => {
                            setAdminPassword('');
                            setActionError(null);
                            setAccountActionModal({
                              mode: 'finalize',
                              userId: selectedAmodiataire.accountUserId!,
                              displayName: selectedAmodiataire.name,
                              roleLabel: 'Amodiataire',
                            });
                          }}
                          className="h-8 px-2.5 text-xs whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-1 shrink-0" />
                          Clôturer et anonymiser
                        </Button>
                      </div>
                    )}
                  </div>
                )}
            </div>
          )}

          <div className="shrink-0 px-5 py-3 border-t border-border bg-muted/30 flex justify-end">
            <Button type="button" variant="outline" size="sm" onClick={() => setSelectedAmodiataire(null)}>
              Fermer
            </Button>
          </div>
        </DialogContent>
      </Dialog>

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
              <HuntersIcon className="h-4 w-4 text-amber-500 shrink-0" size={16} />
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

              {/* Bandeau d'action SuperAdmin si demande de suppression / réactivation en cours */}
              {selectedHunter.accountUserId &&
                (selectedHunter.deletionRequestedAt || selectedHunter.anonymizedAt) && (
                  <div
                    className={`rounded-lg border p-3 text-xs shrink-0 flex flex-wrap items-center justify-between gap-3 ${
                      selectedHunter.anonymizedAt
                        ? 'border-rose-200 bg-rose-50/70 text-rose-900'
                        : selectedHunter.reactivationRequestedAt
                          ? 'border-amber-300 bg-amber-50/80 text-amber-950'
                          : 'border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                        {selectedHunter.anonymizedAt ? (
                          <span>Compte clôturé et anonymisé le {formatDateTimeShort(selectedHunter.anonymizedAt)}</span>
                        ) : selectedHunter.reactivationRequestedAt ? (
                          <>
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                            <span>
                              Compte désactivé (demande de réactivation le {formatDateTimeShort(selectedHunter.reactivationRequestedAt)})
                            </span>
                          </>
                        ) : (
                          <span>
                            Compte désactivé suite à demande de suppression du {formatDateTimeShort(selectedHunter.deletionRequestedAt)}
                          </span>
                        )}
                      </div>
                      {selectedHunter.deletionReason && (
                        <div className="text-[11px] opacity-85">
                          Motif : {selectedHunter.deletionReason}
                        </div>
                      )}
                    </div>
                    {!selectedHunter.anonymizedAt && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setAdminPassword('');
                            setActionError(null);
                            setAccountActionModal({
                              mode: 'reactivate',
                              userId: selectedHunter.accountUserId!,
                              displayName: `${selectedHunter.firstName} ${String(selectedHunter.lastName || '').toUpperCase()}`.trim(),
                              roleLabel: 'Chasseur',
                            });
                          }}
                          className="h-8 px-2.5 text-xs bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1 shrink-0" />
                          Réactiver le compte
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          onClick={() => {
                            setAdminPassword('');
                            setActionError(null);
                            setAccountActionModal({
                              mode: 'finalize',
                              userId: selectedHunter.accountUserId!,
                              displayName: `${selectedHunter.firstName} ${String(selectedHunter.lastName || '').toUpperCase()}`.trim(),
                              roleLabel: 'Chasseur',
                            });
                          }}
                          className="h-8 px-2.5 text-xs whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-1 shrink-0" />
                          Clôturer et anonymiser
                        </Button>
                      </div>
                    )}
                  </div>
                )}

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

      {/* Modale confirmation SuperAdmin (Réactiver ou Clôturer et anonymiser définitivement) */}
      <Dialog
        open={Boolean(accountActionModal)}
        onOpenChange={(open) => {
          if (!open && !actionSubmitting) {
            setAccountActionModal(null);
            setAdminPassword('');
            setActionError(null);
          }
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              {accountActionModal?.mode === 'reactivate' ? (
                <>
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                  <span>Réactiver le compte</span>
                </>
              ) : (
                <>
                  <Trash2 className="h-5 w-5 text-red-600 shrink-0" />
                  <span>Clôturer et anonymiser définitivement</span>
                </>
              )}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed pt-1">
              {accountActionModal?.mode === 'reactivate' ? (
                <>
                  Confirmez la réactivation immédiate du compte {accountActionModal.roleLabel}{' '}
                  <strong>{accountActionModal.displayName}</strong>. La demande de suppression sera annulée.
                </>
              ) : (
                <>
                  Action irréversible pour <strong>{accountActionModal?.displayName}</strong> ({accountActionModal?.roleLabel}) : les données personnelles (e-mail, identifiant, téléphone, photo, adresse, CNI) seront définitivement effacées et anonymisées, tout en conservant intacts les permis, taxes, prélèvements et archives de campagne.
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            {actionError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {actionError}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="sa-confirm-del-pwd" className="text-xs font-medium">
                Mot de passe Super-Administrateur (obligatoire)
              </Label>
              <Input
                id="sa-confirm-del-pwd"
                type="password"
                autoComplete="current-password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Saisissez votre mot de passe SuperAdmin"
                disabled={actionSubmitting}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && adminPassword.trim()) {
                    void handleConfirmAccountAction();
                  }
                }}
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={actionSubmitting}
              onClick={() => {
                setAccountActionModal(null);
                setAdminPassword('');
                setActionError(null);
              }}
              className="whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              variant={accountActionModal?.mode === 'finalize' ? 'destructive' : 'default'}
              disabled={actionSubmitting || !adminPassword.trim()}
              onClick={handleConfirmAccountAction}
              className={
                accountActionModal?.mode === 'reactivate'
                  ? 'bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap'
                  : 'whitespace-nowrap'
              }
            >
              {actionSubmitting && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {accountActionModal?.mode === 'reactivate'
                ? 'Confirmer la réactivation'
                : 'Confirmer la clôture définitive'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
