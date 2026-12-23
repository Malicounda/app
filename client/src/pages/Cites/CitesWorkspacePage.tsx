import { citesFetch } from '@/lib/citesFetch';
import { useVirtualTableWindow } from '@/hooks/useVirtualTableWindow';
import { useAuth } from '@/contexts/AuthContext';
import { isUserSuperAdmin } from '@/utils/navigation';
import { isCitesAPK } from '@/utils/environment';
import { buildCitesVerifyUrl, generateCitesOfficialPdf } from '@/lib/citesOfficialPdf';
import CitesLayout from '@/components/layout/CitesLayout';
import CitesPermitFormDialog, { getCitesLocalDraftKey } from './CitesPermitFormDialog';
import CitesSpecimenPhotosGallery from './CitesSpecimenPhotosGallery';
import CitesBorderVisaTab from './CitesBorderVisaTab';
import { compressImageFileToDataUrlWebp, readFileAsDataUrl } from '@/lib/imageCompression';
import CitesAdminSettingsTab from './CitesAdminSettingsTab';
import CitesAlertsTab from './CitesAlertsTab';
import CitesSmsPanel from './CitesSmsPanel';
import CitesPublicVerifyPage from './CitesPublicVerifyPage';
import CitesMobileScrollArea from './CitesMobileScrollArea';
import { DatePickerInput } from '@/components/ui/date-input';
import { exportMultiSheetExcel } from '@/lib/excelWorkbook';
import {
  CITES_DECLARED_ORIGINS,
  CITES_DOC_TYPES,
  CITES_FLUX_CATEGORIES,
  CITES_ISSUED_STATUS_CODES,
  CITES_PERMIT_TYPES,
  CITES_PURPOSE_CODES,
  CITES_REQUEST_STATUS_CODES,
  CITES_STATUS_META,
  evaluateApplicantIdentityCompleteness,
  type CitesFluxCategory,
  type CitesPermitStatus,
  type CitesPermitType,
  type CitesPurposeCode,
} from '@shared/cites';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Ban,
  BarChart3,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  CreditCard,
  Download,
  Edit,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  History,
  Inbox,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  Paperclip,
  PenTool,
  PlaneTakeoff,
  Plus,
  QrCode,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import QRCode from 'qrcode';
import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

const APPLICANT_EVENT_LABELS: Record<string, string> = {
  APPLICANT_ACCOUNT_CREATED: 'Compte demandeur créé',
  APPLICANT_KYC_UPDATED: "Pièce d'identité mise à jour",
  REQUEST_CREATED: 'Brouillon de demande créé',
  REQUEST_CREATED_AND_SUBMITTED: 'Demande déposée à la DEFCCS',
  REQUEST_SUBMITTED: 'Demande soumise à la DEFCCS',
  REQUEST_UPDATED: 'Demande mise à jour',
  ATTACHMENT_ADDED: 'Pièce justificative ajoutée',
  REVIEW_STARTED: 'Dossier pris en charge par la DEFCCS',
  COMPLEMENT_REQUESTED: 'Complément de dossier demandé',
  SCIENTIFIC_OPINION_RECORDED: 'Avis scientifique enregistré',
  PERMIT_READY_FOR_SIGNATURE: 'Dossier prêt pour signature',
  REQUEST_REJECTED: 'Demande refusée',
  PERMIT_ISSUED_AND_SIGNED: 'Permis officiel délivré',
  BORDER_ENDORSED_CASE_14: 'Visa frontalier enregistré',
  PUBLIC_QR_VERIFIED: 'Vérification QR publique',
  PERMIT_CANCELLED: 'Permis annulé',
  PROFILE_PHOTO_SUBMITTED: 'Photo de profil envoyée',
  PROFILE_PHOTO_APPROVED: 'Photo de profil validée',
  PROFILE_PHOTO_REJECTED: 'Photo de profil refusée',
  SETTINGS_UPDATED: 'Paramètres CITES mis à jour',
  PDF_TEMPLATE_UPDATED: 'Modèle de permis PDF mis à jour',
  PDF_TEMPLATE_RESTORED: "Modèle de permis PDF d'origine restauré",
  ALERT_CREATED: 'Alerte fraude signalée',
  ALERT_UPDATED: 'Alerte mise à jour',
  ALERT_RESOLVED: 'Alerte clôturée',
  PASSWORD_RESET_REQUESTED: 'Demande de réinitialisation de mot de passe',
  PASSWORD_RESET_OTP_FAILED: 'Code OTP de réinitialisation incorrect',
  PASSWORD_RESET_OTP_LOCKED: 'Code OTP bloqué après trop de tentatives',
  PASSWORD_RESET_COMPLETED: 'Mot de passe réinitialisé avec succès',
};

function formatCitesActorRoleLabel(rawRole?: string | null): string | null {
  const role = String(rawRole || '').trim().toLowerCase();
  if (!role) return null;
  if (role === 'superadmin') return 'Système';
  if (role === 'admin') return 'Administration CITES';
  if (role === 'cites-applicant') return 'Demandeur';
  if (role === 'public') return 'Contrôle public';
  if (role === 'agent' || role === 'sub-agent') return 'Agent DEFCCS';
  return rawRole || null;
}

function formatCitesHistoryActor(
  ev: { actorName?: string | null; actorRole?: string | null; actorUserId?: number | null },
  isApplicantOnly: boolean,
  currentUserId?: number | null
): { name: string | null; roleLabel: string | null } {
  const roleLower = String(ev.actorRole || '').trim().toLowerCase();
  const rawName = String(ev.actorName || '').trim();
  const isGenericUser = !rawName || rawName.toLowerCase() === 'utilisateur';

  if (isApplicantOnly) {
    // Pour le demandeur : ne pas répéter "Utilisateur" sur ses propres actions
    const isSelf =
      roleLower === 'cites-applicant' ||
      (currentUserId != null && ev.actorUserId != null && Number(ev.actorUserId) === Number(currentUserId)) ||
      isGenericUser;
    if (isSelf) return { name: null, roleLabel: null };
    if (roleLower === 'superadmin') return { name: 'Système', roleLabel: null };
    return { name: 'DEFCCS', roleLabel: null };
  }

  // Pour les agents / admins : ne jamais afficher "superadmin" (remplacé par "Système")
  if (roleLower === 'superadmin') {
    return { name: 'Système', roleLabel: null };
  }
  const roleLabel = formatCitesActorRoleLabel(ev.actorRole);
  const displayName = isGenericUser ? roleLabel || 'Système' : rawName;
  const dedupRole = roleLabel && displayName.toLowerCase() === roleLabel.toLowerCase() ? null : roleLabel;
  return { name: displayName, roleLabel: dedupRole };
}

const CITES_SENSITIVE_DETAIL_KEYS = new Set([
  'ip',
  'ipaddress',
  'useragent',
  'documenthash',
  'hash',
  'seal',
  'issuedseal',
  'endorsedseal',
  'tokenupdated',
  'token',
  'verificationtoken',
  'password',
  'codehash',
  'channel',
  'permitnumber',
]);

const CITES_VERDICT_LABELS: Record<string, string> = {
  VALID: 'Permis valide',
  VALID_ISSUED: 'Permis signé valide',
  VALID_ENDORSED: 'Permis valide et imputé',
  EXPIRED: 'Permis expiré',
  CANCELLED: 'Permis annulé',
  REVOKED: 'Permis révoqué',
  INVALID: 'Anomalie détectée',
  TAMPERED: 'Intégrité compromise',
};

const CITES_DOC_TYPE_LABELS: Record<string, string> = {
  PHOTO_SPECIMEN: 'Photo spécimen',
  PHOTO_MARKING: 'Photo marquage',
  IDENTITY: "Pièce d'identité",
  CERTIFICATE_ORIGIN: "Certificat d'origine",
  VETERINARY: 'Certificat sanitaire',
  INVOICE: 'Facture / Justificatif',
  OTHER: 'Pièce justificative',
};

function formatCitesHistoryDetails(details?: Record<string, any> | null): string {
  if (!details || typeof details !== 'object') return '-';
  const parts: string[] = [];

  if (details.pdfPreset) {
    const preset = String(details.pdfPreset).toLowerCase();
    parts.push(preset === 'morocco_anef' ? 'Modèle : Maroc (ANEF)' : 'Modèle : Sénégal (Défaut)');
  }
  if (details.verdict) {
    const code = String(details.verdict).toUpperCase();
    parts.push(`Contrôle : ${CITES_VERDICT_LABELS[code] || code}`);
  }
  if (Array.isArray(details.items) && details.items.length > 0) {
    const totalEndorsed = details.items.reduce((acc: number, it: any) => acc + Number(it?.endorsed ?? 0), 0);
    const totalAuthorized = details.items.reduce((acc: number, it: any) => acc + Number(it?.authorized ?? 0), 0);
    if (totalAuthorized > 0) {
      parts.push(`${details.items.length} lot(s) imputé(s) (${totalEndorsed}/${totalAuthorized})`);
    } else {
      parts.push(`${details.items.length} spécimen(s)`);
    }
  } else if (details.itemsCount != null && Number.isFinite(Number(details.itemsCount))) {
    const n = Number(details.itemsCount);
    parts.push(`${n} spécimen${n > 1 ? 's' : ''}`);
  }
  if (details.validUntil) {
    const rawDate = String(details.validUntil).slice(0, 10);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
    parts.push(`Valide jusqu'au ${m ? `${m[3]}/${m[2]}/${m[1]}` : rawDate}`);
  }
  if (details.docType || details.fileName) {
    const docCode = String(details.docType || '').toUpperCase();
    const docLabel = CITES_DOC_TYPE_LABELS[docCode] || (docCode ? docCode : 'Pièce jointe');
    const safeFile = details.fileName ? String(details.fileName).trim() : '';
    parts.push(safeFile ? `${docLabel} (${safeFile})` : docLabel);
  }
  if (details.sessionsRevoked === true) {
    parts.push('Sessions actives révoquées');
  }
  if (details.remainingAttempts != null && Number.isFinite(Number(details.remainingAttempts))) {
    parts.push(`Essais restants : ${Number(details.remainingAttempts)}`);
  }
  if (details.reason || details.rejectionReason) {
    parts.push(String(details.reason || details.rejectionReason).trim());
  }
  if (details.applicantType) {
    parts.push(`Profil : ${String(details.applicantType)}`);
  }
  if (details.emailVerified === true) {
    parts.push('E-mail vérifié');
  }

  if (parts.length > 0) {
    return parts.join(' • ');
  }

  // Repli sécurisé : aucune donnée sensible/technique ni JSON brut
  const safeFallback = Object.entries(details)
    .filter(([k, v]) => {
      if (v == null || v === '' || typeof v === 'object') return false;
      const lower = k.toLowerCase();
      if (CITES_SENSITIVE_DETAIL_KEYS.has(lower)) return false;
      if (lower.includes('hash') || lower.includes('token') || lower.includes('secret') || lower.includes('password') || lower.includes('ip')) {
        return false;
      }
      return true;
    })
    .slice(0, 2)
    .map(([, v]) => String(v).trim())
    .filter(Boolean);

  return safeFallback.length > 0 ? safeFallback.join(' • ') : '-';
}

const APPLICANT_ALLOWED_TABS = new Set(['requests', 'permits', 'history', 'sms']);

