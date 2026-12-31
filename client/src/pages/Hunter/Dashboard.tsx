import RegisterForm from '@/components/auth/RegisterForm';
import HunterLayout, { Badge, EmptyState, ErrorState, LoadingState, StatCard } from '@/components/layout/HunterLayout';
import AgentTopHeader from '@/components/layout/AgentTopHeader';
import AlerteDomainActionCard from '@/components/alerte/AlerteDomainActionCard';
import { FileUploadDialog } from '@/components/hunters/FileUploadDialog';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { useCarnetDesignConfig, useResolvedCarnetDesign } from '@/hooks/useCarnetDesign';
import { useAppBranding } from '@/lib/domainIcons';
import { CARNET_SECTION_COLORS, sanitizeNoPermitNotice } from '@shared/carnetDesign';
import { useNavMenuPolicy } from '@/hooks/useNavMenuPolicy';
import { apiRequest, apiRequestBlob } from '@/lib/api';
import { readOfflineSnapshot, writeOfflineSnapshot } from '@/lib/offlineSnapshotCache';
import { isNetworkLikelyOffline } from '@/lib/pwaUtils';
import { getApiBaseUrl, getAppLogo } from '@/utils/environment';
import { downloadPermitPdfCard } from '@/utils/permitPdfDownload';
import PermitQrFullscreenModal from '@/components/permits/PermitQrFullscreenModal';
import CitesMobileScrollArea from '@/pages/Cites/CitesMobileScrollArea';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { motion, AnimatePresence } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  ShieldCheck,
  Home,
  CreditCard,
  FolderOpen,
  Lock,
  User,
  Plus,
  X,
  Crosshair,
  BookOpen,
  Users,
  ChevronRight,
  Loader2,
  Maximize2,
  QrCode
} from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

// Types pour les permis du chasseur
interface HunterPermit {
  id: number;
  permitNumber: string;
  type: string;
  categoryId?: string;
  issueDate: string;
  expiryDate: string;
  status: 'active' | 'expired' | 'suspended';
  price: number;
  hunterId: number;
  receiptNumber?: string;
  renewals?: any[];
  renewalCount?: number;
  metadata?: {
    renewals?: any[];
    renewalCount?: number;
    createdByUser?: {
      firstName?: string;
      lastName?: string;
      departement?: string;
      region?: string;
    };
  };
}

// Type pour les informations du chasseur
interface HunterInfo {
  id: number;
  firstName: string;
  lastName: string;
  idNumber: string;
  category: string;
  phone: string;
  address: string;
  region: string;
  experience: number;
  profession: string;
  weaponType?: string;
  weaponBrand?: string;
  weaponCaliber?: string;
  weaponReference?: string;
  weaponOtherDetails?: string;
};

// Types pour les documents
type HunterDocument = {
  id: string;
  hunterId: number;
  documentType: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  uploadedAt: string;
};

// Composants spécifiques au dashboard

const PermitCard = ({ item, onViewDetails, user }: { item: HunterPermit, onViewDetails: (permit: HunterPermit) => void, user: any }) => {
  // Calculer le nombre de renouvellements
  const renewalCount = item.renewalCount ||
                      item.metadata?.renewalCount ||
                      (Array.isArray(item.renewals) ? item.renewals.length : 0) ||
                      (Array.isArray(item.metadata?.renewals) ? item.metadata.renewals.length : 0);

  // Utiliser le statut calculé côté serveur (plus de calcul côté client)
  const isExpired = item.status === 'expired';
  const isSuspended = item.status === 'suspended';
  const isActive = item.status === 'active';

  // Limite de renouvellement (généralement 2)
  const renewalLimit = 2;
  const hasReachedRenewalLimit = renewalCount >= renewalLimit;

  // Un permis est épuisé seulement si la limite de renouvellement est atteinte ET qu'il est expiré
  const isExhausted = hasReachedRenewalLimit && isExpired;

  const getStatusBadge = (status: string) => {
    if (isExhausted) {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800 border border-red-200">
          Épuisé
        </span>
      );
    }

    switch (status) {
      case 'active':
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 border border-green-200">
            Actif
          </span>
        );
      case 'expired':
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800 border border-red-200">
            Expiré
          </span>
        );
      case 'suspended':
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800 border border-amber-200">
            Suspendu
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-800 border border-slate-200">
            {status}
          </span>
        );
    }
  };

  const getCategoryLabel = (categoryId: string | undefined, type: string) => {
    if (categoryId === 'touriste-gibier-eau-1mois') return 'touriste-gibier-eau-1mois';
    if (categoryId === 'grande-chasse') return 'grande-chasse';
    if (categoryId === 'petite-chasse') return 'petite-chasse';
    return categoryId || type || 'Non défini';
  };

  // Classes CSS conditionnelles pour les permis épuisés (format carte moyenne adaptable à tout écran)
  const cardClasses = isExhausted
    ? "w-full sm:max-w-[380px] rounded-2xl border border-slate-300 bg-slate-100 overflow-hidden opacity-65 cursor-not-allowed transition-all"
    : "w-full sm:max-w-[380px] rounded-2xl border border-emerald-200 bg-gradient-to-br from-white via-emerald-50/40 to-emerald-50 overflow-hidden shadow-sm hover:shadow-md hover:border-emerald-300 transition-all cursor-pointer";

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      onClick={isExhausted ? undefined : () => onViewDetails(item)}
      className={cardClasses}
    >
      {/* Barre d'accentuation supérieure */}
      <div className={`h-1.5 w-full ${isExhausted ? 'bg-slate-400' : 'bg-gradient-to-r from-[#0b3d2e] via-emerald-600 to-emerald-500'}`} />

      <div className="p-4 flex flex-col gap-3">
        {/* Ligne du haut : Numéro de permis et badge statut */}
        <div className="flex items-center justify-between gap-2">
          <div className={`font-bold text-sm tracking-tight ${isExhausted ? 'text-slate-500' : 'text-slate-900'}`}>
            N° {item.permitNumber}
          </div>
          {getStatusBadge(item.status)}
        </div>

        {/* Numéro de quittance avec fond jaune */}
        {item.receiptNumber && (
          <div>
            <span className="inline-flex items-center px-2.5 py-1 text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded-lg">
              Quittance : {item.receiptNumber}
            </span>
          </div>
        )}

        {/* Catégorie et date de délivrance */}
        <div className={`flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm ${isExhausted ? 'text-slate-400' : 'text-slate-600'}`}>
          <div>
            <span className="text-slate-400">Catégorie :</span>{' '}
            <span className="font-medium capitalize text-slate-700">{getCategoryLabel(item.categoryId, item.type)}</span>
          </div>
          {item.issueDate && (
            <div className="text-xs text-slate-500">
              <span className="text-slate-400">Délivré le :</span>{' '}
              <span className="font-medium text-slate-700">
                {format(new Date(item.issueDate), "dd/MM/yyyy")}
              </span>
            </div>
          )}
        </div>

        {/* Messages d'état du permis */}
        {isExhausted && (
          <div>
            <span className="inline-block px-2 py-1 text-xs font-medium bg-red-100 text-red-700 border border-red-200 rounded-lg">
              ⚠️ Permis épuisé - Limite de renouvellement atteinte et expiré
            </span>
          </div>
        )}
        {hasReachedRenewalLimit && !isExpired && (
          <div>
            <span className="inline-block px-2 py-1 text-xs font-medium bg-orange-100 text-orange-700 border border-orange-200 rounded-lg">
              ⚠️ Limite de renouvellement atteinte - Sera épuisé à l&apos;expiration
            </span>
          </div>
        )}

        {/* Ligne du bas : Nom du chasseur et bouton Voir */}
        <div className="pt-2.5 border-t border-emerald-100 flex items-center justify-between gap-2">
          <div className={`text-sm font-semibold truncate ${isExhausted ? 'text-slate-400' : 'text-slate-800'}`}>
            {user?.firstName} {user?.lastName}
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (!isExhausted) onViewDetails(item);
            }}
            disabled={isExhausted}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors shrink-0 ${
              isExhausted
                ? 'text-slate-400 bg-slate-200/70 cursor-not-allowed'
                : 'text-emerald-800 bg-emerald-100/80 hover:bg-emerald-700 hover:text-white'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            Voir
          </button>
        </div>
      </div>
    </motion.div>
  );
};