export default function CitesWorkspacePage() {
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState('requests');
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [draftToDelete, setDraftToDelete] = useState<any | null>(null);
  const [deletingDraft, setDeletingDraft] = useState(false);
  const [offlineLocalDraft, setOfflineLocalDraft] = useState<any | null>(null);
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [fluxFilter, setFluxFilter] = useState<'ALL' | CitesFluxCategory>('ALL');
  const [reportPeriodMode, setReportPeriodMode] = useState<'monthly' | 'quarterly'>('monthly');
  const [searchTerm, setSearchTerm] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [historyEventFilter, setHistoryEventFilter] = useState('ALL');
  const [reportYear, setReportYear] = useState(String(new Date().getFullYear()));
  const [reportRejectedOpen, setReportRejectedOpen] = useState(false);
  const [reportAlertsOpen, setReportAlertsOpen] = useState(false);
  const [mediaFullscreenOpen, setMediaFullscreenOpen] = useState(false);

  // Modale création/édition
  const [formOpen, setFormOpen] = useState(false);
  const [editPermit, setEditPermit] = useState<any | null>(null);

  // Modale détail & workflow
  const [selectedPermitId, setSelectedPermitId] = useState<number | null>(null);
  const [qrPreviewDataUrl, setQrPreviewDataUrl] = useState<string>('');
  const [workflowBusy, setWorkflowBusy] = useState(false);

  // Sous-modales d'actions workflow (Complément, Rejet, Avis scientifique, Signature)
  const [complementOpen, setComplementOpen] = useState(false);
  const [complementNote, setComplementNote] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [sciOpen, setSciOpen] = useState(false);
  const [sciOpinion, setSciOpinion] = useState<'PENDING' | 'FAVORABLE' | 'FAVORABLE_WITH_CONDITIONS' | 'UNFAVORABLE'>('FAVORABLE');
  const [sciNotes, setSciNotes] = useState('');
  const [signOpen, setSignOpen] = useState(false);
  const [signSignatoryId, setSignSignatoryId] = useState('');
  const [signValidUntil, setSignValidUntil] = useState('');
  const [signIssuePlace, setSignIssuePlace] = useState('Dakar');
  const [attDocType, setAttDocType] = useState('PREUVE_ORIGINE_LEGALE');
  const [previewLoadingId, setPreviewLoadingId] = useState<number | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<{
    id: number;
    fileName: string;
    mimeType: string;
    fileData: string;
    blobUrl: string | null;
  } | null>(null);
  const [previewZoom, setPreviewZoom] = useState(100);

  useEffect(() => {
    const url = previewAttachment?.blobUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [previewAttachment?.blobUrl]);

  const currentUserId = Number(user?.id || 0);

  // Réinitialiser l'état local et isoler strictement le cache lors d'un changement de compte (Agent <-> Demandeur)
  useEffect(() => {
    setActiveTab('requests');
    setSelectedPermitId(null);
    setEditPermit(null);
    setFormOpen(false);
    setProfileDrawerOpen(false);
  }, [currentUserId]);

  const {
    data: capData,
    isLoading: capsLoading,
    refetch: refetchCaps,
  } = useQuery({
    queryKey: ['cites', 'capabilities', currentUserId],
    enabled: currentUserId > 0,
    staleTime: 0,
    queryFn: async () => {
      const res = await citesFetch('/api/cites/me/capabilities');
      if (!res.ok) throw new Error('Impossible de charger les droits CITES');
      return res.json();
    },
  });

  const capsMatchCurrentUser =
    currentUserId > 0 &&
    !capsLoading &&
    Number(capData?.capabilities?.userId || 0) === currentUserId;

  const isSA = isUserSuperAdmin(user);
  const roleLower = String(user?.role || '').toLowerCase();
  const safeDefaultCaps = {
    isSuperAdmin: isSA,
    isAdmin: isSA || roleLower === 'admin',
    isInstructor: isSA || roleLower === 'admin' || roleLower === 'agent',
    canReviewScientific: isSA || roleLower === 'admin' || roleLower === 'agent',
    isBorderOfficer: isSA || roleLower === 'admin' || roleLower === 'agent' || roleLower === 'sub-agent',
    // Jamais présumer "demandeur" avant confirmation serveur (évite tout flash demandeur sur un compte agent)
    isApplicantOnly: roleLower === 'cites-applicant',
    canSign: isSA || roleLower === 'admin',
    canCancel: isSA || roleLower === 'admin',
    assignedBorderPostId: null as number | null,
    signatoryId: null as number | null,
  };
  const caps = capsMatchCurrentUser ? capData.capabilities : safeDefaultCaps;
  const isApplicantOnly = capsMatchCurrentUser ? Boolean(caps?.isApplicantOnly) : false;
  const isCitesMobileApk = isCitesAPK();
  const isAgentApkBorderMode = Boolean(
    isCitesMobileApk && capsMatchCurrentUser && !isApplicantOnly && caps?.isBorderOfficer
  );
  const isAgentApkUnauthorized = Boolean(
    isCitesMobileApk && capsMatchCurrentUser && !isApplicantOnly && !caps?.isBorderOfficer
  );
  const isLockedMobileMode = isApplicantOnly || isAgentApkBorderMode;
  const authoritySettings = capsMatchCurrentUser ? capData?.authority || null : null;
  const borderPosts = capsMatchCurrentUser ? capData?.borderPosts || [] : [];
  const activeSignatories = capsMatchCurrentUser ? capData?.activeSignatories || [] : [];

  useEffect(() => {
    if (!capsMatchCurrentUser) return;
    if (isApplicantOnly && !APPLICANT_ALLOWED_TABS.has(activeTab)) {
      setActiveTab('requests');
    } else if (isAgentApkBorderMode && activeTab !== 'border-visa' && activeTab !== 'history') {
      setActiveTab('border-visa');
    }
  }, [capsMatchCurrentUser, isApplicantOnly, isAgentApkBorderMode, activeTab]);

  const { data: statsData } = useQuery({
    queryKey: ['cites', 'stats', currentUserId, reportYear],
    enabled: capsMatchCurrentUser,
    queryFn: async () => {
      const res = await citesFetch(`/api/cites/stats?year=${encodeURIComponent(reportYear)}`);
      if (!res.ok) throw new Error('Erreur stats');
      return res.json();
    },
  });

  const { data: permitsData, isLoading: permitsLoading, refetch: refetchPermits } = useQuery({
    queryKey: ['cites', 'permits', currentUserId, statusFilter, typeFilter, fluxFilter, searchTerm],
    enabled: capsMatchCurrentUser,
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (typeFilter !== 'ALL') qs.set('permitType', typeFilter);
      if (fluxFilter !== 'ALL') qs.set('fluxCategory', fluxFilter);
      if (searchTerm.trim()) qs.set('search', searchTerm.trim());
      const res = await citesFetch(`/api/cites/permits?${qs.toString()}`);
      if (!res.ok) throw new Error('Erreur chargement permis');
      return res.json();
    },
  });

  const { data: productsData, refetch: refetchProducts } = useQuery({
    queryKey: ['cites', 'products', currentUserId],
    enabled: capsMatchCurrentUser && !Boolean(caps?.isApplicantOnly),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const res = await citesFetch('/api/cites/products?includeInactive=true');
      if (!res.ok) return { products: [] };
      return res.json();
    },
  });
  const productsList = productsData?.products || [];

  const { data: speciesData, refetch: refetchSpecies } = useQuery({
    queryKey: ['cites', 'species', currentUserId],
    enabled: capsMatchCurrentUser,
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    queryFn: async () => {
      const res = await citesFetch('/api/cites/species');
      if (!res.ok) throw new Error('Erreur espèces');
      return res.json();
    },
  });

  const { data: signatoriesData, refetch: refetchSignatories } = useQuery({
    queryKey: ['cites', 'signatories', currentUserId],
    enabled: capsMatchCurrentUser && Boolean(caps?.isAdmin),
    queryFn: async () => {
      const res = await citesFetch('/api/cites/signatories');
      if (!res.ok) throw new Error('Erreur signataires');
      return res.json();
    },
  });

  const { data: allPostsData, refetch: refetchPosts } = useQuery({
    queryKey: ['cites', 'border-posts', currentUserId],
    enabled: capsMatchCurrentUser && Boolean(caps?.isAdmin),
    queryFn: async () => {
      const res = await citesFetch('/api/cites/border-posts');
      if (!res.ok) throw new Error('Erreur postes');
      return res.json();
    },
  });

  const { data: agentRolesData, refetch: refetchAgentRoles } = useQuery({
    queryKey: ['cites', 'agent-roles', currentUserId],
    enabled: capsMatchCurrentUser && Boolean(caps?.isAdmin),
    queryFn: async () => {
      const res = await citesFetch('/api/cites/agent-roles');
      if (!res.ok) throw new Error('Erreur équipe CITES');
      return res.json();
    },
  });

  const { data: applicantTypesData, refetch: refetchApplicantTypes } = useQuery({
    queryKey: ['cites', 'applicant-types', currentUserId],
    enabled: capsMatchCurrentUser && Boolean(caps?.isAdmin),
    queryFn: async () => {
      const res = await citesFetch('/api/cites/applicant-types');
      if (!res.ok) throw new Error('Erreur types demandeurs');
      return res.json();
    },
  });

  const { data: permitTypesData, refetch: refetchPermitTypes } = useQuery({
    queryKey: ['cites', 'permit-types', currentUserId],
    enabled: capsMatchCurrentUser,
    queryFn: async () => {
      const res = await citesFetch('/api/cites/permit-types');
      if (!res.ok) throw new Error('Erreur types de permis');
      return res.json();
    },
  });

  const { data: purposeCodesData, refetch: refetchPurposeCodes } = useQuery({
    queryKey: ['cites', 'purpose-codes', currentUserId],
    enabled: capsMatchCurrentUser,
    queryFn: async () => {
      const res = await citesFetch('/api/cites/purpose-codes');
      if (!res.ok) throw new Error('Erreur buts transaction');
      return res.json();
    },
  });

  const { data: refItemsAdminData, refetch: refetchRefItems } = useQuery({
    queryKey: ['cites', 'reference-items', 'admin', currentUserId],
    enabled: capsMatchCurrentUser && Boolean(caps?.isAdmin),
    queryFn: async () => {
      const res = await citesFetch('/api/cites/reference-items');
      if (!res.ok) throw new Error('Erreur listes de référence');
      return res.json();
    },
  });

  const { data: pendingPhotosData, refetch: refetchPendingPhotos } = useQuery({
    queryKey: ['cites', 'pending-profile-photos', currentUserId],
    enabled: capsMatchCurrentUser && Boolean(caps?.isAdmin),
    queryFn: async () => {
      const res = await citesFetch('/api/cites/profile-photos/pending');
      if (!res.ok) return { pendingPhotos: [] };
      return res.json();
    },
  });

  const { data: alertCategoriesData, refetch: refetchAlertCategories } = useQuery({
    queryKey: ['cites', 'alert-categories', currentUserId],
    enabled: capsMatchCurrentUser,
    queryFn: async () => {
      const res = await citesFetch('/api/cites/alert-categories');
      if (!res.ok) throw new Error('Erreur rubriques alertes');
      return res.json();
    },
  });

  const { data: unreadSmsData, refetch: refetchUnreadSms } = useQuery({
    queryKey: ['cites', 'sms-unread', currentUserId],
    enabled: capsMatchCurrentUser,
    queryFn: async () => {
      const res = await citesFetch('/api/cites/messages/unread-count');
      if (!res.ok) return { unreadCount: 0 };
      return res.json();
    },
    refetchInterval: 10000,
  });

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ['cites', 'history', currentUserId, historySearch, historyEventFilter],
    enabled: capsMatchCurrentUser && activeTab === 'history',
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (historySearch.trim()) qs.set('search', historySearch.trim());
      if (historyEventFilter !== 'ALL') qs.set('eventType', historyEventFilter);
      const res = await citesFetch(`/api/cites/history?${qs.toString()}`);
      if (!res.ok) throw new Error('Erreur historique CITES');
      return res.json();
    },
  });

  const historyEventsList = historyData?.events || [];
  const historyTableWindow = useVirtualTableWindow(historyEventsList, {
    rowHeight: 48,
    viewportHeight: 520,
    overscan: 10,
    threshold: 60,
    resetKey: `${historySearch}|${historyEventFilter}|${activeTab}`,
  });

  const {
    data: applicantProfileData,
    isLoading: applicantProfileLoading,
    refetch: refetchApplicantProfile,
  } = useQuery({
    queryKey: ['cites', 'applicant-profile', currentUserId],
    enabled: capsMatchCurrentUser && Boolean(caps?.isApplicantOnly),
    queryFn: async () => {
      const res = await citesFetch('/api/cites/me/applicant-profile');
      if (!res.ok) return { profile: null };
      return res.json();
    },
  });

  const { data: detailData, isLoading: detailLoading, refetch: refetchDetail } = useQuery({
    queryKey: ['cites', 'permit-detail', currentUserId, selectedPermitId],
    enabled: capsMatchCurrentUser && Boolean(selectedPermitId),
    queryFn: async () => {
      const res = await citesFetch(`/api/cites/permits/${selectedPermitId}`);
      if (!res.ok) throw new Error('Erreur détail');
      return res.json();
    },
  });

  const { data: annualReportData } = useQuery({
    queryKey: ['cites', 'annual-report', currentUserId, reportYear],
    enabled: capsMatchCurrentUser && activeTab === 'reports' && Boolean(caps?.isInstructor),
    queryFn: async () => {
      const res = await citesFetch(`/api/cites/reports/annual?year=${encodeURIComponent(reportYear)}`);
      if (!res.ok) throw new Error('Erreur rapport annuel');
      return res.json();
    },
  });

  const detailPermit = detailData?.permit || null;

  useEffect(() => {
    const isIssuedForQr =
      Boolean(detailPermit?.verificationToken) &&
      Boolean(detailPermit?.permitNumber) &&
      ['ISSUED', 'ENDORSED', 'EXPIRED', 'CANCELLED'].includes(detailPermit?.status);
    if (!isIssuedForQr) {
      setQrPreviewDataUrl('');
      return;
    }
    const url = buildCitesVerifyUrl(detailPermit.verificationToken, authoritySettings?.qrVerifyBaseUrl);
    QRCode.toDataURL(url, { width: 160, margin: 1 })
      .then(setQrPreviewDataUrl)
      .catch(() => setQrPreviewDataUrl(''));
  }, [detailPermit?.verificationToken, detailPermit?.permitNumber, detailPermit?.status, authoritySettings?.qrVerifyBaseUrl]);

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['cites'] });
    void refetchPermits();
    void refetchCaps();
    if (selectedPermitId) void refetchDetail();
  };

  // Récupération automatique d'un brouillon sauvegardé hors ligne (extinction téléphone / perte connexion)
  useEffect(() => {
    if (!user?.id) return;
    const key = getCitesLocalDraftKey(user.id, null);
    const checkAndSyncOfflineDraft = async () => {
      let parsed: any = null;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) {
          setOfflineLocalDraft(null);
          return;
        }
        parsed = JSON.parse(raw);
      } catch {
        setOfflineLocalDraft(null);
        return;
      }
      if (!parsed || parsed.serverDraftId) {
        setOfflineLocalDraft(null);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setOfflineLocalDraft(parsed);
        return;
      }
      try {
        const res = await citesFetch('/api/cites/permits', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            permitType: parsed.permitType || 'EXPORT',
            otherPermitType: parsed.permitType === 'OTHER' ? parsed.otherPermitType || null : null,
            validUntil: null,
            submissionChannel: caps?.isInstructor ? 'COUNTER' : 'PORTAL',
            importerName: parsed.importerName || '',
            importerAddress: parsed.importerAddress || '',
            importerCountry: parsed.importerCountry || '',
            importerEmail: parsed.importerEmail || null,
            importerPhone: parsed.importerPhone || null,
            exporterName: parsed.exporterName || '',
            exporterAddress: parsed.exporterAddress || '',
            exporterCountry: parsed.exporterCountry || 'Sénégal',
            exporterEmail: parsed.exporterEmail || null,
            exporterPhone: parsed.exporterPhone || null,
            specialConditions: parsed.specialConditions || null,
            purposeCode: parsed.purposeCode || 'T',
            submitImmediately: false,
            isAutoSave: true,
            items:
              Array.isArray(parsed.items) && parsed.items.length > 0
                ? parsed.items.map((it: any, idx: number) => ({
                    blockLabel: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'][idx] || String(idx + 1),
                    declaredLabel: it.declaredLabel || null,
                    declaredOrigin: it.declaredOrigin || null,
                    description: it.description || '',
                    quantityAuthorized: Math.max(0.001, Number(it.quantityAuthorized) || 1),
                    unit: it.unit || 'spécimens',
                    originCountry: it.originCountry || null,
                  }))
                : [{ blockLabel: 'A', description: '', quantityAuthorized: 1, unit: 'spécimens' }],
          }),
        });
        if (res.ok) {
          localStorage.removeItem(key);
          setOfflineLocalDraft(null);
          void queryClient.invalidateQueries({ queryKey: ['cites'] });
          void refetchPermits();
          toast.success('Brouillon sauvegardé hors ligne retrouvé et consigné dans vos demandes.');
        } else {
          setOfflineLocalDraft(parsed);
        }
      } catch {
        setOfflineLocalDraft(parsed);
      }
    };
    void checkAndSyncOfflineDraft();
    const onOnline = () => {
      void checkAndSyncOfflineDraft();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [user?.id, caps?.isInstructor, queryClient, refetchPermits]);

  const handleConfirmDeleteDraft = async () => {
    if (!draftToDelete?.id || deletingDraft) return;
    setDeletingDraft(true);
    try {
      const res = await citesFetch(`/api/cites/permits/${draftToDelete.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.message || 'Impossible de supprimer ce brouillon.');
        return;
      }
      try {
        localStorage.removeItem(getCitesLocalDraftKey(user?.id, draftToDelete.id));
      } catch {}
      toast.success('Brouillon supprimé.');
      if (selectedPermitId === draftToDelete.id) {
        setSelectedPermitId(null);
      }
      setDraftToDelete(null);
      refreshAll();
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setDeletingDraft(false);
    }
  };

  const runAction = async (path: string, body?: Record<string, unknown>, successMsg?: string) => {
    setWorkflowBusy(true);
    try {
      const res = await citesFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Action impossible.');
        return false;
      }
      if (successMsg) toast.success(successMsg);
      refreshAll();
      return true;
    } catch {
      toast.error('Erreur réseau.');
      return false;
    } finally {
      setWorkflowBusy(false);
    }
  };

  const handleUploadAttachment = async (file: File) => {
    if (!detailPermit) return;
    if (attDocType === 'PHOTO_SPECIMEN' && !file.type.startsWith('image/')) {
      toast.error('Pour une photo du spécimen, veuillez sélectionner une image (JPG, PNG, WebP).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Fichier trop volumineux (max 10 Mo avant compression).');
      return;
    }
    try {
      let fileData: string;
      let mimeType = file.type || 'application/octet-stream';
      let fileName = file.name;
      let fileSize = file.size;
      if (file.type.startsWith('image/')) {
        try {
          const { dataUrl, file: optimized, mime } = await compressImageFileToDataUrlWebp(file, {
            maxDimension: 1400,
            quality: 0.82,
          });
          fileData = dataUrl;
          mimeType = mime || mimeType;
          fileName = optimized.name || fileName;
          fileSize = optimized.size;
        } catch {
          fileData = await readFileAsDataUrl(file);
        }
      } else {
        if (file.size > 5 * 1024 * 1024) {
          toast.error('Fichier trop volumineux (max 5 Mo).');
          return;
        }
        fileData = await readFileAsDataUrl(file);
      }
      const approxBytes = fileSize || Math.round(((fileData.split(',')[1] || '').length * 3) / 4);
      if (approxBytes > 5 * 1024 * 1024) {
        toast.error('Fichier trop volumineux après traitement (max 5 Mo).');
        return;
      }
      const ok = await runAction(
        `/api/cites/permits/${detailPermit.id}/attachments`,
        {
          docType: attDocType,
          fileName,
          mimeType,
          fileSize: approxBytes,
          fileData,
        },
        attDocType === 'PHOTO_SPECIMEN'
          ? 'Photo du spécimen ajoutée au dossier.'
          : 'Pièce justificative ajoutée au dossier.'
      );
      if (ok) void refetchDetail();
    } catch {
      toast.error("Impossible de lire le fichier sélectionné.");
    }
  };

  const handleDownloadAttachment = async (attachmentId: number, fileName: string) => {
    if (!detailPermit) return;
    const res = await citesFetch(`/api/cites/permits/${detailPermit.id}/attachments/${attachmentId}`);
    if (!res.ok) {
      toast.error('Impossible de télécharger la pièce.');
      return;
    }
    const json = await res.json();
    const a = document.createElement('a');
    a.href = json.fileData;
    a.download = json.fileName || fileName;
    a.click();
  };

  const handlePreviewAttachment = async (att: any) => {
    if (!detailPermit) return;
    setPreviewLoadingId(att.id);
    try {
      const res = await citesFetch(`/api/cites/permits/${detailPermit.id}/attachments/${att.id}`);
      if (!res.ok) {
        toast.error("Impossible d'ouvrir l'aperçu de cette pièce.");
        return;
      }
      const json = await res.json();
      const rawData = String(json?.fileData || '');
      const mimeType = String(json?.mimeType || att.mimeType || '').toLowerCase();
      const fileName = String(json?.fileName || att.fileName || 'piece');
      const isPdf = mimeType.includes('pdf') || fileName.toLowerCase().endsWith('.pdf') || rawData.startsWith('data:application/pdf');
      let blobUrl: string | null = null;
      if (isPdf && rawData.startsWith('data:')) {
        try {
          const base64 = rawData.split(',')[1] || '';
          const binary = atob(base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        } catch {
          blobUrl = null;
        }
      }
      setPreviewZoom(100);
      setPreviewAttachment({
        id: att.id,
        fileName,
        mimeType: isPdf ? 'application/pdf' : mimeType,
        fileData: rawData,
        blobUrl,
      });
    } catch {
      toast.error("Erreur lors du chargement de l'aperçu.");
    } finally {
      setPreviewLoadingId(null);
    }
  };

  const handleDeleteAttachment = async (attachmentId: number) => {
    if (!detailPermit) return;
    const res = await citesFetch(`/api/cites/permits/${detailPermit.id}/attachments/${attachmentId}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      toast.success('Pièce retirée.');
      void refetchDetail();
    } else {
      toast.error('Suppression impossible.');
    }
  };

  const handleDownloadAnnualCsv = async () => {
    const res = await citesFetch(`/api/cites/reports/annual?year=${encodeURIComponent(reportYear)}&format=csv`);
    if (!res.ok) {
      toast.error('Export CSV impossible.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CITES_Senegal_Annual_Report_${reportYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadAnnualExcel = () => {
    if (!annualReportData) {
      toast.error('Données du rapport non encore chargées.');
      return;
    }
    const citesRecs = annualReportData.records || [];
    const nonCitesRecs = annualReportData.nonCitesRecords || [];
    const horsCitesRecs = nonCitesRecs.filter((r: any) => r.fluxCategory === 'HORS_CITES');
    const artsRecs = nonCitesRecs.filter((r: any) => r.fluxCategory === 'ARTS_DIVERS');
    const rejected = annualReportData.rejectedPermits || [];
    const alerts = annualReportData.alerts || [];
    const totalsByUnit = annualReportData.totalsByUnit || [];
    const topSpecies = annualReportData.topSpecies || [];
    const topCountries = annualReportData.topCountries || [];

    const synthRows: Array<Array<string | number | null>> = [
      ['Année', Number(reportYear), '', ''],
      ['Permis CITES autorisés', annualReportData.summary?.authorizedPermits ?? 0, '', ''],
      ['Permis CITES imputés (Case 14)', annualReportData.summary?.endorsedPermits ?? 0, '', ''],
      ['Dossiers Hors CITES', annualReportData.summary?.horsCitesPermits ?? 0, '', ''],
      ['Dossiers Arts et Divers', annualReportData.summary?.artsDiversPermits ?? 0, '', ''],
      ['Rejets', annualReportData.summary?.rejectedCount ?? 0, '', ''],
      ['Alertes', annualReportData.summary?.alertsCount ?? 0, '', ''],
      ['', '', '', ''],
      ['--- TOTAUX PAR UNITÉ (SÉPARATION STRICTE) ---', '', '', ''],
      ...totalsByUnit.map((u: any) => [
        `${CITES_FLUX_CATEGORIES[u.fluxCategory as CitesFluxCategory]?.shortLabel || u.fluxCategory} (${u.unit})`,
        u.lines,
        u.quantityAuthorized,
        u.quantityEndorsed,
      ]),
      ['', '', '', ''],
      ['--- TOP ESPÈCES / PRODUITS ---', '', '', ''],
      ...topSpecies.map((s: any) => [
        `${s.label} [${s.unit}]`,
        CITES_FLUX_CATEGORIES[s.fluxCategory as CitesFluxCategory]?.shortLabel || s.fluxCategory,
        s.lines,
        s.quantityAuthorized,
      ]),
      ['', '', '', ''],
      ['--- TOP PAYS ---', '', '', ''],
      ...topCountries.map((c: any) => [c.country, c.permitsCount, c.linesCount, (c.fluxCategories || []).join(', ')]),
    ];

    exportMultiSheetExcel(
      [
        { name: 'Synthèse', headers: ['Indicateur / Libellé', 'Valeur 1', 'Valeur 2', 'Valeur 3'], rows: synthRows },
        {
          name: 'CITES Officiel',
          headers: ['Année', 'N° Permis', 'N° Externe', 'Type', 'Annexe', 'Taxon', 'But', 'Source', 'Pays Export', 'Pays Import', 'Qté Autorisée', 'Qté Imputée', 'Unité', 'Statut', 'Poste', 'LTA', 'Date Émission'],
          rows: citesRecs.map((r: any) => [
            r.year, r.permitNumber, r.externalPermitNumber || '', r.permitType, r.appendix || '', r.taxon,
            r.purposeCode || '', r.sourceCode || '', r.exporterCountry, r.importerCountry,
            r.quantityAuthorized, r.quantityEndorsed ?? '', r.unit, r.status, r.borderPost || '', r.billOfLadingNumber || '', r.issuedAt || '',
          ]),
        },
        {
          name: 'Hors CITES',
          headers: ['Année', 'N° Interne', 'N° Externe', 'Produit', 'Pays Export', 'Importateur', 'Qté Autorisée', 'Qté Imputée', 'Unité', 'Poste', 'LTA', 'Date'],
          rows: horsCitesRecs.map((r: any) => [
            r.year, r.permitNumber, r.externalPermitNumber || '', r.label, r.exporterCountry, r.importerName,
            r.quantityAuthorized, r.quantityEndorsed ?? '', r.unit, r.borderPost || '', r.billOfLadingNumber || '', r.issuedAt || '',
          ]),
        },
        {
          name: 'Arts et Divers',
          headers: ['Année', 'N° Interne', 'N° Externe', 'Produit', 'Pays Export', 'Importateur', 'Qté Autorisée', 'Qté Imputée', 'Unité', 'Poste', 'LTA', 'Date'],
          rows: artsRecs.map((r: any) => [
            r.year, r.permitNumber, r.externalPermitNumber || '', r.label, r.exporterCountry, r.importerName,
            r.quantityAuthorized, r.quantityEndorsed ?? '', r.unit, r.borderPost || '', r.billOfLadingNumber || '', r.issuedAt || '',
          ]),
        },
        {
          name: 'Rejets',
          headers: ['N° Demande', 'Type', 'Exportateur', 'Pays Export', 'Importateur', 'Pays Import', 'Motif'],
          rows: rejected.map((r: any) => [
            r.requestNumber, r.permitType, r.exporterName, r.exporterCountry, r.importerName, r.importerCountry, r.rejectionReason,
          ]),
        },
        {
          name: 'Alertes',
          headers: ['Catégorie', 'Gravité', 'Titre', 'Référence', 'Poste', 'Statut', 'Date'],
          rows: alerts.map((a: any) => [
            a.categoryCode, a.severity, a.title, a.permitReference || '', a.borderPostName || '', a.status, a.createdAt ? String(a.createdAt).slice(0, 10) : '',
          ]),
        },
      ],
      `DEFCCS_CITES_Synthese_${reportYear}`
    );
    toast.success('Classeur Excel multi-onglets généré.');
  };

  const handleDownloadPermitXml = async (permitId: number, refName: string) => {
    const res = await citesFetch(`/api/cites/permits/${permitId}/xml`);
    if (!res.ok) {
      toast.error('Export XML EPIX impossible.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CITES_EPIX_${refName.replace(/[^A-Za-z0-9_-]/g, '_')}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const permits = permitsData?.permits || [];
  const ISSUED_STATUSES = new Set(['ISSUED', 'ENDORSED', 'EXPIRED', 'CANCELLED']);
  const requestRows = permits.filter((p: any) => !ISSUED_STATUSES.has(p.status));
  const issuedPermitRows = permits.filter((p: any) => ISSUED_STATUSES.has(p.status));
  const selectedPermitSummary = selectedPermitId
    ? permits.find((p: any) => p.id === selectedPermitId) || null
    : null;

  // Suivi des permis déjà consultés (par utilisateur) pour effacer la pastille dès l'ouverture de l'onglet Permis
  const seenPermitsStorageKey = `cites_seen_permits_v1_${currentUserId || 'anon'}`;
  const [seenPermitIds, setSeenPermitIds] = useState<number[]>(() => {
    try {
      const raw = localStorage.getItem(seenPermitsStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(Number).filter((n) => Number.isFinite(n)) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(seenPermitsStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setSeenPermitIds(Array.isArray(parsed) ? parsed.map(Number).filter((n) => Number.isFinite(n)) : []);
    } catch {
      setSeenPermitIds([]);
    }
  }, [seenPermitsStorageKey]);

  const seenPermitIdSet = useMemo(() => new Set(seenPermitIds), [seenPermitIds]);
  const unseenIssuedPermitsCount = useMemo(
    () => issuedPermitRows.filter((p: any) => !seenPermitIdSet.has(Number(p.id))).length,
    [issuedPermitRows, seenPermitIdSet]
  );

  useEffect(() => {
    if (activeTab !== 'permits' || issuedPermitRows.length === 0) return;
    const missingIds = issuedPermitRows
      .map((p: any) => Number(p.id))
      .filter((id: number) => Number.isFinite(id) && !seenPermitIdSet.has(id));
    if (missingIds.length === 0) return;
    const merged = Array.from(new Set([...seenPermitIds, ...missingIds]));
    setSeenPermitIds(merged);
    try {
      localStorage.setItem(seenPermitsStorageKey, JSON.stringify(merged));
    } catch {}
  }, [activeTab, issuedPermitRows, seenPermitIds, seenPermitIdSet, seenPermitsStorageKey]);

  const isPermitIssuedWithin24h = (p: any): boolean => {
    if (!p || !ISSUED_STATUSES.has(p.status)) return false;
    const refDate = p.issuedAt || p.createdAt;
    if (!refDate) return false;
    const ts = new Date(refDate).getTime();
    if (!Number.isFinite(ts)) return false;
    const diffMs = Date.now() - ts;
    return diffMs >= 0 && diffMs < 24 * 60 * 60 * 1000;
  };
  const speciesList = speciesData?.species || [];
  const permitTypesList: any[] =
    permitTypesData?.permitTypes?.length > 0
      ? permitTypesData.permitTypes
      : capData?.permitTypes || [];
  const activePermitTypesList = permitTypesList.filter((pt) => pt.isActive !== false);
  const filterPermitTypesList =
    activePermitTypesList.length > 0
      ? activePermitTypesList
      : (Object.keys(CITES_PERMIT_TYPES) as CitesPermitType[]).map((k) => ({
          code: k,
          label: CITES_PERMIT_TYPES[k].label,
          maxMonths: CITES_PERMIT_TYPES[k].maxMonths,
        }));
  const alertCategoriesList: any[] =
    alertCategoriesData?.categories?.length > 0
      ? alertCategoriesData.categories
      : capData?.alertCategories || [];
  const purposeCodesList: any[] =
    purposeCodesData?.purposeCodes?.length > 0
      ? purposeCodesData.purposeCodes
      : capData?.purposeCodes || [];
  const getPurposeCodeLabel = (code: string) => {
    const found = purposeCodesList.find((pc) => String(pc.code).toUpperCase() === String(code).toUpperCase());
    if (found) return `${found.code} - ${found.label}`;
    return CITES_PURPOSE_CODES[code as CitesPurposeCode]?.label || code;
  };
  const unreadSmsCount = Number(unreadSmsData?.unreadCount || 0);
  const openAlertsCount = Number(statsData?.openAlertsCount || 0);

  const getPermitTypeLabel = (code: string) =>
    permitTypesList.find((pt) => String(pt.code).toUpperCase() === String(code).toUpperCase())?.label ||
    CITES_PERMIT_TYPES[code as CitesPermitType]?.label ||
    code;

  const formatCitesDateTime = (iso?: string | null) => {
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
  };

  const byStatus = statsData?.byStatus || {};

  const kpiPending =
    (byStatus.SUBMITTED || 0) +
    (byStatus.UNDER_REVIEW || 0) +
    (byStatus.SCIENTIFIC_REVIEW || 0) +
    (byStatus.READY_FOR_SIGNATURE || 0);

  const referenceItemsList: any[] =
    capData?.referenceItems?.length > 0 ? capData.referenceItems : [];
  const identityDocTypesList = referenceItemsList.filter((r) => r.category === 'IDENTITY_DOC_TYPE');
  const applicantIdentityCheck = evaluateApplicantIdentityCompleteness(
    applicantProfileData?.profile || null,
    identityDocTypesList
  );
  const isProfileLockedForRequests = Boolean(
    isApplicantOnly && !applicantProfileLoading && !applicantIdentityCheck.complete
  );

  const handleRequestNewPermit = () => {
    if (isProfileLockedForRequests) {
      toast.warning(
        applicantIdentityCheck.expired
          ? "Votre pièce d'identité est expirée. Mettez-la à jour dans votre profil pour déposer une demande."
          : "Complétez d'abord votre pièce d'identité dans votre profil pour activer le dépôt de demande."
      );
      setProfileDrawerOpen(true);
      return;
    }
    setEditPermit(null);
    setFormOpen(true);
  };
  const statusRefRows = referenceItemsList.filter((r) => r.category === 'PERMIT_STATUS');
  const getNormalizedDisplayStatus = (rawStatus: string): CitesPermitStatus => {
    if (rawStatus === 'READY_FOR_SIGNATURE') return 'UNDER_REVIEW';
    if (rawStatus === 'SCIENTIFIC_REVIEW') return 'COMPLEMENT_REQUIRED';
    return (rawStatus as CitesPermitStatus) || 'DRAFT';
  };
  const getStatusMeta = (rawStatus: string) => {
    const norm = getNormalizedDisplayStatus(rawStatus);
    const base = CITES_STATUS_META[norm] || CITES_STATUS_META.DRAFT;
    const dbRow = statusRefRows.find((r) => String(r.code).toUpperCase() === norm);
    return {
      ...base,
      label: dbRow?.label ? String(dbRow.label) : base.label,
    };
  };
  const requestStatusFilterOptions = (() => {
    const activeSet = new Set(
      statusRefRows.filter((r) => r.isActive !== false).map((r) => String(r.code).toUpperCase())
    );
    const codes =
      activeSet.size > 0
        ? CITES_REQUEST_STATUS_CODES.filter((c) => activeSet.has(c))
        : [...CITES_REQUEST_STATUS_CODES];
    const orderMap = new Map(statusRefRows.map((r) => [String(r.code).toUpperCase(), Number(r.sortOrder ?? 10)]));
    return [...codes]
      .sort((a, b) => (orderMap.get(a) ?? 10) - (orderMap.get(b) ?? 10))
      .map((code) => ({ code, label: getStatusMeta(code).label }));
  })();
  const issuedStatusFilterOptions = (() => {
    const activeSet = new Set(
      statusRefRows.filter((r) => r.isActive !== false).map((r) => String(r.code).toUpperCase())
    );
    const codes =
      activeSet.size > 0
        ? CITES_ISSUED_STATUS_CODES.filter((c) => activeSet.has(c))
        : [...CITES_ISSUED_STATUS_CODES];
    const orderMap = new Map(statusRefRows.map((r) => [String(r.code).toUpperCase(), Number(r.sortOrder ?? 10)]));
    return [...codes]
      .sort((a, b) => (orderMap.get(a) ?? 10) - (orderMap.get(b) ?? 10))
      .map((code) => ({ code, label: getStatusMeta(code).label }));
  })();
  const docTypesList = (() => {
    const dbRows = referenceItemsList.filter((r) => r.category === 'DOC_TYPE' && r.isActive !== false);
    if (dbRows.length > 0) return dbRows.map((r) => ({ value: r.code, label: r.label }));
    return [...CITES_DOC_TYPES];
  })();
  const getDeclaredOriginLabel = (code?: string | null) => {
    if (!code) return null;
    const dbFound = referenceItemsList.find(
      (r) => r.category === 'DECLARED_ORIGIN' && r.code === code
    );
    if (dbFound) return dbFound.label;
    return CITES_DECLARED_ORIGINS.find((o) => o.value === code)?.label || code;
  };

  const getMobileProgressStep = (status: string): { step: number; state: 'normal' | 'warn' | 'error' } => {
    switch (status) {
      case 'DRAFT':
        return { step: 0, state: 'normal' };
      case 'SUBMITTED':
        return { step: 1, state: 'normal' };
      case 'UNDER_REVIEW':
      case 'READY_FOR_SIGNATURE':
        return { step: 2, state: 'normal' };
      case 'COMPLEMENT_REQUIRED':
      case 'SCIENTIFIC_REVIEW':
        return { step: 2, state: 'warn' };
      case 'ISSUED':
      case 'EXPIRED':
        return { step: 3, state: 'normal' };
      case 'ENDORSED':
        return { step: 4, state: 'normal' };
      case 'REJECTED':
      case 'CANCELLED':
        return { step: 2, state: 'error' };
      default:
        return { step: 1, state: 'normal' };
    }
  };

  const renderPermitsTable = (
    rows: any[],
    emptyMessage: string,
    showQuickPdf: boolean,
    mobileEndLabel = 'Fin de la liste'
  ) => {
    const mobileCardsContent = permitsLoading ? (
      <div className="rounded-2xl bg-white border border-slate-200/70 px-4 py-10 text-center text-xs text-slate-500 shadow-xs">
        Chargement de vos dossiers CITES...
      </div>
    ) : rows.length === 0 ? (
      <div className="rounded-2xl bg-white border border-dashed border-slate-200 px-5 py-10 text-center text-xs text-slate-500">
        {emptyMessage}
      </div>
    ) : (
      rows.map((p: any) => {
        const meta = getStatusMeta(p.status);
        const prog = getMobileProgressStep(p.status);
        const isRecent24h = isPermitIssuedWithin24h(p);
        const milestones = ['Déposée', 'Instruction', 'Signée', 'Imputée'];
        return (
          <div
            key={p.id}
            onClick={() => setSelectedPermitId(p.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSelectedPermitId(p.id);
              }
            }}
            className={`rounded-2xl bg-white p-4 shadow-[0_2px_12px_rgba(15,23,42,0.05)] border space-y-3 active:scale-[0.99] transition-transform cursor-pointer ${
              isRecent24h
                ? 'border-emerald-300 border-l-4 border-l-emerald-600'
                : 'border-slate-200/70'
            }`}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-bold text-[15px] text-slate-900 truncate tracking-tight">
                    {p.permitNumber || p.requestNumber}
                  </span>
                  {p.fluxCategory && p.fluxCategory !== 'CITES' && (
                    <Badge variant="outline" className={`${CITES_FLUX_CATEGORIES[p.fluxCategory as CitesFluxCategory]?.badgeClass || ''} text-[9px] px-1.5 py-0 whitespace-nowrap shrink-0`}>
                      {CITES_FLUX_CATEGORIES[p.fluxCategory as CitesFluxCategory]?.shortLabel || p.fluxCategory}
                    </Badge>
                  )}
                  {isRecent24h && (
                    <span className="inline-flex items-center rounded-full bg-emerald-600 px-2 py-0.5 text-[9px] font-bold text-white whitespace-nowrap shrink-0">
                      Nouveau - 24h
                    </span>
                  )}
                </div>
                {p.permitNumber && (
                  <div className="text-[11px] text-slate-500 truncate">{p.requestNumber}</div>
                )}
                <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                  {formatCitesDateTime(p.createdAt)}
                  {p.validUntil ? ` • Exp. ${p.validUntil}` : ''}
                </div>
              </div>
              <Badge variant="outline" className={`${meta.badgeClass} rounded-full px-2.5 py-0.5 text-[11px] whitespace-nowrap shrink-0`}>
                {meta.label}
              </Badge>
            </div>

            {/* Frise visuelle de progression (style suivi bancaire) */}
            <div className="grid grid-cols-4 gap-1.5">
              {milestones.map((lbl, idx) => {
                const stepNum = idx + 1;
                const reached = prog.step >= stepNum;
                const isCurrentAlert = prog.step === stepNum && prog.state !== 'normal';
                const barColor = isCurrentAlert
                  ? prog.state === 'error'
                    ? 'bg-red-500'
                    : 'bg-amber-500'
                  : reached
                    ? 'bg-teal-700'
                    : 'bg-slate-200';
                return (
                  <div key={lbl} className="space-y-1 min-w-0">
                    <div className={`h-1.5 rounded-full ${barColor}`} />
                    <div
                      className={`text-[10px] text-center truncate ${
                        isCurrentAlert
                          ? prog.state === 'error'
                            ? 'text-red-700 font-semibold'
                            : 'text-amber-700 font-semibold'
                          : reached
                            ? 'text-teal-800 font-medium'
                            : 'text-slate-400'
                      }`}
                    >
                      {lbl}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl bg-slate-50/90 px-3 py-2 text-xs text-slate-700 space-y-0.5">
              <div className="font-semibold text-slate-800">
                {getPermitTypeLabel(p.permitType)} <span className="text-slate-400 font-normal">•</span> But : {p.purposeCode}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {p.exporterName} → {p.importerName} ({p.importerCountry})
              </div>
            </div>

            {(p.itemsSummary || []).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(p.itemsSummary || []).slice(0, 2).map((it: any) => (
                  <span
                    key={it.id}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] text-slate-700 max-w-full"
                  >
                    {it.appendix ? (
                      <strong className="text-[10px] text-teal-800 shrink-0">Ann. {it.appendix}</strong>
                    ) : (
                      <strong className="text-[10px] shrink-0 text-amber-700">À qualifier</strong>
                    )}
                    <span className={`${it.scientificName ? 'italic' : ''} truncate max-w-[135px]`}>
                      {it.scientificName || it.declaredLabel || it.description || 'Espèce à identifier'}
                    </span>
                    <span className="text-slate-400 shrink-0">
                      ({it.quantityEndorsed ?? it.quantityAuthorized} {it.unit})
                    </span>
                  </span>
                ))}
                {(p.itemsSummary || []).length > 2 && (
                  <span className="text-[11px] text-slate-400 self-center">
                    +{p.itemsSummary.length - 2}
                  </span>
                )}
                {Number(p.photosCount || 0) > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-800 shrink-0">
                    <Camera className="w-3 h-3" />
                    {p.photosCount}
                  </span>
                )}
              </div>
            )}

            <div className="pt-1 border-t border-slate-100 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800">
                <FileCheck2 className="w-4 h-4 shrink-0" />
                Consulter le dossier
              </span>
              <div className="flex items-center gap-2">
                {showQuickPdf && p.permitNumber && (
                  <Button
                    size="sm"
                    onClick={async (e) => {
                      e.stopPropagation();
                      const r = await citesFetch(`/api/cites/permits/${p.id}`);
                      if (r.ok) {
                        const j = await r.json();
                        if (j?.permit) await generateCitesOfficialPdf(j.permit, 'download', authoritySettings);
                      }
                    }}
                    className="h-8 px-3 rounded-full text-xs bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5 mr-1" />
                    PDF
                  </Button>
                )}
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </div>
            </div>
          </div>
        );
      })
    );

    return (
    <>
      {/* Vue mobile : seule cette section défile avec effet natif de fin de défilement */}
      {isApplicantOnly ? (
        <CitesMobileScrollArea
          className="md:hidden"
          itemCount={permitsLoading ? 0 : rows.length}
          endLabel={mobileEndLabel}
        >
          {mobileCardsContent}
        </CitesMobileScrollArea>
      ) : (
        <div className="md:hidden space-y-3">{mobileCardsContent}</div>
      )}

      {/* Vue tablette & ordinateur */}
      <div className="hidden md:block overflow-x-auto max-h-[max(240px,calc(100dvh-310px))] overflow-y-auto overscroll-y-contain">
      <table className="w-full text-xs sm:text-sm">
        <thead className="bg-slate-100 text-slate-700 border-y sticky top-0 z-10">
          <tr>
            <th className="px-3 py-2.5 text-left">N° Dossier / Permis</th>
            <th className="px-3 py-2.5 text-left">Type et But</th>
            <th className="px-3 py-2.5 text-left">Exportateur / Importateur</th>
            <th className="px-3 py-2.5 text-left">Espèces (Annexes)</th>
            <th className="px-3 py-2.5 text-left">Statut</th>
            <th className="px-3 py-2.5 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y bg-white">
          {permitsLoading ? (
            <tr>
              <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                Chargement des dossiers CITES...
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((p: any) => {
              const meta = getStatusMeta(p.status);
              const isRecent24h = isPermitIssuedWithin24h(p);
              return (
                <tr
                  key={p.id}
                  className={isRecent24h ? 'bg-emerald-50/40 hover:bg-emerald-50/70' : 'hover:bg-slate-50/80'}
                >
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-slate-900">{p.permitNumber || p.requestNumber}</span>
                      {p.fluxCategory && p.fluxCategory !== 'CITES' && (
                        <Badge variant="outline" className={`${CITES_FLUX_CATEGORIES[p.fluxCategory as CitesFluxCategory]?.badgeClass || ''} text-[9px] px-1.5 py-0 whitespace-nowrap shrink-0`}>
                          {CITES_FLUX_CATEGORIES[p.fluxCategory as CitesFluxCategory]?.shortLabel || p.fluxCategory}
                        </Badge>
                      )}
                      {p.isExternalImport && (
                        <Badge variant="outline" className="bg-slate-100 text-slate-700 border-slate-300 text-[9px] px-1.5 py-0 whitespace-nowrap shrink-0">
                          Import ext.
                        </Badge>
                      )}
                      {isRecent24h && (
                        <span className="inline-flex items-center rounded-full bg-emerald-600 px-2 py-0.5 text-[9px] font-bold text-white whitespace-nowrap shrink-0">
                          Nouveau - 24h
                        </span>
                      )}
                    </div>
                    {p.permitNumber && <div className="text-[11px] text-slate-500">{p.requestNumber}</div>}
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {formatCitesDateTime(p.createdAt)}
                      {p.validUntil ? ` • Exp. ${p.validUntil}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium">
                      {getPermitTypeLabel(p.permitType)}
                    </div>
                    <div className="text-[11px] text-slate-500">But : {p.purposeCode}</div>
                  </td>
                  <td className="px-3 py-2.5 max-w-[240px]">
                    <div className="truncate font-medium text-slate-800">{p.exporterName}</div>
                    <div className="truncate text-[11px] text-slate-500">
                      → {p.importerName} ({p.importerCountry})
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="space-y-0.5">
                      {(p.itemsSummary || []).slice(0, 2).map((it: any) => (
                        <div key={it.id} className="text-xs flex items-center gap-1.5">
                          {it.appendix ? (
                            <Badge variant="outline" className="text-[10px] px-1 py-0 shrink-0">
                              Ann. {it.appendix}
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="text-[10px] px-1 py-0 shrink-0 border-amber-300 bg-amber-50 text-amber-800"
                            >
                              À identifier
                            </Badge>
                          )}
                          <span className={`${it.scientificName ? 'italic' : ''} truncate max-w-[160px]`}>
                            {it.scientificName || it.declaredLabel || it.description || 'En attente DEFCCS'}
                          </span>
                          <span className="text-slate-500 shrink-0">
                            ({it.quantityEndorsed ?? it.quantityAuthorized} {it.unit})
                          </span>
                        </div>
                      ))}
                      {(p.itemsSummary || []).length > 2 && (
                        <span className="text-[11px] text-slate-400">
                          +{p.itemsSummary.length - 2} autre(s) bloc(s)
                        </span>
                      )}
                      {Number(p.photosCount || 0) > 0 && (
                        <div className="inline-flex items-center gap-1 text-[10px] text-teal-700 font-medium pt-0.5">
                          <Camera className="w-3 h-3" />
                          {p.photosCount} photo(s) spécimen
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge variant="outline" className={`${meta.badgeClass} whitespace-nowrap`}>
                      {meta.label}
                    </Badge>
                    {p.borderPostName && (
                      <div className="text-[10px] text-teal-700 mt-0.5 truncate max-w-[160px]">
                        {p.borderPostName}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {showQuickPdf && p.permitNumber && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Télécharger PDF officiel"
                          onClick={async () => {
                            const r = await citesFetch(`/api/cites/permits/${p.id}`);
                            if (r.ok) {
                              const j = await r.json();
                              if (j?.permit) await generateCitesOfficialPdf(j.permit, 'download', authoritySettings);
                            }
                          }}
                          className="h-8 px-2 text-teal-800 hover:bg-teal-50 shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedPermitId(p.id)}
                        className="h-8 text-xs whitespace-nowrap shrink-0"
                      >
                        <FileCheck2 className="w-3.5 h-3.5 mr-1.5 text-teal-700" />
                        Ouvrir
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      </div>
    </>
    );
  };

  const applicantBottomNav = isApplicantOnly ? (
    <div className="grid grid-cols-5 h-16 items-center px-1">
      {[
        { id: 'requests', label: 'Demandes', icon: Inbox, badge: 0, badgeClass: 'bg-blue-600' },
        { id: 'permits', label: 'Permis', icon: FileCheck2, badge: unseenIssuedPermitsCount, badgeClass: 'bg-emerald-600' },
        { id: '__new__', label: 'Nouveau', icon: Plus, badge: 0, badgeClass: '' },
        { id: 'sms', label: 'Messages', icon: MessageSquare, badge: unreadSmsCount, badgeClass: 'bg-red-600' },
        { id: 'history', label: 'Suivi', icon: History, badge: 0, badgeClass: '' },
      ].map((item) => {
        const Icon = item.icon;
        if (item.id === '__new__') {
          return (
            <button
              key={item.id}
              type="button"
              onClick={handleRequestNewPermit}
              className="flex flex-col items-center justify-center min-w-0 h-full"
              aria-label={isProfileLockedForRequests ? 'Compléter le profil pour créer une demande' : 'Nouvelle demande CITES'}
            >
              <span
                className={`-mt-5 w-12 h-12 rounded-2xl ring-4 ring-white flex items-center justify-center active:scale-95 transition-transform ${
                  isProfileLockedForRequests
                    ? 'bg-slate-400 text-white shadow-sm'
                    : 'bg-gradient-to-br from-teal-700 to-teal-900 text-white shadow-[0_6px_16px_rgba(15,118,110,0.38)]'
                }`}
              >
                {isProfileLockedForRequests ? (
                  <Lock className="w-5 h-5" strokeWidth={2.25} />
                ) : (
                  <Plus className="w-6 h-6" strokeWidth={2.5} />
                )}
              </span>
              <span
                className={`text-[10px] font-semibold mt-0.5 leading-none ${
                  isProfileLockedForRequests ? 'text-slate-500' : 'text-teal-800'
                }`}
              >
                Demande
              </span>
            </button>
          );
        }
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`relative flex flex-col items-center justify-center gap-1 h-full text-[10px] font-medium transition-colors min-w-0 ${
              active ? 'text-teal-800' : 'text-slate-400 hover:text-slate-700'
            }`}
          >
            <div className={`relative p-1 rounded-xl transition-colors ${active ? 'bg-teal-50' : ''}`}>
              <Icon className="w-5 h-5" strokeWidth={active ? 2.25 : 1.8} />
              {item.badge > 0 && (
                <span
                  className={`absolute -top-1 -right-1.5 min-w-[16px] h-4 px-1 rounded-full ${item.badgeClass} text-white text-[9px] font-bold flex items-center justify-center leading-none ring-2 ring-white`}
                >
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              )}
            </div>
            <span className={`truncate max-w-full px-0.5 leading-none ${active ? 'font-semibold' : ''}`}>
              {item.label}
            </span>
          </button>
        );
      })}
    </div>
  ) : undefined;

  const agentBorderBottomNav = isAgentApkBorderMode ? (
    <div className="grid grid-cols-2 h-16 items-center px-3 gap-2">
      {[
        { id: 'border-visa', label: 'Contrôle', icon: PlaneTakeoff },
        { id: 'history', label: 'Historique', icon: History },
      ].map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`relative flex flex-col items-center justify-center gap-1 h-full text-xs font-medium transition-colors min-w-0 ${
              active ? 'text-teal-800' : 'text-slate-400 hover:text-slate-700'
            }`}
          >
            <div className={`relative px-4 py-1 rounded-full transition-colors ${active ? 'bg-teal-50' : ''}`}>
              <Icon className="w-5 h-5" strokeWidth={active ? 2.25 : 1.8} />
            </div>
            <span className={`truncate max-w-full leading-none ${active ? 'font-bold' : ''}`}>
              {item.label}
            </span>
          </button>
        );
      })}
    </div>
  ) : undefined;

  if (!capsMatchCurrentUser) {
    return (
      <CitesLayout portalLogoData={null}>
        <div className="min-h-[60dvh] flex flex-col items-center justify-center gap-3 text-slate-500">
          <Loader2 className="w-7 h-7 animate-spin text-teal-700" />
          <p className="text-sm font-medium text-slate-600">Chargement de votre espace e-CITES...</p>
        </div>
      </CitesLayout>
    );
  }

  if (isAgentApkUnauthorized) {
    return (
      <CitesLayout
        lockMobileViewport
        myProfile={capData?.myProfile || null}
        portalLogoData={authoritySettings?.portalLogoData || null}
      >
        <div className="flex-1 min-h-0 flex items-center justify-center p-4">
          <Card className="w-full max-w-sm rounded-2xl border-slate-200 shadow-sm text-center">
            <CardContent className="p-6 space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-700 border border-amber-200 mx-auto flex items-center justify-center">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-slate-900">Accès réservé sur mobile</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  L&apos;application <strong>SN e-CITES</strong> est dédiée aux demandeurs de permis et aux agents habilités au guichet de contrôle frontalier (Case 14). Pour l&apos;instruction et l&apos;administration, connectez-vous sur le portail web <strong>syscodi.org</strong>.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  queryClient.removeQueries({ queryKey: ['cites'] });
                  logout();
                }}
                className="w-full h-10 rounded-xl border-red-200 text-red-700 hover:bg-red-50 whitespace-nowrap"
              >
                Se déconnecter
              </Button>
            </CardContent>
          </Card>
        </div>
      </CitesLayout>
    );
  }

  return (
    <CitesLayout
      bottomNav={isApplicantOnly ? applicantBottomNav : agentBorderBottomNav}
      lockMobileViewport={isLockedMobileMode}
      onOpenSms={isAgentApkBorderMode ? undefined : () => setActiveTab('sms')}
      unreadSmsCount={unreadSmsCount}
      myProfile={capData?.myProfile || null}
      portalLogoData={authoritySettings?.portalLogoData || null}
      isApplicantOnly={isApplicantOnly}
      applicantProfile={applicantProfileData?.profile || null}
      identityDocTypes={identityDocTypesList}
      profileOpen={profileDrawerOpen}
      onProfileOpenChange={setProfileDrawerOpen}
      onProfileUpdated={() => {
        void refetchCaps();
        void refetchPendingPhotos();
        void refetchApplicantProfile();
      }}
    >
      <div className={isLockedMobileMode ? 'flex-1 min-h-0 flex flex-col md:block md:space-y-4 min-w-0' : 'space-y-4 min-w-0'}>
        {/* Modale centrée des indicateurs de synthèse e-CITES (style Régions et Zones) */}
        <Dialog open={showStatsModal} onOpenChange={setShowStatsModal}>
          <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl">
            <DialogHeader className="text-center sm:text-center">
              <DialogTitle className="flex items-center justify-center gap-2 text-base">
                <BarChart3 className="h-4 w-4 text-teal-700 shrink-0" />
                Synthèse e-CITES ({reportYear})
              </DialogTitle>
              <DialogDescription className="text-xs text-center">
                Vue d&apos;ensemble des dossiers, instructions en cours, permis signés et imputations frontalières (AIBD+).
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-1">
              <Card className="shadow-none border-slate-200 bg-slate-50/40">
                <CardContent className="p-4 flex flex-col items-center justify-center text-center gap-1.5">
                  <div className="h-11 w-11 rounded-xl bg-slate-200/80 text-slate-700 flex items-center justify-center">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div className="text-xs font-medium text-slate-600">Total dossiers ({reportYear})</div>
                  <div className="text-2xl sm:text-3xl font-bold text-slate-950 tabular-nums leading-tight">
                    {statsData?.total ?? 0}
                  </div>
                  <p className="text-[11px] text-slate-500">Demandes enregistrées</p>
                </CardContent>
              </Card>

              <Card className="shadow-none border-blue-200/80 bg-blue-50/30">
                <CardContent className="p-4 flex flex-col items-center justify-center text-center gap-1.5">
                  <div className="h-11 w-11 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center">
                    <Clock className="h-5 w-5" />
                  </div>
                  <div className="text-xs font-medium text-blue-900/80">En cours d&apos;instruction</div>
                  <div className="text-2xl sm:text-3xl font-bold text-blue-950 tabular-nums leading-tight">
                    {kpiPending}
                  </div>
                  <p className="text-[11px] text-blue-700/80">Soumis, examen ou signature</p>
                </CardContent>
              </Card>

              <Card className="shadow-none border-emerald-200/80 bg-emerald-50/30">
                <CardContent className="p-4 flex flex-col items-center justify-center text-center gap-1.5">
                  <div className="h-11 w-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                    <FileCheck2 className="h-5 w-5" />
                  </div>
                  <div className="text-xs font-medium text-emerald-900/80">Permis délivrés et signés</div>
                  <div className="text-2xl sm:text-3xl font-bold text-emerald-950 tabular-nums leading-tight">
                    {byStatus.ISSUED || 0}
                  </div>
                  <p className="text-[11px] text-emerald-700/80">Prêts pour le contrôle frontalier</p>
                </CardContent>
              </Card>

              <Card className="shadow-none border-teal-300/80 bg-teal-50/40">
                <CardContent className="p-4 flex flex-col items-center justify-center text-center gap-1.5">
                  <div className="h-11 w-11 rounded-xl bg-teal-100 text-teal-800 flex items-center justify-center">
                    <PlaneTakeoff className="h-5 w-5" />
                  </div>
                  <div className="text-xs font-medium text-teal-900/80">Imputés frontière (AIBD+)</div>
                  <div className="text-2xl sm:text-3xl font-bold text-teal-950 tabular-nums leading-tight">
                    {byStatus.ENDORSED || 0}
                  </div>
                  <p className="text-[11px] text-teal-800/80">Visés et scellés en Case 14</p>
                </CardContent>
              </Card>
            </div>
          </DialogContent>
        </Dialog>

        {/* Navigation principale par onglets selon les habilitations */}
        <Tabs
          value={activeTab}
          onValueChange={setActiveTab}
          className={isLockedMobileMode ? 'flex-1 min-h-0 flex flex-col md:block w-full min-w-0' : 'w-full min-w-0'}
        >
          <div
            className={`${
              isLockedMobileMode ? 'hidden md:flex' : 'flex'
            } flex-wrap md:flex-nowrap items-center justify-between gap-2.5 shrink-0 min-w-0`}
          >
            <TabsList
              className={`${
                isApplicantOnly ? 'hidden md:flex' : 'flex'
              } flex-wrap md:flex-nowrap min-w-0 overflow-x-auto no-scrollbar h-auto gap-1 bg-white border p-1`}
            >
              <TabsTrigger value="requests" className="text-xs sm:text-sm whitespace-nowrap">
                <Inbox className="w-4 h-4 mr-1.5" />
                {isApplicantOnly ? 'Mes demandes' : 'Demandes reçues'}
                {!isApplicantOnly && kpiPending > 0 && (
                  <span className="ml-1.5 inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded-full bg-blue-600 text-white text-[10px] font-bold">
                    {kpiPending}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="permits" className="text-xs sm:text-sm whitespace-nowrap">
                <FileCheck2 className="w-4 h-4 mr-1.5" />
                {isApplicantOnly
                  ? `Mes permis (${issuedPermitRows.length})`
                  : `Permis délivrés (${issuedPermitRows.length})`}
              </TabsTrigger>
              {caps?.isBorderOfficer && (
                <TabsTrigger value="border-visa" className="text-xs sm:text-sm whitespace-nowrap">
                  <PlaneTakeoff className="w-4 h-4 mr-1.5" />
                  Visa AIBD (Case 14)
                </TabsTrigger>
              )}
              {caps?.isInstructor && (
                <TabsTrigger value="reports" className="text-xs sm:text-sm whitespace-nowrap">
                  <BarChart3 className="w-4 h-4 mr-1.5" />
                  Rapport Annuel CITES
                </TabsTrigger>
              )}
              {caps?.isAdmin && (
                <TabsTrigger value="admin" className="text-xs sm:text-sm whitespace-nowrap">
                  <PenTool className="w-4 h-4 mr-1.5" />
                  Signataires et Référentiels
                </TabsTrigger>
              )}
              {!isApplicantOnly && (
                <>
                  <TabsTrigger value="alerts" className="text-xs sm:text-sm whitespace-nowrap">
                    <ShieldAlert className="w-4 h-4 mr-1.5 text-red-600" />
                    Alertes
                    {openAlertsCount > 0 && (
                      <span className="ml-1.5 inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold">
                        {openAlertsCount}
                      </span>
                    )}
                  </TabsTrigger>
                  <TabsTrigger value="verify-qr" className="text-xs sm:text-sm whitespace-nowrap">
                    <QrCode className="w-4 h-4 mr-1.5 text-teal-700" />
                    Vérifier QR
                  </TabsTrigger>
                </>
              )}
              <TabsTrigger value="history" className="text-xs sm:text-sm whitespace-nowrap">
                <History className="w-4 h-4 mr-1.5" />
                {isApplicantOnly ? 'Mon suivi' : 'Historique'}
              </TabsTrigger>
              {caps?.isAdmin && (
                <TabsTrigger value="params" className="text-xs sm:text-sm whitespace-nowrap">
                  <Settings className="w-4 h-4 mr-1.5" />
                  Paramètres
                </TabsTrigger>
              )}
            </TabsList>

            {!isApplicantOnly && (
              <div className="flex items-center gap-2 shrink-0 ml-auto">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowStatsModal(true)}
                  className="bg-white border-teal-200 text-teal-900 hover:bg-teal-50 whitespace-nowrap shrink-0"
                >
                  <BarChart3 className="w-4 h-4 mr-1.5 text-teal-700" />
                  Synthèse
                </Button>
              </div>
            )}
          </div>

          {/* Tableau de bord synthétique mobile demandeur (fixe en haut, ne défile pas) */}
          {isApplicantOnly && (activeTab === 'requests' || activeTab === 'permits') && (
            <div className="md:hidden shrink-0 rounded-2xl bg-gradient-to-br from-teal-800 via-teal-900 to-slate-900 text-white p-3.5 shadow-md space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-wider text-teal-200 font-medium">
                    Portail e-CITES Sénégal
                  </p>
                  <p className="text-base font-bold truncate">
                    {activeTab === 'requests' ? 'Mes demandes' : 'Mes permis délivrés'}
                  </p>
                </div>
                <Badge className="bg-white/15 text-white border-white/20 text-[10px] whitespace-nowrap shrink-0">
                  DEFCCS
                </Badge>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('requests')}
                  className={`rounded-xl p-2.5 text-center flex flex-col items-center justify-center transition-colors ${
                    activeTab === 'requests' ? 'bg-white text-slate-900 shadow-sm' : 'bg-white/10 text-white'
                  }`}
                >
                  <div className="text-lg font-bold tabular-nums leading-none">{requestRows.length}</div>
                  <div className={`text-[10px] mt-1 font-medium ${activeTab === 'requests' ? 'text-slate-500' : 'text-teal-100'}`}>
                    En cours
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('permits')}
                  className={`rounded-xl p-2.5 text-center flex flex-col items-center justify-center transition-colors ${
                    activeTab === 'permits' ? 'bg-white text-slate-900 shadow-sm' : 'bg-white/10 text-white'
                  }`}
                >
                  <div className="text-lg font-bold tabular-nums leading-none">{issuedPermitRows.length}</div>
                  <div className={`text-[10px] mt-1 font-medium ${activeTab === 'permits' ? 'text-slate-500' : 'text-teal-100'}`}>
                    Permis
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('sms')}
                  className="rounded-xl p-2.5 text-center flex flex-col items-center justify-center bg-white/10 text-white active:bg-white/20 transition-colors"
                >
                  <div className="text-lg font-bold tabular-nums leading-none">{unreadSmsCount}</div>
                  <div className="text-[10px] mt-1 font-medium text-teal-100">Messages</div>
                </button>
              </div>
            </div>
          )}

          {/* ONGLET 1 : FILE DES DEMANDES REÇUES & EN INSTRUCTION */}
          <TabsContent
            value="requests"
            className={
              isApplicantOnly
                ? 'mt-2.5 md:mt-4 md:space-y-4 data-[state=active]:flex flex-1 min-h-0 flex-col gap-2.5 md:block'
                : 'space-y-3 md:space-y-4 mt-3 md:mt-4'
            }
          >
            {isProfileLockedForRequests && (
              <div className="shrink-0 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 md:px-4 md:py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <div className="h-9 w-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                    <CreditCard className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-bold text-amber-950 leading-snug">
                      {applicantIdentityCheck.expired
                        ? "Pièce d'identité expirée - dépôt bloqué"
                        : 'Complétez votre profil pour déposer une demande'}
                    </p>
                    <p className="text-[11px] text-amber-800 leading-snug mt-0.5">
                      {applicantIdentityCheck.missingReasons[0] ||
                        "Ajoutez votre pièce d'identité valide (CNI / Passeport) dans votre profil."}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setProfileDrawerOpen(true)}
                  className="h-9 w-full sm:w-auto px-3.5 text-xs bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap shrink-0 justify-center"
                >
                  <CreditCard className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                  Compléter mon profil
                </Button>
              </div>
            )}
            {offlineLocalDraft && (
              <div className="shrink-0 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 md:py-3 flex flex-wrap items-center justify-between gap-2 shadow-xs">
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-bold text-amber-950">
                    Brouillon récupéré (sauvegardé hors ligne)
                  </p>
                  <p className="text-[11px] text-amber-800 truncate">
                    Type : {getPermitTypeLabel(offlineLocalDraft.permitType || 'EXPORT')} • Étape{' '}
                    {offlineLocalDraft.mobileStep || 1}/4
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      try {
                        localStorage.removeItem(getCitesLocalDraftKey(user?.id, null));
                      } catch {}
                      setOfflineLocalDraft(null);
                      toast.success('Brouillon hors ligne supprimé.');
                    }}
                    className="h-8 text-xs border-red-200 text-red-700 hover:bg-red-50 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1" />
                    Supprimer
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setEditPermit(null);
                      setFormOpen(true);
                    }}
                    className="h-8 text-xs bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
                  >
                    Poursuivre
                  </Button>
                </div>
              </div>
            )}
            {!(isProfileLockedForRequests && isApplicantOnly && !permitsLoading && requestRows.length === 0) && (
            <Card
              className={
                isApplicantOnly
                  ? 'flex-1 min-h-0 flex flex-col border-0 shadow-none bg-transparent md:block md:border md:shadow-sm md:bg-white'
                  : 'border-0 shadow-none bg-transparent md:border md:shadow-sm md:bg-white'
              }
            >
              <CardHeader className="shrink-0 p-0 pb-2.5 md:p-6 md:pb-3 space-y-2 md:space-y-1.5">
                <div className={isApplicantOnly ? 'hidden md:flex md:items-start md:justify-between md:gap-3' : 'flex flex-wrap items-start justify-between gap-3'}>
                  <div className="min-w-0">
                    <CardTitle className="text-base">
                      {isApplicantOnly ? 'Mes demandes de permis CITES' : 'File des demandes de permis CITES'}
                    </CardTitle>
                    <CardDescription>
                      {caps?.isApplicantOnly
                        ? 'Vos brouillons, demandes en cours d’instruction et éventuels compléments requis.'
                        : 'Demandes soumises, compléments requis et instructions en cours.'}
                    </CardDescription>
                  </div>
                  <Button
                    onClick={handleRequestNewPermit}
                    title={
                      isProfileLockedForRequests
                        ? "Complétez votre pièce d'identité dans votre profil pour débloquer les demandes"
                        : undefined
                    }
                    className={`whitespace-nowrap shrink-0 ${
                      isProfileLockedForRequests
                        ? 'bg-slate-400 hover:bg-slate-500 text-white'
                        : 'bg-black hover:bg-slate-800 text-white'
                    } ${isApplicantOnly ? 'hidden md:inline-flex h-9' : ''}`}
                  >
                    {isProfileLockedForRequests ? (
                      <Lock className="w-4 h-4 mr-1.5" />
                    ) : (
                      <Plus className="w-4 h-4 mr-1.5" />
                    )}
                    Nouvelle demande CITES
                  </Button>
                </div>

                {/* Recherche + pastilles tactiles sur mobile */}
                <div className="md:hidden space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <Input
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Rechercher un dossier, une espèce..."
                      className="h-11 pl-10 rounded-2xl bg-white border-slate-200/90 shadow-xs text-sm"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                    {[
                      { value: 'ALL', label: 'Tous' },
                      ...requestStatusFilterOptions.map((st) => ({ value: st.code, label: st.label })),
                    ].map((chip) => {
                      const active = statusFilter === chip.value;
                      return (
                        <button
                          key={chip.value}
                          type="button"
                          onClick={() => setStatusFilter(chip.value)}
                          className={`h-8 px-3 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                            active
                              ? 'bg-teal-800 text-white shadow-xs'
                              : 'bg-white text-slate-600 border border-slate-200'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Filtres complets sur tablette / ordinateur */}
                <div className="hidden md:grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="N° demande, espèce, exportateur, pays..."
                      className="pl-9"
                    />
                  </div>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-full h-9 bg-white border-slate-300 text-sm">
                      <SelectValue placeholder="Statut de la demande" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="ALL">Tous les statuts de demande</SelectItem>
                      {requestStatusFilterOptions.map((st) => (
                        <SelectItem key={st.code} value={st.code}>
                          {st.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={typeFilter} onValueChange={setTypeFilter}>
                    <SelectTrigger className="w-full h-9 bg-white border-slate-300 text-sm">
                      <SelectValue placeholder="Type de permis" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="ALL">Tous les types CITES</SelectItem>
                      {filterPermitTypesList.map((pt) => (
                        <SelectItem key={pt.code} value={pt.code}>
                          {pt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={fluxFilter} onValueChange={(v) => setFluxFilter(v as 'ALL' | CitesFluxCategory)}>
                    <SelectTrigger className="w-full h-9 bg-white border-slate-300 text-sm">
                      <SelectValue placeholder="Catégorie de flux" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="ALL">Tous les flux</SelectItem>
                      <SelectItem value="CITES">CITES officiel</SelectItem>
                      <SelectItem value="HORS_CITES">Hors CITES</SelectItem>
                      <SelectItem value="ARTS_DIVERS">Arts et Divers</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>
              <CardContent className={isApplicantOnly ? 'p-0 flex-1 min-h-0 flex flex-col md:block' : 'p-0'}>
                {renderPermitsTable(
                  requestRows,
                  isApplicantOnly
                    ? 'Aucune demande CITES en cours. Appuyez sur le bouton « + » en bas pour créer votre première demande.'
                    : 'Aucune demande CITES en cours. Cliquez sur « Nouvelle demande CITES » pour démarrer.',
                  false,
                  `Fin des demandes (${requestRows.length})`
                )}
              </CardContent>
            </Card>
            )}
          </TabsContent>

          {/* ONGLET 2 : REGISTRE DES PERMIS CITES DÉLIVRÉS & IMPUTÉS */}
          <TabsContent
            value="permits"
            className={
              isApplicantOnly
                ? 'mt-2.5 md:mt-4 md:space-y-4 data-[state=active]:flex flex-1 min-h-0 flex-col gap-2.5 md:block'
                : 'space-y-3 md:space-y-4 mt-3 md:mt-4'
            }
          >
            <Card
              className={
                isApplicantOnly
                  ? 'flex-1 min-h-0 flex flex-col border-0 shadow-none bg-transparent md:block md:border md:shadow-sm md:bg-white'
                  : 'border-0 shadow-none bg-transparent md:border md:shadow-sm md:bg-white'
              }
            >
              <CardHeader className="shrink-0 p-0 pb-2.5 md:p-6 md:pb-3 space-y-2 md:space-y-1.5">
                <div className={isApplicantOnly ? 'hidden md:flex md:items-start md:justify-between md:gap-3' : 'flex flex-wrap items-start justify-between gap-3'}>
                  <div className="min-w-0">
                    <CardTitle className="text-base">
                      {isApplicantOnly ? 'Mes permis CITES délivrés' : 'Registre officiel des Permis CITES délivrés'}
                    </CardTitle>
                    <CardDescription>
                      Permis signés numériquement (SN-...), imputés à la frontière (AIBD+), expirés ou annulés.
                    </CardDescription>
                  </div>
                  <Button
                    onClick={handleRequestNewPermit}
                    title={
                      isProfileLockedForRequests
                        ? "Complétez votre pièce d'identité dans votre profil pour débloquer les demandes"
                        : undefined
                    }
                    className={`whitespace-nowrap shrink-0 ${
                      isProfileLockedForRequests
                        ? 'bg-slate-400 hover:bg-slate-500 text-white'
                        : 'bg-black hover:bg-slate-800 text-white'
                    } ${isApplicantOnly ? 'hidden md:inline-flex h-9' : ''}`}
                  >
                    {isProfileLockedForRequests ? (
                      <Lock className="w-4 h-4 mr-1.5" />
                    ) : (
                      <Plus className="w-4 h-4 mr-1.5" />
                    )}
                    Nouvelle demande CITES
                  </Button>
                </div>

                {/* Recherche + pastilles tactiles sur mobile */}
                <div className="md:hidden space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <Input
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Rechercher un permis SN-..., espèce..."
                      className="h-11 pl-10 rounded-2xl bg-white border-slate-200/90 shadow-xs text-sm"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                    {[
                      { value: 'ALL', label: 'Tous' },
                      ...issuedStatusFilterOptions.map((st) => ({ value: st.code, label: st.label })),
                    ].map((chip) => {
                      const active = statusFilter === chip.value;
                      return (
                        <button
                          key={chip.value}
                          type="button"
                          onClick={() => setStatusFilter(chip.value)}
                          className={`h-8 px-3 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                            active
                              ? 'bg-teal-800 text-white shadow-xs'
                              : 'bg-white text-slate-600 border border-slate-200'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="hidden md:grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="N° permis SN-..., espèce, pays..."
                      className="pl-9"
                    />
                  </div>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-full h-9 bg-white border-slate-300 text-sm">
                      <SelectValue placeholder="Statut du permis" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="ALL">Tous les statuts de permis</SelectItem>
                      {issuedStatusFilterOptions.map((st) => (
                        <SelectItem key={st.code} value={st.code}>
                          {st.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={typeFilter} onValueChange={setTypeFilter}>
                    <SelectTrigger className="w-full h-9 bg-white border-slate-300 text-sm">
                      <SelectValue placeholder="Type de permis" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="ALL">Tous les types CITES</SelectItem>
                      {filterPermitTypesList.map((pt) => (
                        <SelectItem key={pt.code} value={pt.code}>
                          {pt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={fluxFilter} onValueChange={(v) => setFluxFilter(v as 'ALL' | CitesFluxCategory)}>
                    <SelectTrigger className="w-full h-9 bg-white border-slate-300 text-sm">
                      <SelectValue placeholder="Catégorie de flux" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="ALL">Tous les flux</SelectItem>
                      <SelectItem value="CITES">CITES officiel</SelectItem>
                      <SelectItem value="HORS_CITES">Hors CITES</SelectItem>
                      <SelectItem value="ARTS_DIVERS">Arts et Divers</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>
              <CardContent className={isApplicantOnly ? 'p-0 flex-1 min-h-0 flex flex-col md:block' : 'p-0'}>
                {renderPermitsTable(
                  issuedPermitRows,
                  'Aucun permis CITES encore délivré.',
                  true,
                  `Fin des permis (${issuedPermitRows.length})`
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ONGLET 3 : VISA FRONTALIER AIBD (CASE 14) */}
          {caps?.isBorderOfficer && (
            <TabsContent
              value="border-visa"
              className={
                isAgentApkBorderMode
                  ? 'mt-0 md:mt-4 data-[state=active]:flex flex-1 min-h-0 flex-col md:block'
                  : 'mt-4'
              }
            >
              <CitesBorderVisaTab
                borderPosts={borderPosts}
                products={productsList}
                assignedBorderPostId={caps?.assignedBorderPostId ?? null}
                authoritySettings={authoritySettings}
                mobileLocked={isAgentApkBorderMode}
                onEndorsed={refreshAll}
              />
            </TabsContent>
          )}

          {/* ONGLET 3 : RAPPORT ANNUEL CITES */}
          {caps?.isInstructor && (
            <TabsContent value="reports" className="space-y-4 mt-4">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <CardTitle className="text-base">Rapport Annuel Officiel CITES (Secrétariat Genève)</CardTitle>
                      <CardDescription>
                        Synthèse des permis délivrés et des quantités réellement exportées / imputées à la frontière.
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        type="number"
                        value={reportYear}
                        onChange={(e) => setReportYear(e.target.value)}
                        className="w-24 h-9"
                      />
                      <Button
                        variant="outline"
                        onClick={handleDownloadAnnualExcel}
                        className="border-teal-300 bg-white text-teal-900 hover:bg-teal-50 whitespace-nowrap shrink-0"
                      >
                        <FileSpreadsheet className="w-4 h-4 mr-1.5 text-teal-700" />
                        Excel multi-onglets
                      </Button>
                      <Button
                        onClick={handleDownloadAnnualCsv}
                        className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap shrink-0"
                      >
                        <FileSpreadsheet className="w-4 h-4 mr-1.5" />
                        Exporter CSV CITES
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* Bandeau de synthèse compact et auditable */}
                  <div className="flex flex-wrap items-stretch gap-2 text-xs">
                    <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50/60 px-3 py-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span className="text-emerald-950">
                        <strong>{annualReportData?.summary?.authorizedPermits ?? 0}</strong> permis autorisé(s)
                        <span className="text-emerald-800/80 ml-1">
                          ({annualReportData?.summary?.endorsedPermits ?? 0} imputé(s))
                        </span>
                      </span>
                    </div>

                    {(annualReportData?.byAppendix || []).map((a: any) => (
                      <div
                        key={a.appendix}
                        className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5"
                      >
                        <span className="font-bold uppercase text-slate-600">Ann. {a.appendix}</span>
                        <span className="text-slate-900 tabular-nums">
                          <strong>{a.lines}</strong> ligne(s)
                        </span>
                        <span className="text-slate-500 tabular-nums">
                          • Aut. <strong>{a.quantityAuthorized}</strong> • Imp.{' '}
                          <strong className="text-teal-800">{a.quantityEndorsed}</strong>
                        </span>
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={() => setReportRejectedOpen(true)}
                      className="inline-flex items-center gap-2 rounded-md border border-red-200 bg-red-50/70 hover:bg-red-100 px-3 py-1.5 text-red-900 transition-colors whitespace-nowrap"
                    >
                      <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                      <span>
                        <strong>{annualReportData?.summary?.rejectedCount ?? 0}</strong> rejet(s)
                      </span>
                      <span className="text-[11px] underline text-red-700">Motifs</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setReportAlertsOpen(true)}
                      className="inline-flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50/80 hover:bg-amber-100 px-3 py-1.5 text-amber-950 transition-colors whitespace-nowrap"
                    >
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span>
                        <strong>{annualReportData?.summary?.alertsCount ?? 0}</strong> alerte(s)
                        {(annualReportData?.summary?.openAlertsCount ?? 0) > 0 && (
                          <span className="text-amber-800 ml-1">
                            ({annualReportData.summary.openAlertsCount} ouverte(s))
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] underline text-amber-800">Détails</span>
                    </button>
                  </div>

                  {/* Synthèse Direction : Hors CITES / Arts, Séparation stricte par unité, Mensuel/Trimestriel, Top Espèces & Top Pays */}
                  <div className="space-y-3 pt-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge variant="outline" className="bg-sky-50 text-sky-900 border-sky-200 px-2.5 py-1 whitespace-nowrap">
                        Hors CITES : <strong className="ml-1">{annualReportData?.summary?.horsCitesPermits ?? 0}</strong>
                      </Badge>
                      <Badge variant="outline" className="bg-amber-50 text-amber-900 border-amber-200 px-2.5 py-1 whitespace-nowrap">
                        Arts et Divers : <strong className="ml-1">{annualReportData?.summary?.artsDiversPermits ?? 0}</strong>
                      </Badge>
                      {(annualReportData?.totalsByUnit || []).map((u: any, idx: number) => (
                        <div key={idx} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px]">
                          <span className="font-semibold text-slate-700">
                            {CITES_FLUX_CATEGORIES[u.fluxCategory as CitesFluxCategory]?.shortLabel || u.fluxCategory}
                          </span>
                          <span className="text-slate-400">-</span>
                          <span className="font-bold text-slate-900 tabular-nums">
                            {Number(u.quantityAuthorized || 0).toLocaleString('fr-FR')} {u.unit}
                          </span>
                          <span className="text-teal-700 tabular-nums">
                            (imp. {Number(u.quantityEndorsed || 0).toLocaleString('fr-FR')})
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-800">
                          Volume de dossiers par période ({reportYear})
                        </p>
                        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setReportPeriodMode('monthly')}
                            className={`px-2.5 py-1 rounded font-medium whitespace-nowrap ${
                              reportPeriodMode === 'monthly' ? 'bg-teal-800 text-white' : 'text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            Mensuel
                          </button>
                          <button
                            type="button"
                            onClick={() => setReportPeriodMode('quarterly')}
                            className={`px-2.5 py-1 rounded font-medium whitespace-nowrap ${
                              reportPeriodMode === 'quarterly' ? 'bg-teal-800 text-white' : 'text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            Trimestriel
                          </button>
                        </div>
                      </div>
                      <div className={`grid gap-1.5 ${reportPeriodMode === 'monthly' ? 'grid-cols-3 sm:grid-cols-6 lg:grid-cols-12' : 'grid-cols-2 sm:grid-cols-4'}`}>
                        {(reportPeriodMode === 'monthly' ? (annualReportData?.monthly || []) : (annualReportData?.quarterly || [])).map((p: any) => {
                          const total = (p.citesPermits || 0) + (p.horsCitesPermits || 0) + (p.artsDiversPermits || 0);
                          return (
                            <div key={p.label} className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-center">
                              <div className="text-[10px] font-bold text-slate-500">{p.label}</div>
                              <div className="text-sm font-bold text-slate-900 tabular-nums">{total}</div>
                              <div className="text-[9px] text-slate-500 tabular-nums leading-tight">
                                C:{p.citesPermits || 0} H:{p.horsCitesPermits || 0} A:{p.artsDiversPermits || 0}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                        <div className="px-3 py-2 bg-slate-50 border-b text-xs font-bold text-slate-800">
                          Top Espèces et Produits (séparés par unité)
                        </div>
                        <div className="overflow-x-auto max-h-56 overflow-y-auto">
                          <table className="w-full text-[11px] table-fixed min-w-[360px]">
                            <colgroup>
                              <col className="w-[46%]" />
                              <col className="w-[20%]" />
                              <col className="w-[12%]" />
                              <col className="w-[22%]" />
                            </colgroup>
                            <thead className="bg-slate-50/70 text-slate-600 sticky top-0">
                              <tr>
                                <th className="px-2.5 py-1.5 text-left">Espèce / Produit</th>
                                <th className="px-2 py-1.5 text-left">Flux</th>
                                <th className="px-2 py-1.5 text-right">Lig.</th>
                                <th className="px-2.5 py-1.5 text-right">Volume</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y">
                              {(annualReportData?.topSpecies || []).length === 0 ? (
                                <tr>
                                  <td colSpan={4} className="px-3 py-4 text-center text-slate-400">Aucune donnée.</td>
                                </tr>
                              ) : (
                                (annualReportData?.topSpecies || []).map((s: any, i: number) => (
                                  <tr key={i}>
                                    <td className="px-2.5 py-1.5 font-medium text-slate-900 truncate">{s.label}</td>
                                    <td className="px-2 py-1.5 truncate text-slate-600">
                                      {CITES_FLUX_CATEGORIES[s.fluxCategory as CitesFluxCategory]?.shortLabel || s.fluxCategory}
                                    </td>
                                    <td className="px-2 py-1.5 text-right tabular-nums">{s.lines}</td>
                                    <td className="px-2.5 py-1.5 text-right font-semibold tabular-nums whitespace-nowrap">
                                      {Number(s.quantityAuthorized || 0).toLocaleString('fr-FR')} {s.unit}
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                        <div className="px-3 py-2 bg-slate-50 border-b text-xs font-bold text-slate-800">
                          Top Pays partenaires
                        </div>
                        <div className="overflow-x-auto max-h-56 overflow-y-auto">
                          <table className="w-full text-[11px] table-fixed min-w-[320px]">
                            <colgroup>
                              <col className="w-[44%]" />
                              <col className="w-[18%]" />
                              <col className="w-[18%]" />
                              <col className="w-[20%]" />
                            </colgroup>
                            <thead className="bg-slate-50/70 text-slate-600 sticky top-0">
                              <tr>
                                <th className="px-2.5 py-1.5 text-left">Pays</th>
                                <th className="px-2 py-1.5 text-right">Dossiers</th>
                                <th className="px-2 py-1.5 text-right">Lignes</th>
                                <th className="px-2.5 py-1.5 text-left">Flux</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y">
                              {(annualReportData?.topCountries || []).length === 0 ? (
                                <tr>
                                  <td colSpan={4} className="px-3 py-4 text-center text-slate-400">Aucune donnée.</td>
                                </tr>
                              ) : (
                                (annualReportData?.topCountries || []).map((c: any, i: number) => (
                                  <tr key={i}>
                                    <td className="px-2.5 py-1.5 font-medium text-slate-900 truncate">{c.country}</td>
                                    <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{c.permitsCount}</td>
                                    <td className="px-2 py-1.5 text-right tabular-nums">{c.linesCount}</td>
                                    <td className="px-2.5 py-1.5 truncate text-slate-500">
                                      {(c.fluxCategories || [])
                                        .map((f: string) => CITES_FLUX_CATEGORIES[f as CitesFluxCategory]?.code || f)
                                        .join(', ')}
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-100 text-slate-700">
                        <tr>
                          <th className="px-2.5 py-2 text-left">Permis N°</th>
                          <th className="px-2.5 py-2 text-center">Ann.</th>
                          <th className="px-2.5 py-2 text-left">Taxon</th>
                          <th className="px-2.5 py-2 text-left">Importateur / Exportateur</th>
                          <th className="px-2.5 py-2 text-center">But / Src</th>
                          <th className="px-2.5 py-2 text-right">Autorisé</th>
                          <th className="px-2.5 py-2 text-right">Imputé (14)</th>
                          <th className="px-2.5 py-2 text-left">Statut</th>
                          <th className="px-2.5 py-2 text-left">Poste</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y bg-white">
                        {(annualReportData?.records || []).length === 0 ? (
                          <tr>
                            <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                              Aucun permis autorisé (délivré / imputé) pour l&apos;année {reportYear}.
                            </td>
                          </tr>
                        ) : (
                          (annualReportData?.records || []).map((r: any, idx: number) => {
                            const stMeta = getStatusMeta(r.status);
                            return (
                              <tr key={idx} className="hover:bg-slate-50/70">
                                <td className="px-2.5 py-2 font-mono font-semibold whitespace-nowrap">
                                  {r.permitNumber}
                                </td>
                                <td className="px-2.5 py-2 text-center font-semibold">{r.appendix}</td>
                                <td className="px-2.5 py-2 italic">{r.taxon}</td>
                                <td className="px-2.5 py-2">
                                  {r.exporterCountry} → {r.importerCountry}
                                </td>
                                <td className="px-2.5 py-2 text-center">
                                  {r.purposeCode} / {r.sourceCode}
                                </td>
                                <td className="px-2.5 py-2 text-right tabular-nums">
                                  {r.quantityAuthorized} {r.unit}
                                </td>
                                <td className="px-2.5 py-2 text-right font-bold text-teal-800 tabular-nums">
                                  {r.quantityEndorsed != null ? `${r.quantityEndorsed} ${r.unit}` : '-'}
                                </td>
                                <td className="px-2.5 py-2">
                                  <Badge variant="outline" className={`${stMeta?.badgeClass || ''} text-[10px] whitespace-nowrap`}>
                                    {stMeta?.label || r.status}
                                  </Badge>
                                </td>
                                <td className="px-2.5 py-2 truncate max-w-[140px]">{r.borderPost || '-'}</td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          )}

          {/* ONGLET 4 : SIGNATAIRES & RÉFÉRENTIELS + ONGLET PARAMÈTRES (DÉPLACÉ APRÈS HISTORIQUE) */}
          {caps?.isAdmin && (() => {
            const sharedAdminProps = {
              signatories: signatoriesData?.signatories || [],
              borderPosts: allPostsData?.borderPosts || borderPosts,
              species: speciesList,
              products: productsList,
              agentRoles: agentRolesData?.agents || [],
              applicantTypes: applicantTypesData?.types || [],
              permitTypes: permitTypesList,
              purposeCodes: purposeCodesList,
              referenceItems: refItemsAdminData?.items || referenceItemsList,
              pendingProfilePhotos: pendingPhotosData?.pendingPhotos || [],
              alertCategories: alertCategoriesList,
              authoritySettings,
              onRefresh: () => {
                void refetchSignatories();
                void refetchPosts();
                void refetchSpecies();
                void refetchProducts();
                void refetchAgentRoles();
                void refetchApplicantTypes();
                void refetchPermitTypes();
                void refetchPurposeCodes();
                void refetchRefItems();
                void refetchPendingPhotos();
                void refetchAlertCategories();
                void refetchCaps();
              },
            };
            return (
              <>
                <TabsContent value="admin" className="mt-4">
                  <CitesAdminSettingsTab mode="admin" {...sharedAdminProps} />
                </TabsContent>
                <TabsContent value="params" className="mt-4">
                  <CitesAdminSettingsTab mode="params" {...sharedAdminProps} />
                </TabsContent>
              </>
            );
          })()}

          {/* ONGLET VÉRIFIER QR (INLINE, RÉSERVÉ AUX AGENTS) */}
          {!isApplicantOnly && (
            <TabsContent value="verify-qr" className="mt-4">
              <CitesPublicVerifyPage embedded />
            </TabsContent>
          )}

          {/* ONGLET ALERTES FRAUDE & DOCUMENTS FALSIFIÉS (RÉSERVÉ AUX AGENTS) */}
          {!isApplicantOnly && (
            <TabsContent value="alerts" className="mt-4">
              <CitesAlertsTab
                alertCategories={alertCategoriesList}
                borderPosts={borderPosts}
                permits={permits}
                canManage={Boolean(caps?.isInstructor || caps?.isBorderOfficer)}
                onRefresh={refreshAll}
              />
            </TabsContent>
          )}

          {/* ONGLET MESSAGERIE SMS E-CITES */}
          <TabsContent
            value="sms"
            className={
              isApplicantOnly
                ? 'mt-0 md:mt-4 data-[state=active]:flex flex-1 min-h-0 flex-col md:block'
                : 'mt-4'
            }
          >
            <CitesSmsPanel onUnreadChange={() => void refetchUnreadSms()} />
          </TabsContent>

          {/* ONGLET 5 : MON SUIVI (DEMANDEUR) / HISTORIQUE & AUDIT COMPLET (AGENTS) */}
          <TabsContent
            value="history"
            className={
              isLockedMobileMode
                ? 'mt-0 md:mt-4 md:space-y-4 data-[state=active]:flex flex-1 min-h-0 flex-col md:block'
                : 'space-y-4 mt-4'
            }
          >
            <Card
              className={
                isLockedMobileMode
                  ? 'flex-1 min-h-0 flex flex-col border-0 shadow-none bg-transparent md:block md:border md:shadow-sm md:bg-white'
                  : ''
              }
            >
              <CardHeader className={isLockedMobileMode ? 'shrink-0 px-0 pt-0 pb-2.5 md:p-6 md:pb-3 space-y-2' : 'pb-3 space-y-2'}>
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <History className="w-4 h-4 text-teal-700" />
                    {isApplicantOnly
                      ? 'Mon suivi de dossiers'
                      : isAgentApkBorderMode
                        ? 'Historique des contrôles'
                        : 'Historique des opérations e-CITES'}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {isApplicantOnly
                      ? 'Étapes clés de votre compte et de vos demandes de permis CITES.'
                      : isAgentApkBorderMode
                        ? 'Visas frontaliers (Case 14), vérifications QR et opérations enregistrées.'
                        : 'Piste d’audit immuable de toutes les actions réalisées sur le domaine CITES (demandes, signatures, visas AIBD, synchronisations et paramétrages).'}
                  </CardDescription>
                </div>
                {isAgentApkBorderMode && (
                  <div className="md:hidden flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                    {[
                      { value: 'ALL', label: 'Tous' },
                      { value: 'BORDER_ENDORSED_CASE_14', label: 'Visas Case 14' },
                      { value: 'PUBLIC_QR_VERIFIED', label: 'Scans QR' },
                      { value: 'PERMIT_ISSUED_AND_SIGNED', label: 'Permis signés' },
                    ].map((chip) => {
                      const active = historyEventFilter === chip.value;
                      return (
                        <button
                          key={chip.value}
                          type="button"
                          onClick={() => setHistoryEventFilter(chip.value)}
                          className={`h-8 px-3 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                            active
                              ? 'bg-teal-800 text-white shadow-xs'
                              : 'bg-white text-slate-600 border border-slate-200'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder={
                        isApplicantOnly
                          ? 'Rechercher N° dossier ou permis...'
                          : 'Rechercher acteur, N° permis, poste, détail...'
                      }
                      className={isLockedMobileMode ? 'pl-9 h-10 md:h-9 rounded-2xl md:rounded-md bg-white text-xs sm:text-sm' : 'pl-9 h-9 text-xs sm:text-sm'}
                    />
                  </div>
                  <div className={isAgentApkBorderMode ? 'hidden md:block' : ''}>
                  <Select value={historyEventFilter} onValueChange={setHistoryEventFilter}>
                    <SelectTrigger className="w-full h-9 bg-white border-slate-300 text-xs sm:text-sm">
                      <SelectValue placeholder="Toutes les étapes" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="ALL">Toutes les étapes</SelectItem>
                      {isApplicantOnly ? (
                        Object.entries(APPLICANT_EVENT_LABELS).map(([code, label]) => (
                          <SelectItem key={code} value={code} className="text-xs sm:text-sm">
                            {label}
                          </SelectItem>
                        ))
                      ) : (
                        <>
                          <SelectItem value="REQUEST_CREATED_AND_SUBMITTED">Demande soumise</SelectItem>
                          <SelectItem value="REQUEST_UPDATED">Demande modifiée</SelectItem>
                          <SelectItem value="REVIEW_STARTED">Prise en instruction</SelectItem>
                          <SelectItem value="COMPLEMENT_REQUESTED">Complément requis</SelectItem>
                          <SelectItem value="SCIENTIFIC_OPINION_RECORDED">Avis scientifique</SelectItem>
                          <SelectItem value="PERMIT_ISSUED_AND_SIGNED">Permis signé et délivré</SelectItem>
                          <SelectItem value="BORDER_ENDORSED_CASE_14">Visa et imputation (Case 14)</SelectItem>
                          <SelectItem value="PERMIT_CANCELLED">Permis annulé</SelectItem>
                          <SelectItem value="PUBLIC_QR_VERIFIED">Vérification QR publique</SelectItem>
                          <SelectItem value="APPLICANT_ACCOUNT_CREATED">Création compte demandeur</SelectItem>
                          <SelectItem value="SPECIES_PLUS_SYNCED">Sync Species+ / CITES</SelectItem>
                          <SelectItem value="SETTINGS_UPDATED">Paramètres Organe CITES</SelectItem>
                          <SelectItem value="PERMIT_TYPE_CREATED">Type de permis ajouté</SelectItem>
                          <SelectItem value="CITES_ALERT_CREATED">Alerte fraude créée</SelectItem>
                          <SelectItem value="CITES_ALERT_RESOLVED">Alerte fraude clôturée</SelectItem>
                        </>
                      )}
                    </SelectContent>
                  </Select>
                  </div>
                </div>
              </CardHeader>
              <CardContent className={isLockedMobileMode ? 'p-0 flex-1 min-h-0 flex flex-col md:block' : 'p-0'}>
                {/* Vue mobile en cartes (seule cette section défile avec effet fin de défilement) */}
                {isLockedMobileMode ? (
                  <CitesMobileScrollArea
                    className="md:hidden"
                    itemCount={historyLoading ? 0 : (historyData?.events || []).length}
                    endLabel={
                      isApplicantOnly
                        ? `Fin du suivi (${(historyData?.events || []).length})`
                        : `Fin des contrôles (${(historyData?.events || []).length})`
                    }
                    contentClassName="space-y-2.5 pb-7 pt-0.5"
                  >
                    {historyLoading ? (
                      <div className="rounded-2xl bg-white border border-slate-200/70 px-4 py-8 text-center text-xs text-slate-500">
                        Chargement...
                      </div>
                    ) : (historyData?.events || []).length === 0 ? (
                      <div className="rounded-2xl bg-white border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
                        Aucune étape enregistrée pour ce filtre.
                      </div>
                    ) : (
                      (historyData?.events || []).map((ev: any) => {
                        const actor = formatCitesHistoryActor(ev, isApplicantOnly, currentUserId);
                        return (
                          <div
                            key={ev.id}
                            className="rounded-2xl bg-white border border-slate-200/70 p-3.5 shadow-[0_1px_8px_rgba(15,23,42,0.04)] space-y-1"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900">
                                {APPLICANT_EVENT_LABELS[ev.eventType] || ev.eventType}
                              </span>
                              <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                                {formatCitesDateTime(ev.createdAt)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                              {ev.permitNumber || ev.requestNumber ? (
                                <span className="font-semibold text-teal-800">
                                  {ev.permitNumber || ev.requestNumber}
                                </span>
                              ) : (
                                <span className="text-slate-400">{isApplicantOnly ? 'Mon compte' : 'Système'}</span>
                              )}
                              {actor.name &&
                                !(!ev.permitNumber && !ev.requestNumber && !isApplicantOnly && actor.name === 'Système' && !actor.roleLabel) && (
                                  <span>
                                    • {actor.name}
                                    {actor.roleLabel ? ` (${actor.roleLabel})` : ''}
                                  </span>
                                )}
                              {ev.borderPostName && <span className="text-slate-500">• {ev.borderPostName}</span>}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </CitesMobileScrollArea>
                ) : (
                  <div className="md:hidden divide-y border-t bg-white">
                    {historyLoading ? (
                      <div className="px-4 py-8 text-center text-xs text-slate-500">Chargement...</div>
                    ) : (historyData?.events || []).length === 0 ? (
                      <div className="px-4 py-8 text-center text-xs text-slate-500">
                        Aucune étape enregistrée pour ce filtre.
                      </div>
                    ) : (
                      (historyData?.events || []).map((ev: any) => {
                        const actor = formatCitesHistoryActor(ev, isApplicantOnly, currentUserId);
                        return (
                          <div key={ev.id} className="p-3.5 space-y-1">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900">
                                {APPLICANT_EVENT_LABELS[ev.eventType] || ev.eventType}
                              </span>
                              <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                                {formatCitesDateTime(ev.createdAt)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                              {ev.permitNumber || ev.requestNumber ? (
                                <span className="font-semibold text-teal-800">
                                  {ev.permitNumber || ev.requestNumber}
                                </span>
                              ) : (
                                <span className="text-slate-400">{isApplicantOnly ? 'Mon compte' : 'Système'}</span>
                              )}
                              {actor.name &&
                                !(!ev.permitNumber && !ev.requestNumber && !isApplicantOnly && actor.name === 'Système' && !actor.roleLabel) && (
                                  <span>
                                    • {actor.name}
                                    {actor.roleLabel ? ` (${actor.roleLabel})` : ''}
                                  </span>
                                )}
                              {ev.borderPostName && <span className="text-slate-500">• {ev.borderPostName}</span>}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {/* Vue tablette & ordinateur (virtualisée avec colonnes verrouillées) */}
                <div
                  ref={historyTableWindow.scrollRef}
                  onScroll={historyTableWindow.onScroll}
                  className="hidden md:block overflow-x-auto border-t bg-white max-h-[max(240px,calc(100dvh-310px))] overflow-y-auto overscroll-y-contain"
                >
                  <table className="w-full min-w-[780px] table-fixed text-xs sm:text-sm">
                    <colgroup>
                      <col className="w-[140px]" />
                      <col className={isApplicantOnly ? 'w-[42%]' : 'w-[24%]'} />
                      {!isApplicantOnly && <col className="w-[18%]" />}
                      <col className={isApplicantOnly ? 'w-[36%]' : 'w-[22%]'} />
                      {!isApplicantOnly && <col className="w-[24%]" />}
                    </colgroup>
                    <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10">
                      <tr>
                        <th className="px-3 py-2 text-left truncate">Date / Heure</th>
                        <th className="px-3 py-2 text-left truncate">{isApplicantOnly ? 'Étape' : 'Action'}</th>
                        {!isApplicantOnly && <th className="px-3 py-2 text-left truncate">Acteur</th>}
                        <th className="px-3 py-2 text-left truncate">Référence dossier / poste</th>
                        {!isApplicantOnly && <th className="px-3 py-2 text-left truncate">Détails</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {historyLoading ? (
                        <tr>
                          <td colSpan={isApplicantOnly ? 3 : 5} className="px-4 py-8 text-center text-slate-500">
                            Chargement...
                          </td>
                        </tr>
                      ) : historyEventsList.length === 0 ? (
                        <tr>
                          <td colSpan={isApplicantOnly ? 3 : 5} className="px-4 py-8 text-center text-slate-500">
                            Aucune action enregistrée pour ce filtre.
                          </td>
                        </tr>
                      ) : (
                        <>
                          {historyTableWindow.topSpacerHeight > 0 && (
                            <tr aria-hidden="true" className="border-0">
                              <td
                                colSpan={isApplicantOnly ? 3 : 5}
                                style={{ height: historyTableWindow.topSpacerHeight, padding: 0, border: 0 }}
                              />
                            </tr>
                          )}
                          {historyTableWindow.visibleItems.map((ev: any) => {
                            const actor = formatCitesHistoryActor(ev, isApplicantOnly, currentUserId);
                            return (
                              <tr key={ev.id} className="h-[48px] hover:bg-slate-50/80">
                                <td className="px-3 py-1.5 whitespace-nowrap text-xs text-slate-600 tabular-nums truncate">
                                  {formatCitesDateTime(ev.createdAt)}
                                </td>
                                <td className="px-3 py-1.5 truncate" title={APPLICANT_EVENT_LABELS[ev.eventType] || ev.eventType}>
                                  <span className="font-medium text-slate-800">
                                    {APPLICANT_EVENT_LABELS[ev.eventType] || ev.eventType}
                                  </span>
                                </td>
                                {!isApplicantOnly && (
                                  <td className="px-3 py-1.5">
                                    <div className="font-medium text-slate-900 truncate">{actor.name || 'Système'}</div>
                                    {actor.roleLabel && (
                                      <div className="text-[11px] text-slate-500 truncate">{actor.roleLabel}</div>
                                    )}
                                  </td>
                                )}
                                <td className="px-3 py-1.5 text-xs">
                                  {ev.permitNumber || ev.requestNumber ? (
                                    <span className="font-semibold text-teal-800 block truncate">
                                      {ev.permitNumber || ev.requestNumber}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">
                                      {isApplicantOnly ? 'Mon compte' : 'Système'}
                                    </span>
                                  )}
                                  {ev.borderPostName && (
                                    <div className="text-[11px] text-slate-500 truncate" title={ev.borderPostName}>
                                      {ev.borderPostName}
                                    </div>
                                  )}
                                </td>
                                {!isApplicantOnly && (
                                  <td className="px-3 py-1.5 text-xs text-slate-600 truncate" title={formatCitesHistoryDetails(ev.details)}>
                                    {formatCitesHistoryDetails(ev.details)}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                          {historyTableWindow.bottomSpacerHeight > 0 && (
                            <tr aria-hidden="true" className="border-0">
                              <td
                                colSpan={isApplicantOnly ? 3 : 5}
                                style={{ height: historyTableWindow.bottomSpacerHeight, padding: 0, border: 0 }}
                              />
                            </tr>
                          )}
                        </>
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      {/* MODALE CRÉATION / ÉDITION */}
      <CitesPermitFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        speciesCatalog={speciesList}
        permitTypes={permitTypesList}
        purposeCodes={purposeCodesList}
        referenceItems={referenceItemsList}
        applicantNotesMaxWords={authoritySettings?.applicantNotesMaxWords ?? 100}
        userId={user?.id}
        isCounterMode={Boolean(caps?.isInstructor)}
        applicantProfile={applicantProfileData?.profile || null}
        editPermit={editPermit}
        onSaved={refreshAll}
        onDraftSynced={() => {
          void queryClient.invalidateQueries({ queryKey: ['cites'] });
          void refetchPermits();
        }}
      />

      {/* MODALE DÉTAIL & WORKFLOW COMPLET */}
      <Dialog open={Boolean(selectedPermitId)} onOpenChange={(o) => !o && setSelectedPermitId(null)}>
        <DialogContent
          hideClose
          className="left-0 top-0 translate-x-0 translate-y-0 w-full max-w-full h-[100dvh] max-h-[100dvh] rounded-none border-0 md:border md:left-[50%] md:top-[50%] md:translate-x-[-50%] md:translate-y-[-50%] md:w-[calc(100vw-2rem)] md:max-w-5xl md:h-[min(90dvh,860px)] md:max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] md:rounded-xl flex flex-col gap-0 p-0 overflow-hidden bg-white"
        >
          {!detailPermit && (
            <div className="flex flex-col h-full min-h-0 bg-white">
              <div
                className="shrink-0 bg-white border-b border-slate-200/90"
                style={{
                  paddingTop: 'var(--app-safe-top, env(safe-area-inset-top, 0px))',
                  paddingLeft: 'var(--app-safe-left, env(safe-area-inset-left, 0px))',
                  paddingRight: 'var(--app-safe-right, env(safe-area-inset-right, 0px))',
                }}
              >
                <div className="px-3.5 py-2.5 md:px-6 md:py-4 flex items-center justify-between gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedPermitId(null)}
                    aria-label="Retour"
                    className="md:hidden h-9 w-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <DialogHeader className="text-left space-y-1 min-w-0 flex-1">
                    <DialogTitle className="text-sm sm:text-base md:text-lg flex items-center gap-2 flex-wrap text-slate-900 leading-tight">
                      <span className="truncate">
                        {selectedPermitSummary?.permitNumber || selectedPermitSummary?.requestNumber || 'Chargement du dossier...'}
                      </span>
                      {selectedPermitSummary?.status && (
                        <Badge
                          variant="outline"
                          className={`${getStatusMeta(selectedPermitSummary.status).badgeClass} rounded-full whitespace-nowrap text-[10px] sm:text-[11px] shrink-0`}
                        >
                          {getStatusMeta(selectedPermitSummary.status).label}
                        </Badge>
                      )}
                    </DialogTitle>
                    <DialogDescription className="text-[11px] sm:text-xs text-slate-500">
                      {detailLoading ? 'Chargement des détails officiels...' : 'Dossier indisponible pour le moment.'}
                    </DialogDescription>
                  </DialogHeader>
                  <button
                    type="button"
                    onClick={() => setSelectedPermitId(null)}
                    aria-label="Fermer"
                    className="hidden md:flex h-8 w-8 rounded-full items-center justify-center shrink-0 text-slate-500 hover:bg-slate-100 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
                {detailLoading ? (
                  <>
                    <div className="h-24 rounded-2xl bg-slate-100 animate-pulse" />
                    <div className="h-32 rounded-2xl bg-slate-100 animate-pulse" />
                    <div className="h-28 rounded-2xl bg-slate-100 animate-pulse" />
                  </>
                ) : (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
                    Impossible de charger ce dossier. Veuillez réessayer.
                  </div>
                )}
              </div>
            </div>
          )}
          {detailPermit && (() => {
            const hasQuickPdf = ['ISSUED', 'ENDORSED', 'EXPIRED', 'CANCELLED'].includes(detailPermit.status);
            const hasQuickXml = !isApplicantOnly;
            const hasQuickEdit = caps?.isInstructor
              ? ['DRAFT', 'SUBMITTED', 'COMPLEMENT_REQUIRED', 'UNDER_REVIEW', 'SCIENTIFIC_REVIEW'].includes(detailPermit.status)
              : ['DRAFT', 'COMPLEMENT_REQUIRED'].includes(detailPermit.status);
            const hasQuickDeleteDraft = detailPermit.status === 'DRAFT';
            const hasQuickActions = hasQuickPdf || hasQuickXml || hasQuickEdit || hasQuickDeleteDraft;

            const hasWorkflowActions =
              ['DRAFT', 'COMPLEMENT_REQUIRED'].includes(detailPermit.status) ||
              (caps?.isInstructor && ['SUBMITTED', 'DRAFT'].includes(detailPermit.status)) ||
              (caps?.isInstructor &&
                ['SUBMITTED', 'UNDER_REVIEW', 'SCIENTIFIC_REVIEW'].includes(detailPermit.status)) ||
              (caps?.canSign &&
                ['SUBMITTED', 'UNDER_REVIEW', 'SCIENTIFIC_REVIEW', 'READY_FOR_SIGNATURE'].includes(
                  detailPermit.status
                )) ||
              (caps?.isInstructor &&
                !['ISSUED', 'ENDORSED', 'REJECTED', 'CANCELLED'].includes(detailPermit.status)) ||
              (caps?.canCancel && detailPermit.status === 'ISSUED') ||
              (caps?.isBorderOfficer && detailPermit.status === 'ISSUED');

            return (
              <>
                {/* En-tête fixe style écran natif mobile (bouton retour à gauche) + standard sur desktop */}
                <div
                  className="shrink-0 bg-white text-slate-900 border-b border-slate-200/90"
                  style={{
                    paddingTop: 'var(--app-safe-top, env(safe-area-inset-top, 0px))',
                    paddingLeft: 'var(--app-safe-left, env(safe-area-inset-left, 0px))',
                    paddingRight: 'var(--app-safe-right, env(safe-area-inset-right, 0px))',
                  }}
                >
                  <div className="px-3.5 py-2.5 md:px-6 md:py-4 flex items-start sm:items-center justify-between gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedPermitId(null)}
                      aria-label="Retour"
                      className="md:hidden h-9 w-9 mt-0.5 sm:mt-0 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <DialogHeader className="text-left space-y-1 min-w-0 flex-1">
                      <DialogTitle className="text-sm sm:text-base md:text-lg flex items-center gap-1.5 sm:gap-2 flex-wrap text-slate-900 leading-tight">
                        <span className="break-all sm:break-normal sm:truncate">
                          {detailPermit.permitNumber || detailPermit.requestNumber}
                        </span>
                        <Badge
                          variant="outline"
                          className={`${getStatusMeta(detailPermit.status).badgeClass} rounded-full whitespace-nowrap text-[10px] sm:text-[11px] shrink-0`}
                        >
                          {getStatusMeta(detailPermit.status).label}
                        </Badge>
                      </DialogTitle>
                      <DialogDescription className="text-[11px] sm:text-xs text-slate-500 leading-snug break-words">
                        <span>
                          {getPermitTypeLabel(detailPermit.permitType)} • But :{' '}
                          {getPurposeCodeLabel(detailPermit.purposeCode)}
                        </span>
                        <span className="block sm:inline sm:before:content-['_•_']">
                          Déposée le{' '}
                          <strong className="tabular-nums text-slate-700">
                            {formatCitesDateTime(detailPermit.createdAt)}
                          </strong>{' '}
                          • Val.{' '}
                          <strong className="tabular-nums text-slate-700">
                            {detailPermit.validUntil || 'à définir'}
                          </strong>
                        </span>
                      </DialogDescription>
                    </DialogHeader>
                    <button
                      type="button"
                      onClick={() => setSelectedPermitId(null)}
                      aria-label="Fermer"
                      className="hidden md:flex h-8 w-8 rounded-full items-center justify-center shrink-0 text-slate-500 hover:bg-slate-100 transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Actions document rapides (affiché uniquement si au moins une action existe) */}
                  {hasQuickActions && (
                    <div className="px-3.5 pb-2.5 md:px-6 md:pb-3 flex flex-wrap items-center gap-2">
                      {hasQuickPdf && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => generateCitesOfficialPdf(detailPermit, 'download', authoritySettings)}
                          className="h-8 text-xs bg-teal-50/70 text-teal-900 border-teal-300 hover:bg-teal-100 whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5 mr-1.5" />
                          PDF Officiel
                        </Button>
                      )}
                      {hasQuickXml && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            handleDownloadPermitXml(
                              detailPermit.id,
                              detailPermit.permitNumber || detailPermit.requestNumber
                            )
                          }
                          className="h-8 text-xs bg-white text-slate-800 border-slate-300 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <Code2 className="w-3.5 h-3.5 mr-1.5" />
                          XML EPIX
                        </Button>
                      )}
                      {hasQuickEdit && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditPermit(detailPermit);
                            setFormOpen(true);
                          }}
                          className="h-8 text-xs bg-white text-slate-800 border-slate-300 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <Edit className="w-3.5 h-3.5 mr-1.5" />
                          {caps?.isInstructor &&
                          (detailPermit.items || []).some(
                            (it: any) => !it.scientificName || !it.appendix || !it.sourceCode
                          )
                            ? 'Qualifier espèces'
                            : detailPermit.status === 'DRAFT'
                              ? 'Poursuivre'
                              : 'Modifier'}
                        </Button>
                      )}
                      {hasQuickDeleteDraft && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setDraftToDelete(detailPermit)}
                          className="h-8 text-xs bg-white text-red-700 border-red-200 hover:bg-red-50 whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                          Supprimer
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {/* Corps scrollable interne avec effet natif de fin de défilement et protection safe-area */}
                <CitesMobileScrollArea
                  className="bg-slate-50/70 md:bg-white"
                  itemCount={1}
                  endLabel="Fin de la fiche dossier"
                  contentClassName="min-w-0 px-3.5 pt-3.5 md:px-6 md:pt-4 space-y-3.5 md:space-y-4"
                >
                  <div
                    className="space-y-3.5 md:space-y-4 min-w-0"
                    style={{
                      paddingBottom: 'max(0.75rem, var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)))',
                      paddingLeft: 'var(--app-safe-left, env(safe-area-inset-left, 0px))',
                      paddingRight: 'var(--app-safe-right, env(safe-area-inset-right, 0px))',
                    }}
                  >
                  {/* Alertes de complément / rejet / avis scientifique */}
                  {detailPermit.complementRequestNote && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs sm:text-sm text-amber-950">
                      <strong>Complément demandé par la DEFCCS :</strong> {detailPermit.complementRequestNote}
                    </div>
                  )}
                  {detailPermit.rejectionReason && (
                    <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs sm:text-sm text-red-950">
                      <strong>Motif du rejet :</strong> {detailPermit.rejectionReason}
                    </div>
                  )}
                  {detailPermit.cancelledReason && (
                    <div className="rounded-xl border border-zinc-400 bg-zinc-100 p-3 text-xs sm:text-sm text-zinc-900">
                      <strong>Permis annulé officiellement :</strong> {detailPermit.cancelledReason}
                      {!isApplicantOnly && detailPermit.cancelledByName ? ` (${detailPermit.cancelledByName})` : ''}
                    </div>
                  )}
                  {detailPermit.scientificOpinion && detailPermit.scientificOpinion !== 'NOT_REQUIRED' && (
                    <div className="rounded-xl border border-purple-200 bg-purple-50 p-3 text-xs sm:text-sm text-purple-950">
                      <strong>Avis Autorité Scientifique :</strong> {detailPermit.scientificOpinion}
                      {detailPermit.scientificNotes ? ` - ${detailPermit.scientificNotes}` : ''}
                      {!isApplicantOnly && detailPermit.scientificReviewedBy ? ` (${detailPermit.scientificReviewedBy})` : ''}
                    </div>
                  )}

                  {/* Barre d'actions workflow contextuelles (uniquement si au moins une action est disponible) */}
                  {hasWorkflowActions && (
                    <div className="flex flex-wrap gap-2 rounded-xl border bg-white md:bg-slate-50 p-3">
                      {['DRAFT', 'COMPLEMENT_REQUIRED'].includes(detailPermit.status) && (
                        <Button
                          size="sm"
                          disabled={workflowBusy}
                          onClick={() =>
                            runAction(
                              `/api/cites/permits/${detailPermit.id}/submit`,
                              undefined,
                              'Demande soumise à la DEFCCS.'
                            )
                          }
                          className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5 mr-1.5" />
                          Soumettre la demande
                        </Button>
                      )}

                      {caps?.isInstructor && ['SUBMITTED', 'DRAFT'].includes(detailPermit.status) && (
                        <Button
                          size="sm"
                          disabled={workflowBusy}
                          onClick={() =>
                            runAction(
                              `/api/cites/permits/${detailPermit.id}/review`,
                              undefined,
                              'Dossier pris en charge pour instruction.'
                            )
                          }
                          className="bg-indigo-700 hover:bg-indigo-800 text-white whitespace-nowrap"
                        >
                          Prendre en instruction
                        </Button>
                      )}

                      {caps?.isInstructor &&
                        ['SUBMITTED', 'UNDER_REVIEW', 'SCIENTIFIC_REVIEW'].includes(detailPermit.status) && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={workflowBusy}
                              onClick={() => {
                                setComplementNote('');
                                setComplementOpen(true);
                              }}
                              className="border-amber-400 text-amber-800 hover:bg-amber-50 whitespace-nowrap"
                            >
                              <AlertCircle className="w-3.5 h-3.5 mr-1.5" />
                              Demander complément
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={workflowBusy}
                              onClick={() => {
                                setSciNotes(detailPermit.scientificNotes || '');
                                setSciOpen(true);
                              }}
                              className="border-purple-300 text-purple-800 hover:bg-purple-50 whitespace-nowrap"
                            >
                              <FlaskConical className="w-3.5 h-3.5 mr-1.5" />
                              Avis scientifique
                            </Button>
                          </>
                        )}

                      {caps?.canSign &&
                        ['SUBMITTED', 'UNDER_REVIEW', 'SCIENTIFIC_REVIEW', 'READY_FOR_SIGNATURE'].includes(
                          detailPermit.status
                        ) && (
                          <Button
                            size="sm"
                            disabled={workflowBusy}
                            onClick={() => {
                              setSignSignatoryId(
                                caps.signatoryId
                                  ? String(caps.signatoryId)
                                  : activeSignatories[0]?.id
                                    ? String(activeSignatories[0].id)
                                    : ''
                              );
                              setSignValidUntil(detailPermit.validUntil || '');
                              setSignIssuePlace(detailPermit.issuePlace || 'Dakar');
                              setSignOpen(true);
                            }}
                            className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
                          >
                            <PenTool className="w-3.5 h-3.5 mr-1.5" />
                            Signer et Délivrer (Case 13)
                          </Button>
                        )}

                      {caps?.isInstructor &&
                        !['ISSUED', 'ENDORSED', 'REJECTED', 'CANCELLED'].includes(detailPermit.status) && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={workflowBusy}
                            onClick={() => {
                              setRejectReason('');
                              setRejectOpen(true);
                            }}
                            className="border-red-300 text-red-700 hover:bg-red-50 whitespace-nowrap"
                          >
                            <XCircle className="w-3.5 h-3.5 mr-1.5" />
                            Rejeter
                          </Button>
                        )}

                      {caps?.canCancel && detailPermit.status === 'ISSUED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={workflowBusy}
                          onClick={() => {
                            setCancelReason('');
                            setCancelOpen(true);
                          }}
                          className="border-zinc-400 text-zinc-800 hover:bg-zinc-100 whitespace-nowrap"
                        >
                          <Ban className="w-3.5 h-3.5 mr-1.5" />
                          Annuler le permis
                        </Button>
                      )}

                      {caps?.isBorderOfficer && detailPermit.status === 'ISSUED' && (
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelectedPermitId(null);
                            setActiveTab('border-visa');
                          }}
                          className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
                        >
                          <PlaneTakeoff className="w-3.5 h-3.5 mr-1.5" />
                          Aller au Visa AIBD (Case 14)
                        </Button>
                      )}
                    </div>
                  )}

                  {/* Parties & QR (QR affiché uniquement une fois le permis officiellement délivré) */}
                  {(() => {
                    const showOfficialQr =
                      Boolean(detailPermit.permitNumber) &&
                      ['ISSUED', 'ENDORSED', 'EXPIRED', 'CANCELLED'].includes(detailPermit.status);
                    return (
                      <div className="space-y-3">
                        <div
                          className={`grid grid-cols-1 ${
                            showOfficialQr ? 'md:grid-cols-3' : 'md:grid-cols-2'
                          } gap-3 text-xs sm:text-sm min-w-0`}
                        >
                          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1 min-w-0">
                            <p className="text-[11px] font-bold uppercase text-slate-500">Case 4 - Exportateur</p>
                            <p className="font-semibold text-slate-900 break-words">{detailPermit.exporterName}</p>
                            <p className="text-slate-600 break-words">{detailPermit.exporterAddress}</p>
                            <p className="font-medium text-teal-800">{detailPermit.exporterCountry}</p>
                          </div>
                          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1 min-w-0">
                            <p className="text-[11px] font-bold uppercase text-slate-500">Case 3 / 3a - Importateur</p>
                            <p className="font-semibold text-slate-900 break-words">{detailPermit.importerName}</p>
                            <p className="text-slate-600 break-words">{detailPermit.importerAddress}</p>
                            <p className="font-medium text-teal-800">{detailPermit.importerCountry}</p>
                          </div>
                          {showOfficialQr && (
                            <div className="rounded-xl border border-slate-200 p-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 bg-white md:bg-slate-50/70 min-w-0">
                              <div className="space-y-1 min-w-0 flex-1">
                                <p className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1">
                                  <QrCode className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                                  Vérification QR
                                </p>
                                <p className="text-xs text-slate-600 break-words">
                                  {detailPermit.signatoryName
                                    ? `Signé par ${detailPermit.signatoryName}`
                                    : 'Permis délivré'}
                                </p>
                                {detailPermit.issuedAt && (
                                  <p className="text-[11px] text-slate-500 tabular-nums">
                                    Délivré le {formatCitesDateTime(detailPermit.issuedAt)}
                                  </p>
                                )}
                                {detailPermit.integrity?.issuedIntegrityValid && (
                                  <Badge className="bg-emerald-700 text-[10px] whitespace-nowrap max-w-full">
                                    <ShieldCheck className="w-3 h-3 mr-1 shrink-0" />
                                    Sceau SHA-256 valide
                                  </Badge>
                                )}
                              </div>
                              {qrPreviewDataUrl && (
                                <img
                                  src={qrPreviewDataUrl}
                                  alt="QR CITES"
                                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg border bg-white p-1 shrink-0 object-contain"
                                />
                              )}
                            </div>
                          )}
                        </div>

                        {!isApplicantOnly && detailPermit.applicantIdentity && (
                          <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                            <div className="space-y-0.5 min-w-0">
                              <p className="text-[11px] font-bold uppercase text-teal-900 flex items-center gap-1.5">
                                <CreditCard className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                                Identité du demandeur (KYC)
                              </p>
                              <p className="text-slate-800 font-medium">
                                {detailPermit.applicantIdentity.idDocumentType || 'Pièce'} • N°{' '}
                                <strong className="font-mono">
                                  {detailPermit.applicantIdentity.idDocumentNumber || '-'}
                                </strong>
                                {detailPermit.applicantIdentity.idDocumentExpiryDate
                                  ? ` • Exp. ${detailPermit.applicantIdentity.idDocumentExpiryDate}`
                                  : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {detailPermit.applicantIdentity.idDocumentFrontData && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreviewZoom(100);
                                    setPreviewAttachment({
                                      id: -1,
                                      fileName: `${detailPermit.applicantIdentity.idDocumentType || 'Piece'}_Recto.webp`,
                                      mimeType: 'image/webp',
                                      fileData: detailPermit.applicantIdentity.idDocumentFrontData,
                                      blobUrl: null,
                                    });
                                  }}
                                  className="group relative h-12 w-[72px] rounded-lg overflow-hidden border border-teal-300 bg-white shadow-xs hover:ring-2 hover:ring-teal-600"
                                  title="Voir Recto"
                                >
                                  <img
                                    src={detailPermit.applicantIdentity.idDocumentFrontData}
                                    alt="Recto"
                                    className="h-12 w-[72px] object-cover"
                                  />
                                  <span className="absolute inset-x-0 bottom-0 bg-black/60 text-white text-[9px] text-center leading-tight py-0.5">
                                    Recto
                                  </span>
                                </button>
                              )}
                              {detailPermit.applicantIdentity.idDocumentBackData && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreviewZoom(100);
                                    setPreviewAttachment({
                                      id: -2,
                                      fileName: `${detailPermit.applicantIdentity.idDocumentType || 'Piece'}_Verso.webp`,
                                      mimeType: 'image/webp',
                                      fileData: detailPermit.applicantIdentity.idDocumentBackData,
                                      blobUrl: null,
                                    });
                                  }}
                                  className="group relative h-12 w-[72px] rounded-lg overflow-hidden border border-teal-300 bg-white shadow-xs hover:ring-2 hover:ring-teal-600"
                                  title="Voir Verso"
                                >
                                  <img
                                    src={detailPermit.applicantIdentity.idDocumentBackData}
                                    alt="Verso"
                                    className="h-12 w-[72px] object-cover"
                                  />
                                  <span className="absolute inset-x-0 bottom-0 bg-black/60 text-white text-[9px] text-center leading-tight py-0.5">
                                    Verso
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Photos du spécimen & Pièces justificatives réunies dans un seul bloc */}
                  <CitesSpecimenPhotosGallery
                    permitId={detailPermit.id}
                    attachments={detailPermit.attachments || []}
                    title={
                      isApplicantOnly
                        ? 'Photos du spécimen jointes'
                        : 'Photos du spécimen'
                    }
                    canDelete={!['ISSUED', 'ENDORSED', 'CANCELLED'].includes(detailPermit.status)}
                    onDelete={handleDeleteAttachment}
                    hideEmptyWithRightPanel={['ISSUED', 'ENDORSED', 'EXPIRED', 'CANCELLED'].includes(detailPermit.status)}
                    rightPanel={
                      <div className="space-y-2.5 min-w-0 flex-1 flex flex-col">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs sm:text-sm font-bold flex items-center gap-1.5 text-slate-900">
                            <Paperclip className="w-4 h-4 text-slate-500 shrink-0" />
                            Pièces justificatives ({(detailPermit.attachments || []).length})
                          </p>
                          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                            {!['ISSUED', 'ENDORSED', 'CANCELLED'].includes(detailPermit.status) && (
                              <>
                                <Select value={attDocType} onValueChange={setAttDocType}>
                                  <SelectTrigger className="h-8 flex-1 min-w-[140px] sm:flex-none sm:w-48 bg-white border-slate-300 text-xs">
                                    <SelectValue placeholder="Type de pièce" />
                                  </SelectTrigger>
                                  <SelectContent className="max-h-64 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                                    {docTypesList.map((dt) => (
                                      <SelectItem key={dt.value} value={dt.value} className="text-xs">
                                        {dt.label}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <label className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md bg-black hover:bg-slate-800 text-white text-xs cursor-pointer whitespace-nowrap shrink-0">
                                  <Upload className="w-3.5 h-3.5" />
                                  <span>Joindre</span>
                                  <input
                                    type="file"
                                    accept={attDocType === 'PHOTO_SPECIMEN' ? 'image/*' : undefined}
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) void handleUploadAttachment(f);
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                              </>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setMediaFullscreenOpen(true)}
                              aria-label="Afficher photos et pièces en plein écran"
                              title="Plein écran (photos et pièces)"
                              className="h-8 w-8 p-0 shrink-0 bg-white border-slate-300 text-slate-700 hover:bg-slate-100"
                            >
                              <Maximize2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>

                        {(detailPermit.attachments || []).length === 0 ? (
                          <p className="text-xs text-slate-500">Aucune pièce jointe pour le moment.</p>
                        ) : (
                          <div
                            className={`divide-y rounded-lg border border-slate-200 overflow-hidden ${
                              (detailPermit.attachments || []).length > 3
                                ? 'max-h-[180px] overflow-y-auto overscroll-y-contain'
                                : ''
                            }`}
                          >
                            {detailPermit.attachments.map((att: any) => (
                              <div key={att.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-50/80 transition-colors min-w-0">
                                <button
                                  type="button"
                                  disabled={previewLoadingId === att.id}
                                  onClick={() => void handlePreviewAttachment(att)}
                                  className="min-w-0 flex-1 text-left hover:text-teal-800 transition-colors flex items-center gap-2"
                                  title="Cliquez pour afficher l'aperçu"
                                >
                                  <div className="min-w-0 flex-1">
                                    <span className="font-semibold text-slate-900 hover:text-teal-800 underline-offset-2 hover:underline truncate block">
                                      {att.fileName}
                                    </span>
                                    <span className="text-[11px] text-slate-500 break-words">
                                      {att.docType} • {(att.fileSize / 1024).toFixed(1)} Ko
                                    </span>
                                  </div>
                                  {previewLoadingId === att.id && (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 shrink-0" />
                                  )}
                                </button>
                                <div className="flex items-center gap-1 shrink-0">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => handleDownloadAttachment(att.id, att.fileName)}
                                    className="h-8 w-8 p-0"
                                    aria-label="Télécharger la pièce"
                                    title="Télécharger"
                                  >
                                    <Download className="w-4 h-4" />
                                  </Button>
                                  {!['ISSUED', 'ENDORSED', 'CANCELLED'].includes(detailPermit.status) && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => handleDeleteAttachment(att.id)}
                                      className="h-8 w-8 p-0 text-red-600 hover:bg-red-50"
                                      aria-label="Supprimer la pièce"
                                      title="Supprimer"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </Button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    }
                  />

                  {/* Alerte taxonomie incomplète pour les agents instructeurs */}
                  {!isApplicantOnly &&
                    !['ISSUED', 'ENDORSED', 'REJECTED', 'CANCELLED'].includes(detailPermit.status) &&
                    (detailPermit.items || []).some(
                      (it: any) => !it.scientificName || !it.commonName || !it.appendix || !it.sourceCode
                    ) && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs sm:text-sm text-amber-950 flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 flex-1">
                          <strong>Identification scientifique requise :</strong> examinez les photos ci-dessus puis sélectionnez l’espèce officielle (Cases 7, 8, 10) et le code source avant de soumettre à la signature.
                        </span>
                        {caps?.isInstructor && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditPermit(detailPermit);
                              setFormOpen(true);
                            }}
                            className="bg-white border-amber-400 text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
                          >
                            <Edit className="w-3.5 h-3.5 mr-1.5" />
                            Qualifier espèces
                          </Button>
                        )}
                      </div>
                    )}

                  {/* Spécimens - Cartes mobiles */}
                  <div className="md:hidden space-y-2.5">
                    <p className="text-[11px] font-bold uppercase text-slate-500 px-0.5">
                      Spécimens déclarés ({(detailPermit.items || []).length})
                    </p>
                    {(detailPermit.items || []).map((it: any) => {
                      const hasTaxonomy = Boolean(it.scientificName && it.appendix && it.sourceCode);
                      const originLabel = getDeclaredOriginLabel(it.declaredOrigin);
                      return (
                        <div
                          key={it.id}
                          className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs min-w-0"
                        >
                          <div className="flex items-start justify-between gap-2 min-w-0">
                            <div className="flex items-start gap-2 min-w-0">
                              <span className="h-6 w-6 rounded-md bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-bold flex items-center justify-center shrink-0">
                                {it.blockLabel}
                              </span>
                              <div className="min-w-0">
                                {it.scientificName ? (
                                  <>
                                    <p className="italic font-semibold text-slate-900 break-words">
                                      {it.scientificName}
                                    </p>
                                    <p className="text-[11px] text-slate-500 break-words">{it.commonName || '-'}</p>
                                  </>
                                ) : (
                                  <p className="font-semibold text-amber-800 break-words">
                                    {it.declaredLabel || 'Espèce à identifier par la DEFCCS'}
                                  </p>
                                )}
                                {it.scientificName && it.declaredLabel && (
                                  <p className="text-[10px] text-slate-500 break-words">
                                    Déclaré : {it.declaredLabel}
                                  </p>
                                )}
                                {originLabel && (
                                  <p className="text-[10px] text-slate-500 break-words">
                                    Provenance indiquée : {originLabel}
                                  </p>
                                )}
                              </div>
                            </div>
                            {hasTaxonomy ? (
                              <Badge variant="outline" className="text-[10px] whitespace-nowrap shrink-0">
                                Ann. {it.appendix} / {it.sourceCode}
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="text-[10px] whitespace-nowrap shrink-0 border-amber-300 bg-amber-50 text-amber-800"
                              >
                                En attente DEFCCS
                              </Badge>
                            )}
                          </div>
                          {it.description && (
                            <p className="text-[11px] text-slate-600 break-words bg-slate-50 rounded-lg px-2.5 py-1.5">
                              {it.description}
                            </p>
                          )}
                          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100">
                            <div>
                              <span className="text-[10px] uppercase text-slate-400 block">Autorisé (11)</span>
                              <span className="font-semibold text-slate-900 tabular-nums">
                                {it.quantityAuthorized} {it.unit}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="text-[10px] uppercase text-slate-400 block">Imputé (14)</span>
                              <span className="font-bold text-teal-800 tabular-nums">
                                {it.quantityEndorsed != null ? `${it.quantityEndorsed} ${it.unit}` : '-'}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Spécimens - Tableau tablette & ordinateur */}
                  <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-xs sm:text-sm">
                      <thead className="bg-slate-100 text-slate-700">
                        <tr>
                          <th className="px-3 py-2 text-left">Bloc</th>
                          <th className="px-3 py-2 text-left">Espèce (7/8)</th>
                          <th className="px-3 py-2 text-left">Description (9)</th>
                          <th className="px-3 py-2 text-center">Ann. / Src</th>
                          <th className="px-3 py-2 text-right">Autorisé (11)</th>
                          <th className="px-3 py-2 text-right">Imputé (14)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y bg-white">
                        {(detailPermit.items || []).map((it: any) => {
                          const hasTaxonomy = Boolean(it.scientificName && it.appendix && it.sourceCode);
                          const originLabel = getDeclaredOriginLabel(it.declaredOrigin);
                          return (
                            <tr key={it.id}>
                              <td className="px-3 py-2 font-bold">{it.blockLabel}</td>
                              <td className="px-3 py-2">
                                {it.scientificName ? (
                                  <>
                                    <div className="italic font-semibold">{it.scientificName}</div>
                                    <div className="text-xs text-slate-500">{it.commonName || '-'}</div>
                                  </>
                                ) : (
                                  <div className="font-medium text-amber-800">
                                    {it.declaredLabel || 'À identifier par la DEFCCS'}
                                  </div>
                                )}
                                {it.scientificName && it.declaredLabel && (
                                  <div className="text-[11px] text-slate-500">Déclaré : {it.declaredLabel}</div>
                                )}
                                {originLabel && (
                                  <div className="text-[11px] text-slate-500">Provenance : {originLabel}</div>
                                )}
                              </td>
                              <td className="px-3 py-2">{it.description}</td>
                              <td className="px-3 py-2 text-center">
                                {hasTaxonomy ? (
                                  <Badge variant="outline">
                                    Ann. {it.appendix} / {it.sourceCode}
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="border-amber-300 bg-amber-50 text-amber-800 whitespace-nowrap"
                                  >
                                    À qualifier
                                  </Badge>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold">
                                {it.quantityAuthorized} {it.unit}
                              </td>
                              <td className="px-3 py-2 text-right font-bold text-teal-800">
                                {it.quantityEndorsed != null ? `${it.quantityEndorsed} ${it.unit}` : '-'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Bloc Imputation Case 14 */}
                  {detailPermit.endorsedAt && (
                    <div className="rounded-xl border border-teal-300 bg-teal-50 p-3 text-xs sm:text-sm text-teal-950 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                        <span className="break-words">
                          <strong>Visé et imputé en Case 14</strong> au poste{' '}
                          <strong>{detailPermit.borderPostName}</strong> le{' '}
                          <span className="tabular-nums">{formatCitesDateTime(detailPermit.endorsedAt)}</span>
                          {!isApplicantOnly && detailPermit.endorsedByName && (
                            <>
                              {' '}par <strong>{detailPermit.endorsedByName}</strong>
                            </>
                          )}
                        </span>
                      </div>
                      {detailPermit.billOfLadingNumber && (
                        <Badge className="bg-teal-800 whitespace-nowrap max-w-full truncate">
                          LTA : {detailPermit.billOfLadingNumber}
                        </Badge>
                      )}
                    </div>
                  )}

                  {/* Journal d'audit immuable / Suivi dossier demandeur */}
                  <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 min-w-0">
                    <p className="text-[11px] font-bold uppercase text-slate-500">
                      {isApplicantOnly ? 'Suivi de votre dossier' : "Journal d'audit CITES"}
                    </p>
                    <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
                      {(detailPermit.events || []).map((ev: any) => (
                        <div
                          key={ev.id}
                          className="py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-2 text-slate-700 min-w-0"
                        >
                          <span className="min-w-0 break-words">
                            <strong className="text-slate-900">
                              {isApplicantOnly
                                ? APPLICANT_EVENT_LABELS[ev.eventType] || ev.eventType
                                : ev.eventType}
                            </strong>{' '}
                            <span className="text-slate-500">
                              • {isApplicantOnly ? ev.actorName || 'DEFCCS' : ev.actorName || 'Système'}
                              {ev.borderPostName ? ` (${ev.borderPostName})` : ''}
                            </span>
                          </span>
                          <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                            {formatCitesDateTime(ev.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                  </div>
                </CitesMobileScrollArea>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* SOUS-MODALE DEMANDE DE COMPLÉMENT */}
      <Dialog open={complementOpen} onOpenChange={setComplementOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] overflow-y-auto overscroll-y-contain">
          <DialogHeader>
            <DialogTitle>Demander un complément de dossier</DialogTitle>
            <DialogDescription>Précisez les pièces ou informations manquantes à transmettre par le demandeur.</DialogDescription>
          </DialogHeader>
          <Textarea
            rows={4}
            value={complementNote}
            onChange={(e) => setComplementNote(e.target.value)}
            placeholder="Ex: Merci de joindre le permis d'importation du pays destinataire (Annexe I)..."
          />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setComplementOpen(false)}>Annuler</Button>
            <Button
              disabled={workflowBusy || complementNote.trim().length < 4}
              onClick={async () => {
                if (!detailPermit) return;
                const ok = await runAction(
                  `/api/cites/permits/${detailPermit.id}/request-complement`,
                  { note: complementNote.trim() },
                  'Demande de complément envoyée.'
                );
                if (ok) setComplementOpen(false);
              }}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              Envoyer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* SOUS-MODALE REJET */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] overflow-y-auto overscroll-y-contain">
          <DialogHeader>
            <DialogTitle>Rejeter la demande CITES</DialogTitle>
            <DialogDescription>Indiquez le motif réglementaire officiel du rejet.</DialogDescription>
          </DialogHeader>
          <Textarea
            rows={4}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Ex: Espèce inscrite à l'Annexe I non éligible au commerce commercial (Code T)..."
          />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRejectOpen(false)}>Annuler</Button>
            <Button
              disabled={workflowBusy || rejectReason.trim().length < 4}
              onClick={async () => {
                if (!detailPermit) return;
                const ok = await runAction(
                  `/api/cites/permits/${detailPermit.id}/reject`,
                  { reason: rejectReason.trim() },
                  'Demande CITES rejetée.'
                );
                if (ok) setRejectOpen(false);
              }}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Confirmer le rejet
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* SOUS-MODALE ANNULATION OFFICIELLE PERMIS */}
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] overflow-y-auto overscroll-y-contain">
          <DialogHeader>
            <DialogTitle>Annuler officiellement le permis CITES</DialogTitle>
            <DialogDescription>
              Le permis <strong>{detailPermit?.permitNumber}</strong> sera immédiatement marqué <strong>ANNULÉ</strong> sur la vérification internationale QR Code.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            rows={4}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Motif réglementaire officiel (ex: erreur matérielle, demande de retrait par l'exportateur)..."
          />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setCancelOpen(false)} className="whitespace-nowrap">Annuler</Button>
            <Button
              disabled={workflowBusy || cancelReason.trim().length < 5}
              onClick={async () => {
                if (!detailPermit) return;
                const ok = await runAction(
                  `/api/cites/permits/${detailPermit.id}/cancel`,
                  { reason: cancelReason.trim() },
                  'Permis CITES annulé officiellement.'
                );
                if (ok) setCancelOpen(false);
              }}
              className="bg-zinc-900 hover:bg-black text-white whitespace-nowrap"
            >
              Confirmer l&apos;annulation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* SOUS-MODALE AVIS SCIENTIFIQUE */}
      <Dialog open={sciOpen} onOpenChange={setSciOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] overflow-y-auto overscroll-y-contain">
          <DialogHeader>
            <DialogTitle>Avis de l'Autorité Scientifique CITES</DialogTitle>
            <DialogDescription>Enregistrez ou sollicitez l'avis de non-préjudice (NDF).</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Statut de l'avis</Label>
              <select
                value={sciOpinion}
                onChange={(e) => setSciOpinion(e.target.value as any)}
                className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
              >
                <option value="PENDING">En attente d'avis scientifique</option>
                <option value="FAVORABLE">Avis favorable</option>
                <option value="FAVORABLE_WITH_CONDITIONS">Avis favorable sous conditions</option>
                <option value="UNFAVORABLE">Avis défavorable</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label>Observations scientifiques</Label>
              <Textarea rows={3} value={sciNotes} onChange={(e) => setSciNotes(e.target.value)} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setSciOpen(false)}>Annuler</Button>
            <Button
              disabled={workflowBusy}
              onClick={async () => {
                if (!detailPermit) return;
                const ok = await runAction(
                  `/api/cites/permits/${detailPermit.id}/scientific-opinion`,
                  { opinion: sciOpinion, notes: sciNotes.trim() },
                  'Avis scientifique enregistré.'
                );
                if (ok) setSciOpen(false);
              }}
              className="bg-purple-700 hover:bg-purple-800 text-white"
            >
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* SOUS-MODALE SIGNATURE & DÉLIVRANCE (CASE 13) */}
      <Dialog open={signOpen} onOpenChange={setSignOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] overflow-y-auto overscroll-y-contain">
          <DialogHeader>
            <DialogTitle>Signer et Délivrer le permis CITES (Case 13)</DialogTitle>
            <DialogDescription>
              Attribue le numéro officiel unique <code>SN-...</code>, appose la signature habilitée DEFCCS et scelle cryptographiquement le permis.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {activeSignatories.length > 0 && (
              <div className="space-y-1">
                <Label>Signataire habilité DEFCCS</Label>
                <select
                  value={signSignatoryId}
                  onChange={(e) => setSignSignatoryId(e.target.value)}
                  className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                >
                  {activeSignatories.map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName} - {s.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Lieu de délivrance</Label>
                <Input value={signIssuePlace} onChange={(e) => setSignIssuePlace(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Valable jusqu'au (Case 2)</Label>
                <DatePickerInput
                  value={signValidUntil}
                  onChange={setSignValidUntil}
                  placeholder="JJ/MM/AAAA"
                  fromYear={new Date().getFullYear()}
                  toYear={new Date().getFullYear() + 5}
                />
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setSignOpen(false)}>Annuler</Button>
            <Button
              disabled={workflowBusy}
              onClick={async () => {
                if (!detailPermit) return;
                const ok = await runAction(
                  `/api/cites/permits/${detailPermit.id}/issue`,
                  {
                    signatoryId: signSignatoryId ? Number(signSignatoryId) : undefined,
                    validUntil: signValidUntil || undefined,
                    issuePlace: signIssuePlace || 'Dakar',
                  },
                  'Permis CITES signé et délivré officiellement !'
                );
                if (ok) setSignOpen(false);
              }}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              <PenTool className="w-4 h-4 mr-1.5" />
              Signer et Délivrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE DÉTAIL DES DOSSIERS REJETÉS (RAPPORT ANNUEL) */}
      <Dialog open={reportRejectedOpen} onOpenChange={setReportRejectedOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-4xl max-h-[85dvh] flex flex-col p-0 overflow-hidden bg-white">
          <DialogHeader className="px-4 py-3 border-b bg-red-50/70 shrink-0 text-left">
            <DialogTitle className="text-sm sm:text-base flex items-center gap-2 text-red-950">
              <XCircle className="w-4 h-4 text-red-600 shrink-0" />
              Dossiers CITES rejetés ({reportYear}) - {(annualReportData?.rejectedPermits || []).length}
            </DialogTitle>
            <DialogDescription className="text-xs text-red-900/80">
              Les dossiers rejetés sont exclus des totaux autorisés (Annexes I, II et III) du rapport annuel.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-auto p-3">
            {(annualReportData?.rejectedPermits || []).length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-8">Aucun dossier rejeté pour l&apos;année {reportYear}.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-2.5 py-2 text-left">N° Demande</th>
                      <th className="px-2.5 py-2 text-left">Date</th>
                      <th className="px-2.5 py-2 text-left">Parties</th>
                      <th className="px-2.5 py-2 text-left">Espèce / Produit</th>
                      <th className="px-2.5 py-2 text-left">Motif officiel du rejet</th>
                      <th className="px-2.5 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y bg-white">
                    {(annualReportData?.rejectedPermits || []).map((rej: any) => (
                      <tr key={rej.id} className="hover:bg-slate-50/70">
                        <td className="px-2.5 py-2 font-mono font-semibold whitespace-nowrap">{rej.requestNumber}</td>
                        <td className="px-2.5 py-2 tabular-nums whitespace-nowrap text-slate-600">
                          {formatCitesDateTime(rej.rejectedAt)}
                        </td>
                        <td className="px-2.5 py-2">
                          <div className="font-medium text-slate-800">{rej.exporterName}</div>
                          <div className="text-[11px] text-slate-500">→ {rej.importerName} ({rej.importerCountry})</div>
                        </td>
                        <td className="px-2.5 py-2">
                          {(rej.itemsSummary || []).map((it: any, i: number) => (
                            <div key={i} className="text-[11px]">
                              {it.appendix ? <strong>Ann. {it.appendix}</strong> : null}{' '}
                              <span className={it.scientificName ? 'italic' : ''}>
                                {it.scientificName || it.declaredLabel || '-'}
                              </span>{' '}
                              ({it.quantityAuthorized} {it.unit})
                            </div>
                          ))}
                        </td>
                        <td className="px-2.5 py-2 text-red-900 max-w-[260px] break-words">{rej.rejectionReason}</td>
                        <td className="px-2.5 py-2 text-right whitespace-nowrap">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setReportRejectedOpen(false);
                              setSelectedPermitId(rej.id);
                            }}
                            className="h-7 px-2 text-xs"
                          >
                            Ouvrir
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <DialogFooter className="px-4 py-2.5 border-t bg-slate-50 shrink-0">
            <Button variant="outline" size="sm" onClick={() => setReportRejectedOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE DÉTAIL DES ALERTES (RAPPORT ANNUEL) */}
      <Dialog open={reportAlertsOpen} onOpenChange={setReportAlertsOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-4xl max-h-[85dvh] flex flex-col p-0 overflow-hidden bg-white">
          <DialogHeader className="px-4 py-3 border-b bg-amber-50/70 shrink-0 text-left">
            <DialogTitle className="text-sm sm:text-base flex items-center gap-2 text-amber-950">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              Alertes et signalements CITES ({reportYear}) - {(annualReportData?.alerts || []).length}
            </DialogTitle>
            <DialogDescription className="text-xs text-amber-900/80">
              Anomalies de contrôle, documents suspects et signalements enregistrés sur l&apos;année.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-auto p-3">
            {(annualReportData?.alerts || []).length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-8">Aucune alerte enregistrée pour l&apos;année {reportYear}.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-2.5 py-2 text-left">Date</th>
                      <th className="px-2.5 py-2 text-left">Gravité</th>
                      <th className="px-2.5 py-2 text-left">Titre et motif</th>
                      <th className="px-2.5 py-2 text-left">Référence / Poste</th>
                      <th className="px-2.5 py-2 text-left">Statut</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y bg-white">
                    {(annualReportData?.alerts || []).map((al: any) => (
                      <tr key={al.id} className="hover:bg-slate-50/70">
                        <td className="px-2.5 py-2 tabular-nums whitespace-nowrap text-slate-600">
                          {formatCitesDateTime(al.createdAt)}
                        </td>
                        <td className="px-2.5 py-2">
                          <Badge
                            variant="outline"
                            className={`text-[10px] whitespace-nowrap ${
                              al.severity === 'CRITICAL'
                                ? 'border-red-400 bg-red-50 text-red-800'
                                : al.severity === 'HIGH'
                                  ? 'border-orange-300 bg-orange-50 text-orange-800'
                                  : 'border-slate-300 text-slate-700'
                            }`}
                          >
                            {al.severity}
                          </Badge>
                        </td>
                        <td className="px-2.5 py-2 max-w-[300px]">
                          <div className="font-semibold text-slate-900">{al.title}</div>
                          <div className="text-[11px] text-slate-600 break-words">{al.description}</div>
                          {al.resolutionNote && (
                            <div className="text-[11px] text-emerald-800 mt-0.5">
                              Résolution : {al.resolutionNote}
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-[11px]">
                          <div className="font-mono font-medium text-teal-800">{al.permitReference || '-'}</div>
                          <div className="text-slate-500">{al.borderPostName || '-'}</div>
                        </td>
                        <td className="px-2.5 py-2">
                          <Badge variant="outline" className="text-[10px] whitespace-nowrap">
                            {al.status === 'RESOLVED' ? 'Clôturée' : al.status === 'INVESTIGATING' ? 'En cours' : 'Ouverte'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <DialogFooter className="px-4 py-2.5 border-t bg-slate-50 shrink-0">
            <Button variant="outline" size="sm" onClick={() => setReportAlertsOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE PLEIN ÉCRAN PHOTOS & PIÈCES JUSTIFICATIVES (ADAPTATIVE TOUS ÉCRANS) */}
      <Dialog open={mediaFullscreenOpen && Boolean(detailPermit)} onOpenChange={setMediaFullscreenOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] sm:w-[calc(100vw-1.5rem)] max-w-3xl max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] flex flex-col p-0 gap-0 overflow-hidden bg-white rounded-2xl">
          <DialogHeader className="px-4 py-3 border-b bg-slate-50 shrink-0 text-left pr-12">
            <DialogTitle className="text-sm sm:text-base flex items-center gap-2 min-w-0">
              <Maximize2 className="w-4 h-4 text-teal-700 shrink-0" />
              <span className="truncate">
                Photos et Pièces justificatives - {detailPermit?.permitNumber || detailPermit?.requestNumber}
              </span>
            </DialogTitle>
          </DialogHeader>
          {detailPermit && (
            <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-4 space-y-4">
              <CitesSpecimenPhotosGallery
                permitId={detailPermit.id}
                attachments={detailPermit.attachments || []}
                title="Photos du spécimen et marquages"
                canDelete={!['ISSUED', 'ENDORSED', 'CANCELLED'].includes(detailPermit.status)}
                onDelete={handleDeleteAttachment}
                hideWhenEmpty={['ISSUED', 'ENDORSED', 'EXPIRED', 'CANCELLED'].includes(detailPermit.status)}
              />

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-3.5 py-2.5 border-b bg-slate-50 flex items-center justify-between gap-2">
                  <p className="text-xs sm:text-sm font-bold flex items-center gap-1.5 text-slate-900">
                    <Paperclip className="w-4 h-4 text-slate-500 shrink-0" />
                    Toutes les pièces justificatives ({(detailPermit.attachments || []).length})
                  </p>
                </div>
                {(detailPermit.attachments || []).length === 0 ? (
                  <p className="p-4 text-xs text-slate-500 text-center">Aucune pièce jointe.</p>
                ) : (
                  <div className="divide-y">
                    {detailPermit.attachments.map((att: any) => (
                      <div key={att.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-50/80 transition-colors min-w-0">
                        <button
                          type="button"
                          disabled={previewLoadingId === att.id}
                          onClick={() => void handlePreviewAttachment(att)}
                          className="min-w-0 flex-1 text-left hover:text-teal-800 flex items-center gap-2"
                          title="Cliquez pour afficher l'aperçu"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="font-semibold text-slate-900 hover:underline truncate block">
                              {att.fileName}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {att.docType} • {(att.fileSize / 1024).toFixed(1)} Ko
                            </span>
                          </div>
                          {previewLoadingId === att.id && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 shrink-0" />
                          )}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleDownloadAttachment(att.id, att.fileName)}
                            className="h-8 w-8 p-0"
                            title="Télécharger"
                          >
                            <Download className="w-4 h-4" />
                          </Button>
                          {!['ISSUED', 'ENDORSED', 'CANCELLED'].includes(detailPermit.status) && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleDeleteAttachment(att.id)}
                              className="h-8 w-8 p-0 text-red-600 hover:bg-red-50"
                              title="Supprimer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          <DialogFooter className="px-4 py-2.5 border-t bg-slate-50 shrink-0">
            <Button variant="outline" size="sm" onClick={() => setMediaFullscreenOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE APERÇU PIÈCE JUSTIFICATIVE (IMAGES & PDF) AVEC ZOOM / DÉZOOM */}
      <Dialog open={Boolean(previewAttachment)} onOpenChange={(o) => !o && setPreviewAttachment(null)}>
        <DialogContent
          className={`${
            previewAttachment?.mimeType?.startsWith('image/')
              ? 'w-fit max-w-[calc(100vw-1.5rem)]'
              : 'w-[calc(100vw-1.5rem)] max-w-5xl h-[85dvh]'
          } max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] p-0 gap-0 overflow-hidden flex flex-col bg-white rounded-2xl`}
        >
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 pr-12 border-b bg-slate-50">
            <DialogHeader className="text-left min-w-0 flex-1 space-y-0">
              <DialogTitle className="text-xs sm:text-sm font-semibold truncate">
                {previewAttachment?.fileName}
              </DialogTitle>
            </DialogHeader>
            <div className="flex items-center gap-1 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={previewZoom <= 50}
                onClick={() => setPreviewZoom((z) => Math.max(50, z - 25))}
                className="h-7 w-7 p-0"
                aria-label="Dézoomer"
                title="Dézoomer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </Button>
              <span className="text-[11px] font-medium tabular-nums w-11 text-center text-slate-700">
                {previewZoom}%
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={previewZoom >= 300}
                onClick={() => setPreviewZoom((z) => Math.min(300, z + 25))}
                className="h-7 w-7 p-0"
                aria-label="Zoomer"
                title="Zoomer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setPreviewZoom(100)}
                className="h-7 w-7 p-0"
                aria-label="Réinitialiser le zoom"
                title="Réinitialiser (100%)"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </Button>
              {previewAttachment && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const a = document.createElement('a');
                    a.href = previewAttachment.fileData;
                    a.download = previewAttachment.fileName;
                    a.click();
                  }}
                  className="h-7 px-2 text-xs whitespace-nowrap ml-1"
                >
                  <Download className="w-3.5 h-3.5 mr-1" />
                  Télécharger
                </Button>
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-auto bg-slate-100/80 p-3 flex items-start justify-center">
            {previewAttachment?.mimeType?.startsWith('image/') ? (
              <img
                src={previewAttachment.fileData}
                alt={previewAttachment.fileName}
                style={{
                  width: previewZoom === 100 ? 'auto' : `${previewZoom}%`,
                  maxWidth: previewZoom === 100 ? 'calc(100vw - 3rem)' : 'none',
                  maxHeight:
                    previewZoom === 100
                      ? 'calc(100dvh - 8rem - var(--app-safe-top, env(safe-area-inset-top, 0px)) - var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)))'
                      : 'none',
                }}
                className="rounded-lg bg-white shadow-sm object-contain transition-all duration-150"
              />
            ) : previewAttachment?.mimeType === 'application/pdf' && (previewAttachment.blobUrl || previewAttachment.fileData) ? (
              <div
                style={{
                  width: `${Math.max(100, previewZoom)}%`,
                  minHeight: previewZoom > 100 ? `${previewZoom}%` : '100%',
                  transform: previewZoom < 100 ? `scale(${previewZoom / 100})` : undefined,
                  transformOrigin: 'top center',
                }}
                className="h-full bg-white rounded-lg shadow-sm overflow-hidden transition-all duration-150"
              >
                <iframe
                  title={previewAttachment.fileName}
                  src={previewAttachment.blobUrl || previewAttachment.fileData}
                  className="w-full h-full min-h-[65dvh] border-0"
                />
              </div>
            ) : previewAttachment ? (
              <div className="my-auto text-center space-y-3 p-6 bg-white rounded-xl border max-w-sm">
                <FileText className="w-10 h-10 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-600">
                  Aperçu non pris en charge pour ce format de fichier ({previewAttachment.mimeType || 'binaire'}).
                </p>
                <Button
                  size="sm"
                  onClick={() => {
                    const a = document.createElement('a');
                    a.href = previewAttachment.fileData;
                    a.download = previewAttachment.fileName;
                    a.click();
                  }}
                  className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
                >
                  <Download className="w-4 h-4 mr-1.5" />
                  Télécharger le fichier
                </Button>
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirmation suppression d'un brouillon */}
      <Dialog open={Boolean(draftToDelete)} onOpenChange={(o) => !o && setDraftToDelete(null)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-sm rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle className="text-base">Supprimer ce brouillon ?</DialogTitle>
            <DialogDescription className="text-xs">
              Le brouillon <strong>{draftToDelete?.requestNumber}</strong> et ses pièces associées seront supprimés définitivement.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row gap-2 justify-end pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={deletingDraft}
              onClick={() => setDraftToDelete(null)}
              className="whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              disabled={deletingDraft}
              onClick={handleConfirmDeleteDraft}
              className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5 mr-1.5" />
              {deletingDraft ? 'Suppression...' : 'Supprimer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </CitesLayout>
  );
}