const DocumentCard = ({
  doc,
  onView,
  isInvalidated,
}: {
  doc: HunterDocument;
  onView: (doc: HunterDocument) => void;
  isInvalidated?: boolean;
}) => (
  <motion.div
    initial={{ opacity: 0, y: 10 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.35 }}
    onClick={() => onView(doc)}
    className={`w-full sm:max-w-[380px] rounded-2xl border overflow-hidden shadow-sm hover:shadow-md transition-all cursor-pointer flex flex-col ${
      isInvalidated
        ? 'border-red-300 bg-gradient-to-br from-white via-red-50/40 to-red-50'
        : 'border-slate-200 bg-white hover:border-emerald-300'
    }`}
  >
    <div
      className={`h-1.5 w-full ${
        isInvalidated
          ? 'bg-gradient-to-r from-red-600 to-red-400'
          : 'bg-gradient-to-r from-[#0b3d2e] via-emerald-600 to-emerald-500'
      }`}
    />
    <div className="p-4 flex flex-col gap-3 flex-1">
      <div className="flex items-center gap-3">
        <div
          className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${
            isInvalidated
              ? 'bg-red-100 border-red-200 text-red-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <FileText className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-sm text-slate-800 flex items-center gap-1.5 flex-wrap">
            <span className="truncate">{getDocumentLabel(doc.documentType)}</span>
            {isInvalidated && (
              <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-semibold rounded-full bg-red-100 text-red-700 border border-red-200">
                Invalidée - à corriger
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500 truncate">{doc.fileName}</div>
        </div>
      </div>

      <div className="pt-2.5 mt-auto border-t border-slate-100 flex items-center justify-between gap-2">
        <div className="text-[11px] text-slate-500 truncate">
          {formatFileSize(doc.fileSize)} • {formatDate(doc.uploadedAt)}
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onView(doc);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg text-emerald-800 bg-emerald-100/80 hover:bg-emerald-700 hover:text-white transition-colors shrink-0"
        >
          <Eye className="w-3.5 h-3.5" /> Voir
        </button>
      </div>
    </div>
  </motion.div>
);


// Fonctions utilitaires
const getDocumentLabel = (documentType: string): string => {
  if (documentType.startsWith('moralCertificate_') || documentType.startsWith('otherDocument_')) {
    return 'Autre document justificatif';
  }
  const labels: { [key: string]: string } = {
    'idCardDocument': 'Pièce d\'identité',
    'weaponPermit': 'Permis d\'arme',
    'hunterPhoto': 'Photo du chasseur',
    'treasuryStamp': 'Timbre du trésor',
    'weaponReceipt': 'Reçu d\'arme',
    'insurance': 'Assurance',
    'moralCertificate': 'Club de Tir (carte) / ou Justificatif',
    'other': 'Autre document justificatif'
  };
  return labels[documentType] || documentType;
};

const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

const formatDate = (dateString: string): string => {
  return new Date(dateString).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
};

const getDocumentViewUrl = (doc: HunterDocument): string => {
  const baseUrl = getApiBaseUrl();
  const path = doc.id.startsWith('other_')
    ? `${baseUrl}/hunter-documents/${doc.hunterId}/${doc.documentType}?inline=1`
    : `${baseUrl}/attachments/${doc.hunterId}/${doc.documentType}?inline=1`;
  let token: string | null = null;
  try {
    token = localStorage.getItem('token') || sessionStorage.getItem('token');
  } catch {
    token = null;
  }
  return token ? `${path}&token=${encodeURIComponent(token)}` : path;
};

// Cache mémoire persistant entre navigations pour un affichage instantané du Quitus du Permis (0 rechargement au retour sur l'onglet)
const hunterPermitQrCache = new Map<string, string>();
let cachedForetsLogoPromise: Promise<HTMLImageElement | null> | null = null;

function loadForetsLogoOnce(): Promise<HTMLImageElement | null> {
  if (!cachedForetsLogoPromise) {
    cachedForetsLogoPromise = new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = '/logo_forets.png';
    });
  }
  return cachedForetsLogoPromise;
}

export default function HunterDashboard() {
  const { user, logout } = useAuth();
  const [location, setLocation] = useLocation();
  const { isMenuPageVisible, isMenuPageLocked } = useNavMenuPolicy();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [selectedDocument, setSelectedDocument] = useState<HunterDocument | null>(null);
  const [selectedPermit, setSelectedPermit] = useState<HunterPermit | null>(null);
  const [hunterInfoOverride, setHunterInfoOverride] = useState<HunterInfo | null>(null);
  const [qrCodeUrl, setQrCodeUrl] = useState<string>("");
  const [showCompletionModal, setShowCompletionModal] = useState<boolean>(false);
  const [isUploadDialogOpen, setIsUploadDialogOpen] = useState(false);

  // Précharger et mettre en cache les informations du chasseur pour ouvrir le Quitus instantanément
  const { data: cachedHunterDetail } = useQuery<HunterInfo | null>({
    queryKey: ['hunter-self-detail', user?.hunterId],
    enabled: Boolean(user?.hunterId),
    initialData: () => readOfflineSnapshot<HunterInfo>(user?.id, 'hunter_detail')?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      if (!user?.hunterId) return null;
      const existing = readOfflineSnapshot<HunterInfo>(user?.id, 'hunter_detail')?.data ?? null;
      try {
        const res = await apiRequest<HunterInfo>('GET', `/api/hunters/${user.hunterId}`);
        if (!res || (res as any).ok === false) return existing;
        const payload = ((res as any).data ?? res) as any;
        if (payload && typeof payload === 'object' && !Array.isArray(payload) && (payload.id || payload.firstName || payload.lastName)) {
          if (!isNetworkLikelyOffline()) {
            writeOfflineSnapshot(user?.id, 'hunter_detail', payload);
          }
          return payload as HunterInfo;
        }
        return existing;
      } catch {
        return existing;
      }
    },
    staleTime: 10 * 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  // Préchauffage silencieux du profil (/api/hunters/me) lorsque l'utilisateur est en ligne sur Accueil :
  // garantit une ouverture instantanée (< 10 ms) de la page Profil même après passage hors-ligne.
  useEffect(() => {
    if (!user?.id || !user?.hunterId || isNetworkLikelyOffline()) return;
    if (queryClient.getQueryData(['/api/hunters/me']) !== undefined && readOfflineSnapshot(user.id, 'hunter_me')) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (cancelled || isNetworkLikelyOffline()) return;
      try {
        const res = await apiRequest<any>('GET', '/api/hunters/me');
        const payload = (res as any)?.data ?? res;
        if (
          !cancelled &&
          payload &&
          typeof payload === 'object' &&
          !Array.isArray(payload) &&
          (payload.id || payload.firstName || payload.lastName)
        ) {
          queryClient.setQueryData(['/api/hunters/me'], payload);
          writeOfflineSnapshot(user.id, 'hunter_me', payload);
        }
      } catch {
        // Silencieux : ne jamais perturber l'écran Accueil
      }
    }, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [user?.id, user?.hunterId, queryClient]);

  const hunterInfo = hunterInfoOverride || cachedHunterDetail || null;

  const selectedPermitDesign = useResolvedCarnetDesign(
    {
      userId: user?.id ?? null,
      isGuide: false,
      permitCategoryKeys: [selectedPermit?.categoryId, selectedPermit?.type],
      permitGenres: [hunterInfo?.category, selectedPermit?.categoryId, selectedPermit?.type],
    },
    Boolean(selectedPermit)
  );
  const selectedPermitPdfStyle = selectedPermitDesign.permitPdf;

  const handleFileUpload = async (file: File, meta?: { expiryDate?: string; type?: string }) => {
    const docType = meta?.type || selectedDocument?.documentType;
    if (!user?.hunterId || !docType) {
      throw new Error('Veuillez sélectionner le type de document.');
    }
    if (docType === 'hunterPhoto' && user?.role === 'hunter') {
      throw new Error('Seuls les agents et administrateurs sont autorisés à modifier la photo de profil.');
    }

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('documentType', docType);
      if (meta?.expiryDate) formData.append('expiryDate', meta.expiryDate);

      const res = await apiRequest<any>('POST', `/api/attachments/${user.hunterId}`, formData);
      if (!res.ok) {
        const msg =
          res.error ||
          (res.data as any)?.error ||
          (res.data as any)?.message ||
          'Impossible de téléverser le document';
        throw new Error(msg);
      }

      await queryClient.invalidateQueries({ queryKey: ['hunter-documents'] });
      await queryClient.invalidateQueries({ queryKey: ['hunter-dossier-status'] });
      if (docType === 'hunterPhoto') {
        window.dispatchEvent(new CustomEvent('hunter:photo-updated'));
      }

      toast({ title: 'Succès', description: 'Le document a été téléversé avec succès' });
      setIsUploadDialogOpen(false);
    } catch (error: any) {
      console.error('Error uploading file:', error);
      toast({
        title: 'Erreur',
        description: error?.message || 'Impossible de téléverser le document',
        variant: 'destructive',
      });
      throw error;
    }
  };

  const [activeTab, setActiveTab] = useState<'home' | 'permits' | 'documents'>('home');
  const [permitsSubTab, setPermitsSubTab] = useState<'permits' | 'taxes'>('permits');
  const [showFabMenu, setShowFabMenu] = useState(false);

  // Sync activeTab with URL path (en respectant visibilité et verrouillage SuperAdmin)
  useEffect(() => {
    if (location === '/hunter/permits' && isMenuPageVisible('permits') && !isMenuPageLocked('permits')) {
      setActiveTab('permits');
    } else if (location === '/hunter/documents' && isMenuPageVisible('hunter-documents') && !isMenuPageLocked('hunter-documents')) {
      setActiveTab('documents');
    } else {
      setActiveTab('home');
    }
  }, [location, isMenuPageVisible, isMenuPageLocked]);

  // Vérifier la complétion du profil chasseur via React Query mis en cache (zéro rechargement au changement d'onglet)
  const { data: profileCompleteData, isLoading: completionStatusLoading } = useQuery({
    queryKey: ['hunter-completion-status', user?.id],
    enabled: Boolean(user && user.role === 'hunter'),
    initialData: () => readOfflineSnapshot<boolean>(user?.id, 'hunter_completion')?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<boolean>(user?.id, 'hunter_completion')?.data;
      try {
        const response = await apiRequest<{
          hasHunterProfile: boolean;
          isComplete: boolean;
        }>('GET', '/api/hunters/me/completion-status');
        if (
          response &&
          response.ok &&
          response.data &&
          !Array.isArray(response.data) &&
          typeof response.data.isComplete === 'boolean'
        ) {
          const complete = Boolean(response.data.hasHunterProfile && response.data.isComplete);
          if (!isNetworkLikelyOffline()) {
            writeOfflineSnapshot(user?.id, 'hunter_completion', complete);
          }
          return complete;
        }
        // Si erreur réseau / hors-ligne : préserver le dernier statut connu ou ne pas verrouiller un chasseur déjà inscrit
        return existing ?? Boolean(user?.hunterId);
      } catch (error) {
        console.error('Erreur lors de la vérification du statut de complétion:', error);
        return existing ?? Boolean(user?.hunterId);
      }
    },
    staleTime: 5 * 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
  });
  const isProfileComplete = user?.role === 'hunter' ? (profileCompleteData ?? true) : true;

  // Signaler au Header de masquer/afficher les boutons selon l'état du modal
  useEffect(() => {
    const evtNameRefresh = showCompletionModal ? 'hide-refresh' : 'show-refresh';
    const evtNameLogout = showCompletionModal ? 'hide-logout' : 'show-logout';
    window.dispatchEvent(new Event(evtNameRefresh));
    window.dispatchEvent(new Event(evtNameLogout));
    if (showCompletionModal) {
      // Message d'accompagnement pour guider l'utilisateur
      try {
        toast({
          title: "Bienvenue",
          description: "Complétez votre profil chasseur pour accéder à toutes les fonctionnalités.",
        });
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    }
    return () => {
      // En cas de démontage, réafficher par défaut
      window.dispatchEvent(new Event('show-refresh'));
      window.dispatchEvent(new Event('show-logout'));
    };
  }, [showCompletionModal]);

  // Récupération des permis (préserve le snapshot local lors des reconnexions pour éviter tout flash "Aucun permis")
  const hasPermitsSnapshot = Boolean(readOfflineSnapshot<HunterPermit[]>(user?.id, 'hunter_permits'));
  const {
    data: permits = [],
    isLoading: permitsLoading,
    isFetching: permitsFetching,
    isFetched: permitsFetched,
    error: permitsError,
  } = useQuery({
    queryKey: ['hunter-permits', user?.id],
    enabled: Boolean(user?.id),
    initialData: () => readOfflineSnapshot<HunterPermit[]>(user?.id, 'hunter_permits')?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<HunterPermit[]>(user?.id, 'hunter_permits')?.data;
      try {
        const response = await apiRequest<HunterPermit[]>('GET', '/api/permits/hunter/my-permits');
        if (!response) {
          return existing ?? [];
        }
        // Si l'API répond avec une erreur transitoire (ex: reconnexion après veille), préserver le snapshot existant
        if ((response as any).ok === false) {
          if (existing && existing.length > 0) return existing;
          return isNetworkLikelyOffline() ? (existing ?? []) : ([] as HunterPermit[]);
        }
        const list = (Array.isArray(response) ? response : (response as any)?.data || []) as HunterPermit[];
        if (isNetworkLikelyOffline()) {
          return list.length > 0 ? list : (existing ?? list);
        }
        writeOfflineSnapshot(user?.id, 'hunter_permits', list);
        return list;
      } catch (err) {
        if (existing) return existing;
        if (isNetworkLikelyOffline()) return [] as HunterPermit[];
        throw err;
      }
    },
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
    refetchIntervalInBackground: false,
    staleTime: 5 * 60_000,
  });

  const { config: carnetDesignConfig } = useCarnetDesignConfig(Boolean(user?.id));
  const branding = useAppBranding();
  const noPermitNotice = sanitizeNoPermitNotice(carnetDesignConfig?.noPermitNotice);
  const isWaitingInitialPermits =
    permitsLoading || (!permitsFetched && !hasPermitsSnapshot && permitsFetching);

  // Récupération des documents
  const { data: documents = [], isLoading: documentsLoading, error: documentsError } = useQuery({
    queryKey: ['hunter-documents', user?.id],
    enabled: Boolean(user?.id),
    initialData: () => readOfflineSnapshot<HunterDocument[]>(user?.id, 'hunter_documents')?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<HunterDocument[]>(user?.id, 'hunter_documents')?.data;
      try {
        const response = await apiRequest<HunterDocument[]>('GET', '/api/hunters/my-documents');
        if (!response) {
          return existing ?? [];
        }
        // Si l'API répond avec une erreur (ex: 400/404 pour nouveau compte), préserver le snapshot si hors-ligne
        if ((response as any).ok === false) {
          return isNetworkLikelyOffline() ? (existing ?? []) : ([] as HunterDocument[]);
        }
        const list = (Array.isArray(response) ? response : (response as any)?.data || []) as HunterDocument[];
        if (isNetworkLikelyOffline()) {
          return list.length > 0 ? list : (existing ?? list);
        }
        writeOfflineSnapshot(user?.id, 'hunter_documents', list);
        return list;
      } catch (err) {
        if (existing) return existing;
        if (isNetworkLikelyOffline()) return [] as HunterDocument[];
        throw err;
      }
    },
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
    refetchIntervalInBackground: false,
    staleTime: 5 * 60_000,
  });

  // Vérification de l'association avec un guide + compteur temps réel de déclarations à valider + mode validation directe
  const { data: guideStatus } = useQuery({
    queryKey: ['hunter-active-guide', user?.id],
    enabled: Boolean(user?.id),
    initialData: () =>
      readOfflineSnapshot<{
        hasActiveGuide: boolean;
        pendingDeclarationsCount?: number;
        autoApproveImmediate?: boolean;
      }>(
        user?.id,
        'hunter_active_guide'
      )?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<{
        hasActiveGuide: boolean;
        pendingDeclarationsCount?: number;
        autoApproveImmediate?: boolean;
      }>(user?.id, 'hunter_active_guide')?.data;
      try {
        const response = await apiRequest<{
          hasActiveGuide: boolean;
          pendingDeclarationsCount?: number;
          autoApproveImmediate?: boolean;
        }>('GET', '/api/hunters/me/active-guide');
        if (
          response &&
          response.ok &&
          response.data &&
          !Array.isArray(response.data) &&
          typeof response.data.hasActiveGuide === 'boolean'
        ) {
          const normalized = {
            hasActiveGuide: response.data.hasActiveGuide,
            pendingDeclarationsCount: Math.max(0, Number(response.data.pendingDeclarationsCount ?? 0)),
            autoApproveImmediate: Boolean(response.data.autoApproveImmediate),
          };
          if (!isNetworkLikelyOffline()) {
            writeOfflineSnapshot(user?.id, 'hunter_active_guide', normalized);
          }
          return normalized;
        }
      } catch {
        // Fallback sécurisé
      }
      return existing ?? { hasActiveGuide: false, pendingDeclarationsCount: 0, autoApproveImmediate: false };
    },
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!user?.id || typeof window === 'undefined') return;
    const onRefreshGuideStatus = () => {
      void queryClient.invalidateQueries({ queryKey: ['hunter-active-guide', user.id] });
    };
    window.addEventListener('carnet-socket-updated', onRefreshGuideStatus);
    window.addEventListener('scodi:manual-refresh', onRefreshGuideStatus);
    return () => {
      window.removeEventListener('carnet-socket-updated', onRefreshGuideStatus);
      window.removeEventListener('scodi:manual-refresh', onRefreshGuideStatus);
    };
  }, [user?.id, queryClient]);

  // Statut de vérification / validation du dossier par l'administration (tenant compte de la campagne)
  const { data: dossierStatus } = useQuery({
    queryKey: ['hunter-dossier-status', user?.id],
    enabled: Boolean(user?.id),
    initialData: () =>
      readOfflineSnapshot<{
        status: 'pending' | 'validated' | 'rejected';
        invalidatedDocs: string[];
        reason: string | null;
        campaignOpen?: boolean;
        campaignYear?: string | null;
        expiredForNewCampaign?: boolean;
      }>(user?.id, 'hunter_dossier_status')?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<{
        status: 'pending' | 'validated' | 'rejected';
        invalidatedDocs: string[];
        reason: string | null;
        campaignOpen?: boolean;
        campaignYear?: string | null;
        expiredForNewCampaign?: boolean;
      }>(user?.id, 'hunter_dossier_status')?.data;
      try {
        const response: any = await apiRequest('GET', '/api/hunters/me/dossier-status');
        const payload = response?.data || response;
        if (payload && !Array.isArray(payload) && payload.status) {
          const parsed = payload as {
            status: 'pending' | 'validated' | 'rejected';
            invalidatedDocs: string[];
            reason: string | null;
            campaignOpen?: boolean;
            campaignYear?: string | null;
            expiredForNewCampaign?: boolean;
          };
          if (!isNetworkLikelyOffline()) {
            writeOfflineSnapshot(user?.id, 'hunter_dossier_status', parsed);
          }
          return parsed;
        }
      } catch {
        // Fallback sécurisé : préserver le dernier statut connu
      }
      return (
        existing ?? {
          status: 'pending' as const,
          invalidatedDocs: [] as string[],
          reason: null as string | null,
          campaignOpen: true,
          campaignYear: null as string | null,
          expiredForNewCampaign: false,
        }
      );
    },
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    staleTime: 5 * 60_000,
  });

  // Taxes d'abattage payées par le chasseur (liées à ses permis)
  const { data: hunterTaxes = [], isLoading: taxesLoading } = useQuery({
    queryKey: ['hunter-taxes', user?.hunterId],
    enabled: Boolean(user?.hunterId),
    initialData: () => readOfflineSnapshot<any[]>(user?.id, 'hunter_taxes')?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<any[]>(user?.id, 'hunter_taxes')?.data;
      try {
        const response: any = await apiRequest('GET', `/api/taxes/hunter/${user?.hunterId}`);
        const list = Array.isArray(response) ? response : Array.isArray(response?.data) ? response.data : [];
        if (isNetworkLikelyOffline()) {
          return list.length > 0 ? list : (existing ?? list);
        }
        if (response?.ok !== false) {
          writeOfflineSnapshot(user?.id, 'hunter_taxes', list);
        }
        return list;
      } catch {
        return existing ?? [];
      }
    },
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    staleTime: 5 * 60_000,
  });

  // Filtrage des permis par statut (utilisant les statuts calculés côté serveur)
  // Toujours opérer sur des tableaux pour éviter les erreurs de type
  const permitsArr = Array.isArray(permits) ? permits : [];
  const documentsArr = Array.isArray(documents) ? documents : [];
  const taxesArr = Array.isArray(hunterTaxes) ? hunterTaxes : [];

  const activePermits = permitsArr.filter((p: HunterPermit) => {
    console.log(`[Dashboard] Filtrage permis ${p.permitNumber}: status=${p.status}, expiryDate=${p.expiryDate}`);
    return p.status === 'active';
  });
  const expiredPermits = permitsArr.filter((p: HunterPermit) => p.status === 'expired');
  const suspendedPermits = permitsArr.filter((p: HunterPermit) => p.status === 'suspended');

  console.log('[Dashboard] Permis actifs:', activePermits.length, activePermits);
  console.log('[Dashboard] Permis expirés:', expiredPermits.length);
  console.log('[Dashboard] Permis suspendus:', suspendedPermits.length);

  // Calcul des permis arrivant à expiration (parmi les actifs, vérifier la date)
  const expiringSoonPermits = activePermits.filter((p: HunterPermit) => {
    const expiryDate = new Date(p.expiryDate);
    const thirtyDaysFromNow = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    return expiryDate <= thirtyDaysFromNow;
  });

  const handleViewDocument = (doc: HunterDocument) => {
    setSelectedDocument(doc);
  };

  const [downloadingPermitPdf, setDownloadingPermitPdf] = useState(false);
  const [showQrFullscreen, setShowQrFullscreen] = useState(false);

  const handleDownloadPermit = async () => {
    if (!selectedPermit || downloadingPermitPdf) return;
    setDownloadingPermitPdf(true);
    try {
      const serviceLocation = selectedPermit.metadata?.createdByUser?.region
        ? `IREF/${selectedPermit.metadata.createdByUser.region}`
        : selectedPermit.metadata?.createdByUser?.departement
        ? `SECTEUR/${selectedPermit.metadata.createdByUser.departement}`
        : 'DEFCCS';
      const hunterFullName = hunterInfo
        ? `${hunterInfo.lastName.toUpperCase()} ${hunterInfo.firstName.toUpperCase()}`.trim()
        : `${user?.lastName || ''} ${user?.firstName || ''}`.trim() || '-';
      const outcome = await downloadPermitPdfCard({
        permitNumber: selectedPermit.permitNumber,
        permitType: selectedPermit.categoryId || selectedPermit.type,
        hunterFullName,
        priceText: `${Number(selectedPermit.price || 0).toLocaleString('fr-FR')} FCFA`,
        issueDateText: format(new Date(selectedPermit.issueDate), "dd/MM/yyyy"),
        expiryDateText: format(new Date(selectedPermit.expiryDate), "dd/MM/yyyy"),
        receiptNumber: selectedPermit.receiptNumber || 'N/A',
        serviceLocation,
        qrCodeUrl,
        style: selectedPermitPdfStyle,
      });
      toast({
        title: outcome === 'shared' ? 'Permis prêt' : 'Permis téléchargé',
        description: `Le PDF du permis ${selectedPermit.permitNumber} a été généré.`,
      });
    } catch (err: any) {
      toast({
        title: 'Erreur de téléchargement',
        description: err?.message || 'Impossible de générer le PDF du permis.',
        variant: 'destructive',
      });
    } finally {
      setDownloadingPermitPdf(false);
    }
  };

  const handleViewPermitDetails = async (permit: HunterPermit) => {
    setSelectedPermit(permit);

    try {
      // Utiliser immédiatement les informations chasseur en cache React Query (zéro latence au retour d'onglet)
      let hunterData: HunterInfo | null =
        cachedHunterDetail && Number(cachedHunterDetail.id) === Number(permit.hunterId)
          ? cachedHunterDetail
          : hunterInfoOverride && Number(hunterInfoOverride.id) === Number(permit.hunterId)
            ? hunterInfoOverride
            : null;

      if (!hunterData) {
        const hunterResponse = await queryClient.fetchQuery({
          queryKey: ['hunter-self-detail', permit.hunterId],
          queryFn: async () => {
            const res = await apiRequest<HunterInfo>('GET', `/api/hunters/${permit.hunterId}`);
            return res ? (((res as any).data || res) as HunterInfo) : null;
          },
          staleTime: 10 * 60_000,
        });
        hunterData = hunterResponse || null;
      }

      if (!hunterData) return;
      setHunterInfoOverride(hunterData);

      const renewalCount = permit.renewalCount ||
                         permit.metadata?.renewalCount ||
                         (Array.isArray(permit.renewals) ? permit.renewals.length : 0) ||
                         (Array.isArray(permit.metadata?.renewals) ? permit.metadata.renewals.length : 0);

      const qrCacheKey = `${permit.id}:${permit.permitNumber}:${permit.status}:${permit.expiryDate}:${renewalCount}:${hunterData.idNumber || ''}:${hunterData.weaponReference || ''}`;
      const cachedQr = hunterPermitQrCache.get(qrCacheKey);
      if (cachedQr) {
        setQrCodeUrl(cachedQr);
        return;
      }

      const emetteur = permit.metadata?.createdByUser?.region ?
        `Service des Eaux et Forêts IREF/${permit.metadata.createdByUser.region}` :
        permit.metadata?.createdByUser?.departement ?
        `Service des Eaux et Forêts Secteur/${permit.metadata.createdByUser.departement}` :
        'Service des Eaux et Forêts DEFCCS';

      let qrData = `Numéro de Permis: ${permit.permitNumber}\n` +
        `Nom: ${hunterData.lastName}\n` +
        `Prénom: ${hunterData.firstName}\n` +
        `N° Pièce d'identité: ${hunterData.idNumber}\n` +
        `Type de permis: ${permit.categoryId || permit.type}\n` +
        `Date d'émission: ${new Date(permit.issueDate).toLocaleDateString('fr-FR')}\n` +
        `Date d'expiration: ${new Date(permit.expiryDate).toLocaleDateString('fr-FR')}\n` +
        `Prix: ${Number(permit.price).toLocaleString()} FCFA\n` +
        `N° Quittance: ${permit.receiptNumber || ''}\n` +
        `Émetteur: ${emetteur}\n`;

      if (hunterData.weaponType && hunterData.weaponType !== 'nan') {
        qrData += `Information de l'arme:\n`;
        qrData += `Type: ${hunterData.weaponType}\n`;
        if (hunterData.weaponBrand && hunterData.weaponBrand !== 'nan') {
          qrData += `Marque: ${hunterData.weaponBrand}\n`;
        }
        if (hunterData.weaponCaliber && hunterData.weaponCaliber !== 'nan') {
          qrData += `Calibre: ${hunterData.weaponCaliber}\n`;
        }
        if (hunterData.weaponReference && hunterData.weaponReference !== 'nan') {
          qrData += `Référence: ${hunterData.weaponReference}\n`;
        }
        qrData += `\n`;
      }

      if (renewalCount > 0) {
        qrData += `Renouvellements (${renewalCount}):\n`;
        qrData += `  1. ${new Date(permit.issueDate).toLocaleDateString('fr-FR')} ${new Date(permit.issueDate).toLocaleTimeString('fr-FR', {hour: '2-digit', minute: '2-digit'})} - Par: ${permit.metadata?.createdByUser?.firstName || 'Admin'} ${permit.metadata?.createdByUser?.lastName || 'SENE'} - ${emetteur}\n`;
      }

      qrData += `Statut: ${permit.status === 'active' ? 'Actif' : permit.status === 'suspended' ? 'Suspendu' : 'Expiré'}`;

      // Générer l'image QR Code localement puis superposer le logo (mis en cache)
      try {
        const [baseQrUrl, logoImg] = await Promise.all([
          QRCode.toDataURL(qrData, {
            width: 300,
            margin: 1,
            color: { dark: '#000000', light: '#FFFFFF' },
          }),
          loadForetsLogoOnce(),
        ]);

        if (!logoImg) {
          hunterPermitQrCache.set(qrCacheKey, baseQrUrl);
          setQrCodeUrl(baseQrUrl);
          return;
        }

        const qrImg = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = baseQrUrl;
        });

        const size = 300;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          hunterPermitQrCache.set(qrCacheKey, baseQrUrl);
          setQrCodeUrl(baseQrUrl);
          return;
        }
        ctx.drawImage(qrImg, 0, 0, size, size);

        const logoScale = 0.15;
        const logoW = Math.floor(size * logoScale);
        const logoH = Math.floor(size * logoScale);
        const logoX = Math.floor((size - logoW) / 2);
        const logoY = Math.floor((size - logoH) / 2);
        ctx.drawImage(logoImg, logoX, logoY, logoW, logoH);

        const composedUrl = canvas.toDataURL('image/png');
        hunterPermitQrCache.set(qrCacheKey, composedUrl);
        setQrCodeUrl(composedUrl);
      } catch (qrError) {
        console.error('[DEBUG] Erreur génération/overlay QR Code:', qrError);
        setQrCodeUrl('');
      }
    } catch (error) {
      console.error('[DEBUG] Erreur lors du chargement des informations du chasseur:', error);
      setHunterInfoOverride(null);
    }
  };

  const hasInitialCache =
    permitsArr.length > 0 ||
    documentsArr.length > 0 ||
    profileCompleteData !== undefined ||
    cachedHunterDetail != null ||
    dossierStatus !== undefined;
  if (!isNetworkLikelyOffline() && !hasInitialCache && (permitsLoading || documentsLoading || completionStatusLoading)) {
    return (
      <div className="fixed inset-0 flex flex-col overflow-hidden bg-slate-50">
        <AgentTopHeader />
        <div className="flex-1 flex items-center justify-center">
          <LoadingState message="Chargement de votre espace chasseur..." />
        </div>
      </div>
    );
  }

  return (
    <div data-status-bar-color="#064E3B" className="fixed inset-0 flex flex-col overflow-hidden bg-slate-50">
      <AgentTopHeader />
      
      {activeTab === 'home' ? (
        <div
          className="flex-1 min-h-0 flex flex-col justify-between overflow-hidden px-4 pt-1.5"
          style={{ paddingBottom: 'calc(4.5rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="flex flex-col justify-center gap-2 sm:gap-2.5 my-auto">
            {/* Logo and Title */}
            <div className="flex flex-col items-center gap-1 pb-0.5 pt-0.5">
              <img
                src={branding.appLogoUrl}
                alt={branding.appName}
                className="h-11 sm:h-14 object-contain"
              />
              <p className="max-w-xs text-center text-[11px] font-bold leading-tight text-gray-700">
                {branding.appSubtitle}
              </p>
            </div>

            {/* Action Icons Grid - épuré sans cartes de fond, calé au viewport sans défilement */}
            <div className="relative z-10 mx-auto w-full max-w-md pt-0.5">
              <div className="grid grid-cols-2 gap-x-4 gap-y-3.5 sm:gap-x-6 sm:gap-y-5">
                {(() => {
                  const showDemande = isMenuPageVisible('permit-requests');
                  const lockDemande = isMenuPageLocked('permit-requests');
                  const showReports = isMenuPageVisible('hunting-activities');
                  const lockReports = isMenuPageLocked('hunting-activities');
                  const showPermits = isMenuPageVisible('permits');
                  const lockPermits = isMenuPageLocked('permits');
                  const showDocuments = isMenuPageVisible('hunter-documents');
                  const lockDocuments = isMenuPageLocked('hunter-documents');

                  return (
                    <>
                      {/* Demande de permis */}
                      {showDemande && (
                      <motion.button
                        whileTap={!lockDemande ? { scale: 0.95 } : {}}
                        disabled={lockDemande}
                        onClick={() => {
                          if (lockDemande) return;
                          if (!isProfileComplete) {
                            setShowCompletionModal(true);
                          } else {
                            setLocation('/permit-request');
                          }
                        }}
                        className={`group relative flex flex-col items-center justify-center gap-2 rounded-2xl bg-transparent p-2 text-center transition-transform duration-200 ${
                          !lockDemande
                            ? 'hover:scale-[1.03] active:scale-95 cursor-pointer'
                            : 'opacity-65 cursor-not-allowed'
                        }`}
                      >
                        <div className="relative h-20 w-20 sm:h-24 sm:w-24 flex items-center justify-center shrink-0">
                          <div
                            className={`h-20 w-20 sm:h-24 sm:w-24 rounded-[22px] flex items-center justify-center shadow-md transition-shadow ${
                              !lockDemande
                                ? 'bg-gradient-to-br from-emerald-500 to-green-600 shadow-emerald-600/20'
                                : 'bg-slate-400 shadow-slate-400/20'
                            }`}
                          >
                            <ShieldCheck className="h-10 w-10 sm:h-12 sm:w-12 text-white" strokeWidth={2} />
                          </div>
                          {lockDemande && (
                            <span
                              className="absolute -top-1 -right-1 h-6 w-6 rounded-full bg-slate-200 text-slate-700 border-2 border-slate-50 flex items-center justify-center shadow-xs"
                              title="Verrouillé"
                            >
                              <Lock className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="block text-[13px] sm:text-sm font-bold text-slate-800 leading-tight">Demande</span>
                          <span className="block text-[11px] font-medium text-slate-500 mt-0.5">de permis</span>
                        </div>
                      </motion.button>
                      )}

                      {/* Prélèvement -> liste Mes Activités */}
                      {showReports && (
                      <motion.button
                        whileTap={!lockReports ? { scale: 0.95 } : {}}
                        disabled={lockReports}
                        onClick={() => {
                          if (!lockReports) setLocation('/hunting-activities');
                        }}
                        className={`group relative flex flex-col items-center justify-center gap-2 rounded-2xl bg-transparent p-2 text-center transition-transform duration-200 ${
                          !lockReports
                            ? 'hover:scale-[1.03] active:scale-95 cursor-pointer'
                            : 'opacity-65 cursor-not-allowed grayscale'
                        }`}
                      >
                        <div className="relative h-20 w-20 sm:h-24 sm:w-24 flex items-center justify-center shrink-0">
                          <img
                            src="/assets/icons/hunter/prelevement.png"
                            alt="Prélèvement"
                            width={96}
                            height={96}
                            decoding="async"
                            className="h-20 w-20 sm:h-24 sm:w-24 object-contain drop-shadow-sm select-none pointer-events-none"
                          />
                          {lockReports && (
                            <span
                              className="absolute -top-1 -right-1 h-6 w-6 rounded-full bg-slate-200 text-slate-700 border-2 border-slate-50 flex items-center justify-center shadow-xs"
                              title="Verrouillé"
                            >
                              <Lock className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="block text-[13px] sm:text-sm font-bold text-slate-800 leading-tight">Prélèvement</span>
                        </div>
                      </motion.button>
                      )}

                      {/* Mes permis */}
                      {showPermits && (
                      <motion.button
                        whileTap={!lockPermits ? { scale: 0.95 } : {}}
                        disabled={lockPermits}
                        onClick={() => {
                          if (!lockPermits) {
                            setActiveTab('permits'); setLocation('/hunter/permits');
                          }
                        }}
                        className={`group relative flex flex-col items-center justify-center gap-2 rounded-2xl bg-transparent p-2 text-center transition-transform duration-200 ${
                          !lockPermits
                            ? 'hover:scale-[1.03] active:scale-95 cursor-pointer'
                            : 'opacity-65 cursor-not-allowed grayscale'
                        }`}
                      >
                        <div className="relative h-20 w-20 sm:h-24 sm:w-24 flex items-center justify-center shrink-0">
                          <img
                            src="/assets/icons/hunter/mes-permis.png"
                            alt="Mes permis"
                            width={96}
                            height={96}
                            decoding="async"
                            className="h-20 w-20 sm:h-24 sm:w-24 object-contain drop-shadow-sm select-none pointer-events-none"
                          />
                          {lockPermits && (
                            <span
                              className="absolute -top-1 -right-1 h-6 w-6 rounded-full bg-slate-200 text-slate-700 border-2 border-slate-50 flex items-center justify-center shadow-xs"
                              title="Verrouillé"
                            >
                              <Lock className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="block text-[13px] sm:text-sm font-bold text-slate-800 leading-tight">Mes permis</span>
                          <span className="block text-[11px] font-medium text-slate-500 mt-0.5">{activePermits.length} actif{activePermits.length !== 1 ? 's' : ''}</span>
                        </div>
                      </motion.button>
                      )}

                      {/* Mes documents */}
                      {showDocuments && (
                      <motion.button
                        whileTap={!lockDocuments ? { scale: 0.95 } : {}}
                        disabled={lockDocuments}
                        onClick={() => {
                          if (lockDocuments) return;
                          if (!isProfileComplete) {
                            setShowCompletionModal(true);
                          } else {
                            setActiveTab('documents'); setLocation('/hunter/documents');
                          }
                        }}
                        className={`group relative flex flex-col items-center justify-center gap-2 rounded-2xl bg-transparent p-2 text-center transition-transform duration-200 ${
                          !lockDocuments
                            ? 'hover:scale-[1.03] active:scale-95 cursor-pointer'
                            : 'opacity-65 cursor-not-allowed grayscale'
                        }`}
                      >
                        <div className="relative h-20 w-20 sm:h-24 sm:w-24 flex items-center justify-center shrink-0">
                          <img
                            src="/assets/icons/hunter/documents.png"
                            alt="Documents"
                            width={96}
                            height={96}
                            decoding="async"
                            className="h-20 w-20 sm:h-24 sm:w-24 object-contain drop-shadow-sm select-none pointer-events-none"
                          />
                          {lockDocuments && (
                            <span
                              className="absolute -top-1 -right-1 h-6 w-6 rounded-full bg-slate-200 text-slate-700 border-2 border-slate-50 flex items-center justify-center shadow-xs"
                              title="Verrouillé"
                            >
                              <Lock className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="block text-[13px] sm:text-sm font-bold text-slate-800 leading-tight">Documents</span>
                          <span className="block text-[11px] font-medium text-slate-500 mt-0.5">pièces jointes</span>
                        </div>
                      </motion.button>
                      )}

                    </>
                  );
                })()}

                {/* Déclarations du Guide - Masqué lorsque la validation directe est activée (sauf reliquat en attente) */}
                {(() => {
                  const pendingCount = Math.max(0, Number(guideStatus?.pendingDeclarationsCount ?? 0));
                  const autoApproveDirect = Boolean(guideStatus?.autoApproveImmediate);
                  const shouldShowGuideButton =
                    isMenuPageVisible('hunting-activities') &&
                    !isMenuPageLocked('hunting-activities') &&
                    (pendingCount > 0 || (Boolean(guideStatus?.hasActiveGuide) && !autoApproveDirect));
                  if (!shouldShowGuideButton) return null;
                  return (
                    <motion.button
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setLocation('/hunting-declarations')}
                      className={`col-span-2 group relative flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors active:bg-slate-50 ${
                        pendingCount > 0
                          ? 'border-amber-300 bg-amber-50/60 hover:border-amber-400 hover:bg-amber-50'
                          : 'border-slate-200/90 bg-white hover:border-blue-300 hover:bg-blue-50/40'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="relative h-11 w-11 rounded-xl bg-blue-600 flex items-center justify-center shadow-xs shrink-0">
                          <Users className="h-5 w-5 text-white" strokeWidth={2} />
                          {pendingCount > 0 && (
                            <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center border-2 border-white shadow-sm">
                              {pendingCount > 99 ? '99+' : pendingCount}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <span className="block text-[13px] font-bold text-slate-800 leading-tight truncate">
                            Déclarations du Guide
                          </span>
                          <span className={`block text-[11px] font-medium mt-0.5 truncate ${
                            pendingCount > 0 ? 'text-amber-800' : 'text-slate-500'
                          }`}>
                            {pendingCount > 0
                              ? `${pendingCount} déclaration${pendingCount > 1 ? 's' : ''} en attente de validation`
                              : 'Valider/invalider et association'}
                          </span>
                        </div>
                      </div>
                      <ChevronRight className={`h-5 w-5 shrink-0 transition-transform group-hover:translate-x-1 ${
                        pendingCount > 0 ? 'text-amber-600' : 'text-blue-600'
                      }`} strokeWidth={2.5} />
                    </motion.button>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Footer Blasons calé en bas sans déborder */}
          <div className="mt-1 flex items-center justify-center gap-6 py-1.5 border-t border-slate-200 shrink-0">
            <img src={branding.emblemLeftUrl} alt="Blason" className="h-10 sm:h-14 object-contain opacity-70" />
            <img
              src={branding.emblemRightUrl || getAppLogo()}
              alt="Eaux et Forêts"
              className="h-10 sm:h-14 object-contain mix-blend-multiply opacity-70"
            />
          </div>
        </div>
      ) : (
      <CitesMobileScrollArea
        itemCount={
          activeTab === 'permits'
            ? permitsSubTab === 'taxes'
              ? taxesArr.length
              : permitsArr.length
            : documentsArr.length
        }
        endLabel={
          activeTab === 'permits'
            ? permitsSubTab === 'taxes'
              ? 'Fin des taxes'
              : 'Fin des permis'
            : 'Fin des documents'
        }
        contentClassName="space-y-4 px-4 pb-28 pt-4"
      >

        {activeTab === 'permits' && (
          <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 max-w-6xl">
              <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                {permitsSubTab === 'permits' ? (
                  <>
                    <CreditCard className="w-5 h-5 text-green-600" /> Mes Permis
                  </>
                ) : (
                  <>
                    <FileText className="w-5 h-5 text-amber-600" /> Mes Taxes d&apos;abattage
                  </>
                )}
              </h2>

              {/* Sélecteur d'onglets discret : Permis / Taxes */}
              <div className="inline-flex items-center rounded-xl bg-slate-100 p-1 border border-slate-200/80">
                <button
                  type="button"
                  onClick={() => setPermitsSubTab('permits')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    permitsSubTab === 'permits'
                      ? 'bg-white text-emerald-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  Permis
                  {permitsArr.length > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-100 text-emerald-800">
                      {permitsArr.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setPermitsSubTab('taxes')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    permitsSubTab === 'taxes'
                      ? 'bg-white text-amber-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  Taxes
                  {taxesArr.length > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] bg-amber-100 text-amber-800">
                      {taxesArr.length}
                    </span>
                  )}
                </button>
              </div>
            </div>

        {permitsSubTab === 'taxes' ? (
          taxesLoading ? (
            <LoadingState message="Chargement de vos taxes..." />
          ) : taxesArr.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="Aucune taxe d'abattage"
              description="Les taxes d'abattage (phacochère, grand gibier, etc.) liées à vos permis apparaîtront ici dès leur paiement."
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 max-w-6xl">
              {taxesArr.map((tax: any) => (
                <motion.div
                  key={tax.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3 }}
                  className="w-full sm:max-w-[380px] h-full flex flex-col rounded-2xl border border-amber-200 bg-gradient-to-br from-white via-amber-50/40 to-amber-50 overflow-hidden shadow-sm hover:shadow-md transition-all"
                >
                  <div className="h-1.5 w-full bg-gradient-to-r from-amber-600 via-amber-500 to-orange-400 shrink-0" />
                  <div className="p-4 flex flex-col gap-2.5 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 capitalize truncate">
                          {tax.animalType || 'Taxe d’abattage'}
                        </div>
                        {tax.taxNumber && (
                          <div className="text-[11px] text-slate-500 font-mono truncate">{tax.taxNumber}</div>
                        )}
                      </div>
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-900 border border-amber-200 shrink-0">
                        Qté : {tax.quantity ?? 1}
                      </span>
                    </div>

                    <div className="flex flex-col items-start gap-1.5">
                      <span className="inline-flex items-center max-w-full px-2.5 py-1 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg truncate">
                        Permis : {tax.permitNumber || '-'}
                      </span>
                      <span className="inline-flex items-center max-w-full px-2.5 py-1 text-xs font-medium bg-white text-slate-700 border border-slate-200 rounded-lg truncate">
                        Quittance : {tax.receiptNumber || '-'}
                      </span>
                    </div>

                    <div className="pt-2.5 mt-auto border-t border-amber-100 flex items-center justify-between gap-2 text-xs">
                      <div className="font-bold text-sm text-emerald-800">
                        {Number(tax.amount || 0).toLocaleString('fr-FR')} FCFA
                      </div>
                      {tax.issueDate && (
                        <div className="text-slate-500">
                          <span className="text-slate-400">Payé le :</span>{' '}
                          <span className="font-medium text-slate-700">
                            {format(new Date(tax.issueDate), "dd/MM/yyyy")}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          )
        ) : isWaitingInitialPermits ? (
          <LoadingState message="Chargement de vos permis..." />
        ) : permitsError ? (
          <ErrorState
            title="Erreur de chargement"
            message="Impossible de charger vos permis. Veuillez réessayer."
          />
        ) : permitsArr.length === 0 ? (
          noPermitNotice.visible ? (() => {
            const palette = CARNET_SECTION_COLORS[noPermitNotice.colorPreset] || CARNET_SECTION_COLORS.amber;
            const mandatoryList = noPermitNotice.mandatoryItems
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean);
            const optionalList = noPermitNotice.optionalItems
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean);
            return (
              <div
                className="rounded-lg p-5 sm:p-6 border"
                style={{ backgroundColor: palette.bg, borderColor: palette.border }}
              >
                <div className="flex items-start gap-3 sm:gap-4">
                  <div
                    className="p-2 rounded-lg shrink-0"
                    style={{ backgroundColor: `${palette.border}22` }}
                  >
                    <AlertCircle className="w-6 h-6" style={{ color: palette.title }} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-semibold mb-2" style={{ color: palette.title }}>
                      {noPermitNotice.title}
                    </h3>
                    {noPermitNotice.introText && (
                      <p className="text-sm mb-4 whitespace-pre-line" style={{ color: palette.text }}>
                        {noPermitNotice.introText}
                      </p>
                    )}
                    {(mandatoryList.length > 0 || optionalList.length > 0) && (
                      <div
                        className="bg-white rounded-lg p-4 border"
                        style={{ borderColor: `${palette.border}55` }}
                      >
                        {mandatoryList.length > 0 && (
                          <>
                            {noPermitNotice.mandatoryTitle && (
                              <h4 className="font-medium mb-3" style={{ color: palette.title }}>
                                {noPermitNotice.mandatoryTitle}
                              </h4>
                            )}
                            <ul className="space-y-2 text-sm" style={{ color: palette.text }}>
                              {mandatoryList.map((item, idx) => (
                                <li key={idx} className="flex items-center gap-2">
                                  <div
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: palette.border }}
                                  />
                                  <span>{item}</span>
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                        {optionalList.length > 0 && (
                          <>
                            {noPermitNotice.optionalTitle && (
                              <h4
                                className={`font-medium mb-2 ${mandatoryList.length > 0 ? 'mt-4' : ''}`}
                                style={{ color: palette.title }}
                              >
                                {noPermitNotice.optionalTitle}
                              </h4>
                            )}
                            <ul className="space-y-2 text-sm" style={{ color: palette.text }}>
                              {optionalList.map((item, idx) => (
                                <li key={idx} className="flex items-center gap-2">
                                  <div
                                    className="w-2 h-2 rounded-full shrink-0 opacity-60"
                                    style={{ backgroundColor: palette.border }}
                                  />
                                  <span>{item}</span>
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                      </div>
                    )}
                    {noPermitNotice.importantNote && (
                      <div
                        className="mt-4 p-3 rounded-lg"
                        style={{ backgroundColor: `${palette.border}22` }}
                      >
                        <p className="text-sm whitespace-pre-line" style={{ color: palette.title }}>
                          <strong>Important :</strong> {noPermitNotice.importantNote}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })() : (
            <EmptyState
              icon={CreditCard}
              title="Aucun permis actif"
              description="Aucun permis de chasse n'est actif sur votre compte pour le moment."
            />
          )
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 max-w-6xl">
            {permitsArr.map((permit: HunterPermit) => (
              <PermitCard key={permit.id} item={permit} onViewDetails={handleViewPermitDetails} user={user} />
            ))}
          </div>
        )}
          </motion.div>
        )}

        {activeTab === 'documents' && (
          <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 max-w-6xl">
              <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                <FolderOpen className="w-5 h-5 text-green-600" /> Mes Documents
              </h2>
              <Button
                type="button"
                size="sm"
                onClick={() => setIsUploadDialogOpen(true)}
                className="bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl gap-1.5 shadow-sm"
              >
                <Plus className="w-4 h-4" />
                Ajouter un document
              </Button>
            </div>

            {dossierStatus?.status === 'rejected' && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900 space-y-1">
                <div className="font-semibold flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
                  Pièce(s) invalidée(s) par l&apos;administration
                </div>
                {dossierStatus.invalidatedDocs?.length > 0 && (
                  <p className="text-xs">
                    <strong>À remplacer :</strong>{' '}
                    {dossierStatus.invalidatedDocs.map((c) => getDocumentLabel(c)).join(', ')}
                  </p>
                )}
                {dossierStatus.reason && (
                  <p className="text-xs">
                    <strong>Motif :</strong> {dossierStatus.reason}
                  </p>
                )}
                <p className="text-xs text-red-700">
                  Téléversez à nouveau les pièces concernées via le bouton <strong>+</strong> ci-dessous pour soumettre votre dossier à une nouvelle vérification.
                </p>
              </div>
            )}

        {documentsError ? (
          <ErrorState
            title="Erreur de chargement"
            message="Impossible de charger vos documents. Veuillez réessayer."
          />
        ) : documentsArr.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="Aucun document trouvé"
            description="Vos documents téléversés apparaîtront ici"
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 max-w-6xl">
            {documentsArr.map((doc: HunterDocument) => (
              <DocumentCard
                key={doc.id}
                doc={doc}
                onView={handleViewDocument}
                isInvalidated={Boolean(dossierStatus?.invalidatedDocs?.includes(doc.documentType))}
              />
            ))}
          </div>
        )}
          </motion.div>
        )}

      {/* Modal de visualisation des documents - Proportionné mobile APK & desktop sans débordement */}
      <Dialog open={!!selectedDocument} onOpenChange={(open) => { if (!open) setSelectedDocument(null); }}>
        <DialogContent
          hideClose
          className="w-[calc(100vw-1.5rem)] sm:w-[92vw] max-w-2xl max-h-[86dvh] p-0 overflow-hidden flex flex-col rounded-2xl gap-0 border border-slate-200 shadow-2xl"
        >
          <div className="shrink-0 bg-gradient-to-r from-[#0b3d2e] to-[#14532d] text-white px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <DialogTitle className="text-base sm:text-lg font-bold tracking-tight text-white truncate">
                {selectedDocument ? getDocumentLabel(selectedDocument.documentType) : 'Prévisualisation du Document'}
              </DialogTitle>
              <DialogDescription className="text-xs text-emerald-100 truncate mt-0.5">
                Prévisualisation du document téléversé
              </DialogDescription>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDocument(null)}
              className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors shrink-0"
              aria-label="Fermer"
            >
              <X className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
          </div>

          {selectedDocument && (
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain subtle-scrollbar p-4 sm:p-5 space-y-3 bg-slate-50/70">
              <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 flex items-center justify-between gap-2">
                <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">Téléversé le</span>
                <span className="font-semibold text-slate-800">{formatDate(selectedDocument.uploadedAt)}</span>
              </div>

              {selectedDocument.mimeType.startsWith('image/') ? (
                <div className="rounded-xl border border-slate-200 bg-white p-2 flex items-center justify-center overflow-hidden">
                  <img
                    src={getDocumentViewUrl(selectedDocument)}
                    alt={getDocumentLabel(selectedDocument.documentType)}
                    className="w-full max-h-[55dvh] object-contain rounded-lg"
                    onError={(e) => {
                      const target = e.target as HTMLImageElement;
                      target.style.display = 'none';
                      const parent = target.parentNode as HTMLElement;
                      if (parent && !parent.querySelector('.error-message')) {
                        const errorDiv = document.createElement('div');
                        errorDiv.className = 'p-4 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-600 error-message';
                        errorDiv.textContent = 'Prévisualisation non disponible pour ce document';
                        parent.appendChild(errorDiv);
                      }
                    }}
                  />
                </div>
              ) : selectedDocument.mimeType === 'application/pdf' ? (
                <div className="space-y-2.5">
                  <iframe
                    src={getDocumentViewUrl(selectedDocument)}
                    className="w-full h-[55dvh] border border-slate-200 rounded-xl bg-white"
                    title={getDocumentLabel(selectedDocument.documentType)}
                  />
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="rounded-xl text-xs"
                      onClick={() => {
                        const url = getDocumentViewUrl(selectedDocument);
                        const isCapacitor = typeof window !== 'undefined' && !!(window as any).Capacitor;
                        const isCustomApk = typeof navigator !== 'undefined' &&
                          (/AlerteAPK/i.test(navigator.userAgent) || /ChasseAPK/i.test(navigator.userAgent));
                        if (isCapacitor || isCustomApk) {
                          window.location.href = url;
                        } else {
                          window.open(url, '_blank');
                        }
                      }}
                    >
                      <Download className="w-3.5 h-3.5 mr-1.5" />
                      Ouvrir le PDF
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-white border border-slate-200 rounded-xl text-center space-y-3">
                  <p className="text-sm text-slate-600">
                    Prévisualisation non disponible pour ce type de fichier.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    className="rounded-xl"
                    onClick={() => {
                      const url = getDocumentViewUrl(selectedDocument);
                      const isCapacitor = typeof window !== 'undefined' && !!(window as any).Capacitor;
                      const isCustomApk = typeof navigator !== 'undefined' &&
                        (/AlerteAPK/i.test(navigator.userAgent) || /ChasseAPK/i.test(navigator.userAgent));
                      if (isCapacitor || isCustomApk) {
                        window.location.href = url;
                      } else {
                        window.open(url, '_blank');
                      }
                    }}
                  >
                    Ouvrir dans un nouvel onglet
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal de détails du permis - Adaptatif mobile et desktop */}
      <Dialog
        open={!!selectedPermit}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && showQrFullscreen) {
            setShowQrFullscreen(false);
            return;
          }
          if (!nextOpen) setSelectedPermit(null);
        }}
      >
        <DialogContent
          hideClose
          onInteractOutside={(e) => {
            if (showQrFullscreen) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            if (showQrFullscreen) {
              e.preventDefault();
              setShowQrFullscreen(false);
            }
          }}
          className="w-[95vw] max-w-4xl max-h-[90dvh] p-0 overflow-hidden flex flex-col rounded-2xl border-emerald-900/20"
        >
          {/* En-tête harmonisé (personnalisable depuis Paramètres > Carnet de Chasse) */}
          <div
            className="sticky top-0 z-20 px-4 sm:px-6 py-3.5 flex items-center justify-between shrink-0"
            style={{
              background: `linear-gradient(90deg, ${selectedPermitPdfStyle.headerBgFrom}, ${selectedPermitPdfStyle.headerBgTo})`,
              color: selectedPermitPdfStyle.headerTextColor,
            }}
          >
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold tracking-tight truncate">Quitus du Permis</h2>
              <p className="text-xs opacity-85 truncate">
                {selectedPermit ? `N° ${selectedPermit.permitNumber} · Détails officiels` : 'Détails officiels'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedPermit(null)}
              className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors shrink-0"
              aria-label="Fermer"
            >
              <X className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
          </div>

          <div className="bg-slate-50 flex-1 overflow-y-auto subtle-scrollbar">
          {selectedPermit && (
            <div className="p-4 sm:p-6 pb-10 grid grid-cols-1 lg:grid-cols-[296px_1fr] gap-5 items-start">

              {/* COLONNE GAUCHE (ou haut sur mobile) : Carte de permis téléchargeable */}
              <div className="flex flex-col items-center w-full lg:sticky lg:top-4 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4">
                <div
                  id="permit-card"
                  className="w-64 border-2 border-dashed text-left font-sans text-black rounded-lg overflow-hidden"
                  style={{
                    backgroundColor: selectedPermitPdfStyle.cardBgColor,
                    borderColor: selectedPermitPdfStyle.borderColor,
                  }}
                >
                  {selectedPermitPdfStyle.showColoredHeaderBanner ? (
                    <div
                      className="px-4 py-3 text-center"
                      style={{
                        background: `linear-gradient(135deg, ${selectedPermitPdfStyle.headerBgFrom}, ${selectedPermitPdfStyle.headerBgTo})`,
                        color: selectedPermitPdfStyle.headerTextColor,
                      }}
                    >
                      <h2 className="text-sm font-bold leading-tight">{selectedPermitPdfStyle.headerTitle}</h2>
                      {selectedPermitPdfStyle.headerSubtitle && (
                        <p className="text-[11px] opacity-90 mt-0.5">{selectedPermitPdfStyle.headerSubtitle}</p>
                      )}
                    </div>
                  ) : (
                    <div className="px-4 pt-4 pb-1 text-center">
                      <h2
                        className="text-sm font-bold mb-1"
                        style={{ color: selectedPermitPdfStyle.accentTextColor }}
                      >
                        {selectedPermitPdfStyle.headerTitle}
                      </h2>
                      {selectedPermitPdfStyle.headerSubtitle && (
                        <p className="text-xs mb-2">{selectedPermitPdfStyle.headerSubtitle}</p>
                      )}
                    </div>
                  )}

                  <div className={selectedPermitPdfStyle.showColoredHeaderBanner ? 'p-4' : 'px-4 pb-4'}>
                  {qrCodeUrl && (
                    <button
                      type="button"
                      onClick={() => setShowQrFullscreen(true)}
                      className="block w-32 h-32 mx-auto mb-3 rounded-lg p-1 bg-white border border-slate-200 hover:ring-2 hover:ring-emerald-500 transition-all cursor-pointer"
                      title="Cliquer pour afficher le QR Code en grand écran"
                    >
                      <img src={qrCodeUrl} alt="QR Code" className="w-full h-full" />
                    </button>
                  )}

                  <p
                    className="text-xs font-semibold mb-2 text-center"
                    style={{ color: selectedPermitPdfStyle.accentTextColor }}
                  >
                    Service des Eaux et Forêts<br />
                    {selectedPermit.metadata?.createdByUser?.region ?
                      `IREF/${selectedPermit.metadata.createdByUser.region}` :
                      selectedPermit.metadata?.createdByUser?.departement ?
                      `SECTEUR/${selectedPermit.metadata.createdByUser.departement}` :
                      'DEFCCS'
                    }
                  </p>

                  <p className="text-xs mb-1 text-left">
                    <span className="font-bold">Permis de chasse :</span> {selectedPermit.permitNumber}
                  </p>

                  <p className="text-xs mb-1 text-left">
                    <span className="font-bold">Type :</span> {selectedPermit.categoryId || selectedPermit.type}
                  </p>

                  <p className="text-xs mb-1 text-center">
                    <span className="font-bold">Nom du chasseur :</span>
                  </p>
                  <p className="text-lg font-bold mb-2 text-center">
                    {hunterInfo ? `${hunterInfo.lastName.toUpperCase()} ${hunterInfo.firstName.toUpperCase()}` : 'Chargement...'}
                  </p>

                  <p className="text-xs mb-1 text-left">
                    <span className="font-bold">Prix :</span> {Number(selectedPermit.price).toLocaleString()} FCFA
                  </p>

                  <p className="text-xs mb-1 text-left">
                    <span className="font-bold">Émis le :</span> {format(new Date(selectedPermit.issueDate), "dd/MM/yyyy")}
                  </p>

                  <p className="text-xs mb-1 text-left">
                    <span className="font-bold">Expire le :</span> {format(new Date(selectedPermit.expiryDate), "dd/MM/yyyy")}
                  </p>

                  <p className="text-xs text-left">
                    <span className="font-bold">Quittance :</span> {selectedPermit.receiptNumber || 'N/A'}
                  </p>
                  </div>
                </div>

                <div className={`mt-4 w-full max-w-[256px] grid gap-2 ${qrCodeUrl ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  {qrCodeUrl && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setShowQrFullscreen(true)}
                      size="sm"
                      title="QR Code plein écran"
                      aria-label="QR Code plein écran"
                      className="w-full min-w-0 px-2.5 text-xs font-semibold h-9 rounded-xl border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 whitespace-nowrap"
                    >
                      <Maximize2 className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                      Plein écran
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={handleDownloadPermit}
                    disabled={downloadingPermitPdf}
                    size="sm"
                    title="Télécharger le permis (PDF)"
                    aria-label="Télécharger le permis"
                    style={{
                      backgroundColor: selectedPermitPdfStyle.headerBgFrom,
                      color: selectedPermitPdfStyle.headerTextColor,
                    }}
                    className="w-full min-w-0 px-2.5 hover:brightness-110 text-xs font-semibold h-9 rounded-xl shadow-sm whitespace-nowrap"
                  >
                    {downloadingPermitPdf ? (
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin shrink-0" />
                    ) : (
                      <Download className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                    )}
                    {downloadingPermitPdf ? 'En cours...' : 'Télécharger'}
                  </Button>
                </div>
              </div>

              {/* COLONNE DROITE : Fiches d'informations structurées */}
              <div className="space-y-4 w-full min-w-0">

                {/* Informations du chasseur */}
                {hunterInfo && (
                  <div className="bg-white p-4 sm:p-5 rounded-2xl border border-emerald-100 shadow-sm">
                    <h3 className="text-sm sm:text-base font-bold text-emerald-900 pb-2.5 mb-3.5 border-b border-emerald-100">
                      Informations du Chasseur
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Nom Complet</div>
                        <div className="font-semibold text-slate-800 truncate">{hunterInfo.firstName} {hunterInfo.lastName}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Numéro Pièce d&apos;Identité</div>
                        <div className="font-semibold text-slate-800 truncate">{hunterInfo.idNumber}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Téléphone</div>
                        <div className="font-medium text-slate-800">{hunterInfo.phone || 'Non renseigné'}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Région</div>
                        <div className="font-medium text-slate-800">{hunterInfo.region || 'Non renseignée'}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Catégorie</div>
                        <div className="font-medium text-slate-800 capitalize">{hunterInfo.category || 'Non renseignée'}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Adresse</div>
                        <div className="font-medium text-slate-800 break-words">{hunterInfo.address || 'Non renseignée'}</div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Informations sur les armes */}
                {hunterInfo && (
                  <div className="bg-white p-4 sm:p-5 rounded-2xl border border-emerald-100 shadow-sm">
                    <h3 className="text-sm sm:text-base font-bold text-emerald-900 pb-2.5 mb-3.5 border-b border-emerald-100">
                      Informations sur les Armes
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Type d&apos;Arme</div>
                        <div className="font-medium text-slate-800">{(hunterInfo.weaponType && hunterInfo.weaponType !== 'nan') ? hunterInfo.weaponType : 'Non renseigné'}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Marque</div>
                        <div className="font-medium text-slate-800">{(hunterInfo.weaponBrand && hunterInfo.weaponBrand !== 'nan') ? hunterInfo.weaponBrand : 'Non renseigné'}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Calibre</div>
                        <div className="font-medium text-slate-800">{(hunterInfo.weaponCaliber && hunterInfo.weaponCaliber !== 'nan') ? hunterInfo.weaponCaliber : 'Non renseigné'}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Référence</div>
                        <div className="font-medium text-slate-800">{(hunterInfo.weaponReference && hunterInfo.weaponReference !== 'nan') ? hunterInfo.weaponReference : 'Non renseigné'}</div>
                      </div>
                      {hunterInfo.weaponOtherDetails && hunterInfo.weaponOtherDetails !== 'nan' && (
                        <div className="sm:col-span-2 rounded-lg bg-slate-50 px-3 py-2">
                          <div className="text-[11px] font-medium text-slate-500">Autres Détails</div>
                          <div className="font-medium text-slate-800">{hunterInfo.weaponOtherDetails}</div>
                        </div>
                      )}
                    </div>
                    {(!hunterInfo.weaponType || hunterInfo.weaponType === 'nan') &&
                     (!hunterInfo.weaponBrand || hunterInfo.weaponBrand === 'nan') &&
                     (!hunterInfo.weaponCaliber || hunterInfo.weaponCaliber === 'nan') && (
                      <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-lg">
                        <p className="text-xs text-amber-700">
                          Aucune information sur les armes n&apos;est disponible pour ce chasseur.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Détails du Quitus & Administratif */}
                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-emerald-100 shadow-sm">
                  <h3 className="text-sm sm:text-base font-bold text-emerald-900 pb-2.5 mb-3.5 border-b border-emerald-100">
                    Détails du Quitus et Administration
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                    <div className="rounded-lg bg-emerald-50/60 px-3 py-2">
                      <div className="text-[11px] font-medium text-emerald-700">Numéro de Permis</div>
                      <div className="font-bold text-slate-900">{selectedPermit.permitNumber}</div>
                    </div>
                    <div className="rounded-lg bg-emerald-50/60 px-3 py-2">
                      <div className="text-[11px] font-medium text-emerald-700">Type de Permis</div>
                      <div className="font-bold text-slate-900 capitalize">
                        {selectedPermit.categoryId ||
                         (selectedPermit.type === 'petite-chasse' ? 'Petite Chasse' :
                          selectedPermit.type === 'grande-chasse' ? 'Grande Chasse' :
                          selectedPermit.type === 'gibier-eau' ? "Gibier d'Eau" :
                          selectedPermit.type)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <div className="text-[11px] font-medium text-slate-500">Numéro de Quittance</div>
                      <div className="font-semibold text-slate-800">{selectedPermit.receiptNumber || 'Non disponible'}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <div className="text-[11px] font-medium text-slate-500">Émetteur</div>
                      <div className="font-medium text-slate-800">
                        {selectedPermit.metadata?.createdByUser ?
                          `${selectedPermit.metadata.createdByUser.firstName} ${selectedPermit.metadata.createdByUser.lastName}` :
                          'Service des Eaux et Forêts'
                        }
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <div className="text-[11px] font-medium text-slate-500">Date d&apos;Émission</div>
                      <div className="font-medium text-slate-800">{formatDate(selectedPermit.issueDate)}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <div className="text-[11px] font-medium text-slate-500">Date d&apos;Expiration</div>
                      <div className="font-medium text-slate-800">{formatDate(selectedPermit.expiryDate)}</div>
                    </div>
                  </div>
                </div>

                {/* Informations de renouvellement */}
                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-emerald-100 shadow-sm">
                  <h3 className="text-sm sm:text-base font-bold text-emerald-900 pb-2.5 mb-3.5 border-b border-emerald-100">
                    Historique des Renouvellements
                  </h3>
                  {(() => {
                    const renewalCount = selectedPermit.renewalCount ||
                                       selectedPermit.metadata?.renewalCount ||
                                       (Array.isArray(selectedPermit.renewals) ? selectedPermit.renewals.length : 0) ||
                                       (Array.isArray(selectedPermit.metadata?.renewals) ? selectedPermit.metadata.renewals.length : 0);

                    if (renewalCount === 0) {
                      return (
                        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                          <div className="flex items-center gap-2">
                            <Badge tone="slate">Première émission</Badge>
                          </div>
                          <p className="text-sm text-blue-700 mt-2">
                            Ce permis n'a pas encore été renouvelé. Il s'agit de la première émission.
                          </p>
                        </div>
                      );
                    } else {
                      return (
                        <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                          <div className="flex items-center gap-2">
                            <Badge tone="green">Renouvellement n°{renewalCount}</Badge>
                          </div>
                          <p className="text-sm text-green-700 mt-2">
                            Ce permis a été renouvelé {renewalCount} fois.
                          </p>
                        </div>
                      );
                    }
                  })()}
                </div>

              </div>
            </div>
          )}
          </div>
        </DialogContent>
      </Dialog>
      
      </CitesMobileScrollArea>
      )}

      {/* Blocage: forcer la complétion de l'étape 2 si nécessaire */}
      {showCompletionModal && (
        <Dialog open={showCompletionModal} onOpenChange={setShowCompletionModal}>
          <DialogContent 
            className="max-w-4xl w-[95vw] h-[88vh] max-h-[88vh] flex flex-col p-0 overflow-hidden rounded-2xl gap-0" 
            hideClose
            onPointerDownOutside={(e) => e.preventDefault()}
            onInteractOutside={(e) => e.preventDefault()}
          >
            <DialogHeader className="shrink-0 px-5 sm:px-6 py-4 border-b border-slate-100 bg-white">
              <div className="flex items-start sm:items-center justify-between gap-4">
                <div>
                  <DialogTitle className="text-lg font-bold text-slate-900">Compléter votre profil chasseur</DialogTitle>
                  <DialogDescription className="text-xs sm:text-sm text-slate-500 mt-0.5">
                    Veuillez renseigner toutes les informations requises afin d'accéder à votre espace chasseur.
                  </DialogDescription>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCompletionModal(false)}
                  className="px-4 py-1.5 text-sm font-medium rounded-md border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 transition-colors shrink-0 shadow-sm"
                >
                  Fermer
                </button>
              </div>
            </DialogHeader>
            <div className="flex-1 min-h-0 flex overflow-hidden">
              <RegisterForm
                userType="hunter"
                embedded
                initialStep={2}
                onSubmittingChange={(submitting) => {
                  // Masquer le bouton Déconnexion du header pendant l'envoi
                  window.dispatchEvent(new Event(submitting ? 'hide-logout' : 'show-logout'));
                }}
                onCompleted={async () => {
                  // Marquer la complétion côté UI
                  setShowCompletionModal(false);
                  // Invalider les requêtes clés pour rafraîchir l'espace chasseur
                  try {
                    await Promise.all([
                      queryClient.invalidateQueries({ queryKey: ['hunter-permits'] }),
                      queryClient.invalidateQueries({ queryKey: ['hunter-documents'] }),
                    ]);
                  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
                  try {
                    toast({
                      title: "Profil complété",
                      description: "Votre profil chasseur a été enregistré. Rechargement en cours...",
                    });
                  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
                  // Recharger complètement la page pour repartir sur un état propre
                  setTimeout(() => {
                    try { window.location.reload(); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
                  }, 250);
                }}
              />
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Mode Grand Écran QR Code style Wave */}
      <PermitQrFullscreenModal
        open={showQrFullscreen}
        onClose={() => setShowQrFullscreen(false)}
        qrCodeUrl={qrCodeUrl}
        permitNumber={selectedPermit?.permitNumber}
        permitType={selectedPermit?.categoryId || selectedPermit?.type}
        hunterName={hunterInfo ? `${hunterInfo.firstName} ${hunterInfo.lastName}` : null}
      />

      <FileUploadDialog
        open={isUploadDialogOpen}
        onOpenChange={setIsUploadDialogOpen}
        onUpload={handleFileUpload}
        providedDocumentTypes={documentsArr.map((d: any) => d.documentType)}
      />
    </div>
  );
}
